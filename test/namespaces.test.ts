import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  detectDriverCapabilities,
  type DriverToolInfo,
} from "../src/driver/capabilities.ts";
import type { DriverBridge } from "../src/driver/client.ts";
import { formatCellResult } from "../src/server/mcp-server.ts";
import { ReplSession } from "../src/server/session.ts";

const STAGE7_TOOLS: readonly DriverToolInfo[] = [
  { name: "list_apps", inputSchema: { type: "object", properties: { session: { type: "string" } } } },
  { name: "list_windows", inputSchema: { type: "object", properties: { pid: { type: "integer" }, session: { type: "string" } } } },
  { name: "get_window_state", inputSchema: { type: "object", properties: { pid: { type: "integer" }, window_id: { type: "integer" }, session: { type: "string" } } } },
  { name: "click" },
  { name: "type_text" },
  { name: "press_key" },
  { name: "kill_app", inputSchema: { type: "object", properties: { pid: { type: "integer" }, session: { type: "string" } } } },
  { name: "get_browser_state" },
  { name: "browser_navigate" },
  { name: "browser_click" },
  { name: "browser_type" },
  { name: "check_permissions", description: "Check TCC permissions" },
  { name: "health_report", description: "Run diagnostics" },
  { name: "get_config" },
  { name: "set_config" },
  { name: "get_guide" },
  { name: "check_for_update" },
  { name: "install_extension" },
  { name: "start_recording" },
  { name: "stop_recording" },
  { name: "get_recording_state" },
  { name: "get_agent_cursor_state" },
  { name: "set_agent_cursor_enabled" },
  { name: "set_agent_cursor_motion" },
  { name: "set_agent_cursor_theme" },
  { name: "set_agent_cursor_badge" },
  { name: "start_session" },
  { name: "get_session" },
  { name: "list_sessions", inputSchema: { type: "object", properties: { cursor: { type: "string" }, limit: { type: "integer" } } } },
  {
    name: "future_win_tool",
    description: "Hypothetical future window tool",
    inputSchema: {
      type: "object",
      properties: {
        pid: { type: "integer" },
        window_id: { type: "integer" },
        session: { type: "string" },
        flag: { type: "boolean" },
      },
    },
  },
  {
    name: "future_tab_tool",
    description: "Hypothetical future tab tool",
    inputSchema: {
      type: "object",
      properties: {
        target_id: { type: "string" },
        tab_id: { type: "string" },
        session: { type: "string" },
        mode: { type: "string" },
      },
    },
  },
  {
    name: "future_no_session_tool",
    description: "Tool without session parameter",
    inputSchema: {
      type: "object",
      properties: {
        ping: { type: "string" },
      },
    },
  },
  { name: "end_session" },
];

function createMockDriver(
  handler: (name: string, args: Record<string, unknown>) => CallToolResult,
  tools: readonly DriverToolInfo[] = STAGE7_TOOLS,
): DriverBridge {
  const caps = detectDriverCapabilities(tools);
  let connected = false;
  return {
    sessionLabel: "test-ns-session",
    connect: async () => {
      connected = true;
      return caps;
    },
    getCapabilities: () => caps,
    isConnected: () => connected,
    callTool: async (name, args) => {
      connected = true;
      return handler(name, args);
    },
    close: async () => {
      connected = false;
    },
  };
}

describe("Stage 7 namespaces and universal dynamic driver bridge", () => {
  it("supports all 18 system, recording, cursor, and sessions namespace methods", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];

    const driver = createMockDriver((name, args) => {
      calls.push({ name, args });
      if (name === "get_guide") {
        return {
          content: [{ type: "text", text: "Drag guidance..." }],
          structuredContent: { topics: ["overview", "drag", "menus"] },
        };
      }
      return {
        content: [{ type: "text", text: `${name} ok` }],
        structuredContent: { status: "ok", tool: name },
      };
    });

    const session = new ReplSession({ driver });
    try {
      const res = await session.executeCell(`
        await cua.system.checkPermissions({ prompt: false, probeDirectCapture: true });
        await cua.system.healthReport({ include: ["accessibility"], skip: ["updates"] });
        await cua.system.getConfig();
        await cua.system.setConfig({ maxImageDimension: 1280, "cursor.halo": "on" });
        const guide = await cua.system.getGuide("drag");
        await cua.system.checkForUpdate();
        await cua.system.installExtension("perception", { confirm: false });

        await cua.recording.start({
          outputDir: "/tmp/rec",
          includeAccessibilityTree: true,
          recordVideo: false,
          redactValues: ["secret"],
          stateTimeoutMs: 2500,
        });
        await cua.recording.state();
        await cua.recording.stop();

        await cua.cursor.getState();
        await cua.cursor.setEnabled(true);
        await cua.cursor.setMotion({ style: "classic", timing: "fixed", glideDurationMs: 500, arcSize: 0.2 });
        await cua.cursor.setTheme("default", { reducedMotion: "on" });
        await cua.cursor.setBadge(false);

        await cua.sessions.start({ cursorMotion: { style: "adaptive", dwellAfterClickMs: 60 } });
        await cua.sessions.current();
        await cua.sessions.list({ limit: 10 });

        ({ guideText: guide.text, guideTopics: guide.topics })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /guideText: 'Drag guidance\.\.\.'/);

      const getArgs = (tool: string) => calls.find((c) => c.name === tool)?.args;
      assert.deepEqual(getArgs("check_permissions"), {
        session: "test-ns-session",
        prompt: false,
        probe_direct_capture: true,
      });
      assert.deepEqual(getArgs("health_report"), {
        session: "test-ns-session",
        include: ["accessibility"],
        skip: ["updates"],
      });
      assert.deepEqual(getArgs("set_config"), {
        max_image_dimension: 1280,
        "cursor.halo": "on",
        session: "test-ns-session",
      });
      assert.deepEqual(getArgs("install_extension"), {
        name: "perception",
        confirm: false,
        session: "test-ns-session",
      });
      assert.deepEqual(getArgs("start_recording"), {
        output_dir: "/tmp/rec",
        include_accessibility_tree: true,
        record_video: false,
        redact_values: ["secret"],
        state_timeout_ms: 2500,
        session: "test-ns-session",
      });
      assert.deepEqual(getArgs("set_agent_cursor_enabled"), {
        session: "test-ns-session",
        enabled: true,
      });
      assert.deepEqual(getArgs("set_agent_cursor_motion"), {
        style: "classic",
        timing: "fixed",
        glide_duration_ms: 500,
        arc_size: 0.2,
        session: "test-ns-session",
      });
      assert.deepEqual(getArgs("set_agent_cursor_theme"), {
        session: "test-ns-session",
        theme_id: "default",
        reduced_motion: "on",
      });
      assert.deepEqual(getArgs("set_agent_cursor_badge"), {
        session: "test-ns-session",
        show_session_label: false,
      });
      assert.deepEqual(getArgs("start_session"), {
        session: "test-ns-session",
        cursor_motion: { style: "adaptive", dwell_after_click_ms: 60 },
      });
      assert.deepEqual(getArgs("get_session"), { session: "test-ns-session" });
      assert.deepEqual(getArgs("list_sessions"), { limit: 10 });
    } finally {
      await session.close();
    }
  });

  it("supports cua.driver dynamic bridge, schema-aware handle driverCall, image emission, and closed-handle guards", async () => {
    const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];

    const driver = createMockDriver((name, args) => {
      calls.push({ name, args });
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [
              { name: "Notes", pid: 510, running: true, active: true, bundle_id: "com.apple.Notes" },
              { name: "Google Chrome", pid: 520, running: true, active: false, bundle_id: "com.google.Chrome" },
            ],
          },
        };
      }
      if (name === "list_windows") {
        const all = [
          {
            window_id: 5100,
            pid: 510,
            app_name: "Notes",
            title: "Main",
            layer: 0,
            z_index: 1,
            is_on_screen: true,
            on_current_space: true,
            space_ids: [1],
            current_space_id: 1,
          },
          {
            window_id: 5200,
            pid: 520,
            app_name: "Google Chrome",
            title: "Browser",
            layer: 0,
            z_index: 2,
            is_on_screen: true,
            on_current_space: true,
            space_ids: [1],
            current_space_id: 1,
          },
        ];
        const filtered = args["pid"] !== undefined ? all.filter((w) => w.pid === args["pid"]) : all;
        return { content: [], structuredContent: { windows: filtered } };
      }
      if (name === "get_window_state") {
        return {
          content: [],
          structuredContent: {
            snapshot_id: "s00000510",
            ui_tree_revision: 1,
            window_title: "Main",
            elements: [],
            observations: [],
          },
        };
      }
      if (name === "get_browser_state") {
        if (args["pid"] !== undefined) {
          return {
            content: [],
            structuredContent: {
              status: "ok",
              target_id: "bt-520",
              tabs: [{ tab_id: "tab-520", url: "https://ex.test/", title: "Ex", active: true }],
            },
          };
        }
        return {
          content: [],
          structuredContent: {
            status: "ok",
            page: { url: "https://ex.test/", title: "Ex" },
            snapshot: { id: "p520", format: "semantic_v2", complete: true, continuation: null },
            outline: "",
            refs: [],
            content_refs: [],
          },
        };
      }
      if (name === "future_win_tool") {
        return {
          content: [
            { type: "text", text: "win ok" },
            { type: "image", mimeType: "image/png", data: pngBase64 },
          ],
          structuredContent: { ok: true, flag: args["flag"] },
        };
      }
      if (name === "future_tab_tool") {
        return {
          content: [{ type: "text", text: "tab ok" }],
          structuredContent: { ok: true, mode: args["mode"] },
        };
      }
      if (name === "future_no_session_tool") {
        return {
          content: [{ type: "text", text: "pong" }],
          structuredContent: { pong: args["ping"] },
        };
      }
      if (name === "kill_app") {
        return { content: [{ type: "text", text: "killed" }], structuredContent: { effect: "confirmed" } };
      }
      if (name === "browser_navigate") {
        return {
          content: [],
          structuredContent: {
            status: "refused",
            refusal: { code: "tab_not_found", message: "tab closed" },
          },
        };
      }
      throw new Error(`Unexpected tool ${name}`);
    });

    const session = new ReplSession({ driver });
    try {
      const res = await session.executeCell(`
        const list = await cua.driver.list();
        const desc = await cua.driver.describe("future_win_tool");
        const noSess = await cua.driver.call("future_no_session_tool", { ping: "hi" });

        const app = await cua.getApp("Notes");
        const winRes = await app.driverCall("future_win_tool", { flag: true });

        const tab = await cua.getTab("tab-520");
        const tabRes = await tab.driverCall("future_tab_tool", { mode: "fast" });

        await app.kill();
        let closedWinErr = "";
        try {
          await app.driverCall("future_win_tool");
        } catch (e) {
          closedWinErr = e.name;
        }

        try {
          await tab.goto("https://ex.test/2");
        } catch {}
        let closedTabErr = "";
        try {
          await tab.driverCall("future_tab_tool");
        } catch (e) {
          closedTabErr = e.name;
        }

        let unknownToolErr = "";
        try {
          await cua.driver.call("nonexistent_tool");
        } catch (e) {
          unknownToolErr = e.name;
        }

        ({
          listCount: list.length,
          descName: desc.name,
          descHasSchema: Boolean(desc.inputSchema),
          noSessPong: noSess.structuredContent?.pong,
          winImages: winRes.imageCount,
          tabMode: tabRes.structuredContent?.mode,
          closedWinErr,
          closedTabErr,
          unknownToolErr,
        })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /descName: 'future_win_tool'/);
      assert.match(res.valueText ?? "", /descHasSchema: true/);
      assert.match(res.valueText ?? "", /noSessPong: 'hi'/);
      assert.match(res.valueText ?? "", /winImages: 1/);
      assert.match(res.valueText ?? "", /tabMode: 'fast'/);
      assert.match(res.valueText ?? "", /closedWinErr: 'WindowClosedError'/);
      assert.match(res.valueText ?? "", /closedTabErr: 'TabClosedError'/);
      assert.match(res.valueText ?? "", /unknownToolErr: 'UnknownDriverToolError'/);

      const mcp = formatCellResult(res, session.outputLimits);
      assert.equal(mcp.content.some((b) => b.type === "image"), true);

      const noSessCall = calls.find((c) => c.name === "future_no_session_tool")?.args;
      assert.deepEqual(noSessCall, { ping: "hi" });
      const winCall = calls.find((c) => c.name === "future_win_tool")?.args;
      assert.deepEqual(winCall, {
        pid: 510,
        window_id: 5100,
        flag: true,
        session: "test-ns-session",
      });
      const tabCall = calls.find((c) => c.name === "future_tab_tool")?.args;
      assert.deepEqual(tabCall, {
        target_id: "bt-520",
        tab_id: "tab-520",
        mode: "fast",
        session: "test-ns-session",
      });
    } finally {
      await session.close();
    }

    const minimalDriver = createMockDriver(
      () => ({ content: [] }),
      [{ name: "list_apps" }, { name: "list_windows" }],
    );
    const minSession = new ReplSession({ driver: minimalDriver });
    try {
      const res = await minSession.executeCell(`
        const helpText = await cua.help();
        let errName = "";
        try {
          await cua.system.getConfig();
        } catch (e) {
          errName = e.name;
        }
        ({
          hasSystemHelp: helpText.includes("System:"),
          hasDynamicHelp: helpText.includes("cua.driver.list()"),
          errName,
        })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /hasSystemHelp: false/);
      assert.match(res.valueText ?? "", /hasDynamicHelp: true/);
      assert.match(res.valueText ?? "", /errName: 'UnsupportedDriverFeatureError'/);
    } finally {
      await minSession.close();
    }
  });
});
