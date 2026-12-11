import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useIsFocused } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { AppState, Platform, Pressable, View, type NativeScrollEvent, type NativeSyntheticEvent, type ViewToken } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import type { ConversationSummary, Message } from "@snezhok/contracts";

import { recordPerformance } from "../../diagnostics/diagnostics";
import { usePalette } from "../../hooks/usePalette";
import { prefetchAuthorizedMedia } from "../../hooks/useAuthorizedMedia";
import { useTranslation } from "../../i18n";
import { chatOpenPerformanceKind } from "../../lib/chatWarmup";
import { renderableAttachments } from "../../domains/messaging/messagePayload";
import { visibleReadSequence } from "../../domains/messaging/readVisibility";
import { joinRealtimeStream, leaveRealtimeStream } from "../../lib/realtimeBridge";
import { clearVoicePlaybackQueue, setVoicePlaybackQueue } from "../../lib/voicePlaybackCoordinator";
import { dismissMessageNotifications } from "../../notifications/androidNotifications";
import { visibleMessages } from "../../domains/messaging/messageReconciliation";
import { useAppStore } from "../../store/useAppStore";
import type { RootStackParamList } from "../../types";
import { initialChatTimelineIndex, readChatTimelineMemory, rememberChatTimelinePosition } from "../../ui/chat/chatTimelineMemory";
import { AppIcon } from "../AppIcon";
import { useAppDialog } from "../AppDialogProvider";
import {
  ChatMessageRow,
  ChatTimelineEmpty,
  INITIAL_RENDERED_MESSAGES,
  MESSAGE_PAGE_SIZE,
  TelegramKeyboardScrollView,
  chatMessageListStyles as styles,
  maintainVisibleMessagePosition,
  messageCellType,
  messageKey,
} from "./ChatMessageListParts";

export interface ChatMessageListHandle { jumpToMessage: (messageId: string) => Promise<void>; scrollToEnd: () => void }

interface Props {
  navigation: NativeStackNavigationProp<RootStackParamList, "Chat">;
  streamId: string;
  streamKind: "conversation" | "channel";
  title: string;
  openedAt?: number;
  targetMessageId?: string;
  messages: Message[];
  conversation?: ConversationSummary;
  channelUnreadCount: number;
  meId?: string;
  isGroup: boolean;
  selectedIds: ReadonlySet<string>;
  selectionMode: boolean;
  selectionProgress: SharedValue<number>;
  onToggleSelection: (message: Message) => void;
  onReply: (message: Message) => void;
  onOpenReactions: (message: Message, anchorY: number) => void;
  onOpenActivity: (message: Message) => void;
}

export const ChatMessageList = forwardRef<ChatMessageListHandle, Props>(function ChatMessageList({
  navigation,
  streamId,
  streamKind,
  title,
  openedAt,
  targetMessageId,
  messages,
  conversation,
  channelUnreadCount,
  meId,
  isGroup,
  selectedIds,
  selectionMode,
  selectionProgress,
  onToggleSelection,
  onReply,
  onOpenReactions,
  onOpenActivity,
}, forwardedRef) {
  const palette = usePalette();
  const { t } = useTranslation();
  const showDialog = useAppDialog();
  const isFocused = useIsFocused();
  const list = useRef<FlashListRef<Message>>(null);
  const rememberedPosition = useRef(readChatTimelineMemory(streamId)).current;
  const preloadCachedMessages = useAppStore((state) => state.preloadCachedMessages);
  const loadMessages = useAppStore((state) => state.loadMessages);
  const loadPinnedMessages = useAppStore((state) => state.loadPinnedMessages);
  const loadOlderMessages = useAppStore((state) => state.loadOlderMessages);
  const loadMessageContext = useAppStore((state) => state.loadMessageContext);
  const markStreamRead = useAppStore((state) => state.markStreamRead);
  const toggleReaction = useAppStore((state) => state.toggleReaction);
  const retryAttachmentTransfer = useAppStore((state) => state.retryAttachmentTransfer);
  const retryOutbox = useAppStore((state) => state.retryOutbox);
  const [routeSettled, setRouteSettled] = useState(false);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const [historyState, setHistoryState] = useState<"waiting" | "loading" | "ready" | "error">("waiting");
  const [renderLimit, setRenderLimit] = useState(() => Math.max(INITIAL_RENDERED_MESSAGES, rememberedPosition?.renderLimit ?? 0));
  const [showJumpToBottom, setShowJumpToBottom] = useState(!(rememberedPosition?.atBottom ?? true));
  const userDraggedHistory = useRef(false);
  const atBottom = useRef(rememberedPosition?.atBottom ?? true);
  const loadingOlder = useRef(false);
  const firstPaintRecorded = useRef(false);
  const cachedMessageCountAtOpen = useRef(messages.length);
  const warmedMediaUris = useRef(new Set<string>());
  const unreadBoundary = useRef({
    streamId,
    initialCount: Math.max(conversation?.unreadCount ?? 0, channelUnreadCount),
    sequence: null as number | null,
  });

  if (unreadBoundary.current.streamId !== streamId) {
    unreadBoundary.current = {
      streamId,
      initialCount: Math.max(conversation?.unreadCount ?? 0, channelUnreadCount),
      sequence: null,
    };
  }

  useEffect(() => {
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      setRouteSettled(true);
    };
    const unsubscribe = navigation.addListener("transitionEnd", (event) => { if (!event.data.closing) settle(); });
    const fallback = setTimeout(settle, 600);
    return () => { clearTimeout(fallback); unsubscribe(); };
  }, [navigation, streamId]);

  useEffect(() => { void preloadCachedMessages([streamId]).catch(() => undefined); }, [preloadCachedMessages, streamId]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => setAppActive(state === "active"));
    return () => subscription.remove();
  }, []);
  const refreshHistory = useCallback(async () => {
    setHistoryState("loading");
    try {
      await preloadCachedMessages([streamId]);
      await loadMessages(streamId);
      setHistoryState("ready");
      void loadPinnedMessages(streamId).catch(() => undefined);
    } catch {
      setHistoryState((useAppStore.getState().messages[streamId]?.length ?? 0) > 0 ? "ready" : "error");
    }
  }, [loadMessages, loadPinnedMessages, preloadCachedMessages, streamId]);
  useEffect(() => {
    if (routeSettled) void refreshHistory();
  }, [refreshHistory, routeSettled]);
  useEffect(() => {
    if (!isFocused || !routeSettled) return;
    joinRealtimeStream(streamId);
    return () => leaveRealtimeStream(streamId);
  }, [isFocused, routeSettled, streamId]);
  useEffect(() => {
    userDraggedHistory.current = false;
    loadingOlder.current = false;
    firstPaintRecorded.current = false;
    warmedMediaUris.current.clear();
    cachedMessageCountAtOpen.current = useAppStore.getState().messages[streamId]?.length ?? 0;
    setRouteSettled(false);
    setHistoryState("waiting");
    const remembered = readChatTimelineMemory(streamId);
    atBottom.current = remembered?.atBottom ?? true;
    setShowJumpToBottom(!(remembered?.atBottom ?? true));
    setRenderLimit(Math.max(INITIAL_RENDERED_MESSAGES, remembered?.renderLimit ?? 0));
  }, [streamId]);

  const displayMessages = useMemo(() => visibleMessages(messages), [messages]);
  if (unreadBoundary.current.sequence === null && unreadBoundary.current.initialCount > 0 && displayMessages.length > 0) {
    const boundaryIndex = Math.max(0, displayMessages.length - unreadBoundary.current.initialCount);
    unreadBoundary.current.sequence = displayMessages[boundaryIndex]?.sequence ?? null;
  }
  const renderedMessages = useMemo(() => displayMessages.slice(-renderLimit), [displayMessages, renderLimit]);
  const initialScrollIndex = useMemo(() => initialChatTimelineIndex(
    renderedMessages.map((message) => message.id),
    rememberedPosition,
  ), [rememberedPosition, renderedMessages]);
  const readableSequence = useMemo(() => visibleReadSequence(messages, meId, {
    appActive,
    screenFocused: isFocused,
    routeSettled,
  }), [appActive, isFocused, meId, messages, routeSettled]);
  const voiceAttachmentIds = useMemo(() => displayMessages.flatMap((message) => renderableAttachments(message.attachments)
    .filter((attachment) => attachment.kind === "audio")
    .map((attachment) => attachment.id)), [displayMessages]);
  const voiceAttachmentKey = voiceAttachmentIds.join(",");

  useEffect(() => { setVoicePlaybackQueue(streamId, voiceAttachmentIds); }, [streamId, voiceAttachmentKey]);
  useEffect(() => () => clearVoicePlaybackQueue(streamId), [streamId]);
  useEffect(() => {
    if (readableSequence === null) return;
    void markStreamRead(streamId, readableSequence).catch(() => undefined);
  }, [markStreamRead, readableSequence, streamId]);
  useEffect(() => {
    if (appActive && isFocused && routeSettled) void dismissMessageNotifications(streamId).catch(() => undefined);
  }, [appActive, isFocused, routeSettled, streamId]);

  const jumpToMessage = useCallback(async (messageId: string) => {
    await loadMessageContext(streamId, messageId).catch(() => undefined);
    const current = visibleMessages(useAppStore.getState().messages[streamId] ?? []);
    const index = current.findIndex((message) => message.id === messageId);
    if (index < 0) return;
    const required = Math.min(current.length, current.length - index + 12);
    const nextLimit = Math.max(renderLimit, required);
    setRenderLimit(nextLimit);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const windowStart = Math.max(0, current.length - nextLimit);
      list.current?.scrollToIndex({ index: index - windowStart, animated: true, viewPosition: 0.25 });
    }));
  }, [loadMessageContext, renderLimit, streamId]);

  const trackBottomDistance = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const nextAtBottom = contentSize.height - layoutMeasurement.height - contentOffset.y <= 96;
    if (nextAtBottom === atBottom.current) return;
    atBottom.current = nextAtBottom;
    setShowJumpToBottom(!nextAtBottom);
  }, []);

  const scrollToBottom = useCallback(() => {
    atBottom.current = true;
    setShowJumpToBottom(false);
    rememberChatTimelinePosition(streamId, { anchorMessageId: null, renderLimit, atBottom: true });
    list.current?.scrollToEnd({ animated: true });
  }, [renderLimit, streamId]);

  useImperativeHandle(forwardedRef, () => ({
    jumpToMessage,
    scrollToEnd: scrollToBottom,
  }), [jumpToMessage, scrollToBottom]);

  useEffect(() => { if (targetMessageId) void jumpToMessage(targetMessageId); }, [jumpToMessage, targetMessageId]);

  const handleVisibleMessages = useCallback(({ viewableItems }: { viewableItems: ViewToken<Message>[] }) => {
    const pending: string[] = [];
    let firstVisible: ViewToken<Message> | null = null;
    for (const token of viewableItems) {
      if (!token.isViewable || !token.item) continue;
      if (token.index !== null && (firstVisible?.index == null || token.index < firstVisible.index)) firstVisible = token;
      for (const a of renderableAttachments(token.item.attachments)) {
        const candidates = a.kind === "image" ? [a.thumbnailUrl, a.url] : a.kind === "video" ? [a.thumbnailUrl] : [];
        for (const uri of candidates) {
          if (uri && !warmedMediaUris.current.has(uri)) { warmedMediaUris.current.add(uri); pending.push(uri); }
        }
      }
    }
    if (pending.length > 0) void prefetchAuthorizedMedia(pending.slice(0, 18)).catch(() => false);
    if (firstVisible?.item) rememberChatTimelinePosition(streamId, { anchorMessageId: firstVisible.item.id, renderLimit, atBottom: atBottom.current });
  }, [renderLimit, streamId]);

  const revealOlderMessages = useCallback(async () => {
    if (!userDraggedHistory.current || loadingOlder.current) return;
    userDraggedHistory.current = false;
    if (renderLimit < displayMessages.length) {
      setRenderLimit((current) => Math.min(displayMessages.length, current + MESSAGE_PAGE_SIZE));
      return;
    }
    loadingOlder.current = true;
    try {
      await loadOlderMessages(streamId);
      const available = visibleMessages(useAppStore.getState().messages[streamId] ?? []).length;
      setRenderLimit((current) => Math.min(available, current + MESSAGE_PAGE_SIZE));
    } catch {
      showDialog(t("requestFailed"), t("tryAgain"));
    } finally {
      loadingOlder.current = false;
    }
  }, [displayMessages.length, loadOlderMessages, renderLimit, streamId]);

  const recordFirstPaint = useCallback(() => {
    if (firstPaintRecorded.current || openedAt === undefined) return;
    firstPaintRecorded.current = true;
    recordPerformance(chatOpenPerformanceKind(cachedMessageCountAtOpen.current), performance.now() - openedAt, { cachedMessages: cachedMessageCountAtOpen.current });
  }, [openedAt]);

  const renderMessage = useCallback(({ item, index }: { item: Message; index: number }) => (
    <ChatMessageRow
      item={item}
      previous={renderedMessages[index - 1]}
      streamId={streamId}
      streamKind={streamKind}
      meId={meId}
      isGroup={isGroup}
      showUnread={unreadBoundary.current.sequence === item.sequence}
      selected={selectedIds.has(item.id)}
      selectionMode={selectionMode}
      selectionProgress={selectionProgress}
      onToggleSelection={onToggleSelection}
      onReply={onReply}
      onOpenReactions={onOpenReactions}
      onRetry={(msg) => void (msg.attachments.length ? retryAttachmentTransfer(msg.clientId ?? msg.id) : retryOutbox()).catch(() => showDialog(t("requestFailed"), t("tryAgain")))}
      onJump={(id) => void jumpToMessage(id)}
      onReact={(msg, emoji) => void toggleReaction(msg, emoji).catch(() => showDialog(t("requestFailed"), t("tryAgain")))}
      onOpenActivity={onOpenActivity}
    />
  ), [isGroup, jumpToMessage, meId, onOpenActivity, onOpenReactions, onReply, onToggleSelection, renderedMessages, retryAttachmentTransfer, retryOutbox, selectedIds, selectionMode, selectionProgress, showDialog, streamId, streamKind, t, toggleReaction]);

  return (
    <View testID="chat_timeline" style={styles.viewport}>
      <FlashList
        key={`${streamId}:${renderedMessages.length > 0 ? "loaded" : "empty"}`}
        ref={list}
        data={renderedMessages}
        keyExtractor={messageKey}
        getItemType={messageCellType}
        renderItem={renderMessage}
        renderScrollComponent={TelegramKeyboardScrollView}
        style={styles.list}
        contentContainerStyle={styles.content}
        drawDistance={360}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        keyboardShouldPersistTaps="handled"
        initialScrollIndex={initialScrollIndex}
        maintainVisibleContentPosition={maintainVisibleMessagePosition}
        onViewableItemsChanged={handleVisibleMessages}
        onScroll={trackBottomDistance}
        scrollEventThrottle={32}
        onScrollBeginDrag={() => { userDraggedHistory.current = true; }}
        onStartReached={() => void revealOlderMessages().catch(() => undefined)}
        onStartReachedThreshold={0.2}
        onLoad={recordFirstPaint}
        ListEmptyComponent={<ChatTimelineEmpty historyState={historyState} title={title} onRetry={() => void refreshHistory()} />}
      />
      {showJumpToBottom ? (
        <Pressable
          accessibilityLabel={t("jumpToLatest")}
          accessibilityRole="button"
          onPress={scrollToBottom}
          style={({ pressed }) => [styles.jumpToBottom, { backgroundColor: palette.elevated, borderColor: palette.outline, opacity: pressed ? 0.72 : 1 }]}
        >
          <AppIcon name="chevron-down" size={23} color={palette.accent} strokeWidth={2.2} />
        </Pressable>
      ) : null}
    </View>
  );
});
