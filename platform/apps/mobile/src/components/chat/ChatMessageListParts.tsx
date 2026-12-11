import * as Haptics from "expo-haptics";
import { forwardRef, type ElementRef } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ScrollViewProps } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { KeyboardChatScrollView } from "react-native-keyboard-controller";
import type { Message } from "@snezhok/contracts";

import { renderableAttachments } from "../../domains/messaging/messagePayload";
import { usePalette } from "../../hooks/usePalette";
import { useTranslation } from "../../i18n";
import { ContentFailureBoundary } from "../ContentFailureBoundary";
import { MessageBubble } from "../MessageBubble";
import { SwipeReplyRow } from "../SwipeReplyRow";
import { ChatDayDivider, ChatUnreadDivider } from "./ChatTimelineDividers";

export const INITIAL_RENDERED_MESSAGES = 80;
export const MESSAGE_PAGE_SIZE = 60;

// FlashList uses a viewport ratio; a pixel-like value made history focus jump.
export const maintainVisibleMessagePosition = {
  startRenderingFromBottom: true,
  autoscrollToBottomThreshold: 0.2,
  animateAutoScrollToBottom: false,
} as const;

export const messageKey = (message: Message) => message.id;

export const TelegramKeyboardScrollView = forwardRef<ElementRef<typeof KeyboardChatScrollView>, ScrollViewProps>((props, ref) => (
  <KeyboardChatScrollView
    {...props}
    ref={ref}
    automaticallyAdjustContentInsets={false}
    contentInsetAdjustmentBehavior="never"
    keyboardLiftBehavior="always"
  />
));
TelegramKeyboardScrollView.displayName = "TelegramKeyboardScrollView";

export const messageCellType = (message: Message) => {
  if (message.activity) return `activity-${message.activity.type}`;
  const attachments = renderableAttachments(message.attachments);
  if (message.kind === "voice" || attachments.some((attachment) => attachment.kind === "audio")) return "voice";
  if (attachments.some((attachment) => attachment.kind === "image" || attachment.kind === "video")) return "media";
  return message.kind;
};

export function ChatTimelineEmpty({
  historyState,
  title,
  onRetry,
}: {
  historyState: "waiting" | "loading" | "ready" | "error";
  title: string;
  onRetry: () => void;
}) {
  const palette = usePalette();
  const { t } = useTranslation();
  if (historyState === "error") {
    return (
      <View style={chatMessageListStyles.empty}>
        <Text style={[chatMessageListStyles.emptyTitle, { color: palette.text }]}>{title}</Text>
        <Text style={[chatMessageListStyles.emptyText, { color: palette.secondaryText }]}>{t("tryAgain")}</Text>
        <Pressable accessibilityRole="button" onPress={onRetry} style={[chatMessageListStyles.retry, { backgroundColor: palette.accent }]}>
          <Text style={[chatMessageListStyles.retryText, { color: palette.onAccent }]}>{t("tryAgain")}</Text>
        </Pressable>
      </View>
    );
  }
  if (historyState !== "ready") {
    return <View style={chatMessageListStyles.empty}><ActivityIndicator color={palette.accent} /></View>;
  }
  return (
    <View style={chatMessageListStyles.empty}>
      <Text style={[chatMessageListStyles.emptyTitle, { color: palette.text }]}>{title}</Text>
      <Text style={[chatMessageListStyles.emptyText, { color: palette.secondaryText }]}>{t("noMessages")}</Text>
    </View>
  );
}

export function ChatMessageRow({
  item, previous, streamId, streamKind, meId, isGroup, showUnread, selected, selectionMode, selectionProgress,
  onToggleSelection, onReply, onOpenReactions, onRetry, onJump, onReact, onOpenActivity,
}: {
  item: Message; previous: Message | undefined; streamId: string; streamKind: "conversation" | "channel"; meId: string | undefined;
  isGroup: boolean; showUnread: boolean; selected: boolean; selectionMode: boolean; selectionProgress: SharedValue<number>;
  onToggleSelection: (message: Message) => void; onReply: (message: Message) => void;
  onOpenReactions: (message: Message, anchorY: number) => void; onRetry: (message: Message) => void;
  onJump: (messageId: string) => void; onReact: (message: Message, emoji: string) => void; onOpenActivity: (message: Message) => void;
}) {
  const showDay = !previous || new Date(previous.createdAt).toDateString() !== new Date(item.createdAt).toDateString();
  const groupedWithPrevious = !showDay && previous?.sender.id === item.sender.id && item.createdAt - previous.createdAt <= 5 * 60_000;
  const showSender = (streamKind === "channel" || isGroup) && !groupedWithPrevious;
  return (
    <View>
      {showUnread ? <ChatUnreadDivider /> : null}
      {showDay ? <ChatDayDivider timestamp={item.createdAt} /> : null}
      <SwipeReplyRow
        disabled={selectionMode || Boolean(item.pending || item.failed || item.activity)}
        onReply={() => { onReply(item); void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined); }}
      >
        <ContentFailureBoundary contentKey={`${item.id}:${item.revision ?? 0}`} domain={item.activity ? "activity" : "message"}>
          <MessageBubble
            streamId={streamId}
            message={item}
            mine={item.sender.id === meId}
            showSender={showSender}
            variant={streamKind === "channel" ? "channel" : "bubble"}
            selected={selected}
            selectionMode={selectionMode}
            selectionProgress={selectionProgress}
            onPress={() => onToggleSelection(item)}
            onLongPress={() => {
              if (!selected) onToggleSelection(item);
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
            }}
            onOpenReactions={(anchorY) => onOpenReactions(item, anchorY)}
            onRetry={() => onRetry(item)}
            onReplyPress={onJump}
            onReact={(emoji) => onReact(item, emoji)}
            onOpenActivity={() => onOpenActivity(item)}
          />
        </ContentFailureBoundary>
      </SwipeReplyRow>
    </View>
  );
}

export const chatMessageListStyles = StyleSheet.create({
  viewport: { flex: 1, overflow: "hidden" },
  list: { flex: 1 },
  content: { paddingVertical: 8 },
  empty: { alignItems: "center", paddingTop: 90, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 20, fontWeight: "800" },
  emptyText: { fontSize: 14, marginTop: 6 },
  retry: { minWidth: 132, height: 44, marginTop: 16, paddingHorizontal: 18, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  retryText: { fontSize: 15, fontWeight: "800" },
  jumpToBottom: { position: "absolute", right: 12, bottom: 12, width: 44, height: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center", elevation: 5 },
});
