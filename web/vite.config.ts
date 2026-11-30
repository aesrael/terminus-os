import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

const server = process.env.TERMINUS_URL || "http://127.0.0.1:9009";

export default defineConfig({
  base: "/",
  plugins: [preact()],
  // The build's time, sent to the server as this client's version.
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16).replace(/\D/g, "")) },
  server: { proxy: { "/api": server, "/terminus": server, "/terminus-login": server, "/terminus-logout": server } },
});
