import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "JEBI",
    short_name: "JEBI",
    description: "Any GIWA transaction, one shareable card.",
    start_url: "/",
    display: "standalone",
    background_color: "#0B0A08",
    theme_color: "#0B0A08",
    icons: [
      { src: "/logo/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/logo/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
