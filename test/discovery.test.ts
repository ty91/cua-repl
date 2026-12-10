import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { detectDriverCapabilities } from "../src/driver/capabilities.ts";
import type { DriverBridge } from "../src/driver/client.ts";
import { DEFAULT_OUTPUT_LIMITS } from "../src/server/limits.ts";
import { formatCellResult } from "../src/server/mcp-server.ts";
import { ReplSession } from "../src/server/session.ts";

function createMockDriver(
  toolNames: readonly string[],
  handler: (name: string, args: Record<string, unknown>) => CallToolResult,
): DriverBridge {
  const caps = detectDriverCapabilities(toolNames.map((name) => ({ name })));
  let connected = false;
  return {
    sessionLabel: "test-discovery",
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

describe("driver capabilities and discovery APIs", () => {
  it("reports unavailable features accurately when driver tools are missing", async () => {
    const driver = createMockDriver(["list_apps", "list_windows"], () => ({
      content: [],
    }));
    const session = new ReplSession({ driver });
    try {
      const result = await session.executeCell("await cua.help()");
      assert.equal(result.ok, true);
      assert.match(result.valueText ?? "", /Discovery:/);
      assert.doesNotMatch(result.valueText ?? "", /Browser tabs:/);
      assert.match(result.valueText ?? "", /Unavailable in current driver:/);
      assert.match(result.valueText ?? "", /nativeApps/);
      assert.match(result.valueText ?? "", /browserTabs/);
    } finally {
      await session.close();
    }
  });

  it("normalizes listApps and listWindows and skips window_sharing_indicator", async () => {
    const driver = createMockDriver(
      [
        "list_apps",
        "list_windows",
        "get_window_state",
        "click",
        "type_text",
        "press_key",
      ],
      (name, args) => {
        if (name === "list_apps") {
          return {
            content: [],
            structuredContent: {
              apps: [
                {
                  name: "Terminal",
                  pid: 101,
                  running: true,
                  active: true,
                  bundle_id: "com.apple.Terminal",
                },
                {
                  name: "Calculator",
                  pid: 0,
                  running: false,
                  active: false,
                  bundle_id: "com.apple.calculator",
                },
              ],
            },
          };
        }
        if (name === "list_windows") {
          assert.equal(args["app"], "Terminal");
          return {
            content: [],
            structuredContent: {
              current_space_id: 1,
              windows: [
                {
                  window_id: 500,
                  pid: 101,
                  app_name: "Terminal",
                  title: "zsh",
                  bounds: { x: 10, y: 20, width: 800, height: 600 },
                  layer: 0,
                  z_index: 3,
                  is_on_screen: true,
                  on_current_space: true,
                  space_ids: [1],
                  current_space_id: 1,
                },
                {
                  window_id: 501,
                  pid: 101,
                  app_name: "Terminal",
                  title: "",
                  layer: 0,
                  z_index: 4,
                  is_on_screen: true,
                  on_current_space: true,
                  space_ids: [1],
                  current_space_id: 1,
                  kind: "window_sharing_indicator",
                },
              ],
            },
          };
        }
        throw new Error(`Unexpected tool ${name}`);
      },
    );

    const session = new ReplSession({ driver });
    try {
      const res = await session.executeCell(`
        const running = await cua.listApps({ runningOnly: true });
        const wins = await cua.listWindows({ app: "Terminal" });
        ({ runningCount: running.length, bundleId: running[0].bundleId, winIds: wins.map(w => w.windowId) })
      `);
      assert.equal(res.ok, true);
      assert.match(res.valueText ?? "", /runningCount: 1/);
      assert.match(res.valueText ?? "", /com\.apple\.Terminal/);
      assert.match(res.valueText ?? "", /winIds: \[ 500 \]/);
    } finally {
      await session.close();
    }
  });

  it("collects apps, windows, attached tabs, and needs-prepare browser states in cua.getState", async () => {
    const driver = createMockDriver(
      [
        "list_apps",
        "list_windows",
        "get_window_state",
        "click",
        "type_text",
        "press_key",
        "get_browser_state",
        "browser_prepare",
        "browser_navigate",
        "browser_click",
        "browser_type",
      ],
      (name, args) => {
        if (name === "list_apps") {
          return {
            content: [],
            structuredContent: {
              apps: [
                {
                  name: "Google Chrome",
                  pid: 200,
                  running: true,
                  active: false,
                  bundle_id: "com.google.Chrome",
                },
                {
                  name: "Brave Browser",
                  pid: 300,
                  running: true,
                  active: true,
                  bundle_id: "com.brave.Browser",
                },
              ],
            },
          };
        }
        if (name === "list_windows") {
          return {
            content: [],
            structuredContent: {
              current_space_id: 1,
              windows: [
                {
                  window_id: 2001,
                  pid: 200,
                  app_name: "Google Chrome",
                  title: "Inbox",
                  layer: 0,
                  z_index: 1,
                  is_on_screen: true,
                  on_current_space: true,
                  space_ids: [1],
                  current_space_id: 1,
                },
                {
                  window_id: 3001,
                  pid: 300,
                  app_name: "Brave Browser",
                  title: "Test Page",
                  layer: 0,
                  z_index: 2,
                  is_on_screen: true,
                  on_current_space: true,
                  space_ids: [1],
                  current_space_id: 1,
                },
              ],
            },
          };
        }
        if (name === "get_browser_state") {
          if (args["window_id"] === 2001) {
            return {
              content: [],
              structuredContent: {
                status: "refused",
                refusal: {
                  code: "browser_consent_required",
                  message: "Browser is not attached yet.",
                  detail: {
                    reason: "consumer_profile_endpoint_requires_grant",
                    supported_strategies: ["existing_profile"],
                  },
                },
              },
            };
          }
          if (args["window_id"] === 3001) {
            return {
              content: [],
              structuredContent: {
                target_id: "br-target-1",
                tabs: [
                  {
                    tab_id: "tab-1",
                    title: "Example",
                    url: "https://example.com",
                    active: true,
                  },
                ],
              },
            };
          }
        }
        throw new Error(`Unexpected tool ${name}`);
      },
    );

    const session = new ReplSession({ driver });
    try {
      const emitted = await session.executeCell("await cua.getState()");
      assert.equal(emitted.ok, true);
      assert.equal(emitted.hasValue, false);
      assert.equal(emitted.observations.length, 1);
      const text = emitted.observations[0]?.text ?? "";
      assert.match(text, /Google Chrome \(pid 200\) \[com\.google\.Chrome\]/);
      assert.match(text, /needs prepare: browser_consent_required/);
      assert.match(text, /attached \(target_id=br-target-1, 1 tabs\)/);
      assert.match(text, /\[tab-1\] "Example" https:\/\/example\.com \[active\]/);

      const silent = await session.executeCell(`
        const st = await cua.getState({ emit: false });
        ({ browsers: st.browsers.map(b => b.status), tabUrl: st.browsers[1].tabs[0].url })
      `);
      assert.equal(silent.ok, true);
      assert.equal(silent.observations.length, 0);
      assert.equal(silent.hasValue, true);
      assert.match(silent.valueText ?? "", /needs_prepare/);
      assert.match(silent.valueText ?? "", /attached/);
      assert.match(silent.valueText ?? "", /https:\/\/example\.com/);
    } finally {
      await session.close();
    }
  });

  it("enforces text and image size caps in MCP cell formatting", () => {
    const bigText = "a".repeat(2000);
    const bigImageBase64 = Buffer.alloc(1024, 1).toString("base64");
    const result = formatCellResult(
      {
        ok: true,
        initializedContext: false,
        includeApiGuide: false,
        hasValue: false,
        logs: [],
        observations: [
          { kind: "text", label: "huge", text: bigText },
          {
            kind: "image",
            image: { mimeType: "image/png", dataBase64: bigImageBase64 },
          },
        ],
        metric: {
          cellIndex: 1,
          startedAtMs: 0,
          finishedAtMs: 1,
          durationMs: 1,
          gapSincePreviousCellMs: null,
          driverCallCount: 0,
          driverDurationMs: 0,
          nonDriverDurationMs: 1,
          reusedWorker: false,
          reusedDriver: false,
          ok: true,
        },
      },
      {
        ...DEFAULT_OUTPUT_LIMITS,
        maxTextBlockBytes: 200,
        maxTotalTextBytes: 500,
        maxImageBytes: 512,
      },
    );

    const texts = result.content
      .filter((item): item is { type: "text"; text: string } => item.type === "text")
      .map((item) => item.text);
    assert.equal(
      result.content.some((item) => item.type === "image"),
      false,
    );
    assert.match(texts[0] ?? "", /truncated to 200 bytes/);
    assert.match(texts[1] ?? "", /image omitted: size 1024 bytes exceeds limit 512 bytes/);
  });
});
