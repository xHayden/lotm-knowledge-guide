import node from "@astrojs/node";
import { defineConfig } from "astro/config";

export default defineConfig({
  // Public origin for canonical URLs, social tags, and the sitemap. Unset
  // locally, where the request origin is the right answer anyway.
  site: process.env.SITE_URL || undefined,
  output: "server",
  adapter: node({
    mode: "standalone",
  }),
  server: {
    host: "127.0.0.1",
    port: 4321,
  },
  devToolbar: {
    enabled: false,
  },
  vite: {
    server: {
      strictPort: true,
    },
  },
});
