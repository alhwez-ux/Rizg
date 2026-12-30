import type { NextConfig } from "next";

const backend = (
  process.env.API_PROXY_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  (process.env.VERCEL ? "https://rizg-backend.onrender.com" : "http://127.0.0.1:8000")
).replace(/\/$/, "");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["@prisma/client", "prisma"],
  outputFileTracingIncludes: {
    "/api/radar/stocks": ["./prisma/dev.db"],
    "/api/market/dividends": ["./data/dividends/snapshot.json"],
    "/api/market/history/[symbol]": ["./data/ohlc_cache/**/*.json", "./data/tickchart_daily.json"],
    "/api/v1/opportunities/weekly-gift": ["./data/ohlc_cache/**/*.json", "./data/tickchart_daily.json"],
    "/api/v1/opportunities/expected-ratios": ["./data/ohlc_cache/**/*.json", "./data/tickchart_daily.json"],
  },
  async headers() {
    const noStore = [
      { key: "Cache-Control", value: "private, no-store, no-cache, must-revalidate, max-age=0" },
      { key: "Pragma", value: "no-cache" },
      { key: "CDN-Cache-Control", value: "no-store" },
      { key: "Vercel-CDN-Cache-Control", value: "no-store" },
    ];
    return [
      { source: "/:path*", headers: noStore },
      { source: "/sw.js", headers: noStore },
      { source: "/version.json", headers: noStore },
    ];
  },
  async rewrites() {
    return [
      { source: "/api/v1/:path*", destination: `${backend}/api/v1/:path*` },
      { source: "/health", destination: `${backend}/health` },
    ];
  },
};

export default nextConfig;
