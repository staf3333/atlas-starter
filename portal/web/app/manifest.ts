import type { MetadataRoute } from "next";
import { THEME_CANVAS } from "../lib/theme";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Atlas", short_name: "Atlas", description: "Private home base",
    start_url: "/finance", scope: "/", display: "standalone",
    background_color: THEME_CANVAS.dark, theme_color: THEME_CANVAS.dark,
    icons: [{ src: "/icon", sizes: "512x512", type: "image/png" }, { src: "/apple-icon", sizes: "180x180", type: "image/png" }]
  };
}
