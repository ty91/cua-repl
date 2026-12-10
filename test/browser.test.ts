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
  "page",
  "get_browser_state",
  "browser_prepare",
  "browser_navigate",
  "browser_click",
  "browser_type",
  "browser_pointer",
  "browser_select",
  "browser_dialog",
  "browser_set_input_files",
  "browser_download",
  "browser_motion_policy",
  "end_session",
] as const;

function createMockDriver(
  handler: (name: string, args: Record<string, unknown>) => CallToolResult,
  tools: readonly string[] = FULL_TOOLS,
): DriverBridge {
  const caps = detectDriverCapabilities(tools.map((name) => ({ name })));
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

  it("supports Stage 5 browser actions (select, dialog, files, download, pointer gestures, motion policy) and app.readPage", async () => {
    const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];

    const driver = createMockDriver((name, args) => {
      calls.push({ name, args });
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [
              { name: "Google Chrome", pid: 900, running: true, active: true, bundle_id: "com.google.Chrome" },
              { name: "Safari", pid: 901, running: true, active: false, bundle_id: "com.apple.Safari" },
            ],
          },
        };
      }
      if (name === "list_windows") {
        const all = [
          {
            window_id: 9001,
            pid: 900,
            app_name: "Google Chrome",
            title: "Widgets",
            layer: 0,
            z_index: 1,
            is_on_screen: true,
            on_current_space: true,
            space_ids: [1],
            current_space_id: 1,
          },
          {
            window_id: 9002,
            pid: 901,
            app_name: "Safari",
            title: "Docs",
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
            snapshot_id: "s00000901",
            ui_tree_revision: 1,
            window_title: "Docs",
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
              target_id: "bt-900",
              tabs: [
                { tab_id: "tab-w", url: "https://widgets.test/", title: "Widgets", active: true },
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
                width: 500,
                height: 400,
                viewport_css_width: 1000,
                viewport_css_height: 800,
                pixel_to_css_scale_x: 2,
                pixel_to_css_scale_y: 2,
                mime_type: "image/png",
              },
            },
          };
        }
        return {
          content: [],
          structuredContent: {
            status: "ok",
            page: { url: "https://widgets.test/", title: "Widgets" },
            snapshot: { id: "pw1", format: "semantic_v2", complete: true, continuation: null },
            outline: "",
            refs: [
              { ref: "pw1:0", role: "combobox", name: "Plan", actions: ["select", "pointer"], visibility: "in_viewport", states: {} },
              { ref: "pw1:1", role: "button", name: "Prompt", actions: ["click", "pointer"], visibility: "in_viewport", states: {} },
              { ref: "pw1:2", role: "button", name: "Upload", actions: ["pointer"], visibility: "in_viewport", states: {} },
              { ref: "pw1:3", role: "link", name: "Export CSV", actions: ["click", "pointer"], visibility: "in_viewport", states: {} },
              { ref: "pw1:4", role: "generic", name: "Card A", actions: ["pointer"], visibility: "in_viewport", states: {} },
              { ref: "pw1:5", role: "generic", name: "Drop Zone", actions: ["pointer"], visibility: "in_viewport", states: {} },
            ],
            content_refs: [],
          },
        };
      }
      if (name === "browser_click") {
        return {
          content: [],
          structuredContent: {
            effect: "unverifiable",
            summary:
              "clicked (24, 18) in tab-w; its handler opened a prompt dialog that is blocking the page. Inspect and resolve it with browser_dialog (dialog_id dlg-42) before any other action on this tab",
          },
        };
      }
      if (name === "browser_dialog") {
        if (args["action"] === "inspect") {
          return {
            content: [],
            structuredContent: {
              present: true,
              dialog_id: "dlg-42",
              kind: "prompt",
              resolvable: true,
              default_prompt: "000",
            },
          };
        }
        return {
          content: [],
          structuredContent: { action: args["action"], dialog_id: args["dialog_id"], kind: "prompt", status: "ok" },
        };
      }
      if (name === "browser_select") {
        return { content: [], structuredContent: { effect: "confirmed", selected: "Pro", changed: true } };
      }
      if (name === "browser_set_input_files") {
        return { content: [], structuredContent: { effect: "confirmed", assigned_count: 2 } };
      }
      if (name === "browser_download") {
        return { content: [], structuredContent: { effect: "confirmed", completed: true, bytes: 1024 } };
      }
      if (name === "browser_pointer") {
        return { content: [], structuredContent: { effect: "confirmed", summary: `${args["action"]} ok` } };
      }
      if (name === "browser_motion_policy") {
        return { content: [], structuredContent: { effect: "confirmed", mode: args["mode"] } };
      }
      if (name === "page") {
        if (args["action"] === "get_text") {
          return {
            content: [{ type: "text", text: "Safari Documentation" }],
            structuredContent: {
              source: "ax_fallback",
              text: "Safari Documentation",
              truncated: true,
              fallback_error: "applescript_denied",
            },
          };
        }
        return {
          content: [],
          structuredContent: {
            source: "javascript",
            elements: [{ tag: "a", href: "https://example.com", text: "Home" }],
            truncated: false,
          },
        };
      }
      throw new Error(`Unexpected tool ${name}`);
    });

    const session = new ReplSession({ driver });
    try {
      const res = await session.executeCell(`
        const tab = await cua.getTab("tab-w");
        const shot = await tab.getScreenshot({ emit: false });
        const sel = await tab.select("pw1:0", { label: "Pro" });
        const clickDlg = await tab.click("pw1:1");
        const inspected = await tab.dialog("inspect");
        const accepted = await tab.dialog("accept", { dialogId: inspected.dialogId, promptText: "777" });
        const filesRes = await tab.setInputFiles("pw1:2", ["/tmp/a.png", "/tmp/b.png"]);
        const dlRes = await tab.download("pw1:3", { destinationRoot: "/tmp/downloads", timeoutMs: 15000 });
        await tab.hover("pw1:4");
        await tab.rightClick({ captureId: shot.captureId, x: 50, y: 60 });
        await tab.doubleClick("pw1:4", { inputRoute: "dom_event" });
        await tab.drag("pw1:4", "pw1:5");
        await tab.drag({ captureId: shot.captureId, x: 10, y: 20 }, { x: 100, y: 120 });
        const motion = await tab.setMotionPolicy("reduce");

        const safari = await cua.getApp("Safari");
        const pageText = await safari.readPage({ action: "get_text", emit: false });
        const pageDom = await safari.readPage({ action: "query_dom", cssSelector: "a", attributes: ["href"] });

        ({
          selected: sel.details?.selected,
          clickDialogId: clickDlg.dialog?.dialog_id,
          clickDialogKind: clickDlg.dialog?.kind,
          inspectedOpen: inspected.open,
          inspectedType: inspected.type,
          inspectedDefault: inspected.defaultPrompt,
          acceptedResolved: accepted.resolved,
          filesTargetKeys: Object.keys(filesRes.target),
          dlBytes: dlRes.details?.bytes,
          motionMode: motion.details?.mode,
          safariSource: pageText.source,
          safariFallbackErr: pageText.fallbackError,
          safariTruncated: pageText.truncated,
          domCount: pageDom.elements?.length,
        })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /selected: 'Pro'/);
      assert.match(res.valueText ?? "", /clickDialogId: 'dlg-42'/);
      assert.match(res.valueText ?? "", /clickDialogKind: 'prompt'/);
      assert.match(res.valueText ?? "", /inspectedOpen: true/);
      assert.match(res.valueText ?? "", /inspectedType: 'prompt'/);
      assert.match(res.valueText ?? "", /inspectedDefault: '000'/);
      assert.match(res.valueText ?? "", /acceptedResolved: true/);
      assert.match(res.valueText ?? "", /dlBytes: 1024/);
      assert.match(res.valueText ?? "", /motionMode: 'reduce'/);
      assert.match(res.valueText ?? "", /safariSource: 'ax_fallback'/);
      assert.match(res.valueText ?? "", /safariFallbackErr: 'applescript_denied'/);
      assert.match(res.valueText ?? "", /safariTruncated: true/);
      assert.match(res.valueText ?? "", /domCount: 1/);

      const selectCall = calls.find((c) => c.name === "browser_select")?.args;
      assert.deepEqual(selectCall, {
        target_id: "bt-900",
        tab_id: "tab-w",
        ref: "pw1:0",
        label: "Pro",
        session: "test-browser-session",
      });
      const dialogCalls = calls.filter((c) => c.name === "browser_dialog").map((c) => c.args);
      assert.equal(dialogCalls.length, 2);
      assert.equal(dialogCalls[1]?.["dialog_id"], "dlg-42");
      assert.equal(dialogCalls[1]?.["prompt_text"], "777");
      const filesCall = calls.find((c) => c.name === "browser_set_input_files")?.args;
      assert.deepEqual(filesCall?.["files"], ["/tmp/a.png", "/tmp/b.png"]);
      const dlCall = calls.find((c) => c.name === "browser_download")?.args;
      assert.equal(dlCall?.["destination_root"], "/tmp/downloads");
      assert.equal(dlCall?.["timeout_ms"], 15000);

      const pointerCalls = calls.filter((c) => c.name === "browser_pointer").map((c) => c.args);
      assert.equal(pointerCalls.length, 5);
      assert.equal(pointerCalls[0]?.["action"], "hover");
      assert.equal(pointerCalls[0]?.["ref"], "pw1:4");
      assert.equal(pointerCalls[1]?.["action"], "right_click");
      assert.equal(pointerCalls[1]?.["x"], 100);
      assert.equal(pointerCalls[1]?.["y"], 120);
      assert.equal(pointerCalls[2]?.["action"], "double_click");
      assert.equal(pointerCalls[2]?.["input_route"], "dom_event");
      assert.equal(pointerCalls[3]?.["action"], "drag");
      assert.equal(pointerCalls[3]?.["ref"], "pw1:4");
      assert.equal(pointerCalls[3]?.["destination_ref"], "pw1:5");
      assert.equal(pointerCalls[4]?.["action"], "drag");
      assert.equal(pointerCalls[4]?.["x"], 20);
      assert.equal(pointerCalls[4]?.["y"], 40);
      assert.equal(pointerCalls[4]?.["to_x"], 200);
      assert.equal(pointerCalls[4]?.["to_y"], 240);

      const pageCalls = calls.filter((c) => c.name === "page").map((c) => c.args);
      assert.deepEqual(pageCalls[1], {
        pid: 901,
        window_id: 9002,
        action: "query_dom",
        session: "test-browser-session",
        css_selector: "a",
        attributes: ["href"],
      });
    } finally {
      await session.close();
    }
  });

  it("enforces Stage 5 validation guards, stale/cross-tab checks, and capability checks", async () => {
    const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    const driver = createMockDriver((name, args) => {
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [{ name: "Google Chrome", pid: 950, running: true, active: true, bundle_id: "com.google.Chrome" }],
          },
        };
      }
      if (name === "list_windows") {
        return {
          content: [],
          structuredContent: {
            windows: [
              {
                window_id: 9501,
                pid: 950,
                app_name: "Google Chrome",
                title: "Two",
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
              target_id: "bt-950",
              tabs: [
                { tab_id: "t1", url: "https://a.test/", title: "A", active: true },
                { tab_id: "t2", url: "https://b.test/", title: "B", active: false },
              ],
            },
          };
        }
        if (args["include_screenshot"] === true) {
          return {
            content: [{ type: "image", mimeType: "image/png", data: pngBase64 }],
            structuredContent: {
              status: "ok",
              screenshot: {
                width: 400,
                height: 300,
                viewport_css_width: 400,
                viewport_css_height: 300,
                pixel_to_css_scale_x: 1,
                pixel_to_css_scale_y: 1,
                mime_type: "image/png",
              },
            },
          };
        }
        const isOne = args["tab_id"] === "t1";
        return {
          content: [],
          structuredContent: {
            status: "ok",
            page: { url: isOne ? "https://a.test/" : "https://b.test/", title: isOne ? "A" : "B" },
            snapshot: { id: isOne ? "p10" : "p20", format: "semantic_v2", complete: true, continuation: null },
            outline: "",
            refs: [
              { ref: isOne ? "p10:0" : "p20:0", role: "button", name: "Btn", actions: ["pointer"], visibility: "in_viewport", states: {} },
            ],
            content_refs: [],
          },
        };
      }
      throw new Error(`Unexpected tool ${name}`);
    });

    const session = new ReplSession({ driver });
    try {
      const res = await session.executeCell(`
        const t1 = await cua.getTab("t1");
        const t2 = await cua.getTab("t2");
        const shot1 = await t1.getScreenshot({ emit: false });
        const shot2 = await t2.getScreenshot({ emit: false });
        const capture = async (fn) => {
          try { await fn(); return "NONE"; } catch (e) { return e.name; }
        };
        ({
          badSelectBoth: await capture(() => t1.select("p10:0", { label: "A", value: "a" })),
          badDialogNoId: await capture(() => t1.dialog("accept")),
          badDialogPromptDismiss: await capture(() => t1.dialog("dismiss", { dialogId: "d1", promptText: "x" })),
          badFilesRel: await capture(() => t1.setInputFiles("p10:0", ["relative.txt"])),
          badDownloadRel: await capture(() => t1.download("p10:0", { destinationRoot: "downloads" })),
          badDomEventCoords: await capture(() => t1.hover({ captureId: shot1.captureId, x: 10, y: 10 }, { inputRoute: "dom_event" })),
          crossSelect: await capture(() => t1.select("p20:0", { label: "X" })),
          crossDragRef: await capture(() => t1.drag("p10:0", "p20:0")),
          crossDragCap: await capture(() => t1.drag({ captureId: shot1.captureId, x: 10, y: 10 }, { captureId: shot2.captureId, x: 20, y: 20 })),
        })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /badSelectBoth: 'InvalidSelectOptionError'/);
      assert.match(res.valueText ?? "", /badDialogNoId: 'InvalidDialogOptionsError'/);
      assert.match(res.valueText ?? "", /badDialogPromptDismiss: 'InvalidDialogOptionsError'/);
      assert.match(res.valueText ?? "", /badFilesRel: 'InvalidInputFilesError'/);
      assert.match(res.valueText ?? "", /badDownloadRel: 'InvalidDownloadOptionsError'/);
      assert.match(res.valueText ?? "", /badDomEventCoords: 'InvalidPointerOptionsError'/);
      assert.match(res.valueText ?? "", /crossSelect: 'CrossTabRefError'/);
      assert.match(res.valueText ?? "", /crossDragRef: 'CrossTabRefError'/);
      assert.match(res.valueText ?? "", /crossDragCap: 'CaptureTabMismatchError'/);
    } finally {
      await session.close();
    }

    const minimalBrowserDriver = createMockDriver(
      (name, args) => {
        if (name === "list_apps") {
          return {
            content: [],
            structuredContent: {
              apps: [{ name: "Google Chrome", pid: 960, running: true, active: true, bundle_id: "com.google.Chrome" }],
            },
          };
        }
        if (name === "list_windows") {
          return {
            content: [],
            structuredContent: {
              windows: [
                {
                  window_id: 9601,
                  pid: 960,
                  app_name: "Google Chrome",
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
        if (name === "get_browser_state") {
          if (args["pid"] !== undefined) {
            return {
              content: [],
              structuredContent: {
                status: "ok",
                target_id: "bt-960",
                tabs: [{ tab_id: "tmin", url: "https://min.test/", title: "Min", active: true }],
              },
            };
          }
          return {
            content: [],
            structuredContent: {
              status: "ok",
              page: { url: "https://min.test/", title: "Min" },
              snapshot: { id: "pm1", format: "semantic_v2", complete: true, continuation: null },
              outline: "",
              refs: [{ ref: "pm1:0", role: "combobox", name: "X", actions: [], visibility: "in_viewport", states: {} }],
              content_refs: [],
            },
          };
        }
        throw new Error(`Unexpected tool ${name}`);
      },
      ["list_apps", "list_windows", "get_browser_state", "browser_navigate", "browser_click", "browser_type"],
    );

    const minSession = new ReplSession({ driver: minimalBrowserDriver });
    try {
      const res = await minSession.executeCell(`
        const helpText = await cua.help();
        const t = await cua.getTab("tmin");
        let missingErr = "";
        try {
          await t.select("pm1:0", { label: "A" });
        } catch (e) {
          missingErr = e.name;
        }
        ({ hasSelectInHelp: helpText.includes("tab.select"), missingErr })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /hasSelectInHelp: false/);
      assert.match(res.valueText ?? "", /missingErr: 'UnsupportedDriverFeatureError'/);
    } finally {
      await minSession.close();
    }
  });
});
