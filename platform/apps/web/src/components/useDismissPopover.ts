import { useEffect, type RefObject } from "react";

export function useDismissPopover(anchor: RefObject<HTMLElement | null>, open: boolean, dismiss: () => void) {
  useEffect(() => {
    if (!open) return;
    const pointer = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) dismiss();
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("[aria-modal=true]")) return;
      event.preventDefault();
      const element = anchor.current;
      const focused = element?.contains(document.activeElement);
      const trigger = element?.querySelector<HTMLElement>("button");
      const expanded = element?.querySelector<HTMLElement>('button[aria-expanded="true"]');
      dismiss();
      if (focused) (expanded ?? trigger)?.focus();
    };
    document.addEventListener("pointerdown", pointer);
    document.addEventListener("keydown", keyboard);
    return () => {
      document.removeEventListener("pointerdown", pointer);
      document.removeEventListener("keydown", keyboard);
    };
  }, [anchor, dismiss, open]);
}
