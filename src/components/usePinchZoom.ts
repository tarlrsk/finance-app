import { useEffect, useRef, useState } from "react";

const MAX_ZOOM = 4;
const TAP_ZOOM = 2.5;
const SECOND_TAP_MS = 260; // also how long a single tap waits before it counts

/**
 * Zoom for the file viewer: pinch, double-tap, or a trackpad pinch. The point under the fingers
 * stays under them. `onTap`: one tap, once it is clear that no second one follows. `scroller` scrolls; `content` is inside it, its width follows --zoom.
 */
export function usePinchZoom(onTap?: () => void) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const zoom = useRef(1);
  const [zoomed, setZoomed] = useState(false);

  /** Zooms so that what is at (fromX, fromY) on the screen now ends up at (toX, toY). */
  function zoomTo(
    next: number,
    fromX: number,
    fromY: number,
    toX = fromX,
    toY = fromY,
  ) {
    const box = scroller.current;
    const el = content.current;
    if (!box || !el) return;
    const to = next < 1.05 ? 1 : Math.min(MAX_ZOOM, next); // almost back to normal: all the way
    const ratio = to / zoom.current;
    const before = el.getBoundingClientRect();
    zoom.current = to;
    el.style.setProperty("--zoom", String(to));
    const after = el.getBoundingClientRect();
    box.scrollLeft += after.left + (fromX - before.left) * ratio - toX;
    box.scrollTop += after.top + (fromY - before.top) * ratio - toY;
    setZoomed(to > 1);
  }

  /** In or out, gliding there: the real size is set at once and the old one shown shrinking or growing to it. */
  const toggleAt = (x: number, y: number) => {
    const el = content.current;
    const before = el?.getBoundingClientRect();
    zoomTo(zoom.current > 1 ? 1 : TAP_ZOOM, x, y);
    if (!el || !before) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const after = el.getBoundingClientRect();
    const origin = { transformOrigin: "0 0" };
    el.animate(
      [
        {
          ...origin,
          transform: `translate(${before.left - after.left}px, ${before.top - after.top}px) scale(${before.width / after.width})`,
        },
        { ...origin, transform: "none" },
      ],
      { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
  };

  const latest = useRef({ zoomTo, toggleAt, onTap });
  useEffect(() => {
    latest.current = { zoomTo, toggleAt, onTap };
  });
  const reset = useRef(() => {
    if (zoom.current > 1) latest.current.zoomTo(1, 0, 0);
  });

  useEffect(() => {
    const box = scroller.current;
    const el = content.current;
    if (!box || !el) return;
    // While two fingers move, the picture is only transformed (smooth); the real size is set when they lift.
    let pinch: {
      distance: number;
      x: number; // where the fingers started, and are now
      y: number;
      nowX: number;
      nowY: number;
      ratio: number;
      left: number;
      top: number;
    } | null = null;
    let tapStart: { x: number; y: number; at: number } | null = null;
    let lastTap: { x: number; y: number; at: number } | null = null;
    let single: ReturnType<typeof setTimeout> | undefined; // a tap waiting for a second one

    const read = (t: TouchList) => ({
      distance: Math.hypot(
        t[0].clientX - t[1].clientX,
        t[0].clientY - t[1].clientY,
      ),
      x: (t[0].clientX + t[1].clientX) / 2,
      y: (t[0].clientY + t[1].clientY) / 2,
    });

    const onStart = (e: TouchEvent) => {
      clearTimeout(single);
      if (e.touches.length === 1) {
        const { clientX: x, clientY: y } = e.touches[0];
        tapStart = { x, y, at: e.timeStamp };
        return;
      }
      tapStart = lastTap = null;
      el.getAnimations().forEach((a) => a.finish()); // measure the real place
      if (e.touches.length !== 2 || pinch) return;
      e.preventDefault();
      const f = read(e.touches);
      const { left, top } = el.getBoundingClientRect();
      pinch = { ...f, nowX: f.x, nowY: f.y, ratio: 1, left, top };
      box.style.overflow = "hidden"; // a scroll already going stops here
      el.style.transformOrigin = "0 0";
    };
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length < 2) return;
      if (e.cancelable) e.preventDefault();
      const f = read(e.touches);
      const next = Math.min(
        MAX_ZOOM,
        Math.max(1, (zoom.current * f.distance) / Math.max(1, pinch.distance)),
      );
      pinch.ratio = next / zoom.current;
      pinch.nowX = f.x;
      pinch.nowY = f.y;
      const dx = f.x - pinch.left - (pinch.x - pinch.left) * pinch.ratio;
      const dy = f.y - pinch.top - (pinch.y - pinch.top) * pinch.ratio;
      el.style.transform = `translate(${dx}px, ${dy}px) scale(${pinch.ratio})`;
    };
    const onEnd = (e: TouchEvent) => {
      if (pinch) {
        if (e.touches.length >= 2) return;
        const p = pinch;
        pinch = null;
        el.style.transform = "";
        box.style.overflow = "";
        latest.current.zoomTo(zoom.current * p.ratio, p.x, p.y, p.nowX, p.nowY);
        return;
      }
      const start = tapStart;
      tapStart = null;
      if (e.type === "touchcancel" || !start) return;
      const { clientX: x, clientY: y } = e.changedTouches[0];
      const near = (p: { x: number; y: number }, by: number) =>
        Math.hypot(p.x - x, p.y - y) < by;
      if (e.timeStamp - start.at > 300 || !near(start, 10)) {
        lastTap = null;
        return;
      }
      if (
        lastTap &&
        e.timeStamp - lastTap.at < SECOND_TAP_MS &&
        near(lastTap, 40)
      ) {
        lastTap = null;
        e.preventDefault(); // or a dblclick follows and undoes it
        latest.current.toggleAt(x, y);
      } else {
        lastTap = { x, y, at: e.timeStamp };
        const inForm =
          e.target instanceof Element && e.target.closest("form, button");
        if (!inForm)
          single = setTimeout(() => latest.current.onTap?.(), SECOND_TAP_MS);
      }
    };
    // A computer: double-click, or a trackpad pinch (browsers send it as ctrl + wheel).
    const onDoubleClick = (e: MouseEvent) =>
      latest.current.toggleAt(e.clientX, e.clientY);
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const next = Math.max(1, zoom.current * Math.exp(-e.deltaY / 100));
      latest.current.zoomTo(next, e.clientX, e.clientY);
    };
    // iPhone Safari's own pinch would zoom the whole app.
    const onGesture = (e: Event) => e.preventDefault();

    const active = { passive: false };
    box.addEventListener("touchstart", onStart, active);
    box.addEventListener("touchmove", onMove, active);
    box.addEventListener("touchend", onEnd, active);
    box.addEventListener("touchcancel", onEnd);
    el.addEventListener("dblclick", onDoubleClick);
    box.addEventListener("wheel", onWheel, active);
    box.addEventListener("gesturestart", onGesture, active);
    return () => {
      clearTimeout(single);
      box.removeEventListener("touchstart", onStart);
      box.removeEventListener("touchmove", onMove);
      box.removeEventListener("touchend", onEnd);
      box.removeEventListener("touchcancel", onEnd);
      el.removeEventListener("dblclick", onDoubleClick);
      box.removeEventListener("wheel", onWheel);
      box.removeEventListener("gesturestart", onGesture);
    };
  }, []);

  return { scroller, content, zoomed, reset };
}
