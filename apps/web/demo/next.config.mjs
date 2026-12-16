import { fileURLToPath } from "node:url";

export default {
  outputFileTracingRoot: fileURLToPath(new URL("../../../", import.meta.url)),
  output: "export",
  basePath: "/demo",
  trailingSlash: true,
  images: { unoptimized: true },
  webpack(config) {
    config.resolve.extensionAlias = { ...config.resolve.extensionAlias, ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
};
