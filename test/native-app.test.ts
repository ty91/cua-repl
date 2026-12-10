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
  "double_click",
  "right_click",
  "type_text",
  "press_key",
  "hotkey",
  "set_value",
  "invoke_menu",
  "scroll",
  "drag",
  "bring_to_front",
  "set_window_frame",
  "kill_app",
  "verify_state",
  "end_session",
] as const;

function createMockDriver(
  handler: (name: string, args: Record<string, unknown>) => CallToolResult,
  tools: readonly string[] = FULL_NATIVE_TOOLS,
): DriverBridge {
  const caps = detectDriverCapabilities(tools.map((name) => ({ name })));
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

  it("supports Stage 4 native actions, expanded launch/input options, and structured details", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    let alive = true;

    const driver = createMockDriver((name, args) => {
      calls.push({ name, args });
      if (name === "launch_app") {
        return {
          content: [{ type: "text", text: "launched" }],
          structuredContent: { pid: 500, windows: [{ window_id: 5000 }] },
        };
      }
      if (name === "list_windows") {
        if (!alive) {
          return { content: [], structuredContent: { windows: [] } };
        }
        return {
          content: [],
          structuredContent: {
            windows: [
              {
                window_id: 5000,
                pid: 500,
                app_name: "Editor",
                title: "Doc",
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
        if (args["include_screenshot"] === true) {
          return {
            content: [{ type: "image", mimeType: "image/png", data: pngBase64 }],
            structuredContent: {
              capture_id: "drv_cap_5000",
              screenshot_width: 800,
              screenshot_height: 600,
              screenshot_scale: 2,
              window_bounds: { x: 10, y: 20, width: 400, height: 300 },
            },
          };
        }
        return {
          content: [],
          structuredContent: {
            snapshot_id: "s00000050",
            ui_tree_revision: 50,
            window_title: "Doc",
            elements: [
              {
                element_index: 0,
                element_token: "s00000050:0",
                role: "AXWindow",
                label: "Doc",
                depth: 0,
                frame: { x: 0, y: 0, w: 400, h: 300 },
                actions: ["AXRaise"],
              },
              {
                element_index: 1,
                element_token: "s00000050:1",
                role: "AXPopUpButton",
                label: "Format",
                value: "Plain",
                enabled: true,
                depth: 1,
                parent_index: 0,
                frame: { x: 20, y: 40, w: 120, h: 24 },
                actions: ["AXPress"],
              },
            ],
            observations: [],
          },
        };
      }
      if (name === "set_value") {
        return {
          content: [{ type: "text", text: "updated" }],
          structuredContent: { effect: "confirmed", committed: "committed" },
        };
      }
      if (name === "kill_app") {
        alive = false;
        return {
          content: [{ type: "text", text: "terminated" }],
          structuredContent: { effect: "confirmed" },
        };
      }
      return {
        content: [{ type: "text", text: `${name} ok` }],
        structuredContent: { effect: "confirmed" },
      };
    });

    const session = new ReplSession({ driver });
    try {
      const res = await session.executeCell(`
        const ed = await cua.launch("Editor", {
          urls: ["/tmp/doc.txt"],
          additionalArguments: ["--safe"],
          webkitInspectorPort: 9222,
          newInstance: true,
          timeoutMs: 2000,
        });
        const shot = await ed.getScreenshot({ emit: false });
        const sv = await ed.setValue(2, "Markdown", { postActionWait: "none" });
        await ed.invokeMenu(["File", "Save"]);
        await ed.doubleClick(2, { postActionWait: "none" });
        await ed.rightClick({ captureId: shot.captureId, x: 50, y: 60 }, { modifiers: ["shift"] });
        await ed.click({ captureId: shot.captureId, x: 30, y: 40 }, { debugImageOut: "/tmp/cross.png", postActionWait: "none" });
        await ed.typeText("hello", { delayMs: 15, lockedInput: true, literal: false, postActionWait: "none" });
        await ed.pressKey("return", { lockedInput: true, postActionWait: "none" });
        await ed.hotkey(["cmd", "s"], { ref: 2, foreground: true });
        await ed.scroll({ direction: "down", amount: 4, by: "page" });
        await ed.scroll(2, { direction: "up", amount: 2 });
        await ed.scroll({ captureId: shot.captureId, x: 100, y: 120 }, { direction: "right", amount: 3 });
        await ed.drag({ captureId: shot.captureId, x: 20, y: 30 }, { x: 200, y: 240 }, { button: "left", durationMs: 300, steps: 10, modifiers: ["option"] });
        await ed.bringToFront();
        await ed.setFrame({ x: 100, y: 100, width: 900, height: 700 });
        let staleShotAfterFrame = "";
        try {
          await ed.click({ captureId: shot.captureId, x: 30, y: 40 });
        } catch (err) {
          staleShotAfterFrame = err.name;
        }
        await ed.kill();
        let closedAfterKill = "";
        try {
          await ed.bringToFront();
        } catch (err) {
          closedAfterKill = err.name;
        }
        ({
          committed: sv.details?.committed,
          staleShotAfterFrame,
          closedAfterKill,
        })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /committed: 'committed'/);
      assert.match(res.valueText ?? "", /staleShotAfterFrame: 'InvalidCaptureIdError'/);
      assert.match(res.valueText ?? "", /closedAfterKill: 'WindowClosedError'/);

      const findCall = (tool: string) => calls.find((c) => c.name === tool)?.args;
      assert.deepEqual(findCall("launch_app"), {
        name: "Editor",
        creates_new_application_instance: true,
        urls: ["/tmp/doc.txt"],
        additional_arguments: ["--safe"],
        webkit_inspector_port: 9222,
      });
      assert.deepEqual(findCall("set_value"), {
        element_token: "s00000050:1",
        value: "Markdown",
        ui_tree_revision: 50,
        post_action_wait: "none",
      });
      assert.deepEqual(findCall("invoke_menu"), {
        pid: 500,
        window_id: 5000,
        path: ["File", "Save"],
        delivery_mode: "background",
      });
      assert.deepEqual(findCall("double_click"), {
        element_token: "s00000050:1",
        delivery_mode: "background",
        ui_tree_revision: 50,
        post_action_wait: "none",
      });
      assert.deepEqual(findCall("right_click"), {
        pid: 500,
        window_id: 5000,
        x: 50,
        y: 60,
        delivery_mode: "background",
        modifier: ["shift"],
      });
      assert.equal(findCall("click")?.["debug_image_out"], "/tmp/cross.png");
      assert.equal(findCall("click")?.["post_action_wait"], "none");
      assert.equal(findCall("type_text")?.["delay_ms"], 15);
      assert.equal(findCall("type_text")?.["locked_input"], true);
      assert.equal(findCall("type_text")?.["literal"], false);
      assert.equal(findCall("press_key")?.["locked_input"], true);
      assert.deepEqual(findCall("hotkey"), {
        keys: ["cmd", "s"],
        delivery_mode: "foreground",
        element_token: "s00000050:1",
        ui_tree_revision: 50,
        window_id: 5000,
      });

      const scrollCalls = calls.filter((c) => c.name === "scroll").map((c) => c.args);
      assert.equal(scrollCalls.length, 3);
      assert.equal(scrollCalls[0]?.["by"], "page");
      assert.equal(scrollCalls[0]?.["amount"], 4);
      assert.equal(scrollCalls[1]?.["element_token"], "s00000050:1");
      assert.equal(scrollCalls[2]?.["x"], 100);
      assert.equal(scrollCalls[2]?.["y"], 120);

      assert.deepEqual(findCall("drag"), {
        pid: 500,
        window_id: 5000,
        from_x: 20,
        from_y: 30,
        to_x: 200,
        to_y: 240,
        delivery_mode: "background",
        button: "left",
        duration_ms: 300,
        steps: 10,
        modifier: ["option"],
        ui_tree_revision: 50,
      });
      assert.deepEqual(findCall("bring_to_front"), { pid: 500, window_id: 5000 });
      assert.deepEqual(findCall("set_window_frame"), {
        pid: 500,
        window_id: 5000,
        x: 100,
        y: 100,
        width: 900,
        height: 700,
      });
      assert.deepEqual(findCall("kill_app"), { pid: 500 });
    } finally {
      await session.close();
    }
  });

  it("preserves background_unavailable refusals and enforces stale refs, zoom guards, and cross-window drag guards", async () => {
    const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    const dragCalls: Array<Record<string, unknown>> = [];
    const menuCalls: Array<Record<string, unknown>> = [];
    let phase = 1;

    const driver = createMockDriver((name, args) => {
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [
              { name: "WinA", pid: 601, running: true, active: true, bundle_id: "com.example.WinA" },
              { name: "WinB", pid: 602, running: true, active: false, bundle_id: "com.example.WinB" },
            ],
          },
        };
      }
      if (name === "list_windows") {
        const all = [
          {
            window_id: 6001,
            pid: 601,
            app_name: "WinA",
            title: phase === 1 ? "P1" : "P2",
            layer: 0,
            z_index: 1,
            is_on_screen: true,
            on_current_space: true,
            space_ids: [1],
            current_space_id: 1,
          },
          {
            window_id: 6002,
            pid: 602,
            app_name: "WinB",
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
        if (args["include_screenshot"] === true) {
          return {
            content: [{ type: "image", mimeType: "image/png", data: pngBase64 }],
            structuredContent: {
              capture_id: `cap_${args["window_id"]}`,
              screenshot_width: 400,
              screenshot_height: 300,
              screenshot_scale: 1,
            },
          };
        }
        const sid = `s000006${phase}`;
        return {
          content: [],
          structuredContent: {
            snapshot_id: sid,
            ui_tree_revision: phase,
            window_title: phase === 1 ? "P1" : "P2",
            elements: [
              {
                element_index: 0,
                element_token: `${sid}:0`,
                role: "AXWindow",
                label: phase === 1 ? "P1" : "P2",
                depth: 0,
                frame: { x: 0, y: 0, w: 400, h: 300 },
                actions: ["AXRaise"],
              },
              {
                element_index: 1,
                element_token: `${sid}:1`,
                role: "AXButton",
                label: "Action",
                enabled: true,
                depth: 1,
                parent_index: 0,
                frame: { x: 10, y: 20, w: 80, h: 24 },
                actions: ["AXPress"],
              },
            ],
            observations: [],
          },
        };
      }
      if (name === "invoke_menu") {
        menuCalls.push(args);
        return {
          content: [{ type: "text", text: "Menu requires foreground activation" }],
          structuredContent: {
            status: "refused",
            refusal: {
              code: "background_unavailable",
              message: "Menu requires foreground activation",
            },
          },
        };
      }
      if (name === "drag") {
        dragCalls.push(args);
        return {
          content: [{ type: "text", text: "Drag started drag_and_drop_session" }],
          structuredContent: {
            status: "refused",
            refusal: {
              code: "background_unavailable",
              message: "drag_and_drop_session",
            },
          },
        };
      }
      throw new Error(`Unexpected tool ${name}`);
    });

    const session = new ReplSession({ driver });
    try {
      const res = await session.executeCell(`
        const a = await cua.getApp("WinA");
        const b = await cua.getApp("WinB");
        const shotA = await a.getScreenshot({ emit: false });
        const shotB = await b.getScreenshot({ emit: false });

        const captureErr = async (fn) => {
          try {
            await fn();
            return "NONE";
          } catch (err) {
            return err.name + ":" + err.message;
          }
        };

        const menuRefusal = await captureErr(() => a.invokeMenu(["File", "Export"]));
        const dragRefusal = await captureErr(() => a.drag({ captureId: shotA.captureId, x: 10, y: 10 }, { x: 80, y: 80 }));
        const crossDrag = await captureErr(() => a.drag({ captureId: shotA.captureId, x: 10, y: 10 }, { captureId: shotB.captureId, x: 80, y: 80 }));
        const zoomClick = await captureErr(() => a.click({ fromZoom: true, x: 10, y: 10 }));
        const zoomDrag = await captureErr(() => a.drag({ fromZoom: true, x: 10, y: 10 }, { x: 50, y: 50 }));

        ({ menuRefusal, dragRefusal, crossDrag, zoomClick, zoomDrag })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /menuRefusal: 'DriverActionError:.*background_unavailable/);
      assert.match(res.valueText ?? "", /dragRefusal: 'DriverActionError:.*background_unavailable/);
      assert.match(res.valueText ?? "", /crossDrag: 'CaptureWindowMismatchError:/);
      assert.match(res.valueText ?? "", /zoomClick: 'ZoomContextMissingError:/);
      assert.match(res.valueText ?? "", /zoomDrag: 'ZoomContextMissingError:/);
      assert.equal(menuCalls.length, 1);
      assert.equal(menuCalls[0]?.["delivery_mode"], "background");
      assert.equal(dragCalls.length, 1);
      assert.equal(dragCalls[0]?.["delivery_mode"], "background");

      phase = 2;
      const staleRes = await session.executeCell(`
        await a.getAXState({ emit: false });
        const captureName = async (fn) => {
          try { await fn(); return "NONE"; } catch (err) { return err.name; }
        };
        ({
          setValue: await captureName(() => a.setValue(2, "x")),
          doubleClick: await captureName(() => a.doubleClick(2)),
          rightClick: await captureName(() => a.rightClick(2)),
          scroll: await captureName(() => a.scroll(2, { direction: "down" })),
          hotkey: await captureName(() => a.hotkey(["cmd", "a"], { ref: 2 })),
        })
      `);
      assert.equal(staleRes.ok, true, staleRes.errorText);
      assert.match(staleRes.valueText ?? "", /setValue: 'StaleElementRefError'/);
      assert.match(staleRes.valueText ?? "", /doubleClick: 'StaleElementRefError'/);
      assert.match(staleRes.valueText ?? "", /rightClick: 'StaleElementRefError'/);
      assert.match(staleRes.valueText ?? "", /scroll: 'StaleElementRefError'/);
      assert.match(staleRes.valueText ?? "", /hotkey: 'StaleElementRefError'/);
    } finally {
      await session.close();
    }
  });

  it("supports app.verifyState with 3-value verdicts, screenshot capture, and tool capability checks", async () => {
    const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    const verifyCalls: Array<Record<string, unknown>> = [];
    let callNum = 0;

    const driver = createMockDriver((name, args) => {
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [{ name: "VerifyApp", pid: 700, running: true, active: true, bundle_id: "com.example.Verify" }],
          },
        };
      }
      if (name === "list_windows") {
        return {
          content: [],
          structuredContent: {
            windows: [
              {
                window_id: 7000,
                pid: 700,
                app_name: "VerifyApp",
                title: "Main",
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
        return {
          content: [],
          structuredContent: {
            snapshot_id: "s00000700",
            ui_tree_revision: 1,
            window_title: "Main",
            elements: [],
            observations: [],
          },
        };
      }
      if (name === "verify_state") {
        verifyCalls.push(args);
        callNum += 1;
        if (callNum === 1) {
          return {
            content: [
              { type: "text", text: "all satisfied" },
              { type: "image", mimeType: "image/png", data: pngBase64 },
            ],
            structuredContent: {
              status: "satisfied",
              predicates: [{ status: "satisfied" }, { status: "satisfied" }],
              capture_id: "drv_verify_cap_1",
              screenshot_width: 640,
              screenshot_height: 480,
              screenshot_scale: 2,
            },
          };
        }
        return {
          content: [{ type: "text", text: "non-exhaustive AX tree" }],
          structuredContent: {
            status: "unknown",
            predicates: [{ status: "unknown", reason: "tree_truncated" }],
          },
        };
      }
      throw new Error(`Unexpected tool ${name}`);
    });

    const session = new ReplSession({ driver });
    try {
      const c1 = await session.executeCell(`
        const app = await cua.getApp("VerifyApp");
        const v1 = await app.verifyState(
          [
            { element: { selector: { role: "AXButton", labelContains: "Save" }, exists: true, enabled: true, valueEquals: "ok" } },
            { window: { exists: true, bounds: { x: 0, y: 0, width: 640, height: 480, tolerancePx: 10 } } },
          ],
          { stableSamples: 3, timeoutMs: 4000, includeScreenshot: true },
        );
        const v2 = await app.verifyState(
          [{ element: { selector: { role: "AXButton", labelContains: "Save" }, enabled: true } }],
          { emit: false },
        );
        let invalidExistsErr = "";
        try {
          await app.verifyState([{ element: { selector: { role: "AXButton" }, exists: false } }]);
        } catch (err) {
          invalidExistsErr = err.name;
        }
        ({
          v1Status: v1.status,
          v1Satisfied: v1.satisfied,
          v1CaptureId: v1.screenshot?.captureId,
          v2Status: v2.status,
          v2Satisfied: v2.satisfied,
          invalidExistsErr,
        })
      `);
      assert.equal(c1.ok, true, c1.errorText);
      assert.match(c1.valueText ?? "", /v1Status: 'satisfied'/);
      assert.match(c1.valueText ?? "", /v1Satisfied: true/);
      assert.match(c1.valueText ?? "", /v1CaptureId: 'cap_1'/);
      assert.match(c1.valueText ?? "", /v2Status: 'unknown'/);
      assert.match(c1.valueText ?? "", /v2Satisfied: false/);
      assert.match(c1.valueText ?? "", /invalidExistsErr: 'InvalidVerifyPredicateError'/);

      const mcpResult = formatCellResult(c1, session.outputLimits);
      assert.equal(
        mcpResult.content.some((block) => block.type === "image"),
        true,
      );

      assert.deepEqual(verifyCalls[0], {
        pid: 700,
        window_id: 7000,
        expect: [
          {
            element: {
              selector: { role: "AXButton", label_contains: "Save" },
              exists: true,
              enabled: true,
              value_equals: "ok",
            },
          },
          {
            window: {
              exists: true,
              bounds: { x: 0, y: 0, width: 640, height: 480, tolerance_px: 10 },
            },
          },
        ],
        stable_samples: 3,
        timeout_ms: 4000,
        include_screenshot: true,
      });
    } finally {
      await session.close();
    }

    const minimalDriver = createMockDriver(
      (name) => {
        if (name === "list_apps") {
          return {
            content: [],
            structuredContent: {
              apps: [{ name: "MinApp", pid: 800, running: true, active: true }],
            },
          };
        }
        if (name === "list_windows") {
          return {
            content: [],
            structuredContent: {
              windows: [
                {
                  window_id: 8000,
                  pid: 800,
                  app_name: "MinApp",
                  title: "Min",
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
          return {
            content: [],
            structuredContent: {
              snapshot_id: "s00000800",
              ui_tree_revision: 1,
              window_title: "Min",
              elements: [],
              observations: [],
            },
          };
        }
        throw new Error(`Unexpected tool ${name}`);
      },
      ["list_apps", "list_windows", "get_window_state", "click", "type_text", "press_key"],
    );

    const minSession = new ReplSession({ driver: minimalDriver });
    try {
      const res = await minSession.executeCell(`
        const helpText = await cua.help();
        const app = await cua.getApp("MinApp");
        let missingErr = "";
        try {
          await app.invokeMenu(["File", "Save"]);
        } catch (err) {
          missingErr = err.name;
        }
        ({ hasInvokeMenuInHelp: helpText.includes("app.invokeMenu"), missingErr })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /hasInvokeMenuInHelp: false/);
      assert.match(res.valueText ?? "", /missingErr: 'UnsupportedDriverFeatureError'/);
    } finally {
      await minSession.close();
    }
  });
});
