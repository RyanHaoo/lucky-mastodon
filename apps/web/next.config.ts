import path from "node:path";
import { fileURLToPath } from "node:url";

import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const nextConfig: NextConfig = {
  turbopack: {
    resolveAlias: {
      "@lucky-mastodon/domain":
        "../../packages/domain/src/public-giveaway-core.ts",
      "@lucky-mastodon/mastodon":
        "../../packages/mastodon/src/public-giveaway-core.ts",
      "./public-giveaway-repositories.js":
        "../../packages/db/src/public-giveaway-repositories.ts",
      "./public-giveaway-read-model.js":
        "../../packages/db/src/public-giveaway-read-model.ts",
      "./public-giveaway-security.js":
        "../../packages/db/src/public-giveaway-security.ts",
      "./schema.js": "../../packages/db/src/schema.ts",
    },
  },
  output: "standalone",
  outputFileTracingRoot: repositoryRoot,
  transpilePackages: [
    "@lucky-mastodon/db",
    "@lucky-mastodon/domain",
    "@lucky-mastodon/i18n",
    "@lucky-mastodon/mastodon",
  ],
};

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

export default withNextIntl(nextConfig);
