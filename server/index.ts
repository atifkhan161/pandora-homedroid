import { fileURLToPath } from "node:url";
import { handleRequest, resolveServerConfig } from "./app.ts";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const config = resolveServerConfig(process.env);

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch: (req) => handleRequest(req, { publicDir }),
});

console.log(`Pandora listening on http://${config.host}:${server.port}`);
