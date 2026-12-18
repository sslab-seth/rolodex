import { StdioServerTransport, serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer, logDebug, type ServerContext } from "./server";

/** Serve over stdin and stdout until the client closes them. Only MCP messages go to stdout. */
export function serve(ctx: ServerContext): Promise<void> {
  return new Promise((resolve) => {
    class Transport extends StdioServerTransport {
      override async close(): Promise<void> {
        await super.close();
        resolve();
      }
    }
    serveStdio(() => createServer(ctx), { transport: new Transport(), onerror: logDebug });
  });
}
