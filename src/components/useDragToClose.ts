"use client";

import { useEffect, useRef } from "react";
import { closes, restMs, speedMeter } from "@/components/swipe";

/**
 * Pull a full-screen picture down to close it: it follows the finger and gets smaller while the dark behind it
 * fades. Not while zoomed in (data-zoomed) or scrolled down: then the finger scrolls.
 */
export function useDragToClose(
  stage: React.RefObject<HTMLElement | null>,
  shade: React.RefObject<HTMLElement | null>,
  onClose: (ms: number) => void, // how long the way out should take, at the speed of the finger
) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let from: { x: number; y: number } | null = null;
    let height = 1;
    const meter = speedMeter();
    let pulling = false;
    let dx = 0;
    let dy = 0;
    const move = (x: number, y: number) => {
      const far = Math.min(1, Math.max(0, y) / height);
      el.style.transform =
        x || y ? `translate(${x}px, ${y}px) scale(${1 - far * 0.4})` : "";
      if (shade.current) shade.current.style.opacity = String(1 - far);
    };
    const onStart = (e: TouchEvent) => {
      if (pulling) {
        pulling = false; // a second finger
        move(0, 0);
      }
      from = null;
      const t = e.target instanceof Element ? e.target : null;
      const box = t?.closest(".snap-center");
      if (e.touches.length !== 1 || t?.closest("form")) return;
      if (!box || box.hasAttribute("data-zoomed") || box.scrollTop > 0) return;
      const { clientX: x, clientY: y } = e.touches[0];
      from = { x, y };
      height = el.clientHeight;
      meter.start(y, e.timeStamp);
    };
    const onMove = (e: TouchEvent) => {
      if (!from) return;
      dx = e.touches[0].clientX - from.x;
      dy = e.touches[0].clientY - from.y;
      meter.move(e.touches[0].clientY, e.timeStamp);
      if (!pulling) {
        if (!dx && !dy) return;
        if (!e.cancelable || dy <= Math.abs(dx)) {
          from = null; // sideways or up: leave it to the browser
          return;
        }
        pulling = true;
      }
      e.preventDefault();
      move(dx, Math.max(0, dy));
    };
    const onEnd = (e: TouchEvent) => {
      const start = from;
      from = null;
      if (!pulling || !start) return;
      pulling = false;
      const speed = meter.speed(e.timeStamp);
      const out = e.type === "touchend" && closes(dy, speed, 110);
      // From here on it is the same way out as ✕ (back into the chat), starting where the finger left it.
      if (out) return close.current(restMs(height - dy, speed));
      const ease = "200ms ease-out";
      el.style.transition = `transform ${ease}`;
      if (shade.current) shade.current.style.transition = `opacity ${ease}`;
      move(0, 0);
      window.setTimeout(() => {
        el.style.transition = "";
        if (shade.current) shade.current.style.transition = "";
      }, 200);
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
  }, [stage, shade]);
}
