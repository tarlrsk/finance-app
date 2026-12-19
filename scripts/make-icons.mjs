// Generates the PWA icons in public/. Run: node scripts/make-icons.mjs
import { writeFile } from "node:fs/promises";
import { ImageResponse } from "next/dist/compiled/@vercel/og/index.node.js";
import React from "react";

const h = React.createElement;
const GREEN = "#2f6f4f";

// A simple rising bar chart, drawn with boxes so it needs no font.
function icon(size, { maskable = false, rounded = true } = {}) {
  const pad = maskable ? size * 0.22 : size * 0.18;
  const inner = size - pad * 2;
  const barW = inner / 5;
  const bars = [0.42, 0.68, 1].map((f, i) =>
    h("div", {
      key: i,
      style: { width: barW, height: inner * f, background: "#fff", borderRadius: barW * 0.25 },
    }),
  );
  return new ImageResponse(
    h(
      "div",
      {
        style: {
          width: size,
          height: size,
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "center",
          gap: barW * 0.5,
          padding: pad,
          background: GREEN,
          borderRadius: rounded && !maskable ? size * 0.22 : 0,
        },
      },
      bars,
    ),
    { width: size, height: size },
  );
}

const out = [
  ["public/icon-192.png", icon(192)],
  ["public/icon-512.png", icon(512)],
  ["public/icon-maskable-512.png", icon(512, { maskable: true })],
  ["public/apple-touch-icon.png", icon(180, { rounded: false })],
  ["src/app/icon.png", icon(64)],
];
for (const [file, res] of out) {
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
  console.log("wrote", file);
}
