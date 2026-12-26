import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: true,
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@nofakealert/sdk", "@nofakealert/prover", "@nofakealert/bank-templates", "@nofakealert/checkout", "@nofakealert/template-kit"],
  // Cross-origin isolation lets bb.js use threads (SharedArrayBuffer) on pages that prove.
  async headers() {
    const isolated = [
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
    ];
    return [
      { source: "/testbank", headers: isolated },
      { source: "/verify", headers: isolated },
      { source: "/platforms", headers: isolated },
      { source: "/merchant", headers: isolated },
      { source: "/deal/:id", headers: isolated },
      // Workers started from an isolated page must themselves be served with COEP.
      { source: "/_next/static/:path*", headers: [...isolated, { key: "Cross-Origin-Resource-Policy", value: "same-origin" }] },
    ];
  },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
