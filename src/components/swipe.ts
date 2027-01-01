// How fast a finger is moving when it lets go, so what it was dragging carries on at that speed.

const RECENT_MS = 80; // only the end of the swipe counts, not a slow start

/** Feed it every finger move; `speed` is in px per ms, positive = down. */
export function speedMeter() {
  let moves: { y: number; at: number }[] = [];
  return {
    start: (y: number, at: number) => void (moves = [{ y, at }]),
    move(y: number, at: number) {
      moves.push({ y, at });
      while (moves.length > 2 && at - moves[0].at > RECENT_MS) moves.shift();
    },
    speed(at: number) {
      const first = moves[0];
      const last = moves[moves.length - 1];
      if (!first || at - last.at > RECENT_MS) return 0; // held still before letting go
      return (last.y - first.y) / Math.max(1, last.at - first.at);
    },
  };
}

/** Lets go of something pulled down by `dy`: does it close? Far enough or a flick, but not when pushed back up. */
export const closes = (dy: number, speed: number, far: number) =>
  speed > -0.3 && (dy > far || (dy > 30 && speed > 0.5));

/** How long the rest of the way takes at that speed: a fast swipe closes fast, a slow one still feels quick. */
export const restMs = (distance: number, speed: number) =>
  Math.round(Math.min(240, Math.max(130, distance / Math.max(0.01, speed))));
