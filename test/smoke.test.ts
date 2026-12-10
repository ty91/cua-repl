import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createEmptyCapabilities } from "../src/driver/capabilities.ts";
import type { DriverBridge } from "../src/driver/client.ts";
import { createCuaReplServer } from "../src/server/mcp-server.ts";
import { ReplSession } from "../src/server/session.ts";

function createStubDriver(): DriverBridge {
  const caps = createEmptyCapabilities();
  return {
    sessionLabel: "test-smoke",
    connect: async () => caps,
    getCapabilities: () => caps,
    isConnected: () => false,
    callTool: async () => ({ content: [{ type: "text", text: "stub" }] }),
    close: async () => {},
  };
}

describe("cua-repl scaffolding", () => {
  it("persists let/const bindings and supports top-level await across cells", async () => {
    const session = new ReplSession({ driver: createStubDriver() });
    try {
      const first = await session.executeCell("const base = 10; let count = await Promise.resolve(5); base + count");
      assert.equal(first.ok, true);
      assert.equal(first.initializedContext, true);
      assert.equal(first.includeApiGuide, true);
      assert.equal(first.valueText, "15");

      const second = await session.executeCell("count += base; count");
      assert.equal(second.ok, true);
      assert.equal(second.initializedContext, false);
      assert.equal(second.includeApiGuide, false);
      assert.equal(second.valueText, "15");
    } finally {
      await session.close();
    }
  });

  it("isolates bindings between sessions and clears state on reset", async () => {
    const sessionA = new ReplSession({ driver: createStubDriver() });
    const sessionB = new ReplSession({ driver: createStubDriver() });
    try {
      const a1 = await sessionA.executeCell("const secret = 'alpha'; secret");
      assert.equal(a1.ok, true);
      assert.equal(a1.valueText, "alpha");

      const b1 = await sessionB.executeCell("typeof secret");
      assert.equal(b1.ok, true);
      assert.equal(b1.valueText, "undefined");

      await sessionA.reset();

      const a2 = await sessionA.executeCell("typeof secret");
      assert.equal(a2.ok, true);
      assert.equal(a2.initializedContext, true);
      assert.equal(a2.valueText, "undefined");
    } finally {
      await sessionA.close();
      await sessionB.close();
    }
  });

  it("terminates timed-out cells and starts fresh on the next cell", async () => {
    const session = new ReplSession({ driver: createStubDriver() });
    try {
      const setup = await session.executeCell("const keep = 42; keep");
      assert.equal(setup.ok, true);

      const timedOut = await session.executeCell("while (true) {}", 150);
      assert.equal(timedOut.ok, false);
      assert.match(timedOut.errorText ?? "", /TimeoutError/);

      const after = await session.executeCell("typeof keep");
      assert.equal(after.ok, true);
      assert.equal(after.initializedContext, true);
      assert.equal(after.valueText, "undefined");
    } finally {
      await session.close();
    }
  });

  it("exposes cua_driver_repl and cua_driver_repl_reset over MCP", async () => {
    const { server, session } = createCuaReplServer({
      driver: createStubDriver(),
    });
    const client = new Client({ name: "test-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await server.connect(serverTransport);
    await client.connect(clientTransport);

    try {
      const tools = await client.listTools();
      const names = tools.tools.map((tool) => tool.name).sort();
      assert.deepEqual(names, ["cua_driver_repl", "cua_driver_repl_reset"]);

      const evalResult = await client.callTool({
        name: "cua_driver_repl",
        arguments: { code: "await cua.help()" },
      });
      assert.equal(evalResult.isError, undefined);
      const firstBlock = (evalResult.content as Array<{ type: string; text?: string }>)[0];
      assert.equal(firstBlock?.type, "text");
      assert.match(firstBlock?.text ?? "", /cua-repl API:/);

      const resetResult = await client.callTool({
        name: "cua_driver_repl_reset",
        arguments: {},
      });
      assert.equal(resetResult.isError, undefined);
    } finally {
      await client.close();
      await server.close();
      await session.close();
    }
  });
});
