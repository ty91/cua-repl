import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { detectDriverCapabilities } from "../src/driver/capabilities.ts";
import type { DriverBridge } from "../src/driver/client.ts";
import { formatCellResult } from "../src/server/mcp-server.ts";
import { ReplSession } from "../src/server/session.ts";

const FULL_DESKTOP_TOOLS = [
  "list_apps",
  "list_windows",
  "get_window_state",
  "click",
  "type_text",
  "press_key",
  "hotkey",
  "scroll",
  "drag",
  "get_desktop_state",
  "get_screen_size",
  "get_cursor_position",
  "move_cursor",
  "zoom",
  "parse_visual_regions",
  "agent_display",
  "clipboard_read",
  "clipboard_write",
  "end_session",
] as const;

function createMockDriver(
  handler: (name: string, args: Record<string, unknown>) => CallToolResult,
  tools: readonly string[] = FULL_DESKTOP_TOOLS,
): DriverBridge {
  const caps = detectDriverCapabilities(tools.map((name) => ({ name })));
  let connected = false;
  return {
    sessionLabel: "test-desktop-session",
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

describe("Stage 6 desktop, zoom, visual parsing, virtual displays, and clipboard APIs", () => {
  it("supports desktop state, desktop inputs, screen/cursor queries, displays, and clipboard", async () => {
    const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];

    const driver = createMockDriver((name, args) => {
      calls.push({ name, args });
      if (name === "get_desktop_state") {
        return {
          content: [{ type: "image", mimeType: "image/png", data: pngBase64 }],
          structuredContent: {
            capture_id: "drv_desk_1",
            screenshot_width: 1280,
            screenshot_height: 800,
            screenshot_original_width: 2560,
            screenshot_original_height: 1600,
            screen_width: 1440,
            screen_height: 900,
            backing_scale_factor: 2,
          },
        };
      }
      if (name === "get_screen_size") {
        return {
          content: [],
          structuredContent: { width: 1440, height: 900, backing_scale_factor: 2 },
        };
      }
      if (name === "get_cursor_position") {
        return {
          content: [],
          structuredContent: { x: 512, y: 384 },
        };
      }
      if (name === "agent_display") {
        if (args["action"] === "create") {
          return {
            content: [],
            structuredContent: {
              display_id: 77,
              name: args["name"] ?? "Agent Desktop",
              width: args["width"] ?? 1920,
              height: args["height"] ?? 1080,
              x: 1440,
              y: 0,
            },
          };
        }
        if (args["action"] === "list") {
          return {
            content: [],
            structuredContent: {
              displays: [
                { display_id: 77, name: "Work", width: 1600, height: 900, x: 1440, y: 0 },
              ],
            },
          };
        }
        return {
          content: [{ type: "text", text: "removed" }],
          structuredContent: { removed: true },
        };
      }
      if (name === "clipboard_read") {
        return {
          content: [],
          structuredContent: {
            types: ["public.utf8-plain-text"],
            ...(args["include_text"] === true ? { text: "secret-clip" } : {}),
          },
        };
      }
      if (name === "clipboard_write") {
        return {
          content: [],
          structuredContent: { types: ["public.utf8-plain-text"] },
        };
      }
      if (name === "parse_visual_regions") {
        return {
          content: [],
          structuredContent: {
            regions: [
              { kind: "text", text: "Search", confidence: 0.98, bounds: { x: 10, y: 10, w: 80, h: 20 } },
              { kind: "icon", label: "gear", confidence: 0.91, bounds: { x: 200, y: 10, w: 24, h: 24 } },
            ],
          },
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
        const desk = await cua.desktop.getState({ maxDimension: 1280 });
        const size = await cua.desktop.getScreenSize();
        const pos = await cua.desktop.getCursorPosition();
        await cua.desktop.moveCursor(300, 400, { foreground: true });
        await cua.desktop.moveCursor(100, 200, { overlayOnly: true, cursorId: "c1" });
        await cua.desktop.click({ captureId: desk.captureId, x: 120, y: 80 }, { button: "left", count: 2, modifiers: ["cmd"] });
        await cua.desktop.typeText("desktop text", { delayMs: 5 });
        await cua.desktop.pressKey("escape");
        await cua.desktop.hotkey(["cmd", "space"]);
        await cua.desktop.scroll({ captureId: desk.captureId, x: 200, y: 200 }, { direction: "down", amount: 5 });
        await cua.desktop.drag({ captureId: desk.captureId, x: 50, y: 50 }, { x: 300, y: 250 }, { durationMs: 250 });

        const parsed = await cua.parseVisualRegions(desk.captureId, { kinds: ["text", "icon"], maxRegions: 10, minConfidence: 0.8 });

        const created = await cua.displays.create({ width: 1600, height: 900, name: "Work" });
        const listed = await cua.displays.list();
        const removed = await cua.displays.remove(created.displayId);

        const clipMeta = await cua.clipboard.read();
        const clipFull = await cua.clipboard.read({ includeText: true });
        const clipWrite = await cua.clipboard.write({ text: "hello clip" });

        ({
          deskCap: desk.captureId,
          origW: desk.originalWidth,
          sizeW: size.width,
          sizeScale: size.scale,
          posX: pos.x,
          parsedCount: parsed.count,
          displayId: created.displayId,
          listedCount: listed.length,
          removedOk: removed.removed,
          metaHasText: clipMeta.text !== undefined,
          fullText: clipFull.text,
          writeKind: clipWrite.kind,
        })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /deskCap: 'dcap_1'/);
      assert.match(res.valueText ?? "", /origW: 2560/);
      assert.match(res.valueText ?? "", /sizeW: 1440/);
      assert.match(res.valueText ?? "", /sizeScale: 2/);
      assert.match(res.valueText ?? "", /posX: 512/);
      assert.match(res.valueText ?? "", /parsedCount: 2/);
      assert.match(res.valueText ?? "", /displayId: 77/);
      assert.match(res.valueText ?? "", /listedCount: 1/);
      assert.match(res.valueText ?? "", /removedOk: true/);
      assert.match(res.valueText ?? "", /metaHasText: false/);
      assert.match(res.valueText ?? "", /fullText: 'secret-clip'/);
      assert.match(res.valueText ?? "", /writeKind: 'text'/);

      const mcpResult = formatCellResult(res, session.outputLimits);
      assert.equal(
        mcpResult.content.some((block) => block.type === "image"),
        true,
      );

      const moveCalls = calls.filter((c) => c.name === "move_cursor").map((c) => c.args);
      assert.equal(moveCalls.length, 2);
      assert.deepEqual(moveCalls[0], {
        x: 300,
        y: 400,
        session: "test-desktop-session",
        scope: "desktop",
        target: { kind: "desktop", display_id: "primary" },
        delivery_mode: "foreground",
      });
      assert.deepEqual(moveCalls[1], {
        x: 100,
        y: 200,
        session: "test-desktop-session",
        cursor_id: "c1",
      });

      const clickCall = calls.find((c) => c.name === "click")?.args;
      assert.equal(clickCall?.["scope"], "desktop");
      assert.equal(clickCall?.["capture_id"], "drv_desk_1");

      const scrollCall = calls.find((c) => c.name === "scroll")?.args;
      assert.equal(scrollCall?.["scope"], "desktop");
      assert.equal("delivery_mode" in (scrollCall ?? {}), false);

      const parseCall = calls.find((c) => c.name === "parse_visual_regions")?.args;
      assert.deepEqual(parseCall, {
        capture_id: "drv_desk_1",
        session: "test-desktop-session",
        options: { kinds: ["text", "icon"], max_regions: 10, min_confidence: 0.8 },
      });

      const clipReads = calls.filter((c) => c.name === "clipboard_read").map((c) => c.args);
      assert.equal(clipReads[0]?.["include_text"], false);
      assert.equal(clipReads[1]?.["include_text"], true);
    } finally {
      await session.close();
    }
  });

  it("links app.zoom with fromZoom coordinates, enforces window/desktop capture separation, and validates clipboard/parse inputs", async () => {
    const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    const jpegBase64 = Buffer.from([255, 216, 255, 224]).toString("base64");
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];

    const driver = createMockDriver((name, args) => {
      calls.push({ name, args });
      if (name === "list_apps") {
        return {
          content: [],
          structuredContent: {
            apps: [{ name: "Canvas", pid: 410, running: true, active: true, bundle_id: "com.example.Canvas" }],
          },
        };
      }
      if (name === "list_windows") {
        return {
          content: [],
          structuredContent: {
            windows: [
              {
                window_id: 4100,
                pid: 410,
                app_name: "Canvas",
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
        if (args["include_screenshot"] === true) {
          return {
            content: [{ type: "image", mimeType: "image/png", data: pngBase64 }],
            structuredContent: {
              capture_id: "drv_win_4100",
              screenshot_width: 800,
              screenshot_height: 600,
              screenshot_scale: 2,
            },
          };
        }
        return {
          content: [],
          structuredContent: {
            snapshot_id: "s00000410",
            ui_tree_revision: 1,
            window_title: "Main",
            elements: [],
            observations: [],
          },
        };
      }
      if (name === "get_desktop_state") {
        return {
          content: [{ type: "image", mimeType: "image/png", data: pngBase64 }],
          structuredContent: {
            capture_id: "drv_desk_9",
            screenshot_width: 1440,
            screenshot_height: 900,
            backing_scale_factor: 2,
          },
        };
      }
      if (name === "zoom") {
        return {
          content: [{ type: "image", mimeType: "image/jpeg", data: jpegBase64 }],
          structuredContent: { width: 500, height: 300 },
        };
      }
      if (name === "parse_visual_regions") {
        return {
          content: [],
          structuredContent: { regions: [{ kind: "icon", label: "brush", confidence: 0.95 }] },
        };
      }
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: { effect: "confirmed" },
      };
    });

    const session = new ReplSession({ driver });
    try {
      const res = await session.executeCell(`
        const app = await cua.getApp("Canvas");
        const winShot = await app.getScreenshot({ emit: false });
        const deskShot = await cua.desktop.getState({ emit: false });

        await app.moveCursor(100, 120);
        const z = await app.zoom({ x1: 50, y1: 50, x2: 250, y2: 200 });
        await app.click({ fromZoom: true, x: 120, y: 80 });
        await app.typeText("zoomed", { coordinate: { fromZoom: true, x: 130, y: 90 } });
        await app.drag({ fromZoom: true, x: 40, y: 40 }, { x: 180, y: 140 });

        const winParsed = await cua.parseVisualRegions(winShot.captureId, { emit: false });

        const captureErr = async (fn) => {
          try { await fn(); return "NONE"; } catch (e) { return e.name; }
        };

        await app.getScreenshot({ emit: false });

        ({
          zoomReady: z.fromZoomReady,
          zoomMime: z.mimeType,
          winParsedCount: winParsed.count,
          zoomExpiredAfterShot: await captureErr(() => app.click({ fromZoom: true, x: 10, y: 10 })),
          winCapOnDesktop: await captureErr(() => cua.desktop.click({ captureId: winShot.captureId, x: 10, y: 10 })),
          deskCapOnWindow: await captureErr(() => app.click({ captureId: deskShot.captureId, x: 10, y: 10 })),
          tabCapOnParse: await captureErr(() => cua.parseVisualRegions("tcap_1")),
          badClipEmpty: await captureErr(() => cua.clipboard.write({})),
          badClipMultiple: await captureErr(() => cua.clipboard.write({ text: "a", filePath: "/tmp/a" })),
          badClipRelative: await captureErr(() => cua.clipboard.write({ imagePath: "img.png" })),
        })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /zoomReady: true/);
      assert.match(res.valueText ?? "", /zoomMime: 'image\/jpeg'/);
      assert.match(res.valueText ?? "", /winParsedCount: 1/);
      assert.match(res.valueText ?? "", /zoomExpiredAfterShot: 'ZoomContextMissingError'/);
      assert.match(res.valueText ?? "", /winCapOnDesktop: 'CaptureScopeMismatchError'/);
      assert.match(res.valueText ?? "", /deskCapOnWindow: 'CaptureScopeMismatchError'/);
      assert.match(res.valueText ?? "", /tabCapOnParse: 'UnsupportedCaptureScopeError'/);
      assert.match(res.valueText ?? "", /badClipEmpty: 'InvalidClipboardPayloadError'/);
      assert.match(res.valueText ?? "", /badClipMultiple: 'InvalidClipboardPayloadError'/);
      assert.match(res.valueText ?? "", /badClipRelative: 'InvalidClipboardPayloadError'/);

      const moveWin = calls.find((c) => c.name === "move_cursor")?.args;
      assert.deepEqual(moveWin, {
        target: { kind: "window", pid: 410, window_id: 4100 },
        scope: "window",
        x: 100,
        y: 120,
        session: "test-desktop-session",
      });
      const clickZoom = calls.find((c) => c.name === "click")?.args;
      assert.equal(clickZoom?.["from_zoom"], true);
      const typeZoom = calls.find((c) => c.name === "type_text")?.args;
      assert.equal(typeZoom?.["from_zoom"], true);
      const dragZoom = calls.find((c) => c.name === "drag")?.args;
      assert.equal(dragZoom?.["from_zoom"], true);
      const parseWin = calls.find((c) => c.name === "parse_visual_regions")?.args;
      assert.equal(parseWin?.["capture_id"], "drv_win_4100");
    } finally {
      await session.close();
    }

    const minimalDriver = createMockDriver(
      () => ({ content: [] }),
      ["list_apps", "list_windows"],
    );
    const minSession = new ReplSession({ driver: minimalDriver });
    try {
      const res = await minSession.executeCell(`
        const helpText = await cua.help();
        let errName = "";
        try {
          await cua.clipboard.read();
        } catch (e) {
          errName = e.name;
        }
        ({ hasDesktopHelp: helpText.includes("Desktop & Vision:"), hasClipHelp: helpText.includes("Clipboard:"), errName })
      `);
      assert.equal(res.ok, true, res.errorText);
      assert.match(res.valueText ?? "", /hasDesktopHelp: false/);
      assert.match(res.valueText ?? "", /hasClipHelp: false/);
      assert.match(res.valueText ?? "", /errName: 'UnsupportedDriverFeatureError'/);
    } finally {
      await minSession.close();
    }
  });
});
