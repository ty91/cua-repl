import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  AmbiguousAppResult,
  AXAndScreenshotResult,
  AXStateOptions,
  AppClickOptions,
  AppClickTarget,
  AppTarget,
  InputActionOptions,
  LaunchAppOptions,
  NativeActionResult,
  ObservationOptions,
  PressKeyOptions,
  ScreenshotOptions,
  ScreenshotResult,
  WaitForOptions,
  WindowBounds,
  WindowInfo,
} from "../api/cua.ts";
import type { EmittedObservation } from "../worker/protocol.ts";
import {
  getResultText,
  getStructuredContent,
  type DriverBridge,
} from "./client.ts";
import { fetchApps, fetchWindows } from "./discovery.ts";
import {
  formatAXStateText,
  matchesAXCondition,
  parseAXObservations,
  parseRawAXElements,
  WindowAXTracker,
  type AXCondition,
  type AXStateResult,
} from "./native-ax.ts";

interface CapturedScreenshot {
  readonly captureId: string;
  readonly handleId: string;
  readonly windowId: number;
  readonly pid: number;
  readonly driverCaptureId?: string;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly windowBounds?: WindowBounds;
  readonly mimeType: string;
}

interface ManagedAppWindow {
  readonly handleId: string;
  readonly pid: number;
  readonly windowId: number;
  readonly appName: string;
  readonly bundleId?: string;
  readonly tracker: WindowAXTracker;
  latestState: AXStateResult | null;
  closed: boolean;
  closedReason?: string;
}

export class NativeAppError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = code;
    this.code = code;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractImageBlock(
  result: CallToolResult,
): { readonly mimeType: string; readonly dataBase64: string } | null {
  for (const item of result.content) {
    if (item.type === "image" && typeof item.data === "string") {
      return {
        mimeType: typeof item.mimeType === "string" ? item.mimeType : "image/png",
        dataBase64: item.data,
      };
    }
  }
  return null;
}

function parseWindowBounds(value: unknown): WindowBounds | undefined {
  const rec = asRecord(value);
  if (!rec) {
    return undefined;
  }
  if (
    typeof rec["x"] === "number" &&
    typeof rec["y"] === "number" &&
    typeof rec["width"] === "number" &&
    typeof rec["height"] === "number"
  ) {
    return {
      x: rec["x"],
      y: rec["y"],
      width: rec["width"],
      height: rec["height"],
    };
  }
  return undefined;
}

function isWindowIdentityFailure(code: string | undefined, text: string): boolean {
  if (
    code === "window_id_not_found" ||
    code === "window_owner_pid_mismatch" ||
    code === "process_not_found"
  ) {
    return true;
  }
  const lower = text.toLowerCase();
  return (
    lower.includes("window_id_not_found") ||
    lower.includes("window_owner_pid_mismatch") ||
    lower.includes("process_not_found")
  );
}

function extractRefusal(result: CallToolResult): {
  readonly refused: boolean;
  readonly code?: string;
  readonly message: string;
  readonly effect?: string;
} {
  const structured = getStructuredContent(result);
  const refusal = asRecord(structured?.["refusal"]);
  const status = structured?.["status"];
  const effect =
    typeof structured?.["effect"] === "string" ? structured["effect"] : undefined;
  const code =
    typeof refusal?.["code"] === "string"
      ? refusal["code"]
      : typeof structured?.["error_code"] === "string"
        ? structured["error_code"]
        : typeof structured?.["code"] === "string"
          ? structured["code"]
          : undefined;
  const text = getResultText(result);
  const message =
    typeof refusal?.["message"] === "string"
      ? refusal["message"]
      : typeof structured?.["message"] === "string"
        ? structured["message"]
        : text;

  const refused =
    result.isError === true ||
    status === "refused" ||
    effect === "refused" ||
    refusal !== null;

  return {
    refused,
    ...(code !== undefined ? { code } : {}),
    message,
    ...(effect !== undefined ? { effect } : {}),
  };
}

function formatAmbiguousWindows(candidates: readonly WindowInfo[]): string {
  const lines = [
    `Multiple matching windows (${candidates.length}). Pass an explicit windowId or pid to cua.getApp():`,
  ];
  for (const win of candidates) {
    const titlePart = win.title.length > 0 ? ` "${win.title}"` : " (no title)";
    const bundlePart = win.bundleId ? ` [${win.bundleId}]` : "";
    lines.push(
      `- windowId=${win.windowId} pid=${win.pid} ${win.appName}${bundlePart}${titlePart}`,
    );
  }
  return lines.join("\n");
}

function normalizeTarget(target: string | AppTarget): AppTarget {
  if (typeof target === "string") {
    const trimmed = target.trim();
    if (trimmed.includes(".") && !trimmed.includes(" ")) {
      return { bundleId: trimmed, name: trimmed };
    }
    return { name: trimmed };
  }
  return target;
}

export class NativeAppManager {
  private readonly driver: DriverBridge;
  private readonly emit: (observation: EmittedObservation) => void;
  private readonly handles = new Map<string, ManagedAppWindow>();
  private readonly captures = new Map<string, CapturedScreenshot>();
  private nextHandleSeq = 1;
  private nextCaptureSeq = 1;

  constructor(
    driver: DriverBridge,
    emit: (observation: EmittedObservation) => void,
  ) {
    this.driver = driver;
    this.emit = emit;
  }

  clear(): void {
    for (const handle of this.handles.values()) {
      handle.closed = true;
      handle.tracker.invalidateAll();
    }
    this.handles.clear();
    this.captures.clear();
  }

  private getHandleOrThrow(handleId: string): ManagedAppWindow {
    const handle = this.handles.get(handleId);
    if (!handle) {
      throw new NativeAppError(
        "InvalidAppHandleError",
        `App handle "${handleId}" is not valid in this session. Select the window again with cua.getApp().`,
      );
    }
    if (handle.closed) {
      throw new NativeAppError(
        "WindowClosedError",
        `Window ${handle.windowId} (${handle.appName}, pid ${handle.pid}) is no longer valid${handle.closedReason ? ` (${handle.closedReason})` : ""}. Re-select the window with cua.getApp().`,
      );
    }
    return handle;
  }

  private markHandleClosed(handle: ManagedAppWindow, reason: string): void {
    handle.closed = true;
    handle.closedReason = reason;
    handle.tracker.invalidateAll();
    for (const [captureId, cap] of this.captures.entries()) {
      if (cap.handleId === handle.handleId) {
        this.captures.delete(captureId);
      }
    }
  }

  private async ensureWindowAlive(handle: ManagedAppWindow): Promise<void> {
    const windows = await fetchWindows(this.driver, { pid: handle.pid });
    const match = windows.find((w) => w.windowId === handle.windowId);
    if (!match) {
      this.markHandleClosed(handle, "window closed or process restarted");
      throw new NativeAppError(
        "WindowClosedError",
        `Window ${handle.windowId} (${handle.appName}, pid ${handle.pid}) is closed or its process restarted. Re-select the window with cua.getApp().`,
      );
    }
  }

  private registerHandle(win: WindowInfo): ManagedAppWindow {
    const handleId = `app_${this.nextHandleSeq}`;
    this.nextHandleSeq += 1;
    const managed: ManagedAppWindow = {
      handleId,
      pid: win.pid,
      windowId: win.windowId,
      appName: win.appName,
      ...(win.bundleId !== undefined ? { bundleId: win.bundleId } : {}),
      tracker: new WindowAXTracker(),
      latestState: null,
      closed: false,
    };
    this.handles.set(handleId, managed);
    return managed;
  }

  async getApp(
    rawTarget: string | AppTarget,
  ): Promise<
    | {
        readonly __cuaObserved: true;
        readonly data: {
          readonly __handleType: "app";
          readonly handleId: string;
          readonly windowId: number;
          readonly pid: number;
          readonly appName: string;
          readonly bundleId?: string;
        };
      }
    | {
        readonly __cuaObserved: true;
        readonly data: AmbiguousAppResult;
      }
  > {
    const caps = await this.driver.connect();
    if (!caps.nativeApps) {
      throw new NativeAppError(
        "UnsupportedDriverFeatureError",
        `Native app control is unavailable in the current driver (missing: ${(caps.missingToolsByFeature["nativeApps"] ?? []).join(", ")}).`,
      );
    }

    const target = normalizeTarget(rawTarget);
    const apps = await fetchApps(this.driver, { runningOnly: true });
    const bundleByPid = new Map<number, string>();
    for (const app of apps) {
      if (app.pid > 0 && app.bundleId) {
        bundleByPid.set(app.pid, app.bundleId);
      }
    }

    const windows = await fetchWindows(
      this.driver,
      target.pid !== undefined ? { pid: target.pid } : {},
      bundleByPid,
    );

    const normalWindows = windows.filter((w) => w.layer === 0);
    const pool = normalWindows.length > 0 ? normalWindows : windows;

    const matches = pool.filter((win) => {
      if (
        target.windowId !== undefined &&
        String(win.windowId) !== String(target.windowId)
      ) {
        return false;
      }
      if (target.pid !== undefined && win.pid !== target.pid) {
        return false;
      }
      if (target.bundleId !== undefined && target.name !== undefined && target.bundleId === target.name) {
        const needle = target.name.toLowerCase();
        const bundleHit = (win.bundleId ?? "").toLowerCase() === needle;
        const nameHit = win.appName.toLowerCase().includes(needle);
        return bundleHit || nameHit;
      }
      if (target.bundleId !== undefined) {
        if ((win.bundleId ?? "").toLowerCase() !== target.bundleId.toLowerCase()) {
          return false;
        }
      }
      if (target.name !== undefined) {
        if (!win.appName.toLowerCase().includes(target.name.toLowerCase())) {
          return false;
        }
      }
      return true;
    });

    if (matches.length === 0) {
      throw new NativeAppError(
        "AppNotFoundError",
        `No running window matched target ${JSON.stringify(rawTarget)}. Inspect available apps and windows with cua.getState() or cua.listWindows().`,
      );
    }

    if (matches.length > 1) {
      this.emit({
        kind: "text",
        label: "app candidates",
        text: formatAmbiguousWindows(matches),
      });
      return {
        __cuaObserved: true,
        data: {
          status: "ambiguous",
          candidates: matches,
        },
      };
    }

    const chosen = matches[0]!;
    const managed = this.registerHandle(chosen);
    await this.getAXState(managed.handleId, { emit: true, full: true });

    return {
      __cuaObserved: true,
      data: {
        __handleType: "app",
        handleId: managed.handleId,
        windowId: managed.windowId,
        pid: managed.pid,
        appName: managed.appName,
        ...(managed.bundleId !== undefined ? { bundleId: managed.bundleId } : {}),
      },
    };
  }

  async launch(
    bundleId: string,
    options: LaunchAppOptions = {},
  ): Promise<{
    readonly __cuaObserved: true;
    readonly data: {
      readonly __handleType: "app";
      readonly handleId: string;
      readonly windowId: number;
      readonly pid: number;
      readonly appName: string;
      readonly bundleId?: string;
    };
  }> {
    const caps = await this.driver.connect();
    if (!caps.launchApp || !caps.nativeApps) {
      throw new NativeAppError(
        "UnsupportedDriverFeatureError",
        "Driver does not support launch_app or native app control.",
      );
    }

    const args: Record<string, unknown> = {
      bundle_id: bundleId,
    };
    if (options.newInstance) {
      args["creates_new_application_instance"] = true;
    }

    const launchRes = await this.driver.callTool("launch_app", args);
    const refusal = extractRefusal(launchRes);
    if (refusal.refused) {
      throw new NativeAppError(
        "LaunchAppError",
        `Failed to launch "${bundleId}" (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }

    const structured = getStructuredContent(launchRes);
    const launchedPid =
      typeof structured?.["pid"] === "number" ? structured["pid"] : undefined;
    const timeoutMs = options.timeoutMs ?? 8_000;
    const deadline = Date.now() + timeoutMs;

    let chosenWindow: WindowInfo | undefined;
    const tryPickWindow = (list: readonly WindowInfo[]) =>
      list.find((w) => w.layer === 0 && w.isOnScreen) ??
      list.find((w) => w.layer === 0) ??
      list[0];

    if (structured && Array.isArray(structured["windows"])) {
      const bundleMap = new Map<number, string>();
      if (launchedPid !== undefined) {
        bundleMap.set(launchedPid, bundleId);
      }
      const listed = await fetchWindows(
        this.driver,
        launchedPid !== undefined ? { pid: launchedPid } : { app: bundleId },
        bundleMap,
      );
      chosenWindow = tryPickWindow(listed);
    }

    while (!chosenWindow && Date.now() < deadline) {
      await sleep(200);
      const bundleMap = new Map<number, string>();
      if (launchedPid !== undefined) {
        bundleMap.set(launchedPid, bundleId);
      }
      const listed = await fetchWindows(
        this.driver,
        launchedPid !== undefined ? { pid: launchedPid } : { app: bundleId },
        bundleMap,
      );
      chosenWindow = tryPickWindow(listed);
    }

    if (!chosenWindow) {
      throw new NativeAppError(
        "LaunchWindowTimeoutError",
        `Launched "${bundleId}" but no window became ready within ${timeoutMs}ms. Inspect windows with cua.listWindows().`,
      );
    }

    const managed = this.registerHandle(chosenWindow);
    await this.getAXState(managed.handleId, { emit: true, full: true });

    return {
      __cuaObserved: true,
      data: {
        __handleType: "app",
        handleId: managed.handleId,
        windowId: managed.windowId,
        pid: managed.pid,
        appName: managed.appName,
        ...(managed.bundleId !== undefined ? { bundleId: managed.bundleId } : {}),
      },
    };
  }

  async getAXState(
    handleId: string,
    options: AXStateOptions = {},
  ): Promise<
    | AXStateResult
    | { readonly __cuaObserved: true; readonly data: AXStateResult }
  > {
    const handle = this.getHandleOrThrow(handleId);
    const args: Record<string, unknown> = {
      pid: handle.pid,
      window_id: handle.windowId,
      include_screenshot: false,
      include_accessibility_tree: true,
      tree_format: "elements",
    };
    if (options.query !== undefined) {
      args["query"] = options.query;
    }
    if (options.maxElements !== undefined) {
      args["max_elements"] = options.maxElements;
    }
    if (options.maxDepth !== undefined) {
      args["max_depth"] = options.maxDepth;
    }
    if (options.timeoutMs !== undefined) {
      args["timeout_ms"] = options.timeoutMs;
    }

    const res = await this.driver.callTool("get_window_state", args);
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      if (isWindowIdentityFailure(refusal.code, refusal.message)) {
        this.markHandleClosed(handle, refusal.code ?? "window not found");
        throw new NativeAppError(
          "WindowClosedError",
          `Window ${handle.windowId} (${handle.appName}, pid ${handle.pid}) is no longer available (${refusal.code ?? "refused"}): ${refusal.message}. Re-select with cua.getApp().`,
        );
      }
      throw new NativeAppError(
        "AXStateError",
        `getAXState failed on window ${handle.windowId} (${handle.appName}, pid ${handle.pid}): ${refusal.message}`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const snapshotId =
      typeof structured["snapshot_id"] === "string"
        ? structured["snapshot_id"]
        : `snap_${Date.now()}`;
    const revision =
      typeof structured["ui_tree_revision"] === "number"
        ? structured["ui_tree_revision"]
        : null;
    const windowTitle =
      typeof structured["window_title"] === "string"
        ? structured["window_title"]
        : "";
    const truncated = structured["truncated"] === true;
    const rawElements = parseRawAXElements(structured["elements"]);
    const observations = parseAXObservations(structured["observations"]);

    const state = handle.tracker.ingestSnapshot({
      windowId: handle.windowId,
      pid: handle.pid,
      appName: handle.appName,
      windowTitle,
      snapshotId,
      revision,
      truncated,
      rawElements,
      observations,
      ...(options.query !== undefined ? { scopeQuery: options.query } : {}),
      full: options.full === true,
    });

    handle.latestState = state;

    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "ax",
        text: formatAXStateText(state),
      });
      return { __cuaObserved: true, data: state };
    }

    return state;
  }

  emitLatestState(handleId: string, options: ObservationOptions = {}): AXStateResult {
    const handle = this.getHandleOrThrow(handleId);
    if (!handle.latestState) {
      throw new NativeAppError(
        "NoStateObservedError",
        `No AX state has been observed yet for window ${handle.windowId}. Call app.getAXState() first.`,
      );
    }
    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "ax",
        text: formatAXStateText(handle.latestState),
      });
    }
    return handle.latestState;
  }

  async waitFor(
    handleId: string,
    condition: AXCondition,
    options: WaitForOptions = {},
  ): Promise<
    | AXStateResult
    | { readonly __cuaObserved: true; readonly data: AXStateResult }
  > {
    const timeoutMs = options.timeoutMs ?? 10_000;
    const intervalMs = Math.max(50, options.intervalMs ?? 200);
    const deadline = Date.now() + timeoutMs;

    let lastState: AXStateResult | null = null;
    while (true) {
      const state = (await this.getAXState(handleId, {
        emit: false,
        ...(options.query !== undefined ? { query: options.query } : {}),
        ...(options.full !== undefined ? { full: options.full } : {}),
      })) as AXStateResult;
      lastState = state;

      if (matchesAXCondition(state, condition)) {
        if (options.emit !== false) {
          this.emit({
            kind: "text",
            label: "ax",
            text: formatAXStateText(state),
          });
          return { __cuaObserved: true, data: state };
        }
        return state;
      }

      if (Date.now() >= deadline) {
        const handle = this.getHandleOrThrow(handleId);
        throw new NativeAppError(
          "WaitForTimeoutError",
          `Condition ${JSON.stringify(condition)} was not met within ${timeoutMs}ms on window ${handle.windowId} (${handle.appName}, pid ${handle.pid}). Last snapshot: ${lastState.snapshotId}.`,
        );
      }

      await sleep(Math.min(intervalMs, Math.max(10, deadline - Date.now())));
    }
  }

  private registerCapture(
    handle: ManagedAppWindow,
    structured: Record<string, unknown>,
    mimeType: string,
  ): CapturedScreenshot {
    const captureId = `cap_${this.nextCaptureSeq}`;
    this.nextCaptureSeq += 1;
    const driverCaptureId =
      typeof structured["capture_id"] === "string"
        ? structured["capture_id"]
        : undefined;
    const width =
      typeof structured["screenshot_width"] === "number"
        ? structured["screenshot_width"]
        : 0;
    const height =
      typeof structured["screenshot_height"] === "number"
        ? structured["screenshot_height"]
        : 0;
    const scale =
      typeof structured["screenshot_scale"] === "number"
        ? structured["screenshot_scale"]
        : 1;
    const windowBounds = parseWindowBounds(structured["window_bounds"]);

    const captured: CapturedScreenshot = {
      captureId,
      handleId: handle.handleId,
      windowId: handle.windowId,
      pid: handle.pid,
      ...(driverCaptureId !== undefined ? { driverCaptureId } : {}),
      width,
      height,
      scale,
      ...(windowBounds !== undefined ? { windowBounds } : {}),
      mimeType,
    };
    this.captures.set(captureId, captured);
    return captured;
  }

  async getScreenshot(
    handleId: string,
    options: ScreenshotOptions = {},
  ): Promise<
    | ScreenshotResult
    | { readonly __cuaObserved: true; readonly data: ScreenshotResult }
  > {
    const handle = this.getHandleOrThrow(handleId);
    const args: Record<string, unknown> = {
      pid: handle.pid,
      window_id: handle.windowId,
      include_accessibility_tree: false,
      include_screenshot: true,
      screenshot_format: "png",
    };
    if (options.maxDimension !== undefined) {
      args["max_image_dimension"] = options.maxDimension;
    }

    const res = await this.driver.callTool("get_window_state", args);
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      if (isWindowIdentityFailure(refusal.code, refusal.message)) {
        this.markHandleClosed(handle, refusal.code ?? "window not found");
        throw new NativeAppError(
          "WindowClosedError",
          `Window ${handle.windowId} (${handle.appName}, pid ${handle.pid}) is no longer available. Re-select with cua.getApp().`,
        );
      }
      throw new NativeAppError(
        "ScreenshotError",
        `getScreenshot failed on window ${handle.windowId} (${handle.appName}, pid ${handle.pid}): ${refusal.message}`,
      );
    }

    const image = extractImageBlock(res);
    if (!image) {
      throw new NativeAppError(
        "ScreenshotUnavailableError",
        `Driver did not return a screenshot image for window ${handle.windowId} (${handle.appName}, pid ${handle.pid}).`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const cap = this.registerCapture(handle, structured, image.mimeType);
    const result: ScreenshotResult = {
      captureId: cap.captureId,
      windowId: handle.windowId,
      pid: handle.pid,
      width: cap.width,
      height: cap.height,
      scale: cap.scale,
      mimeType: cap.mimeType,
      ...(cap.windowBounds !== undefined ? { windowBounds: cap.windowBounds } : {}),
    };

    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "screenshot",
        text: `captureId=${cap.captureId} window=${handle.windowId} (${handle.appName}) ${cap.width}x${cap.height} (${cap.mimeType})`,
      });
      this.emit({
        kind: "image",
        image: {
          mimeType: image.mimeType,
          dataBase64: image.dataBase64,
          captureId: cap.captureId,
        },
      });
      return { __cuaObserved: true, data: result };
    }

    return result;
  }

  async getAXStateAndScreenshot(
    handleId: string,
    options: AXStateOptions & ScreenshotOptions = {},
  ): Promise<
    | AXAndScreenshotResult
    | { readonly __cuaObserved: true; readonly data: AXAndScreenshotResult }
  > {
    const handle = this.getHandleOrThrow(handleId);
    const args: Record<string, unknown> = {
      pid: handle.pid,
      window_id: handle.windowId,
      include_accessibility_tree: true,
      include_screenshot: true,
      tree_format: "elements",
      screenshot_format: "png",
    };
    if (options.query !== undefined) {
      args["query"] = options.query;
    }
    if (options.maxElements !== undefined) {
      args["max_elements"] = options.maxElements;
    }
    if (options.maxDepth !== undefined) {
      args["max_depth"] = options.maxDepth;
    }
    if (options.timeoutMs !== undefined) {
      args["timeout_ms"] = options.timeoutMs;
    }
    if (options.maxDimension !== undefined) {
      args["max_image_dimension"] = options.maxDimension;
    }

    const res = await this.driver.callTool("get_window_state", args);
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      if (isWindowIdentityFailure(refusal.code, refusal.message)) {
        this.markHandleClosed(handle, refusal.code ?? "window not found");
        throw new NativeAppError(
          "WindowClosedError",
          `Window ${handle.windowId} (${handle.appName}, pid ${handle.pid}) is no longer available. Re-select with cua.getApp().`,
        );
      }
      throw new NativeAppError(
        "AXStateAndScreenshotError",
        `getAXStateAndScreenshot failed on window ${handle.windowId} (${handle.appName}, pid ${handle.pid}): ${refusal.message}`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const snapshotId =
      typeof structured["snapshot_id"] === "string"
        ? structured["snapshot_id"]
        : `snap_${Date.now()}`;
    const revision =
      typeof structured["ui_tree_revision"] === "number"
        ? structured["ui_tree_revision"]
        : null;
    const windowTitle =
      typeof structured["window_title"] === "string"
        ? structured["window_title"]
        : "";
    const truncated = structured["truncated"] === true;
    const rawElements = parseRawAXElements(structured["elements"]);
    const observations = parseAXObservations(structured["observations"]);

    const ax = handle.tracker.ingestSnapshot({
      windowId: handle.windowId,
      pid: handle.pid,
      appName: handle.appName,
      windowTitle,
      snapshotId,
      revision,
      truncated,
      rawElements,
      observations,
      ...(options.query !== undefined ? { scopeQuery: options.query } : {}),
      full: options.full === true,
    });
    handle.latestState = ax;

    const image = extractImageBlock(res);
    let screenshot: ScreenshotResult | null = null;
    if (image) {
      const cap = this.registerCapture(handle, structured, image.mimeType);
      screenshot = {
        captureId: cap.captureId,
        windowId: handle.windowId,
        pid: handle.pid,
        width: cap.width,
        height: cap.height,
        scale: cap.scale,
        mimeType: cap.mimeType,
        ...(cap.windowBounds !== undefined ? { windowBounds: cap.windowBounds } : {}),
      };
    }

    const combined: AXAndScreenshotResult = { ax, screenshot };

    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "ax",
        text: formatAXStateText(ax),
      });
      if (screenshot && image) {
        this.emit({
          kind: "text",
          label: "screenshot",
          text: `captureId=${screenshot.captureId} window=${handle.windowId} (${handle.appName}) ${screenshot.width}x${screenshot.height} (${screenshot.mimeType})`,
        });
        this.emit({
          kind: "image",
          image: {
            mimeType: image.mimeType,
            dataBase64: image.dataBase64,
            captureId: screenshot.captureId,
          },
        });
      }
      return { __cuaObserved: true, data: combined };
    }

    return combined;
  }

  async click(
    handleId: string,
    target: AppClickTarget,
    options: AppClickOptions = {},
  ): Promise<NativeActionResult> {
    const handle = this.getHandleOrThrow(handleId);
    const deliveryMode = options.foreground ? "foreground" : "background";

    if (
      typeof target === "number" ||
      (typeof target === "object" &&
        target !== null &&
        "ref" in target &&
        typeof (target as { readonly ref: unknown }).ref === "number")
    ) {
      const ref =
        typeof target === "number"
          ? target
          : (target as { readonly ref: number }).ref;
      const resolved = handle.tracker.resolveRef(ref);
      if (!resolved.ok) {
        throw new NativeAppError(
          "StaleElementRefError",
          resolved.expired
            ? `Element ref ${ref} on window ${handle.windowId} (${handle.appName}) has expired because the element changed or was replaced. Call app.getAXState() to observe current elements.`
            : `Element ref ${ref} does not exist on window ${handle.windowId} (${handle.appName}). Call app.getAXState() first.`,
        );
      }

      const args: Record<string, unknown> = {
        element_token: resolved.elementToken,
        delivery_mode: deliveryMode,
      };
      const revision = handle.tracker.getLatestRevision();
      if (revision !== null) {
        args["ui_tree_revision"] = revision;
      }
      if (options.button) {
        args["button"] = options.button;
      }
      if (options.action) {
        args["action"] = options.action;
      }
      if (options.modifiers && options.modifiers.length > 0) {
        args["modifier"] = options.modifiers;
      }

      const res = await this.driver.callTool("click", args);
      return this.interpretActionResult(
        handle,
        "click",
        deliveryMode,
        { ref },
        res,
        "app.getAXState()",
      );
    }

    if (
      typeof target === "object" &&
      target !== null &&
      "captureId" in target &&
      typeof target.captureId === "string" &&
      typeof target.x === "number" &&
      typeof target.y === "number"
    ) {
      const cap = this.captures.get(target.captureId);
      if (!cap) {
        throw new NativeAppError(
          "InvalidCaptureIdError",
          `Capture "${target.captureId}" was not found or has expired. Take a new screenshot with app.getScreenshot().`,
        );
      }
      if (cap.handleId !== handle.handleId || cap.windowId !== handle.windowId) {
        throw new NativeAppError(
          "CaptureWindowMismatchError",
          `Capture "${target.captureId}" belongs to window ${cap.windowId}, not window ${handle.windowId} (${handle.appName}). Take a screenshot of the target window with app.getScreenshot().`,
        );
      }
      if (
        cap.width > 0 &&
        cap.height > 0 &&
        (target.x < 0 || target.y < 0 || target.x > cap.width || target.y > cap.height)
      ) {
        throw new NativeAppError(
          "OutOfBoundsCoordinateError",
          `Coordinates (${target.x}, ${target.y}) are outside capture "${target.captureId}" bounds (${cap.width}x${cap.height}).`,
        );
      }

      await this.ensureWindowAlive(handle);

      const args: Record<string, unknown> = {
        pid: handle.pid,
        window_id: handle.windowId,
        x: target.x,
        y: target.y,
        delivery_mode: deliveryMode,
      };
      if (cap.driverCaptureId) {
        args["capture_id"] = cap.driverCaptureId;
      }
      if (options.button) {
        args["button"] = options.button;
      }
      if (options.count !== undefined) {
        args["count"] = options.count;
      }
      if (options.modifiers && options.modifiers.length > 0) {
        args["modifier"] = options.modifiers;
      }

      const res = await this.driver.callTool("click", args);
      return this.interpretActionResult(
        handle,
        "click",
        deliveryMode,
        { captureId: target.captureId, x: target.x, y: target.y },
        res,
        "app.getAXState() or app.getScreenshot()",
      );
    }

    throw new NativeAppError(
      "InvalidClickTargetError",
      "app.click() requires either an element ref number or { captureId, x, y }.",
    );
  }

  async typeText(
    handleId: string,
    text: string,
    options: InputActionOptions = {},
  ): Promise<NativeActionResult> {
    const handle = this.getHandleOrThrow(handleId);
    const deliveryMode = options.foreground ? "foreground" : "background";
    await this.ensureWindowAlive(handle);

    const args: Record<string, unknown> = {
      text,
      delivery_mode: deliveryMode,
      literal: true,
    };

    if (options.ref !== undefined) {
      const resolved = handle.tracker.resolveRef(options.ref);
      if (!resolved.ok) {
        throw new NativeAppError(
          "StaleElementRefError",
          resolved.expired
            ? `Element ref ${options.ref} on window ${handle.windowId} (${handle.appName}) has expired. Call app.getAXState() first.`
            : `Element ref ${options.ref} does not exist on window ${handle.windowId} (${handle.appName}). Call app.getAXState() first.`,
        );
      }
      args["element_token"] = resolved.elementToken;
      const revision = handle.tracker.getLatestRevision();
      if (revision !== null) {
        args["ui_tree_revision"] = revision;
      }
    } else {
      args["pid"] = handle.pid;
      args["window_id"] = handle.windowId;
    }

    const res = await this.driver.callTool("type_text", args);
    return this.interpretActionResult(
      handle,
      "typeText",
      deliveryMode,
      options.ref !== undefined ? { ref: options.ref } : { windowId: handle.windowId },
      res,
      "app.getAXState()",
    );
  }

  async pressKey(
    handleId: string,
    key: string,
    options: PressKeyOptions = {},
  ): Promise<NativeActionResult> {
    const handle = this.getHandleOrThrow(handleId);
    const deliveryMode = options.foreground ? "foreground" : "background";
    await this.ensureWindowAlive(handle);

    const args: Record<string, unknown> = {
      key,
      delivery_mode: deliveryMode,
    };

    if (options.ref !== undefined) {
      const resolved = handle.tracker.resolveRef(options.ref);
      if (!resolved.ok) {
        throw new NativeAppError(
          "StaleElementRefError",
          resolved.expired
            ? `Element ref ${options.ref} on window ${handle.windowId} (${handle.appName}) has expired. Call app.getAXState() first.`
            : `Element ref ${options.ref} does not exist on window ${handle.windowId} (${handle.appName}). Call app.getAXState() first.`,
        );
      }
      args["element_token"] = resolved.elementToken;
      const revision = handle.tracker.getLatestRevision();
      if (revision !== null) {
        args["ui_tree_revision"] = revision;
      }
    } else {
      args["pid"] = handle.pid;
      args["window_id"] = handle.windowId;
    }

    if (options.modifiers && options.modifiers.length > 0) {
      args["modifiers"] = options.modifiers;
    }

    const res = await this.driver.callTool("press_key", args);
    return this.interpretActionResult(
      handle,
      "pressKey",
      deliveryMode,
      options.ref !== undefined
        ? { ref: options.ref, key }
        : { windowId: handle.windowId, key },
      res,
      "app.getAXState()",
    );
  }

  private interpretActionResult(
    handle: ManagedAppWindow,
    action: string,
    deliveryMode: "background" | "foreground",
    target: Record<string, unknown>,
    res: CallToolResult,
    nextObservation: string,
  ): NativeActionResult {
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      if (isWindowIdentityFailure(refusal.code, refusal.message)) {
        this.markHandleClosed(handle, refusal.code ?? "window not found");
        throw new NativeAppError(
          "WindowClosedError",
          `Action "${action}" failed because window ${handle.windowId} (${handle.appName}, pid ${handle.pid}) is no longer valid (${refusal.code ?? "refused"}): ${refusal.message}. Re-select with cua.getApp().`,
        );
      }
      if (refusal.code === "stale_revision" || refusal.code === "stale_snapshot") {
        handle.tracker.invalidateAll();
        throw new NativeAppError(
          "StaleElementRefError",
          `Action "${action}" on window ${handle.windowId} (${handle.appName}) was refused (${refusal.code}): ${refusal.message}. Re-observe with ${nextObservation}.`,
        );
      }
      throw new NativeAppError(
        "DriverActionError",
        `Action "${action}" on window ${handle.windowId} (${handle.appName}, pid ${handle.pid}, delivery=${deliveryMode}) was refused (${refusal.code ?? "refused"}): ${refusal.message}. Next observation: ${nextObservation}.`,
      );
    }

    const effect =
      refusal.effect === "unverifiable" ? "unverifiable" : "confirmed";
    const text = getResultText(res);
    return {
      delivered: true,
      effect,
      deliveryMode,
      windowId: handle.windowId,
      pid: handle.pid,
      appName: handle.appName,
      action,
      target,
      ...(text.length > 0 ? { message: text } : {}),
      ...(effect === "unverifiable" ? { nextObservation } : {}),
    };
  }
}
