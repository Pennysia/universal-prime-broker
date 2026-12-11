import type { MetadataRoute } from "next";

/** Web App Manifest for Pennysia Universal Prime Broker. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Pennysia · Universal Prime Broker",
    short_name: "Pennysia",
    description:
      "Best-price Solana swaps across 15 live liquidity sources and an honest fill-quality audit for every trade.",
    start_url: "/",
    display: "standalone",
    background_color: "#0c0c0d",
    theme_color: "#18182b",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
