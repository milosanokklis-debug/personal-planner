import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingIncludes: { "/**": ["./src/lib/db/migrations/**/*.sql"] },
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;
