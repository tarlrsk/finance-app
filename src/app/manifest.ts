import type { MetadataRoute } from "next";
import { APP_NAME, APP_SHORT_NAME } from "@/lib/app-name";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_SHORT_NAME,
    description: "Track spending by chatting, in Thai or English.",
    start_url: "/",
    display: "standalone",
    background_color: "#f8f7f3",
    // No theme_color: Chrome on Android paints the bar under an installed app with it, in dark mode too
    // (a white strip). Without it that bar follows the phone; the top bar uses themeColor in layout.tsx.
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
