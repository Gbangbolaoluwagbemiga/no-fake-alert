import type { MetadataRoute } from "next";

/** Installable on Android and desktop; iOS uses apple-touch-icon from the layout. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "No Fake Alert",
    short_name: "No Fake Alert",
    description: "Buy and sell USDC with naira. Released only when the bank's own signed alert is proven on Stellar.",
    start_url: "/market?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0b1512",
    theme_color: "#0b1512",
    categories: ["finance"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Market", url: "/market", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Merchant", url: "/merchant", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
