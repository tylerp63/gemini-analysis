import type { NextConfig } from "next";
import { securityHeaders } from "./src/config/security";

const noIndex = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders(process.env) },
      { source: "/s/:path*", headers: noIndex },
      { source: "/api/:path*", headers: [...noIndex, { key: "Cache-Control", value: "no-store" }] },
    ];
  },
};

export default nextConfig;
