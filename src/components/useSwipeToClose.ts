"use client";

import { useEffect, useRef } from "react";

/**
 * Pull a bottom sheet down to close it, like the phone's own sheets. It starts only when the sheet is
 * scrolled to the top (otherwise the finger scrolls it), follows the finger, and closes past ~90px or on a
 * quick flick; otherwise it springs back.
 */
export function useSwipeToClose(
  sheet: React.RefObject<HTMLDivElement | null>,
  backdrop: React.RefObject<HTMLButtonElement | null>,
  onClose: () => void,
) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    let startY = 0;
    let startT = 0;
    let dy = 0;
    let pulling = false;
    let tracking = false;
    let inner: HTMLElement | null = null;
    const move = (y: number) => {
      el.style.transform = y ? `translateY(${y}px)` : "";
      if (backdrop.current)
        backdrop.current.style.opacity = String(
          Math.max(0, 1 - y / el.offsetHeight),
        );
    };
    const settle = (to: number, done?: () => void) => {
      el.style.transition = "transform 200ms ease-out";
      if (backdrop.current)
        backdrop.current.style.transition = "opacity 200ms ease-out";
      move(to);
      window.setTimeout(() => {
        el.style.transition = "";
        if (backdrop.current) backdrop.current.style.transition = "";
        done?.();
      }, 200);
    };
    const onStart = (e: TouchEvent) => {
      // Inside a list that scrolls by itself (data-scroll), pull-to-close starts only once that list is at its top too.
      inner =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>("[data-scroll]")
          : null;
      tracking =
        el.scrollTop <= 0 &&
        (inner?.scrollTop ?? 0) <= 0 &&
        e.touches.length === 1;
      pulling = false;
      dy = 0;
      startY = e.touches[0].clientY;
      startT = e.timeStamp;
    };
    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      dy = e.touches[0].clientY - startY;
      if (!pulling) {
        if (dy <= 0 || el.scrollTop > 0 || (inner?.scrollTop ?? 0) > 0) {
          tracking = false; // scrolling the sheet up: leave it to the browser
          return;
        }
        pulling = true;
      }
      e.preventDefault(); // the sheet follows the finger instead of the page bouncing
      move(Math.max(0, dy));
    };
    const onEnd = (e: TouchEvent) => {
      if (!pulling) return;
      pulling = tracking = false;
      const speed = dy / Math.max(1, e.timeStamp - startT); // px per ms
      if (dy > 90 || (dy > 30 && speed > 0.5))
        settle(el.offsetHeight, () => close.current());
      else settle(0);
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [sheet, backdrop]);
}
