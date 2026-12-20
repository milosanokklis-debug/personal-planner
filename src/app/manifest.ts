import type { MetadataRoute } from "next";

export const THEME_COLOR = "#0a0d16";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Golem",
    short_name: "Golem",
    start_url: "/ops/voice",
    display: "standalone",
    theme_color: THEME_COLOR,
    background_color: THEME_COLOR,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
