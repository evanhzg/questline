import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@questline/db", "@questline/ai"],
  serverExternalPackages: ["pg"],
  turbopack: { root: path.join(import.meta.dirname, "../..") },
};

export default config;
