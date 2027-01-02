// Generates the app icons in public/ and src/app/. Run: npm run icons
import sharp from "sharp"; // comes with Next.js

// The name as one picture, on a 512 x 512 square: a chicken (Kai, ไก่) coming up like the sun (East)
// with a shiny bald head (Ta, ต๊ะ). Everything that matters is inside the circle Android may cut out.
const HEAD =
  "M256 122c84 0 142 64 142 148s-58 142-142 142-142-58-142-142 58-148 142-148z";

function sunRays(cx, cy, count) {
  const step = (2 * Math.PI) / count;
  const at = (angle) =>
    `${(cx + 800 * Math.cos(angle)).toFixed(1)} ${(cy + 800 * Math.sin(angle)).toFixed(1)}`;
  return Array.from({ length: count }, (_, i) => {
    const start = (i - 0.25) * step - Math.PI / 2;
    return `M${cx} ${cy}L${at(start)}L${at(start + step / 2)}Z`;
  }).join("");
}

function icon(size, { rounded = true } = {}) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffd65c"/><stop offset="1" stop-color="#f78f2a"/>
    </linearGradient>
    <clipPath id="corners"><rect width="512" height="512" rx="${rounded ? 113 : 0}"/></clipPath>
    <clipPath id="head"><path d="${HEAD}"/></clipPath>
  </defs>
  <g clip-path="url(#corners)">
    <rect width="512" height="512" fill="url(#sky)"/>
    <path d="${sunRays(256, 385, 16)}" fill="#ffe9a0" opacity="0.6"/>
    <g transform="translate(256 262) scale(1.2) translate(-256 -258)">
      <path d="${HEAD}" fill="#fff"/>
      <path clip-path="url(#head)" d="M90 100H422V236Q340 200 256 222Q172 200 90 236Z" fill="#ffcfa6"/>
      <path d="M176 186q18-26 46-34" fill="none" stroke="#fff" stroke-width="15" stroke-linecap="round"/>
      <circle cx="200" cy="262" r="17" fill="#1c1c1e"/>
      <circle cx="312" cy="262" r="17" fill="#1c1c1e"/>
      <path d="M256 274l34 24-34 30-34-30z" fill="#f47230" stroke="#f47230" stroke-width="10" stroke-linejoin="round"/>
      <circle cx="162" cy="306" r="19" fill="#ffc9b8"/>
      <circle cx="350" cy="306" r="19" fill="#ffc9b8"/>
    </g>
    <path d="M0 402Q256 350 512 402V512H0Z" fill="#2f6f4f"/>
  </g>
</svg>`;
  return sharp(Buffer.from(svg)).png();
}

const out = [
  ["public/icon-192.png", icon(192)],
  ["public/icon-512.png", icon(512)],
  // Android and the iPhone cut the corners themselves.
  ["public/icon-maskable-512.png", icon(512, { rounded: false })],
  ["public/apple-touch-icon.png", icon(180, { rounded: false })],
  ["src/app/icon.png", icon(64)],
];
for (const [file, image] of out) {
  await image.toFile(file);
  console.log("wrote", file);
}
