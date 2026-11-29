import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

const server = process.env.TERMINUS_URL || "http://127.0.0.1:9009";

export default defineConfig({
  base: "/",
  plugins: [preact()],
  server: { proxy: { "/api": server, "/terminus": server, "/terminus-login": server, "/terminus-logout": server } },
});
