import { PGlite } from "/home/user/egg-net/node_modules/@electric-sql/pglite/dist/index.js";
import { PGLiteSocketServer } from "/home/user/egg-net/node_modules/@electric-sql/pglite-socket/dist/index.js";
const db = new PGlite();
const server = new PGLiteSocketServer({ db, port: 5433, host: "127.0.0.1" });
await server.start();
console.log("empty db on 5433");
process.on("SIGTERM", async () => { await server.stop(); await db.close(); process.exit(0); });
