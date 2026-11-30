import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Dev server only: let Cloudflare quick tunnels load dev assets, so phones
  // can open the app (e.g. the KYC "Use your phone" QR link) during testing.
  allowedDevOrigins: ["*.trycloudflare.com"],
  experimental: {
    agentUpgrade: "security",
  },
  async rewrites() {
    const backendUrl = (
      process.env.CORE_BACKEND_URL || "http://localhost:8080"
    ).replace(/\/+$/, "");

    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
    ];
  },
  turbopack: {
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
