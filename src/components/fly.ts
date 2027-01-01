// A photo grows out of its small picture in the chat when opened, and goes back into it when closed, like the
// phone's own photos. Only transform, clip and opacity move, so it stays smooth.

export const OPEN_MS = 240;
export const CLOSE_MS = 200;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

export type Box = { left: number; top: number; width: number; height: number };

export const tileOf = (id: string | undefined) =>
  id ? document.querySelector<HTMLElement>(`[data-file="${id}"]`) : null;

/**
 * How the full-screen stage (its photo centred and fitted) must be moved and cut to look exactly like the
 * tile, where the photo fills the box: centred, or from the top (`fromTop`).
 */
export function stageAsTile(
  stage: { width: number; height: number },
  photo: { width: number; height: number },
  tile: Box,
  fromTop: boolean,
  radius: number,
): { transform: string; clipPath: string } {
  const fit = Math.min(stage.width / photo.width, stage.height / photo.height);
  const w = photo.width * fit;
  const h = photo.height * fit;
  const s = Math.max(tile.width / w, tile.height / h);
  const x = tile.left + tile.width / 2 - stage.width / 2;
  const y =
    tile.top + (fromTop ? (s * h) / 2 : tile.height / 2) - stage.height / 2;
  // The part of the stage that shows, in the stage's own (unscaled) pixels.
  const seenW = tile.width / s;
  const seenH = tile.height / s;
  const side = (stage.width - seenW) / 2;
  const top = fromTop ? (stage.height - h) / 2 : (stage.height - seenH) / 2;
  const px = (n: number) => `${Math.round(n * 100) / 100}px`;
  return {
    transform: `translate(${px(x)}, ${px(y)}) scale(${Math.round(s * 1e4) / 1e4})`,
    clipPath: `inset(${px(top)} ${px(side)} ${px(stage.height - top - seenH)} ${px(side)} round ${px(radius / s)})`,
  };
}

function asTile(stage: HTMLElement, tile: HTMLElement | null) {
  const img = tile?.querySelector("img");
  if (!tile || !img?.naturalWidth || tile.dataset.fly === undefined)
    return null;
  const r = tile.getBoundingClientRect();
  if (r.bottom < 0 || r.top > stage.clientHeight) return null; // scrolled away
  return stageAsTile(
    { width: stage.clientWidth, height: stage.clientHeight },
    { width: img.naturalWidth, height: img.naturalHeight },
    r,
    tile.dataset.fly === "top",
    tile.dataset.fly === "top" ? 0 : 16,
  );
}

const calm = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Never lets a flying photo be seen twice: its small picture is hidden meanwhile. */
function hideWhile(tile: HTMLElement | null, flying: Animation) {
  if (!tile) return;
  tile.style.visibility = "hidden";
  const back = () => (tile.style.visibility = "");
  flying.finished.then(back, back);
}

export function flyIn(
  stage: HTMLElement,
  shade: HTMLElement,
  tile: HTMLElement | null,
) {
  const o = { duration: OPEN_MS, easing: EASE };
  shade.animate([{ opacity: 0 }, { opacity: 1 }], o);
  const from = calm() ? null : asTile(stage, tile);
  if (from)
    hideWhile(
      tile,
      stage.animate(
        [from, { transform: "none", clipPath: "inset(0px round 0px)" }],
        o,
      ),
    );
  else
    stage.animate(
      [
        calm() ? { opacity: 0 } : { opacity: 0, transform: "scale(0.94)" },
        { opacity: 1, transform: "none" },
      ],
      o,
    );
}

/** From where it is now (also halfway opening, or pulled down by a finger). Resolves when it is gone. */
export async function flyOut(
  stage: HTMLElement,
  shade: HTMLElement,
  tile: HTMLElement | null, // null: nowhere to go back to (zoomed in)
  ms = CLOSE_MS,
) {
  const now = getComputedStyle(stage);
  const from = {
    transform: now.transform,
    clipPath: now.clipPath === "none" ? "inset(0px round 0px)" : now.clipPath,
    opacity: now.opacity,
  };
  const dark = getComputedStyle(shade).opacity;
  const pulled = !!stage.style.transform;
  const o = {
    duration: ms,
    easing: EASE,
    fill: "forwards" as const,
  };
  for (const a of [...stage.getAnimations(), ...shade.getAnimations()])
    a.cancel();
  const to = calm() ? null : asTile(stage, tile);
  const away = calm()
    ? { ...from, opacity: 0 }
    : pulled
      ? { ...from, transform: `translate(0px, ${stage.clientHeight}px)` }
      : { ...from, transform: "scale(0.94)", opacity: 0 };
  shade.animate([{ opacity: dark }, { opacity: 0 }], o);
  const flying = stage.animate([from, to ? { ...to, opacity: 1 } : away], o);
  if (to) hideWhile(tile, flying);
  await flying.finished.catch(() => {});
}
