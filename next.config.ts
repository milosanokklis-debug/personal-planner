import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingIncludes: { "/**": ["./src/lib/db/migrations/**/*.sql", "./src/lib/agent/instructions/*.md"] },
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;
