import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { Message } from "@snezhok/contracts";
import { useT } from "../lib/i18n.js";
import { useAppState } from "../state/store.js";
import { useApp } from "../state/AppContext.js";
import { useVisibleRead } from "../state/useVisibleRead.js";

type ScrollIntent =
  | { type: "idle" }
  | { type: "jump-loading"; messageId: string }
  | { type: "jump-scrolling"; messageId: string }
  | { type: "latest" };

const BOTTOM_THRESHOLD = 24;

function bottomGap(element: HTMLDivElement): number {
  return element.scrollHeight - element.clientHeight - element.scrollTop;
}

function isJumping(intent: ScrollIntent): boolean {
  return intent.type === "jump-loading" || intent.type === "jump-scrolling";
}

export function useMessageScroll({
  covered,
  jump,
  messages,
  hasOlderMessages,
  loadingMessages,
  loadOlder,
  findMessage,
  retryHistory,
  hasHistoryGaps,
}: {
  covered: boolean;
  jump: { id: string } | null;
  messages: Message[];
  hasOlderMessages: boolean;
  loadingMessages: boolean;
  loadOlder: () => Promise<void>;
  findMessage: (id: string, active: () => boolean) => Promise<number>;
  retryHistory: () => Promise<void>;
  hasHistoryGaps: boolean;
}) {
  const t = useT();
  const { announce, me } = useApp("announce", "me");
  const reduceMotion = useAppState((state) => Boolean(state.bootstrap?.settings.reducedMotion));
  const cursor = useAppState((state) => state.selection && state.cursors[`${state.selection.kind}:${state.selection.id}`]);
  const listRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const pinnedToBottomRef = useRef(true);
  const lastLatestKeyRef = useRef<string | null>(null);
  const requestedCursor = useRef<string | null>(null);
  const intentRef = useRef<ScrollIntent>({ type: "idle" });
  const jumpGeneration = useRef(0);
  const settleTimer = useRef<number | null>(null);
  const highlightTimer = useRef<number | null>(null);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const [intentKind, setIntentKind] = useState<ScrollIntent["type"]>("idle");
  const [settledJump, setSettledJump] = useState<{ id: string } | null>(null);
  const [pendingScrollTarget, setPendingScrollTarget] = useState<{ id: string; token: { id: string }; gen: number } | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const getItemKey = useCallback((index: number) => messages[index]!.clientId ?? messages[index]!.id, [messages]);
  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => listRef.current,
    getItemKey,
    estimateSize: (index) => messages[index]?.attachments.length ? 220 : 75,
    paddingStart: hasOlderMessages ? 52 : 0,
    overscan: 6,
    anchorTo: "end",
    followOnAppend: false,
    scrollEndThreshold: BOTTOM_THRESHOLD,
  });
  const totalSize = virtualizer.getTotalSize();
  const latestMessage = messages.at(-1);
  const latestKey = latestMessage ? (latestMessage.clientId ?? latestMessage.id) : null;

  const setIntent = useCallback((next: ScrollIntent) => {
    intentRef.current = next;
    setIntentKind(next.type);
  }, []);

  const clearSettleTimer = useCallback(() => {
    if (settleTimer.current !== null) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
  }, []);

  const finishNavigation = useCallback((element: HTMLDivElement | null, completedJump?: { id: string } | null) => {
    clearSettleTimer();
    const current = intentRef.current;
    if (completedJump !== undefined) setSettledJump(completedJump);
    if (current.type === "idle") return;
    if (current.type === "latest" && element && bottomGap(element) > BOTTOM_THRESHOLD) {
      virtualizer.scrollToEnd({ behavior: "auto" });
    }
    const away = element ? bottomGap(element) > BOTTOM_THRESHOLD : false;
    pinnedToBottomRef.current = !away;
    setAwayFromBottom(away);
    setIntent({ type: "idle" });
  }, [clearSettleTimer, setIntent, virtualizer]);

  const scheduleSettle = useCallback((delayMs: number, completedJump?: { id: string } | null) => {
    clearSettleTimer();
    settleTimer.current = window.setTimeout(() => {
      settleTimer.current = null;
      finishNavigation(listRef.current, completedJump);
    }, delayMs);
  }, [clearSettleTimer, finishNavigation]);

  const cancelManualInterruption = useCallback(() => {
    virtualizer.cancelScroll();
    if (intentRef.current.type === "idle") return;
    jumpGeneration.current += 1;
    clearSettleTimer();
    setPendingScrollTarget(null);
    setSettledJump(jump);
    setIntent({ type: "idle" });
    const element = listRef.current;
    if (element) {
      const away = bottomGap(element) > BOTTOM_THRESHOLD;
      pinnedToBottomRef.current = !away;
      setAwayFromBottom(away);
    }
  }, [clearSettleTimer, jump, setIntent, virtualizer]);

  const jumpPending = Boolean(jump && settledJump !== jump);
  useVisibleRead(messages, !covered && !awayFromBottom && intentKind === "idle" && !pendingScrollTarget && !jumpPending);

  useEffect(() => () => {
    clearSettleTimer();
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
  }, [clearSettleTimer]);

  // Initial scroll to bottom and append-following when idle.
  useLayoutEffect(() => {
    if (messages.length === 0) return;
    if (!started.current) {
      started.current = true;
      lastLatestKeyRef.current = latestKey;
      if (jump || isJumping(intentRef.current)) return;
      pinnedToBottomRef.current = true;
      virtualizer.scrollToEnd();
      return;
    }
    if (latestKey && latestKey !== lastLatestKeyRef.current) {
      lastLatestKeyRef.current = latestKey;
      if (isJumping(intentRef.current)) return;
      const isMine = Boolean(me && latestMessage?.sender.id === me.id);
      if (isMine || pinnedToBottomRef.current) {
        pinnedToBottomRef.current = true;
        setAwayFromBottom(false);
        virtualizer.scrollToEnd();
      }
    }
  }, [jump, latestKey, latestMessage?.sender.id, me, messages.length, virtualizer]);

  // Phase 1 of message jump: load target into store. Unrelated scroll/scrollend
  // events during lookup must never complete or discard the jump.
  useEffect(() => {
    if (!jump) { setHighlightedId(null); setPendingScrollTarget(null); setSettledJump(null); return; }
    let active = true;
    const gen = ++jumpGeneration.current;
    clearSettleTimer();
    virtualizer.cancelScroll();
    setIntent({ type: "jump-loading", messageId: jump.id });
    pinnedToBottomRef.current = false;
    void findMessage(jump.id, () => active && jumpGeneration.current === gen).then((index) => {
      if (!active || jumpGeneration.current !== gen || intentRef.current.type !== "jump-loading" || intentRef.current.messageId !== jump.id) return;
      if (index < 0) {
        finishNavigation(listRef.current, jump);
        announce(t("Message unavailable."));
        return;
      }
      setPendingScrollTarget({ id: jump.id, token: jump, gen });
    });
    return () => { active = false; };
  }, [announce, clearSettleTimer, findMessage, finishNavigation, jump, setIntent, t, virtualizer]);

  // Phase 2 of message jump: execute scroll once React commits the target into `messages`.
  useLayoutEffect(() => {
    if (!pendingScrollTarget) return;
    if (pendingScrollTarget.gen !== jumpGeneration.current) {
      setPendingScrollTarget(null);
      return;
    }
    const targetIndex = messages.findIndex((row) => row.id === pendingScrollTarget.id);
    if (targetIndex < 0) return;
    const token = pendingScrollTarget.token;
    const instant = reduceMotion || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    const element = listRef.current;
    const beforeTop = element?.scrollTop ?? 0;
    setIntent({ type: "jump-scrolling", messageId: pendingScrollTarget.id });
    virtualizer.scrollToIndex(targetIndex, { align: "center", behavior: instant ? "auto" : "smooth" });
    setPendingScrollTarget(null);
    setHighlightedId(pendingScrollTarget.id);
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => {
      highlightTimer.current = null;
      setHighlightedId(null);
    }, 1600);
    const afterTop = element?.scrollTop ?? 0;
    if (instant || !element || (beforeTop === afterTop && element.scrollHeight <= element.clientHeight)) {
      finishNavigation(element, token);
    } else {
      scheduleSettle(160, token);
    }
  }, [finishNavigation, messages, pendingScrollTarget, reduceMotion, scheduleSettle, setIntent, virtualizer]);

  const syncScroll = useCallback((element: HTMLDivElement, autoLoad: boolean) => {
    const away = bottomGap(element) > BOTTOM_THRESHOLD;
    const current = intentRef.current;
    if (current.type === "idle") {
      pinnedToBottomRef.current = !away;
      setAwayFromBottom(away);
    } else if (current.type === "latest" && !away) {
      finishNavigation(element);
    } else if (current.type === "latest") {
      scheduleSettle(140);
    } else if (current.type === "jump-scrolling") {
      scheduleSettle(140, jump);
    }
    if (element.scrollTop >= 160) requestedCursor.current = null;
    else if (autoLoad && current.type === "idle" && started.current && cursor && requestedCursor.current !== cursor && !loadingMessages) {
      requestedCursor.current = cursor;
      void loadOlder();
    }
  }, [cursor, finishNavigation, jump, loadOlder, loadingMessages, scheduleSettle]);

  useEffect(() => {
    const element = listRef.current;
    if (!element) return;
    const onScrollEnd = () => {
      const current = intentRef.current;
      if (current.type === "jump-scrolling") finishNavigation(element, jump);
      else if (current.type === "latest") finishNavigation(element);
    };
    element.addEventListener("scrollend", onScrollEnd);
    return () => element.removeEventListener("scrollend", onScrollEnd);
  }, [finishNavigation, jump]);

  useLayoutEffect(() => {
    if (isJumping(intentRef.current)) return;
    if (intentRef.current.type === "latest") {
      virtualizer.scrollToEnd({ behavior: "auto" });
      if (listRef.current && bottomGap(listRef.current) <= BOTTOM_THRESHOLD) finishNavigation(listRef.current);
      return;
    }
    if (pinnedToBottomRef.current && started.current) {
      virtualizer.scrollToEnd();
      setAwayFromBottom(false);
    } else if (listRef.current) {
      syncScroll(listRef.current, false);
    }
  }, [finishNavigation, syncScroll, totalSize, virtualizer, virtualizer.scrollRect?.height]);

  const goToLatest = useCallback(() => {
    const list = listRef.current;
    list?.focus({ preventScroll: true });
    jumpGeneration.current += 1;
    setPendingScrollTarget(null);
    if (hasHistoryGaps) void retryHistory();
    const instant = reduceMotion || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    setSettledJump(jump);
    setIntent({ type: "latest" });
    virtualizer.scrollToEnd({ behavior: instant ? "auto" : "smooth" });
    if (instant || !list || bottomGap(list) <= BOTTOM_THRESHOLD) {
      finishNavigation(list);
    } else {
      scheduleSettle(160);
    }
  }, [finishNavigation, hasHistoryGaps, jump, reduceMotion, retryHistory, scheduleSettle, setIntent, virtualizer]);

  const handleImageLoad = useCallback((target: EventTarget) => {
    if (target instanceof HTMLImageElement && (pinnedToBottomRef.current || intentRef.current.type === "latest") && !isJumping(intentRef.current)) {
      virtualizer.scrollToEnd();
      if (intentRef.current.type === "idle") setAwayFromBottom(false);
    }
  }, [virtualizer]);

  const requestOlder = useCallback(() => {
    requestedCursor.current = cursor ?? null;
    void loadOlder();
  }, [cursor, loadOlder]);

  return { listRef, virtualizer, awayFromBottom, highlightedId, syncScroll, cancelManualInterruption, goToLatest, handleImageLoad, requestOlder };
}
