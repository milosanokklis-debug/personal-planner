import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingIncludes: { "/**": ["./src/lib/db/migrations/**/*.sql", "./src/lib/agent/instructions/*.md"] },
  serverExternalPackages: ["better-sqlite3"],
  // The dev-only route badge sits bottom-left, over Work Mode's rail foot (the lane switch); compile and runtime errors still show.
  devIndicators: false,
};

export default nextConfig;
