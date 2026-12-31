import { fileURLToPath } from "node:url";

export default {
  outputFileTracingRoot: fileURLToPath(new URL("../../../", import.meta.url)),
  output: "export",
  basePath: "/demo",
  trailingSlash: true,
  images: { unoptimized: true },
  // instrumentation-client.ts imports from ../src, which is not compiled outside app/ without this.
  experimental: { externalDir: true },
  webpack(config) {
    config.resolve.extensionAlias = { ...config.resolve.extensionAlias, ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
};
