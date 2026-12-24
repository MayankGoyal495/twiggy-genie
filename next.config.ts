import type { NextConfig } from "next";

const config: NextConfig = {
  // Both load native or wasm files at runtime, so they must not be bundled.
  serverExternalPackages: ["pg", "@electric-sql/pglite"],
  outputFileTracingRoot: import.meta.dirname,
  turbopack: { root: import.meta.dirname },
  poweredByHeader: false,
};

export default config;
