import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { detectDriverCapabilities } from "../src/driver/capabilities.ts";
import type { DriverBridge } from "../src/driver/client.ts";
import { formatCellResult } from "../src/server/mcp-server.ts";
import { ReplSession } from "../src/server/session.ts";

const FULL_TOOLS = [
  "list_apps",
  "list_windows",
  "get_window_state",
  "launch_app",
  "click",
  "type_text",
  "press_key",
  "get_browser_state",
  "browser_prepare",
  "browser_navigate",
  "browser_click",
  "browser_type",
  "browser_pointer",
  "end_session",
] as const;

function createMockDriver(
  handler: (name: string, args: Record<string, unknown>) => CallToolResult,
): DriverBridge {
  const caps = detectDriverCapabilities(FULL_TOOLS.map((name) => ({ name })));
  let connected = false;
  return {
    sessionLabel: "test-browser-session",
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

describe("browser tab APIs, semantic_v2, and lifecycle isolation", () => {
  it("prepares isolated browser, selects tab with initial semantic_v2 state, fills form, clicks submit, and navigates", async () => {
    let tabUrl = "https://app.test/form";
    let inputVal = "";
    let statusText = "Idle";
    let snapSeq = 1;
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];

    const driver = createMockDriver((name, args) => {
      calls.push({ name, args });
      if (name === "browser_prepare") {
        assert.equal(args["allow_launch"], true);
        assert.equal(args["session"], "test-browser-session");
        return {
          content: [],
          structuredContent: {
            status: "ok",
            prepared: true,
            prepared_pid: 9001,
          },
        };
      }
      if (name === "list_windows") {
        return {
          content: [],
          structuredContent: {
            windows: [
              {
                window_id: 9100,
                pid: 9001,
                app_name: "Google Chrome",
                title: "Test Form",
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
      if (name === "get_browser_state") {
        if (args["pid"] !== undefined && args["window_id"] !== undefined) {
          return {
            content: [],
            structuredContent: {
              status: "ok",
              mode: "bind",
              target_id: "bt-iso-1",
              tabs: [
                {
                  tab_id: "tab-iso-1",
                  url: tabUrl,
                  title: tabUrl.endsWith("/done") ? "Done" : "Form",
                  active: true,
                },
              ],
            },
          };
        }
        const sid = `p${snapSeq++}`;
        if (tabUrl.endsWith("/done")) {
          return {
            content: [],
            structuredContent: {
              status: "ok",
              mode: "snapshot",
              page: { url: tabUrl, title: "Done" },
              snapshot: { id: sid, format: "semantic_v2", complete: true, continuation: null },
              outline: '- heading "Complete"\n- button "Home"',
              refs: [
                {
                  ref: `${sid}:0`,
                  role: "button",
                  name: "Home",
                  actions: ["click", "pointer"],
                  visibility: "in_viewport",
                  states: {},
                },
              ],
              content_refs: [
                {
                  ref: `${sid}:1`,
                  role: "heading",
                  name: "Complete",
                  actions: [],
                  visibility: "in_viewport",
                  states: {},
                },
              ],
            },
          };
        }
        return {
          content: [],
          structuredContent: {
            status: "ok",
            mode: "snapshot",
            page: { url: tabUrl, title: "Form" },
            snapshot: { id: sid, format: "semantic_v2", complete: true, continuation: null },
            outline: `- textbox "Query"\n- button "Submit"\n- status "${statusText}"`,
            refs: [
              {
                ref: `${sid}:0`,
                role: "textbox",
                name: "Query",
                value: inputVal,
                actions: ["type", "pointer"],
                visibility: "in_viewport",
                states: { editable: "plaintext" },
              },
              {
                ref: `${sid}:1`,
                role: "button",
                name: "Submit",
                actions: ["click", "pointer"],
                visibility: "in_viewport",
                states: {},
              },
            ],
            content_refs: [
              {
                ref: `${sid}:2`,
                role: "status",
                name: statusText,
                actions: [],
                visibility: "in_viewport",
                states: {},
              },
            ],
          },
        };
      }
      if (name === "browser_type") {
        inputVal = String(args["text"] ?? "");
        return { content: [], structuredContent: { effect: "confirmed", summary: "typed" } };
      }
      if (name === "browser_click") {
        statusText = `Submitted: ${inputVal}`;
        return { content: [], structuredContent: { effect: "confirmed", summary: "clicked" } };
      }
      if (name === "browser_navigate") {
        tabUrl = String(args["url"] ?? "");
        return {
          content: [],
          structuredContent: { status: "ok", url: tabUrl, refs_invalidated: true },
        };
      }
      throw new Error(`Unexpected tool ${name}`);
    });

    const session = new ReplSession({ driver });
    try {
      const c1 = await session.executeCell(`
        const browser = await cua.prepareBrowser({ mode: "isolated_new" });
        const tab = await browser.getTab("https://app.test/form");
      `);
      assert.equal(c1.ok, true);
      assert.equal(c1.observations.length, 2);
      assert.match(c1.observations[1]?.text ?? "", /\[p1:0\] textbox "Query"/);
      assert.match(c1.observations[1]?.text ?? "", /\[p1:1\] button "Submit"/);

      const c2 = await session.executeCell(`
        const field = await tab.getByRole("textbox", { name: "Query" });
        const btn = await tab.getByRole("button", { name: "Submit" });
        await tab.typeText(field, "한글 검색", { replace: true });
        await tab.click(btn);
        const after = await tab.getState({ emit: false });
        const status = after.contentElements.find(e => e.role === "status")?.name;
        await tab.goto("https://app.test/done");
        let staleErr = "";
        try {
          await tab.click(btn);
        } catch (err) {
          staleErr = err.name;
        }
        const nextState = await tab.getState({ emit: false });
        const homeBtn = await tab.getByRole("button", { name: "Home" });
        ({ status, staleErr, nextTitle: nextState.title, homeRef: homeBtn.ref })
      `);
      assert.equal(c2.ok, true);
      assert.match(c2.valueText ?? "", /Submitted: 한글 검색/);
      assert.match(c2.valueText ?? "", /staleErr: 'StalePageRefError'/);
      assert.match(c2.valueText ?? "", /nextTitle: 'Done'/);
      assert.match(c2.valueText ?? "", /homeRef: 'p3:0'/);
    } finally {
      await session.close();
    }
  });

  it("rejects ambiguous URLs, cross-tab refs/captures, stale captures, and scales screenshot coordinates to viewport CSS px", async () => {
    const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    const clickArgs: Array<Record<string, unknown>> = [];
    const pointerArgs: Array<Record<string, unknown>> = [];

    const driver = createMockDriver((name, args) => {
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [
              { name: "Google Chrome", pid: 700, running: true, active: true, bundle_id: "com.google.Chrome" },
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
                window_id: 7001,
                pid: 700,
                app_name: "Google Chrome",
                title: "Two Tabs",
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
      if (name === "get_browser_state") {
        if (args["pid"] !== undefined) {
          return {
            content: [],
            structuredContent: {
              status: "ok",
              target_id: "bt-700",
              tabs: [
                { tab_id: "tab-a", url: "https://dup.example/page", title: "Tab A", active: true },
                { tab_id: "tab-b", url: "https://dup.example/page", title: "Tab B", active: false },
              ],
            },
          };
        }
        if (args["include_screenshot"] === true && args["include_snapshot"] === false) {
          return {
            content: [{ type: "image", mimeType: "image/png", data: pngBase64 }],
            structuredContent: {
              status: "ok",
              screenshot: {
                width: 600,
                height: 400,
                viewport_css_width: 1200,
                viewport_css_height: 800,
                pixel_to_css_scale_x: 2,
                pixel_to_css_scale_y: 2,
                mime_type: "image/png",
              },
            },
          };
        }
        const isA = args["tab_id"] === "tab-a";
        const refId = isA ? "pa1:0" : "pb1:0";
        return {
          content: [],
          structuredContent: {
            status: "ok",
            page: { url: "https://dup.example/page", title: isA ? "Tab A" : "Tab B" },
            snapshot: { id: isA ? "pa1" : "pb1", format: "semantic_v2", complete: true, continuation: null },
            outline: "",
            refs: [
              {
                ref: refId,
                role: "button",
                name: isA ? "Alpha" : "Beta",
                actions: ["click", "pointer"],
                visibility: "in_viewport",
                states: {},
              },
            ],
            content_refs: [],
          },
        };
      }
      if (name === "browser_click") {
        clickArgs.push(args);
        return { content: [], structuredContent: { effect: "confirmed" } };
      }
      if (name === "browser_pointer") {
        pointerArgs.push(args);
        return { content: [], structuredContent: { effect: "confirmed" } };
      }
      if (name === "browser_navigate") {
        return { content: [], structuredContent: { status: "ok", url: String(args["url"]), refs_invalidated: true } };
      }
      throw new Error(`Unexpected tool ${name}`);
    });

    const session = new ReplSession({ driver });
    try {
      const c1 = await session.executeCell(`
        const amb = await cua.getTab("https://dup.example/page");
        const tabA = await cua.getTab("tab-a");
        const tabB = await cua.getTab("tab-b");
        const btnA = await tabA.getByRole("button", { name: "Alpha" });
        const shotA = await tabA.getScreenshot();
        ({ ambStatus: amb.status, ambCount: amb.candidates.length, capA: shotA.captureId })
      `);
      assert.equal(c1.ok, true);
      assert.match(c1.valueText ?? "", /ambStatus: 'ambiguous'/);
      assert.match(c1.valueText ?? "", /ambCount: 2/);
      const mcp = formatCellResult(c1, session.outputLimits);
      assert.equal(mcp.content.some((b) => b.type === "image"), true);

      const c2 = await session.executeCell(`
        await tabA.click({ captureId: shotA.captureId, x: 100, y: 50 });
        await tabA.scroll("viewport", { direction: "down", amount: 300 });
        let crossRefErr = "";
        try { await tabB.click(btnA); } catch (e) { crossRefErr = e.name; }
        let crossRawRefErr = "";
        try { await tabB.click("pa1:0"); } catch (e) { crossRawRefErr = e.name; }
        let crossCapErr = "";
        try { await tabB.click({ captureId: shotA.captureId, x: 10, y: 10 }); } catch (e) { crossCapErr = e.name; }
        await tabA.goto("https://dup.example/other");
        let staleCapErr = "";
        try { await tabA.click({ captureId: shotA.captureId, x: 10, y: 10 }); } catch (e) { staleCapErr = e.name; }
        ({ crossRefErr, crossRawRefErr, crossCapErr, staleCapErr })
      `);
      assert.equal(c2.ok, true);
      assert.match(c2.valueText ?? "", /crossRefErr: 'CrossTabRefError'/);
      assert.match(c2.valueText ?? "", /crossRawRefErr: 'CrossTabRefError'/);
      assert.match(c2.valueText ?? "", /crossCapErr: 'CaptureTabMismatchError'/);
      assert.match(c2.valueText ?? "", /staleCapErr: 'StaleCaptureError'/);

      assert.equal(clickArgs.length, 1);
      assert.equal(clickArgs[0]?.["tab_id"], "tab-a");
      assert.equal(clickArgs[0]?.["x"], 200);
      assert.equal(clickArgs[0]?.["y"], 100);
      assert.equal(clickArgs[0]?.["delivery_mode"], "background");

      assert.equal(pointerArgs.length, 1);
      assert.equal(pointerArgs[0]?.["action"], "scroll");
      assert.equal(pointerArgs[0]?.["delta_y"], 300);
      assert.equal(pointerArgs[0]?.["session"], "test-browser-session");
    } finally {
      await session.close();
    }
  });

  it("reports preparation requirements without auto-fallback when existing profile lacks consent, while keeping native apps usable", async () => {
    const calledTools: string[] = [];

    const driver = createMockDriver((name, args) => {
      calledTools.push(name);
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [
              { name: "Google Chrome", pid: 800, running: true, active: false, bundle_id: "com.google.Chrome" },
              { name: "Finder", pid: 801, running: true, active: true, bundle_id: "com.apple.finder" },
            ],
          },
        };
      }
      if (name === "list_windows") {
        const all = [
          {
            window_id: 8001,
            pid: 800,
            app_name: "Google Chrome",
            title: "User Profile",
            layer: 0,
            z_index: 1,
            is_on_screen: true,
            on_current_space: true,
            space_ids: [1],
            current_space_id: 1,
          },
          {
            window_id: 8002,
            pid: 801,
            app_name: "Finder",
            title: "Desktop",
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
      if (name === "get_browser_state") {
        return {
          content: [],
          structuredContent: {
            status: "refused",
            refusal: {
              code: "browser_consent_required",
              message: "Existing profile requires explicit grant.",
              detail: {
                reason: "consumer_profile_endpoint_requires_grant",
                supported_strategies: ["existing_profile"],
              },
            },
          },
        };
      }
      if (name === "get_window_state") {
        return {
          content: [],
          structuredContent: {
            snapshot_id: "s00000010",
            ui_tree_revision: 1,
            window_title: "Desktop",
            elements: [
              {
                element_index: 0,
                element_token: "s00000010:0",
                role: "AXWindow",
                label: "Desktop",
                depth: 0,
                frame: { x: 0, y: 0, w: 800, h: 600 },
                actions: ["AXRaise"],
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
        const br = await cua.getBrowser("Google Chrome");
        let tabErr = "";
        try {
          await cua.getTab("https://example.com");
        } catch (err) {
          tabErr = err.name + ": " + err.message;
        }
        const finder = await cua.getApp("Finder");
        ({ browserStatus: br.status, browserCode: br.code, tabErr, finderWin: finder.windowId })
      `);
      assert.equal(res.ok, true);
      assert.match(res.valueText ?? "", /browserStatus: 'needs_prepare'/);
      assert.match(res.valueText ?? "", /browserCode: 'browser_consent_required'/);
      assert.match(res.valueText ?? "", /BrowserPrepareRequiredError/);
      assert.match(res.valueText ?? "", /finderWin: 8002/);
      assert.equal(calledTools.includes("browser_prepare"), false);
      assert.equal(calledTools.includes("click"), false);
      assert.equal(calledTools.includes("type_text"), false);
    } finally {
      await session.close();
    }
  });
});
