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
      "@lucky-mastodon/mastodon": "../../packages/mastodon/src/index.ts",
      "./instance-failure.js":
        "../../packages/mastodon/src/instance-failure.ts",
      "./mastodon-identity.js":
        "../../packages/mastodon/src/mastodon-identity.ts",
      "./public-giveaway-core.js":
        "../../packages/mastodon/src/public-giveaway-core.ts",
      "./remote-instance-client.js":
        "../../packages/mastodon/src/remote-instance-client.ts",
      "./remote-origin-policy.js":
        "../../packages/mastodon/src/remote-origin-policy.ts",
      "./request-policy.js": "../../packages/mastodon/src/request-policy.ts",
      "./system-test-remote-transport.js":
        "../../packages/mastodon/src/system-test-remote-transport.ts",
      "./job-queue.js": "../../packages/db/src/job-queue.ts",
      "./migrate.js": "../../packages/db/src/migrate.ts",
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
