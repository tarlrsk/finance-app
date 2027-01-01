import { expect, it } from "vitest";
import { closes, restMs, speedMeter } from "@/components/swipe";

const swipe = (points: [number, number][], letGo: number) => {
  const m = speedMeter();
  m.start(...points[0]);
  points.slice(1).forEach((p) => m.move(...p));
  return m.speed(letGo);
};

it("counts the end of the swipe, not its slow start", () => {
  const slowThenFast: [number, number][] = [
    [0, 0],
    [5, 500],
    [5, 600],
    [65, 620],
    [125, 640],
  ];
  expect(swipe(slowThenFast, 645)).toBeGreaterThan(0.9);
  expect(
    swipe(
      [
        [0, 0],
        [100, 50],
      ],
      400,
    ),
  ).toBe(0); // held still, then let go
  expect(
    swipe(
      [
        [100, 0],
        [60, 20],
      ],
      25,
    ),
  ).toBeLessThan(0);
});

it("closes when far enough or flicked, not when pushed back up", () => {
  expect(closes(100, 0, 90)).toBe(true);
  expect(closes(40, 1, 90)).toBe(true);
  expect(closes(40, 0, 90)).toBe(false);
  expect(closes(200, -1, 90)).toBe(false);
});

it("a faster swipe closes faster, always within limits", () => {
  expect(restMs(600, 0)).toBe(240);
  expect(restMs(600, 3)).toBe(200);
  expect(restMs(600, 20)).toBe(130);
});
