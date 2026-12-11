import { useEffect, useState } from "react";
import type { Message, UserSummary } from "@snezhok/contracts";
import { isUserVisibleStreamKind } from "../config/productCapabilities.js";
import { api } from "../lib/api.js";

type Results = { people: UserSummary[]; messages: Message[]; failed: boolean };
const empty: Results = { people: [], messages: [], failed: false };

export function useDirectorySearch(query: string, enabled: boolean, includeMessages = false) {
  const term = query.trim().slice(0, 128);
  const [result, setResult] = useState<{ term: string; data: Results } | null>(null);
  const [attempt, retry] = useState(0);
  const active = enabled && term.replace(/^@/, "").length >= 2;
  useEffect(() => {
    setResult(null);
    if (!active) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const [people, messages] = await Promise.allSettled([
        api.searchUsers(term, controller.signal),
        includeMessages ? api.search(term, { scope: "messages", signal: controller.signal }) : null,
      ]);
      if (controller.signal.aborted) return;
      setResult({ term, data: {
        people: people.status === "fulfilled" ? people.value.users : [],
        messages: messages.status === "fulfilled" ? messages.value?.messages.filter((message) => isUserVisibleStreamKind(message.streamKind)) ?? [] : [],
        failed: people.status === "rejected" || messages.status === "rejected",
      } });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [active, attempt, includeMessages, term]);

  const data = active && result?.term === term ? result.data : null;
  return { ...(data ?? empty), loading: active && !data, retry: () => retry((value) => value + 1) };
}

export function personMatches(user: UserSummary, query: string) {
  const term = query.trim().toLowerCase().replace(/^@/, "");
  return user.displayName.toLowerCase().includes(term) || user.username.toLowerCase().includes(term);
}
