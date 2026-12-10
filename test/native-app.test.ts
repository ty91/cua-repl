import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { detectDriverCapabilities } from "../src/driver/capabilities.ts";
import type { DriverBridge } from "../src/driver/client.ts";
import { formatCellResult } from "../src/server/mcp-server.ts";
import { ReplSession } from "../src/server/session.ts";

const FULL_NATIVE_TOOLS = [
  "list_apps",
  "list_windows",
  "get_window_state",
  "launch_app",
  "click",
  "type_text",
  "press_key",
  "end_session",
] as const;

function createMockDriver(
  handler: (name: string, args: Record<string, unknown>) => CallToolResult,
): DriverBridge {
  const caps = detectDriverCapabilities(
    FULL_NATIVE_TOOLS.map((name) => ({ name })),
  );
  let connected = false;
  return {
    sessionLabel: "test-native",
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

describe("native app APIs, AX diff, ref invalidation, and screenshots", () => {
  it("handles ambiguous windows and single-window selection with initial AX state", async () => {
    const driver = createMockDriver((name, args) => {
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [
              {
                name: "Terminal",
                pid: 100,
                running: true,
                active: true,
                bundle_id: "com.apple.Terminal",
              },
            ],
          },
        };
      }
      if (name === "list_windows") {
        return {
          content: [],
          structuredContent: {
            windows: [
              {
                window_id: 10,
                pid: 100,
                app_name: "Terminal",
                title: "Tab 1",
                layer: 0,
                z_index: 1,
                is_on_screen: true,
                on_current_space: true,
                space_ids: [1],
                current_space_id: 1,
              },
              {
                window_id: 11,
                pid: 100,
                app_name: "Terminal",
                title: "Tab 2",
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
      if (name === "get_window_state") {
        assert.equal(args["window_id"], 11);
        return {
          content: [],
          structuredContent: {
            snapshot_id: "s00000001",
            ui_tree_revision: 10,
            window_title: "Tab 2",
            elements: [
              {
                element_index: 0,
                element_token: "s00000001:0",
                role: "AXWindow",
                label: "Tab 2",
                depth: 0,
                frame: { x: 0, y: 0, w: 800, h: 600 },
                actions: ["AXRaise"],
              },
              {
                element_index: 1,
                element_token: "s00000001:1",
                role: "AXButton",
                label: "New Tab",
                enabled: true,
                depth: 1,
                parent_index: 0,
                frame: { x: 740, y: 12, w: 24, h: 24 },
                actions: ["AXPress"],
              },
            ],
            observations: [],
          },
        };
      }
      throw new Error(`Unexpected tool ${name}`);
    });

    const session = new ReplSession({ driver });
    try {
      const amb = await session.executeCell('const res = await cua.getApp("Terminal"); res.status');
      assert.equal(amb.ok, true);
      assert.equal(amb.valueText, "ambiguous");
      assert.equal(amb.observations.length, 1);
      assert.match(amb.observations[0]?.text ?? "", /windowId=10/);
      assert.match(amb.observations[0]?.text ?? "", /windowId=11/);

      const picked = await session.executeCell(
        'const app = await cua.getApp({ name: "Terminal", windowId: 11 });',
      );
      assert.equal(picked.ok, true);
      assert.equal(picked.observations.length, 1);
      assert.match(picked.observations[0]?.text ?? "", /\[2\] AXButton "New Tab"/);
    } finally {
      await session.close();
    }
  });

  it("supports search box click, unicode typing, AX diff, clearing, and emit:false", async () => {
    let searchValue = "";
    let searchFocused = false;
    let snapSeq = 1;
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];

    const driver = createMockDriver((name, args) => {
      calls.push({ name, args });
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [
              {
                name: "SearchApp",
                pid: 200,
                running: true,
                active: true,
                bundle_id: "com.example.SearchApp",
              },
            ],
          },
        };
      }
      if (name === "list_windows") {
        return {
          content: [],
          structuredContent: {
            windows: [
              {
                window_id: 20,
                pid: 200,
                app_name: "SearchApp",
                title: "Search",
                layer: 0,
                z_index: 1,
                is_on_screen: true,
                on_current_space: true,
                space_ids: [1],
                current_space_id: 1,
              },
            ],
          },
        };
      }
      if (name === "get_window_state") {
        const sid = `s0000000${snapSeq++}`;
        return {
          content: [],
          structuredContent: {
            snapshot_id: sid,
            ui_tree_revision: snapSeq * 100,
            window_title: "Search",
            elements: [
              {
                element_index: 0,
                element_token: `${sid}:0`,
                role: "AXWindow",
                label: "Search",
                depth: 0,
                frame: { x: 0, y: 0, w: 600, h: 400 },
                actions: ["AXRaise"],
              },
              {
                element_index: 1,
                element_token: `${sid}:1`,
                role: "AXTextField",
                label: "Query",
                value: searchValue,
                enabled: true,
                focused: searchFocused,
                depth: 1,
                parent_index: 0,
                frame: { x: 20, y: 40, w: 300, h: 28 },
                actions: ["AXPress"],
              },
              {
                element_index: 2,
                element_token: `${sid}:2`,
                role: "AXButton",
                label: "Go",
                enabled: searchValue.length > 0,
                depth: 1,
                parent_index: 0,
                frame: { x: 330, y: 40, w: 80, h: 28 },
                actions: ["AXPress"],
              },
            ],
            observations: [],
          },
        };
      }
      if (name === "click") {
        if (String(args["element_token"]).endsWith(":1")) {
          searchFocused = true;
        }
        return { content: [{ type: "text", text: "clicked" }], structuredContent: { effect: "confirmed" } };
      }
      if (name === "type_text") {
        searchValue = String(args["text"] ?? "");
        return { content: [{ type: "text", text: "typed" }], structuredContent: { effect: "confirmed" } };
      }
      if (name === "press_key") {
        if (args["key"] === "delete") {
          searchValue = "";
        }
        return { content: [{ type: "text", text: "pressed" }], structuredContent: { effect: "confirmed" } };
      }
      throw new Error(`Unexpected tool ${name}`);
    });

    const session = new ReplSession({ driver });
    try {
      const c1 = await session.executeCell(`
        const app = await cua.getApp("SearchApp");
        await app.click(2);
        await app.typeText("안녕하세요");
        const st = await app.getAXState();
        ({
          isDiff: st.diff.isDiff,
          queryValue: st.elements.find(e => e.ref === 2).value,
          goEnabled: st.elements.find(e => e.ref === 3).enabled,
          changedRefs: st.diff.changed.map(c => c.ref)
        })
      `);
      assert.equal(c1.ok, true);
      assert.match(c1.valueText ?? "", /isDiff: true/);
      assert.match(c1.valueText ?? "", /안녕하세요/);
      assert.match(c1.valueText ?? "", /goEnabled: true/);
      assert.match(c1.valueText ?? "", /changedRefs: \[ 2, 3 \]/);
      const diffObs = c1.observations[1]?.text ?? "";
      assert.match(diffObs, /\[diff,/);
      assert.match(diffObs, /~   \[2\] AXTextField "Query"/);
      assert.match(diffObs, /~   \[3\] AXButton "Go"/);

      const typeCall = calls.find((c) => c.name === "type_text");
      assert.equal(typeCall?.args["delivery_mode"], "background");
      assert.equal(typeCall?.args["text"], "안녕하세요");

      const c2 = await session.executeCell(`
        await app.pressKey("delete", { ref: 2 });
        const st2 = await app.getAXState({ emit: false });
        ({
          cleared: st2.elements.find(e => e.ref === 2).value === "",
          goDisabled: st2.elements.find(e => e.ref === 3).enabled === false
        })
      `);
      assert.equal(c2.ok, true);
      assert.equal(c2.observations.length, 0);
      assert.match(c2.valueText ?? "", /cleared: true/);
      assert.match(c2.valueText ?? "", /goDisabled: true/);
    } finally {
      await session.close();
    }
  });

  it("invalidates refs without reuse when a same-named element is replaced, rejects closed windows and cross-window captures", async () => {
    let screenPhase: "first" | "replaced" = "first";
    let winAAlive = true;
    let snapSeq = 1;
    const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    const clickCalls: Array<Record<string, unknown>> = [];

    const driver = createMockDriver((name, args) => {
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [
              { name: "AppA", pid: 301, running: true, active: true, bundle_id: "com.example.A" },
              { name: "AppB", pid: 302, running: true, active: false, bundle_id: "com.example.B" },
            ],
          },
        };
      }
      if (name === "list_windows") {
        const all = [
          ...(winAAlive
            ? [
                {
                  window_id: 3001,
                  pid: 301,
                  app_name: "AppA",
                  title: screenPhase === "first" ? "Step 1" : "Step 2",
                  layer: 0,
                  z_index: 1,
                  is_on_screen: true,
                  on_current_space: true,
                  space_ids: [1],
                  current_space_id: 1,
                },
              ]
            : []),
          {
            window_id: 3002,
            pid: 302,
            app_name: "AppB",
            title: "Other",
            layer: 0,
            z_index: 2,
            is_on_screen: true,
            on_current_space: true,
            space_ids: [1],
            current_space_id: 1,
          },
        ];
        const filtered =
          args["pid"] !== undefined ? all.filter((w) => w.pid === args["pid"]) : all;
        return { content: [], structuredContent: { windows: filtered } };
      }
      if (name === "get_window_state") {
        const sid = `s000000${snapSeq++}`;
        if (args["include_screenshot"] === true && args["include_accessibility_tree"] === false) {
          return {
            content: [{ type: "image", mimeType: "image/png", data: pngBase64 }],
            structuredContent: {
              capture_id: `drv_cap_${args["window_id"]}`,
              screenshot_width: 800,
              screenshot_height: 600,
              screenshot_scale: 2,
              window_bounds: { x: 0, y: 0, width: 400, height: 300 },
            },
          };
        }
        if (args["window_id"] === 3002) {
          return {
            content: [],
            structuredContent: {
              snapshot_id: sid,
              ui_tree_revision: snapSeq,
              window_title: "Other",
              elements: [
                {
                  element_index: 0,
                  element_token: `${sid}:0`,
                  role: "AXWindow",
                  label: "Other",
                  depth: 0,
                  frame: { x: 0, y: 0, w: 400, h: 300 },
                  actions: ["AXRaise"],
                },
              ],
              observations: [],
            },
          };
        }
        return {
          content: [],
          structuredContent: {
            snapshot_id: sid,
            ui_tree_revision: snapSeq,
            window_title: screenPhase === "first" ? "Step 1" : "Step 2",
            elements: [
              {
                element_index: 0,
                element_token: `${sid}:0`,
                role: "AXWindow",
                label: screenPhase === "first" ? "Step 1" : "Step 2",
                depth: 0,
                frame: { x: 0, y: 0, w: 400, h: 300 },
                actions: ["AXRaise"],
              },
              {
                element_index: 1,
                element_token: `${sid}:1`,
                role: "AXButton",
                label: "Submit",
                enabled: true,
                depth: 1,
                parent_index: 0,
                frame: { x: 100, y: 100, w: 80, h: 30 },
                actions: ["AXPress"],
              },
            ],
            observations: [],
          },
        };
      }
      if (name === "click") {
        clickCalls.push(args);
        return { content: [{ type: "text", text: "ok" }], structuredContent: { effect: "confirmed" } };
      }
      throw new Error(`Unexpected tool ${name}`);
    });

    const session = new ReplSession({ driver });
    try {
      const c1 = await session.executeCell(`
        const appA = await cua.getApp("AppA");
        const appB = await cua.getApp("AppB");
        const shotA = await appA.getScreenshot();
        shotA.captureId
      `);
      assert.equal(c1.ok, true);
      const mcpResult = formatCellResult(c1, session.outputLimits);
      assert.equal(
        mcpResult.content.some((block) => block.type === "image"),
        true,
      );

      const c2 = await session.executeCell(`
        await appA.click({ captureId: shotA.captureId, x: 120, y: 115 });
        let crossErr = "";
        try {
          await appB.click({ captureId: shotA.captureId, x: 120, y: 115 });
        } catch (err) {
          crossErr = err.name + ": " + err.message;
        }
        crossErr
      `);
      assert.equal(c2.ok, true);
      assert.match(c2.valueText ?? "", /CaptureWindowMismatchError/);
      assert.equal(clickCalls.length, 1);
      assert.equal(clickCalls[0]?.["capture_id"], "drv_cap_3001");
      assert.equal(clickCalls[0]?.["x"], 120);
      assert.equal(clickCalls[0]?.["y"], 115);

      screenPhase = "replaced";

      const c3 = await session.executeCell(`
        const nextState = await appA.getAXState({ emit: false });
        const newSubmitRef = nextState.elements.find(e => e.label === "Submit").ref;
        let staleErr = "";
        try {
          await appA.click(2);
        } catch (err) {
          staleErr = err.name + ": " + err.message;
        }
        ({ newSubmitRef, staleErr })
      `);
      assert.equal(c3.ok, true);
      assert.match(c3.valueText ?? "", /newSubmitRef: 4/);
      assert.match(c3.valueText ?? "", /StaleElementRefError/);

      winAAlive = false;

      const c4 = await session.executeCell(`
        let closedErr = "";
        try {
          await appA.typeText("hi");
        } catch (err) {
          closedErr = err.name + ": " + err.message;
        }
        closedErr
      `);
      assert.equal(c4.ok, true);
      assert.match(c4.valueText ?? "", /WindowClosedError/);
    } finally {
      await session.close();
    }
  });

  it("supports waitFor with both declarative conditions and JS predicate functions", async () => {
    let pollCount = 0;
    const driver = createMockDriver((name) => {
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [
              { name: "Term", pid: 400, running: true, active: true, bundle_id: "com.apple.Terminal" },
            ],
          },
        };
      }
      if (name === "list_windows") {
        return {
          content: [],
          structuredContent: {
            windows: [
              {
                window_id: 4000,
                pid: 400,
                app_name: "Term",
                title: "zsh",
                layer: 0,
                z_index: 1,
                is_on_screen: true,
                on_current_space: true,
                space_ids: [1],
                current_space_id: 1,
              },
            ],
          },
        };
      }
      if (name === "get_window_state") {
        pollCount += 1;
        const sid = `s000001${pollCount}`;
        const promptReady = pollCount >= 3;
        const replied = pollCount >= 5;
        return {
          content: [],
          structuredContent: {
            snapshot_id: sid,
            ui_tree_revision: pollCount,
            window_title: "zsh",
            elements: [
              {
                element_index: 0,
                element_token: `${sid}:0`,
                role: "AXWindow",
                label: "zsh",
                depth: 0,
                frame: { x: 0, y: 0, w: 800, h: 500 },
                actions: ["AXRaise"],
              },
              {
                element_index: 1,
                element_token: `${sid}:1`,
                role: "AXTextArea",
                label: "Terminal",
                value: replied ? "안녕하세요! 반갑습니다." : promptReady ? "agy> " : "booting...",
                focused: true,
                enabled: true,
                depth: 1,
                parent_index: 0,
                frame: { x: 0, y: 20, w: 800, h: 480 },
                actions: [],
              },
            ],
            observations: [],
          },
        };
      }
      throw new Error(`Unexpected tool ${name}`);
    });

    const session = new ReplSession({ driver });
    try {
      const res = await session.executeCell(`
        const term = await cua.getApp("Term");
        await term.waitFor("agy>", { timeoutMs: 2000, intervalMs: 50, emit: false });
        const finalState = await term.waitFor(
          (st) => st.elements.some((e) => (e.value ?? "").includes("반갑습니다")),
          { timeoutMs: 2000, intervalMs: 50 }
        );
        finalState.elements[1].value
      `);
      assert.equal(res.ok, true);
      assert.equal(res.valueText, "안녕하세요! 반갑습니다.");
      assert.equal(res.observations.length, 2);
    } finally {
      await session.close();
    }
  });
});
