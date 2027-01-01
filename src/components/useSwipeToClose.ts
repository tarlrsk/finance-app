"use client";

import { useEffect, useRef } from "react";
import { closes, restMs, speedMeter } from "@/components/swipe";

/**
 * Pull a bottom sheet down to close it, like the phone's own sheets. It starts only when the sheet is
 * scrolled to the top (otherwise the finger scrolls it), follows the finger, and closes past ~90px or on a
 * quick flick, at the speed of the finger; otherwise it springs back. Both elements need a layer of
 * their own (will-change), so a drag only slides them and nothing is drawn again.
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
    let height = 1;
    const meter = speedMeter();
    let dy = 0;
    let pulling = false;
    let tracking = false;
    let inner: HTMLElement | null = null;
    const move = (y: number) => {
      el.style.transform = y ? `translateY(${y}px)` : "";
      if (backdrop.current)
        backdrop.current.style.opacity = String(Math.max(0, 1 - y / height));
    };
    const settle = (to: number, ms: number, done?: () => void) => {
      const ease = `${ms}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
      el.style.transition = `transform ${ease}`;
      if (backdrop.current)
        backdrop.current.style.transition = `opacity ${ease}`;
      move(to);
      window.setTimeout(() => {
        el.style.transition = "";
        if (backdrop.current) backdrop.current.style.transition = "";
        done?.();
      }, ms);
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
      height = el.offsetHeight;
      meter.start(startY, e.timeStamp);
    };
    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      dy = e.touches[0].clientY - startY;
      meter.move(e.touches[0].clientY, e.timeStamp);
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
      const speed = meter.speed(e.timeStamp);
      if (closes(dy, speed, 90))
        settle(height, restMs(height - dy, speed), () => close.current());
      else settle(0, 200);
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
