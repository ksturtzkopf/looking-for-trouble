import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    staleTimes: { dynamic: 30 },
  },
  outputFileTracingIncludes: {
    "/*": ["./config/video_order_randomisations/*.csv"],
  },
};

export default nextConfig;
