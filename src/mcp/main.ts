// Entry point of the Claude Desktop extension. Runs on the Node inside Claude Desktop;
// `scripts/build-mcpb.ts` bundles it into one file.
import { openDb } from "../core/node/sqlite";
import { setUp } from "./setup";
import { serve } from "./stdio";

const ctx = await setUp(process.env, openDb);
await serve(ctx);
ctx.db?.close();
process.exit(0);
