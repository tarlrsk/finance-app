import { expect, it } from "vitest";
import { stageAsTile } from "@/components/fly";

// A photo opens from, and closes into, exactly its small picture in the chat.
const stage = { width: 400, height: 800 };
const numbers = (s: string) => [...s.matchAll(/-?[\d.]+/g)].map(Number);

/** The part of the stage that shows, where it ends up on the screen. */
function seen(a: { transform: string; clipPath: string }) {
  const [x, y, s] = numbers(a.transform);
  const [top, right, bottom, left] = numbers(a.clipPath);
  const at = (p: number, size: number, move: number) =>
    size / 2 + move + s * (p - size / 2);
  const box = {
    left: at(left, stage.width, x),
    top: at(top, stage.height, y),
  };
  return {
    ...box,
    width: at(stage.width - right, stage.width, x) - box.left,
    height: at(stage.height - bottom, stage.height, y) - box.top,
  };
}

it.each([
  ["a tall slip, alone", { width: 600, height: 1200 }, false],
  ["a wide photo in a grid", { width: 1200, height: 800 }, true],
  ["a tall slip in a grid", { width: 600, height: 1300 }, true],
])("%s covers its tile", (_, photo, fromTop) => {
  const tile = { left: 250, top: 300, width: 90, height: 120 };
  const box = seen(stageAsTile(stage, photo, tile, fromTop, 16));
  for (const k of ["left", "top", "width", "height"] as const)
    expect(box[k]).toBeCloseTo(tile[k], 0);
});
