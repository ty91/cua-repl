#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createCuaReplServer } from "./server/mcp-server.ts";

async function main(): Promise<void> {
  const serverStartedAtMs = Date.now();
  const { server, session } = createCuaReplServer({ serverStartedAtMs });
  const transport = new StdioServerTransport();

  let closing = false;
  const shutdown = async () => {
    if (closing) {
      return;
    }
    closing = true;
    await session.close();
    await server.close().catch(() => {});
  };

  process.once("SIGINT", () => {
    void shutdown().finally(() => process.exit(0));
  });
  process.once("SIGTERM", () => {
    void shutdown().finally(() => process.exit(0));
  });

  transport.onclose = () => {
    void shutdown();
  };

  await server.connect(transport);
  session.metrics.markServerReady();
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
