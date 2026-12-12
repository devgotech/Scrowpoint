import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // The footer's copyright year, fixed at build time so pages can be prerendered (components/footers/CopyrightYear.tsx).
  env: { NEXT_PUBLIC_BUILD_YEAR: String(new Date().getFullYear()) },
  partialPrefetching: true,
  // Dev server only: let Cloudflare quick tunnels load dev assets, so phones
  // can open the app (e.g. the KYC "Use your phone" QR link) during testing.
  allowedDevOrigins: ["*.trycloudflare.com"],
  experimental: {
    agentUpgrade: "security",
  },
  // Old staff addresses (before R18 moved every staff page under /admin).
  // Redirects run before proxy.ts, so a signed-out visit lands on /admin/...
  // and the proxy then sends it to /login?redirect=/admin/... . Query strings
  // are passed through.
  async redirects() {
    return [
      { source: "/dashboard", destination: "/admin", permanent: true },
      { source: "/admin/dashboard", destination: "/admin", permanent: true },
      { source: "/disputes", destination: "/admin/disputes", permanent: true },
      { source: "/disputes/:case_id", destination: "/admin/disputes/:case_id", permanent: true },
    ];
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
