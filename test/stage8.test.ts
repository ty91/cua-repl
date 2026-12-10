import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { detectDriverCapabilities } from "../src/driver/capabilities.ts";
import { CuaDriverClient, type DriverBridge } from "../src/driver/client.ts";
import {
  auditDriverToolCoverage,
  EXCLUDED_DRIVER_TOOLS,
  FIRST_CLASS_TOOL_MAPPINGS,
} from "../src/driver/coverage.ts";
import { formatCellResult } from "../src/server/mcp-server.ts";
import { ReplSession } from "../src/server/session.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveInstalledDriverCommand(): string | null {
  const candidates = [
    "/Users/taeyoung/.local/bin/cua-driver",
    "/opt/homebrew/bin/cua-driver",
    "/usr/local/bin/cua-driver",
  ];
  for (const path of candidates) {
    if (existsSync(path)) {
      return path;
    }
  }
  return null;
}

describe("Stage 8 telemetry reporting and 100% tool coverage CI guard", () => {
  it("records per-stage timing, driver vs non-driver duration, connection reuse, and exposes cua.metrics and MCP _meta", async () => {
    const caps = detectDriverCapabilities([
      { name: "list_apps" },
      { name: "list_windows" },
      { name: "end_session" },
    ]);
    let connected = false;
    let sessionRef: ReplSession | null = null;

    const driver: DriverBridge = {
      sessionLabel: "test-metrics-session",
      connect: async () => {
        if (!connected) {
          connected = true;
          sessionRef?.metrics.recordDriverConnect();
        }
        return caps;
      },
      getCapabilities: () => caps,
      isConnected: () => connected,
      callTool: async (name) => {
        if (!connected) {
          connected = true;
          sessionRef?.metrics.recordDriverConnect();
        }
        const startedAtMs = Date.now();
        await sleep(25);
        const result: CallToolResult =
          name === "list_apps"
            ? { content: [], structuredContent: { apps: [] } }
            : { content: [], structuredContent: { windows: [] } };
        sessionRef?.metrics.recordDriverCall({
          toolName: name,
          startedAtMs,
          durationMs: Math.max(1, Date.now() - startedAtMs),
          ok: true,
        });
        return result;
      },
      close: async () => {
        connected = false;
      },
    };

    const serverStartedAtMs = Date.now() - 40;
    const session = new ReplSession({ driver, serverStartedAtMs });
    sessionRef = session;
    session.metrics.markServerReady();

    try {
      const c1 = await session.executeCell(`
        await cua.listApps();
        await cua.listWindows();
        "cell1"
      `);
      assert.equal(c1.ok, true, c1.errorText);
      assert.equal(c1.metric.cellIndex, 1);
      assert.equal(c1.metric.driverCallCount, 2);
      assert.ok(c1.metric.driverDurationMs >= 20);
      assert.equal(c1.metric.gapSincePreviousCellMs, null);
      assert.equal(c1.metric.reusedWorker, false);
      assert.equal(c1.metric.reusedDriver, false);

      const mcp1 = formatCellResult(c1, session.outputLimits);
      const meta1 = mcp1._meta as { readonly metrics?: typeof c1.metric } | undefined;
      assert.equal(meta1?.metrics?.cellIndex, 1);
      assert.equal(meta1?.metrics?.driverCallCount, 2);

      await sleep(30);

      const c2 = await session.executeCell(`
        await cua.listApps();
        await new Promise((r) => setTimeout(r, 20));
        const m = await cua.metrics();
        ({
          startupRecorded: typeof m.serverStartupDurationMs === "number" && m.serverStartupDurationMs >= 30,
          completedCells: m.totalCells,
          workerSpawns: m.workerSpawnCount,
          driverConnects: m.driverConnectCount,
          inFlightIndex: m.currentCell?.cellIndex,
          inFlightDriverCalls: m.currentCell?.driverCallCount,
        })
      `);
      assert.equal(c2.ok, true, c2.errorText);
      assert.match(c2.valueText ?? "", /startupRecorded: true/);
      assert.match(c2.valueText ?? "", /completedCells: 1/);
      assert.match(c2.valueText ?? "", /workerSpawns: 1/);
      assert.match(c2.valueText ?? "", /driverConnects: 1/);
      assert.match(c2.valueText ?? "", /inFlightIndex: 2/);
      assert.match(c2.valueText ?? "", /inFlightDriverCalls: 1/);
      assert.equal(c2.metric.reusedWorker, true);
      assert.equal(c2.metric.reusedDriver, true);
      assert.ok((c2.metric.gapSincePreviousCellMs ?? 0) >= 20);

      const snapBeforeReset = session.metrics.snapshot();
      assert.equal(snapBeforeReset.totalCells, 2);
      assert.equal(snapBeforeReset.totalDriverCalls, 3);
      assert.equal(snapBeforeReset.workerSpawnCount, 1);
      assert.equal(snapBeforeReset.driverConnectCount, 1);
      assert.equal(snapBeforeReset.workerReusedCount, 1);
      assert.equal(snapBeforeReset.driverReusedCount, 1);
      assert.ok(snapBeforeReset.cumulativeE2eDurationMs >= c1.metric.durationMs + c2.metric.durationMs);

      await session.reset();
      const c3 = await session.executeCell(`await cua.listApps(); "after-reset"`);
      assert.equal(c3.ok, true);
      assert.equal(c3.metric.reusedWorker, false);
      assert.equal(c3.metric.reusedDriver, false);
      const snapAfterReset = session.metrics.snapshot();
      assert.equal(snapAfterReset.workerSpawnCount, 2);
      assert.equal(snapAfterReset.driverConnectCount, 2);
    } finally {
      await session.close();
    }
  });

  it("enforces registry integrity and detects any unmapped cua-driver tool", () => {
    const mappedKeys = Object.keys(FIRST_CLASS_TOOL_MAPPINGS);
    const excludedKeys = Object.keys(EXCLUDED_DRIVER_TOOLS);
    const excludedSet = new Set(excludedKeys);

    assert.equal(mappedKeys.length, 58);
    assert.equal(excludedKeys.length, 5);
    for (const key of mappedKeys) {
      assert.equal(excludedSet.has(key), false, `Tool ${key} is both mapped and excluded`);
    }

    const baselineReport = auditDriverToolCoverage([...mappedKeys, ...excludedKeys]);
    assert.equal(baselineReport.totalDriverTools, 63);
    assert.equal(baselineReport.isComplete, true);
    assert.equal(baselineReport.coveragePercent, 100);
    assert.deepEqual(baselineReport.unmappedTools, []);
    assert.deepEqual(baselineReport.missingBaselineTools, []);

    const driftReport = auditDriverToolCoverage([
      ...mappedKeys,
      ...excludedKeys,
      "brand_new_driver_tool",
    ]);
    assert.equal(driftReport.isComplete, false);
    assert.deepEqual(driftReport.unmappedTools, ["brand_new_driver_tool"]);
    assert.ok(driftReport.coveragePercent < 100);
  });

  it("verifies 100% coverage against the installed cua-driver mcp tools/list", async () => {
    const driverCmd = resolveInstalledDriverCommand();
    if (!driverCmd) {
      return;
    }

    const client = new CuaDriverClient({ command: driverCmd, args: ["mcp"] });
    try {
      const caps = await client.connect();
      const toolNames = caps.tools.map((t) => t.name);
      const report = auditDriverToolCoverage(toolNames);
      assert.equal(
        report.isComplete,
        true,
        `Unmapped cua-driver tools found: ${report.unmappedTools.join(", ")}`,
      );
      assert.equal(report.coveragePercent, 100);
      assert.ok(report.mappedTools.length >= 58);
    } finally {
      await client.close();
    }
  });
});
