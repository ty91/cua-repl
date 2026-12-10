import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  AmbiguousAppResult,
  AXAndScreenshotResult,
  AXStateOptions,
  AppClickOptions,
  AppClickTarget,
  AppDoubleClickOptions,
  AppDragEndpoint,
  AppDragOptions,
  AppElementRefTarget,
  AppHotkeyOptions,
  AppMoveCursorOptions,
  AppRightClickOptions,
  AppScrollOptions,
  AppTarget,
  CoordinateTarget,
  InputActionOptions,
  InvokeMenuOptions,
  LaunchAppOptions,
  LaunchAppTarget,
  NativeActionResult,
  ObservationOptions,
  PressKeyOptions,
  ReadPageOptions,
  ReadPageResult,
  ScreenshotOptions,
  ScreenshotResult,
  SetValueOptions,
  VerifyStateOptions,
  VerifyStatePredicate,
  VerifyStateResult,
  WaitForOptions,
  WindowBounds,
  WindowInfo,
  ZoomCoordinateTarget,
  ZoomRegion,
  ZoomResult,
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
  activeZoom: boolean;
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

function looksLikeBundleId(value: string): boolean {
  return (
    value.includes(".") &&
    !value.includes(" ") &&
    !value.includes("/") &&
    !value.endsWith(".app")
  );
}

function extractRefTarget(target: unknown): number | null {
  if (typeof target === "number" && Number.isInteger(target)) {
    return target;
  }
  if (
    typeof target === "object" &&
    target !== null &&
    "ref" in target &&
    typeof (target as { readonly ref: unknown }).ref === "number"
  ) {
    return (target as { readonly ref: number }).ref;
  }
  return null;
}

function isCoordinateTarget(target: unknown): target is CoordinateTarget {
  return (
    typeof target === "object" &&
    target !== null &&
    "captureId" in target &&
    typeof (target as { readonly captureId: unknown }).captureId === "string" &&
    "x" in target &&
    typeof (target as { readonly x: unknown }).x === "number" &&
    "y" in target &&
    typeof (target as { readonly y: unknown }).y === "number"
  );
}

function isZoomCoordinateTarget(target: unknown): target is ZoomCoordinateTarget {
  return (
    typeof target === "object" &&
    target !== null &&
    (target as { readonly fromZoom?: unknown }).fromZoom === true &&
    "x" in target &&
    typeof (target as { readonly x: unknown }).x === "number" &&
    "y" in target &&
    typeof (target as { readonly y: unknown }).y === "number"
  );
}

function isPointLike(
  target: unknown,
): target is { readonly x: number; readonly y: number } {
  return (
    typeof target === "object" &&
    target !== null &&
    "x" in target &&
    typeof (target as { readonly x: unknown }).x === "number" &&
    Number.isFinite((target as { readonly x: number }).x) &&
    "y" in target &&
    typeof (target as { readonly y: unknown }).y === "number" &&
    Number.isFinite((target as { readonly y: number }).y)
  );
}

function extractActionDetails(
  structured: Record<string, unknown> | null | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (!structured) {
    return undefined;
  }
  const omitted = new Set(["status", "effect", "message", "refusal", "code", "error_code"]);
  const details: Record<string, unknown> = {};
  let hasEntries = false;
  for (const [key, value] of Object.entries(structured)) {
    if (!omitted.has(key) && value !== undefined) {
      details[key] = value;
      hasEntries = true;
    }
  }
  return hasEntries ? details : undefined;
}

function parseVerifyStatus(
  structured: Record<string, unknown>,
): "satisfied" | "unsatisfied" | "unknown" {
  const candidates = [
    structured["status"],
    structured["overall"],
    structured["verdict"],
    structured["result"],
  ];
  for (const val of candidates) {
    if (val === "satisfied" || val === "unsatisfied" || val === "unknown") {
      return val;
    }
  }
  if (structured["satisfied"] === true) {
    return "satisfied";
  }
  if (structured["satisfied"] === false) {
    return "unsatisfied";
  }
  return "unknown";
}

function normalizeVerifyPredicates(
  expect: readonly VerifyStatePredicate[],
): Record<string, unknown>[] {
  if (!Array.isArray(expect) || expect.length < 1 || expect.length > 8) {
    throw new NativeAppError(
      "InvalidVerifyPredicateError",
      "app.verifyState() requires between 1 and 8 predicates.",
    );
  }
  return expect.map((pred, idx) => {
    const rec = asRecord(pred);
    if (!rec || (!rec["element"] && !rec["window"])) {
      throw new NativeAppError(
        "InvalidVerifyPredicateError",
        `Predicate at index ${idx} must specify "element" and/or "window".`,
      );
    }
    const normalized: Record<string, unknown> = {};
    if (pred.element !== undefined) {
      if (pred.element.exists === false) {
        throw new NativeAppError(
          "InvalidVerifyPredicateError",
          `Predicate at index ${idx}: element.exists=false is rejected because accessibility walks are not exhaustive.`,
        );
      }
      const selector: Record<string, unknown> = {};
      if (pred.element.selector.role !== undefined) {
        selector["role"] = pred.element.selector.role;
      }
      const labelContains =
        pred.element.selector.labelContains ?? pred.element.selector.label_contains;
      if (labelContains !== undefined) {
        selector["label_contains"] = labelContains;
      }
      const elementOut: Record<string, unknown> = { selector };
      if (pred.element.exists !== undefined) {
        elementOut["exists"] = pred.element.exists;
      }
      if (pred.element.enabled !== undefined) {
        elementOut["enabled"] = pred.element.enabled;
      }
      if (pred.element.selected !== undefined) {
        elementOut["selected"] = pred.element.selected;
      }
      const valueEquals = pred.element.valueEquals ?? pred.element.value_equals;
      if (valueEquals !== undefined) {
        elementOut["value_equals"] = valueEquals;
      }
      normalized["element"] = elementOut;
    }
    if (pred.window !== undefined) {
      const windowOut: Record<string, unknown> = {};
      if (pred.window.exists !== undefined) {
        windowOut["exists"] = pred.window.exists;
      }
      if (pred.window.bounds !== undefined) {
        const boundsOut: Record<string, unknown> = {
          x: pred.window.bounds.x,
          y: pred.window.bounds.y,
          width: pred.window.bounds.width,
          height: pred.window.bounds.height,
        };
        const tolerancePx =
          pred.window.bounds.tolerancePx ?? pred.window.bounds.tolerance_px;
        if (tolerancePx !== undefined) {
          boundsOut["tolerance_px"] = tolerancePx;
        }
        windowOut["bounds"] = boundsOut;
      }
      normalized["window"] = windowOut;
    }
    return normalized;
  });
}

function formatReadPageText(result: ReadPageResult): string {
  const sourcePart = result.source ? ` source=${result.source}` : "";
  const truncatedPart = result.truncated ? " [truncated]" : "";
  const header = `page.${result.action} window=${result.windowId} (${result.appName}, pid=${result.pid})${sourcePart}${truncatedPart}`;
  if (result.action === "get_text") {
    return `${header}\n${result.text ?? ""}`;
  }
  const elements = result.elements ?? [];
  const lines = [`${header} — ${elements.length} element(s)`];
  for (let i = 0; i < Math.min(elements.length, 40); i += 1) {
    lines.push(`  [${i + 1}] ${JSON.stringify(elements[i])}`);
  }
  return lines.join("\n");
}

function formatVerifyStateText(result: VerifyStateResult): string {
  const lines = [
    `verifyState window=${result.windowId} (${result.appName}, pid=${result.pid}): ${result.status} (satisfied=${result.satisfied})`,
  ];
  for (let i = 0; i < result.predicates.length; i += 1) {
    const p = result.predicates[i]!;
    const pStatus = typeof p["status"] === "string" ? p["status"] : "unknown";
    const pReason = typeof p["reason"] === "string" ? ` (${p["reason"]})` : "";
    lines.push(`  [${i + 1}] ${pStatus}${pReason}`);
  }
  if (result.message && result.predicates.length === 0) {
    lines.push(`  ${result.message}`);
  }
  return lines.join("\n");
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
    handle.activeZoom = false;
    handle.tracker.invalidateAll();
    this.clearCapturesForHandle(handle.handleId);
  }

  private markHandlesForPidClosed(pid: number, reason: string): void {
    for (const handle of this.handles.values()) {
      if (handle.pid === pid) {
        this.markHandleClosed(handle, reason);
      }
    }
  }

  private clearCapturesForHandle(handleId: string): void {
    for (const [captureId, cap] of this.captures.entries()) {
      if (cap.handleId === handleId) {
        this.captures.delete(captureId);
      }
    }
  }

  setZoomActive(handleId: string, active: boolean): void {
    const handle = this.getHandleOrThrow(handleId);
    handle.activeZoom = active;
  }

  hasCapture(captureId: string): boolean {
    return this.captures.has(captureId);
  }

  getDriverCaptureId(captureId: string): string | undefined {
    return this.captures.get(captureId)?.driverCaptureId;
  }

  getHandleIdentity(
    handleId: string,
  ): { readonly pid: number; readonly windowId: number } {
    const handle = this.getHandleOrThrow(handleId);
    return { pid: handle.pid, windowId: handle.windowId };
  }

  private async ensureToolAvailable(toolName: string): Promise<void> {
    const caps = await this.driver.connect();
    if (!caps.availableTools.has(toolName)) {
      throw new NativeAppError(
        "UnsupportedDriverFeatureError",
        `Driver tool "${toolName}" is not available in the connected cua-driver instance.`,
      );
    }
  }

  private resolveRefOrThrow(
    handle: ManagedAppWindow,
    ref: number,
  ): { readonly elementToken: string; readonly revision: number | null } {
    const resolved = handle.tracker.resolveRef(ref);
    if (!resolved.ok) {
      throw new NativeAppError(
        "StaleElementRefError",
        resolved.expired
          ? `Element ref ${ref} on window ${handle.windowId} (${handle.appName}) has expired because the element changed or was replaced. Call app.getAXState() to observe current elements.`
          : `Element ref ${ref} does not exist on window ${handle.windowId} (${handle.appName}). Call app.getAXState() first.`,
      );
    }
    return {
      elementToken: resolved.elementToken,
      revision: handle.tracker.getLatestRevision(),
    };
  }

  private validateCaptureCoordinate(
    handle: ManagedAppWindow,
    target: CoordinateTarget,
  ): CapturedScreenshot {
    if (target.captureId.startsWith("dcap_")) {
      throw new NativeAppError(
        "CaptureScopeMismatchError",
        `Capture "${target.captureId}" belongs to the desktop, not window ${handle.windowId} (${handle.appName}). Take a window screenshot with app.getScreenshot().`,
      );
    }
    if (target.captureId.startsWith("tcap_")) {
      throw new NativeAppError(
        "CaptureScopeMismatchError",
        `Capture "${target.captureId}" belongs to a browser tab, not native window ${handle.windowId} (${handle.appName}). Take a window screenshot with app.getScreenshot().`,
      );
    }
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
    return cap;
  }

  private validateZoomCoordinate(
    handle: ManagedAppWindow,
    target: ZoomCoordinateTarget,
  ): void {
    if (!handle.activeZoom) {
      throw new NativeAppError(
        "ZoomContextMissingError",
        `No active zoom context exists for window ${handle.windowId} (${handle.appName}). Call app.zoom() before using fromZoom coordinates.`,
      );
    }
    if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) {
      throw new NativeAppError(
        "InvalidCoordinateError",
        `Zoom coordinates (${target.x}, ${target.y}) must be finite numbers.`,
      );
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
      activeZoom: false,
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
    target: string | LaunchAppTarget,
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

    let bundleId = options.bundleId;
    let name = options.name;
    if (typeof target === "string") {
      const trimmed = target.trim();
      if (trimmed.length > 0 && bundleId === undefined && name === undefined) {
        if (looksLikeBundleId(trimmed)) {
          bundleId = trimmed;
        } else {
          name = trimmed;
        }
      }
    } else if (typeof target === "object" && target !== null) {
      bundleId = bundleId ?? target.bundleId;
      name = name ?? target.name;
    }

    if (!bundleId && !name) {
      throw new NativeAppError(
        "InvalidLaunchTargetError",
        "cua.launch() requires a bundleId or app name.",
      );
    }

    const args: Record<string, unknown> = {};
    if (bundleId) {
      args["bundle_id"] = bundleId;
    } else if (name) {
      args["name"] = name;
    }
    if (options.newInstance) {
      args["creates_new_application_instance"] = true;
    }
    if (options.urls && options.urls.length > 0) {
      args["urls"] = [...options.urls];
    }
    if (options.additionalArguments && options.additionalArguments.length > 0) {
      args["additional_arguments"] = [...options.additionalArguments];
    }
    if (options.webkitInspectorPort !== undefined) {
      args["webkit_inspector_port"] = options.webkitInspectorPort;
    }

    const displayLabel = bundleId ?? name ?? "";
    const launchRes = await this.driver.callTool("launch_app", args);
    const refusal = extractRefusal(launchRes);
    if (refusal.refused) {
      throw new NativeAppError(
        "LaunchAppError",
        `Failed to launch "${displayLabel}" (${refusal.code ?? "refused"}): ${refusal.message}`,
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

    const listLookup = async (): Promise<readonly WindowInfo[]> => {
      const bundleMap = new Map<number, string>();
      if (launchedPid !== undefined && bundleId) {
        bundleMap.set(launchedPid, bundleId);
      }
      return fetchWindows(
        this.driver,
        launchedPid !== undefined ? { pid: launchedPid } : { app: displayLabel },
        bundleMap,
      );
    };

    if (structured && Array.isArray(structured["windows"])) {
      chosenWindow = tryPickWindow(await listLookup());
    }

    while (!chosenWindow && Date.now() < deadline) {
      await sleep(200);
      chosenWindow = tryPickWindow(await listLookup());
    }

    if (!chosenWindow) {
      throw new NativeAppError(
        "LaunchWindowTimeoutError",
        `Launched "${displayLabel}" but no window became ready within ${timeoutMs}ms. Inspect windows with cua.listWindows().`,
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
    handle.activeZoom = false;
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

    const ref = extractRefTarget(target);
    if (ref !== null) {
      const resolved = this.resolveRefOrThrow(handle, ref);

      const args: Record<string, unknown> = {
        element_token: resolved.elementToken,
        delivery_mode: deliveryMode,
      };
      if (resolved.revision !== null) {
        args["ui_tree_revision"] = resolved.revision;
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
      if (options.postActionWait) {
        args["post_action_wait"] = options.postActionWait;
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

    if (isZoomCoordinateTarget(target)) {
      if (options.debugImageOut) {
        throw new NativeAppError(
          "InvalidClickOptionsError",
          "debugImageOut cannot be combined with fromZoom coordinates.",
        );
      }
      this.validateZoomCoordinate(handle, target);
      await this.ensureWindowAlive(handle);

      const args: Record<string, unknown> = {
        pid: handle.pid,
        window_id: handle.windowId,
        x: target.x,
        y: target.y,
        from_zoom: true,
        delivery_mode: deliveryMode,
      };
      if (options.button) {
        args["button"] = options.button;
      }
      if (options.count !== undefined) {
        args["count"] = options.count;
      }
      if (options.modifiers && options.modifiers.length > 0) {
        args["modifier"] = options.modifiers;
      }
      if (options.postActionWait) {
        args["post_action_wait"] = options.postActionWait;
      }

      const res = await this.driver.callTool("click", args);
      return this.interpretActionResult(
        handle,
        "click",
        deliveryMode,
        { fromZoom: true, x: target.x, y: target.y },
        res,
        "app.getAXState() or app.getScreenshot()",
      );
    }

    if (isCoordinateTarget(target)) {
      const cap = this.validateCaptureCoordinate(handle, target);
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
      if (options.postActionWait) {
        args["post_action_wait"] = options.postActionWait;
      }
      if (options.debugImageOut) {
        args["debug_image_out"] = options.debugImageOut;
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
      "app.click() requires an element ref number, { captureId, x, y }, or { fromZoom: true, x, y }.",
    );
  }

  async doubleClick(
    handleId: string,
    target: AppClickTarget,
    options: AppDoubleClickOptions = {},
  ): Promise<NativeActionResult> {
    await this.ensureToolAvailable("double_click");
    const handle = this.getHandleOrThrow(handleId);
    const deliveryMode = options.foreground ? "foreground" : "background";

    const ref = extractRefTarget(target);
    if (ref !== null) {
      const resolved = this.resolveRefOrThrow(handle, ref);
      const args: Record<string, unknown> = {
        element_token: resolved.elementToken,
        delivery_mode: deliveryMode,
      };
      if (resolved.revision !== null) {
        args["ui_tree_revision"] = resolved.revision;
      }
      if (options.postActionWait) {
        args["post_action_wait"] = options.postActionWait;
      }
      const res = await this.driver.callTool("double_click", args);
      return this.interpretActionResult(
        handle,
        "doubleClick",
        deliveryMode,
        { ref },
        res,
        "app.getAXState()",
      );
    }

    if (isCoordinateTarget(target)) {
      this.validateCaptureCoordinate(handle, target);
      await this.ensureWindowAlive(handle);
      const args: Record<string, unknown> = {
        pid: handle.pid,
        window_id: handle.windowId,
        x: target.x,
        y: target.y,
        delivery_mode: deliveryMode,
      };
      if (options.postActionWait) {
        args["post_action_wait"] = options.postActionWait;
      }
      const res = await this.driver.callTool("double_click", args);
      return this.interpretActionResult(
        handle,
        "doubleClick",
        deliveryMode,
        { captureId: target.captureId, x: target.x, y: target.y },
        res,
        "app.getAXState() or app.getScreenshot()",
      );
    }

    throw new NativeAppError(
      "InvalidClickTargetError",
      "app.doubleClick() requires either an element ref number or { captureId, x, y }.",
    );
  }

  async rightClick(
    handleId: string,
    target: AppClickTarget,
    options: AppRightClickOptions = {},
  ): Promise<NativeActionResult> {
    await this.ensureToolAvailable("right_click");
    const handle = this.getHandleOrThrow(handleId);
    const deliveryMode = options.foreground ? "foreground" : "background";

    const ref = extractRefTarget(target);
    if (ref !== null) {
      const resolved = this.resolveRefOrThrow(handle, ref);
      const args: Record<string, unknown> = {
        element_token: resolved.elementToken,
        delivery_mode: deliveryMode,
      };
      if (resolved.revision !== null) {
        args["ui_tree_revision"] = resolved.revision;
      }
      if (options.postActionWait) {
        args["post_action_wait"] = options.postActionWait;
      }
      const res = await this.driver.callTool("right_click", args);
      return this.interpretActionResult(
        handle,
        "rightClick",
        deliveryMode,
        { ref },
        res,
        "app.getAXState()",
      );
    }

    if (isCoordinateTarget(target)) {
      this.validateCaptureCoordinate(handle, target);
      await this.ensureWindowAlive(handle);
      const args: Record<string, unknown> = {
        pid: handle.pid,
        window_id: handle.windowId,
        x: target.x,
        y: target.y,
        delivery_mode: deliveryMode,
      };
      if (options.modifiers && options.modifiers.length > 0) {
        args["modifier"] = options.modifiers;
      }
      if (options.postActionWait) {
        args["post_action_wait"] = options.postActionWait;
      }
      const res = await this.driver.callTool("right_click", args);
      return this.interpretActionResult(
        handle,
        "rightClick",
        deliveryMode,
        { captureId: target.captureId, x: target.x, y: target.y },
        res,
        "app.getAXState() or app.getScreenshot()",
      );
    }

    throw new NativeAppError(
      "InvalidClickTargetError",
      "app.rightClick() requires either an element ref number or { captureId, x, y }.",
    );
  }

  async typeText(
    handleId: string,
    text: string,
    options: InputActionOptions = {},
  ): Promise<NativeActionResult> {
    const handle = this.getHandleOrThrow(handleId);
    const deliveryMode = options.foreground ? "foreground" : "background";

    const args: Record<string, unknown> = {
      text,
      delivery_mode: deliveryMode,
      literal: options.literal ?? true,
    };
    if (options.delayMs !== undefined) {
      args["delay_ms"] = options.delayMs;
    }
    if (options.lockedInput !== undefined) {
      args["locked_input"] = options.lockedInput;
    }
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }

    let targetInfo: Record<string, unknown> = { windowId: handle.windowId };
    if (options.ref !== undefined) {
      const resolved = this.resolveRefOrThrow(handle, options.ref);
      await this.ensureWindowAlive(handle);
      args["element_token"] = resolved.elementToken;
      if (resolved.revision !== null) {
        args["ui_tree_revision"] = resolved.revision;
      }
      targetInfo = { ref: options.ref };
    } else if (options.coordinate !== undefined) {
      if (isZoomCoordinateTarget(options.coordinate)) {
        this.validateZoomCoordinate(handle, options.coordinate);
        await this.ensureWindowAlive(handle);
        args["pid"] = handle.pid;
        args["window_id"] = handle.windowId;
        args["x"] = options.coordinate.x;
        args["y"] = options.coordinate.y;
        args["from_zoom"] = true;
        targetInfo = {
          fromZoom: true,
          x: options.coordinate.x,
          y: options.coordinate.y,
        };
      } else if (isCoordinateTarget(options.coordinate)) {
        this.validateCaptureCoordinate(handle, options.coordinate);
        await this.ensureWindowAlive(handle);
        args["pid"] = handle.pid;
        args["window_id"] = handle.windowId;
        args["x"] = options.coordinate.x;
        args["y"] = options.coordinate.y;
        targetInfo = {
          captureId: options.coordinate.captureId,
          x: options.coordinate.x,
          y: options.coordinate.y,
        };
      } else {
        throw new NativeAppError(
          "InvalidCoordinateError",
          "app.typeText() coordinate must be { captureId, x, y } or { fromZoom: true, x, y }.",
        );
      }
    } else {
      await this.ensureWindowAlive(handle);
      args["pid"] = handle.pid;
      args["window_id"] = handle.windowId;
    }

    const res = await this.driver.callTool("type_text", args);
    return this.interpretActionResult(
      handle,
      "typeText",
      deliveryMode,
      targetInfo,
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

    const args: Record<string, unknown> = {
      key,
      delivery_mode: deliveryMode,
    };
    if (options.lockedInput !== undefined) {
      args["locked_input"] = options.lockedInput;
    }
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }

    let targetInfo: Record<string, unknown> = { windowId: handle.windowId, key };
    if (options.ref !== undefined) {
      const resolved = this.resolveRefOrThrow(handle, options.ref);
      await this.ensureWindowAlive(handle);
      args["element_token"] = resolved.elementToken;
      if (resolved.revision !== null) {
        args["ui_tree_revision"] = resolved.revision;
      }
      targetInfo = { ref: options.ref, key };
    } else if (options.coordinate !== undefined) {
      this.validateCaptureCoordinate(handle, options.coordinate);
      await this.ensureWindowAlive(handle);
      args["pid"] = handle.pid;
      args["window_id"] = handle.windowId;
      args["x"] = options.coordinate.x;
      args["y"] = options.coordinate.y;
      targetInfo = {
        captureId: options.coordinate.captureId,
        x: options.coordinate.x,
        y: options.coordinate.y,
        key,
      };
    } else {
      await this.ensureWindowAlive(handle);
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
      targetInfo,
      res,
      "app.getAXState()",
    );
  }

  async hotkey(
    handleId: string,
    keys: readonly string[],
    options: AppHotkeyOptions = {},
  ): Promise<NativeActionResult> {
    await this.ensureToolAvailable("hotkey");
    if (
      !Array.isArray(keys) ||
      keys.length === 0 ||
      keys.some((k) => typeof k !== "string" || k.trim().length === 0)
    ) {
      throw new NativeAppError(
        "InvalidHotkeyError",
        "app.hotkey() requires a non-empty array of key strings, e.g. [\"cmd\", \"c\"].",
      );
    }
    const handle = this.getHandleOrThrow(handleId);
    const deliveryMode = options.foreground ? "foreground" : "background";

    const args: Record<string, unknown> = {
      keys: [...keys],
      delivery_mode: deliveryMode,
    };
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }

    let targetInfo: Record<string, unknown> = { windowId: handle.windowId, keys };
    if (options.ref !== undefined) {
      const resolved = this.resolveRefOrThrow(handle, options.ref);
      await this.ensureWindowAlive(handle);
      args["element_token"] = resolved.elementToken;
      if (resolved.revision !== null) {
        args["ui_tree_revision"] = resolved.revision;
      }
      if (options.foreground) {
        args["window_id"] = handle.windowId;
      }
      targetInfo = { ref: options.ref, keys };
    } else if (options.coordinate !== undefined) {
      this.validateCaptureCoordinate(handle, options.coordinate);
      await this.ensureWindowAlive(handle);
      args["pid"] = handle.pid;
      args["window_id"] = handle.windowId;
      args["x"] = options.coordinate.x;
      args["y"] = options.coordinate.y;
      targetInfo = {
        captureId: options.coordinate.captureId,
        x: options.coordinate.x,
        y: options.coordinate.y,
        keys,
      };
    } else {
      await this.ensureWindowAlive(handle);
      args["pid"] = handle.pid;
      args["window_id"] = handle.windowId;
    }

    const res = await this.driver.callTool("hotkey", args);
    return this.interpretActionResult(
      handle,
      "hotkey",
      deliveryMode,
      targetInfo,
      res,
      "app.getAXState()",
    );
  }

  async setValue(
    handleId: string,
    target: AppElementRefTarget,
    value: string,
    options: SetValueOptions = {},
  ): Promise<NativeActionResult> {
    await this.ensureToolAvailable("set_value");
    const handle = this.getHandleOrThrow(handleId);
    const ref = extractRefTarget(target);
    if (ref === null) {
      throw new NativeAppError(
        "InvalidSetValueTargetError",
        "app.setValue() requires an element ref number or { ref }.",
      );
    }
    const resolved = this.resolveRefOrThrow(handle, ref);

    const args: Record<string, unknown> = {
      element_token: resolved.elementToken,
      value,
    };
    if (resolved.revision !== null) {
      args["ui_tree_revision"] = resolved.revision;
    }
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }

    const res = await this.driver.callTool("set_value", args);
    return this.interpretActionResult(
      handle,
      "setValue",
      "background",
      { ref, value },
      res,
      "app.getAXState()",
    );
  }

  async invokeMenu(
    handleId: string,
    path: readonly string[],
    options: InvokeMenuOptions = {},
  ): Promise<NativeActionResult> {
    await this.ensureToolAvailable("invoke_menu");
    if (
      !Array.isArray(path) ||
      path.length < 1 ||
      path.length > 16 ||
      path.some((seg) => typeof seg !== "string" || seg.trim().length === 0)
    ) {
      throw new NativeAppError(
        "InvalidMenuPathError",
        "app.invokeMenu() requires a menu path array of 1 to 16 non-empty labels.",
      );
    }
    const handle = this.getHandleOrThrow(handleId);
    const deliveryMode = options.foreground ? "foreground" : "background";
    await this.ensureWindowAlive(handle);

    const res = await this.driver.callTool("invoke_menu", {
      pid: handle.pid,
      window_id: handle.windowId,
      path: [...path],
      delivery_mode: deliveryMode,
    });
    return this.interpretActionResult(
      handle,
      "invokeMenu",
      deliveryMode,
      { path },
      res,
      "app.getAXState()",
    );
  }

  async scroll(
    handleId: string,
    target: AppClickTarget | null | undefined,
    options: AppScrollOptions,
  ): Promise<NativeActionResult> {
    await this.ensureToolAvailable("scroll");
    if (
      !options ||
      (options.direction !== "up" &&
        options.direction !== "down" &&
        options.direction !== "left" &&
        options.direction !== "right")
    ) {
      throw new NativeAppError(
        "InvalidScrollOptionsError",
        'app.scroll() requires options.direction to be "up", "down", "left", or "right".',
      );
    }
    const handle = this.getHandleOrThrow(handleId);
    const deliveryMode = options.foreground ? "foreground" : "background";

    const args: Record<string, unknown> = {
      direction: options.direction,
      delivery_mode: deliveryMode,
    };
    if (options.amount !== undefined) {
      args["amount"] = options.amount;
    }
    if (options.by !== undefined) {
      args["by"] = options.by;
    }
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }

    let targetInfo: Record<string, unknown> = {
      windowId: handle.windowId,
      direction: options.direction,
    };
    if (target !== null && target !== undefined) {
      const ref = extractRefTarget(target);
      if (ref !== null) {
        const resolved = this.resolveRefOrThrow(handle, ref);
        args["element_token"] = resolved.elementToken;
        if (resolved.revision !== null) {
          args["ui_tree_revision"] = resolved.revision;
        }
        targetInfo = { ref, direction: options.direction };
      } else if (isCoordinateTarget(target)) {
        this.validateCaptureCoordinate(handle, target);
        await this.ensureWindowAlive(handle);
        args["pid"] = handle.pid;
        args["window_id"] = handle.windowId;
        args["x"] = target.x;
        args["y"] = target.y;
        targetInfo = {
          captureId: target.captureId,
          x: target.x,
          y: target.y,
          direction: options.direction,
        };
      } else {
        throw new NativeAppError(
          "InvalidScrollTargetError",
          "app.scroll() target must be omitted/null, an element ref number, or { captureId, x, y }.",
        );
      }
    } else {
      await this.ensureWindowAlive(handle);
      args["pid"] = handle.pid;
      args["window_id"] = handle.windowId;
    }

    const res = await this.driver.callTool("scroll", args);
    return this.interpretActionResult(
      handle,
      "scroll",
      deliveryMode,
      targetInfo,
      res,
      "app.getAXState() or app.getScreenshot()",
    );
  }

  async drag(
    handleId: string,
    from: CoordinateTarget | ZoomCoordinateTarget,
    to: AppDragEndpoint,
    options: AppDragOptions = {},
  ): Promise<NativeActionResult> {
    await this.ensureToolAvailable("drag");
    const handle = this.getHandleOrThrow(handleId);
    const deliveryMode = options.foreground ? "foreground" : "background";

    let fromZoom = false;
    let targetInfo: Record<string, unknown>;

    if (isZoomCoordinateTarget(from)) {
      this.validateZoomCoordinate(handle, from);
      if (isCoordinateTarget(to)) {
        throw new NativeAppError(
          "InvalidDragTargetError",
          "app.drag() cannot mix fromZoom coordinates with a screenshot captureId.",
        );
      }
      if (!isPointLike(to)) {
        throw new NativeAppError(
          "InvalidDragTargetError",
          "app.drag() destination must specify finite x and y coordinates.",
        );
      }
      fromZoom = true;
      targetInfo = {
        fromZoom: true,
        from: { x: from.x, y: from.y },
        to: { x: to.x, y: to.y },
      };
    } else if (isCoordinateTarget(from)) {
      const fromCap = this.validateCaptureCoordinate(handle, from);
      if (isZoomCoordinateTarget(to)) {
        throw new NativeAppError(
          "InvalidDragTargetError",
          "app.drag() cannot mix screenshot captureId coordinates with fromZoom.",
        );
      }
      if (isCoordinateTarget(to)) {
        this.validateCaptureCoordinate(handle, to);
      } else if (isPointLike(to)) {
        this.validateCaptureCoordinate(handle, {
          captureId: fromCap.captureId,
          x: to.x,
          y: to.y,
        });
      } else {
        throw new NativeAppError(
          "InvalidDragTargetError",
          "app.drag() destination must specify { captureId, x, y } or { x, y }.",
        );
      }
      targetInfo = {
        captureId: from.captureId,
        from: { x: from.x, y: from.y },
        to: { x: to.x, y: to.y },
      };
    } else {
      throw new NativeAppError(
        "InvalidDragTargetError",
        "app.drag() origin must be { captureId, x, y } or { fromZoom: true, x, y }.",
      );
    }

    await this.ensureWindowAlive(handle);

    const args: Record<string, unknown> = {
      pid: handle.pid,
      window_id: handle.windowId,
      from_x: from.x,
      from_y: from.y,
      to_x: to.x,
      to_y: to.y,
      delivery_mode: deliveryMode,
    };
    if (fromZoom) {
      args["from_zoom"] = true;
    }
    if (options.button) {
      args["button"] = options.button;
    }
    if (options.durationMs !== undefined) {
      args["duration_ms"] = options.durationMs;
    }
    if (options.steps !== undefined) {
      args["steps"] = options.steps;
    }
    if (options.modifiers && options.modifiers.length > 0) {
      args["modifier"] = options.modifiers;
    }
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }
    const revision = handle.tracker.getLatestRevision();
    if (revision !== null) {
      args["ui_tree_revision"] = revision;
    }

    const res = await this.driver.callTool("drag", args);
    return this.interpretActionResult(
      handle,
      "drag",
      deliveryMode,
      targetInfo,
      res,
      "app.getAXState() or app.getScreenshot()",
    );
  }

  async bringToFront(handleId: string): Promise<NativeActionResult> {
    await this.ensureToolAvailable("bring_to_front");
    const handle = this.getHandleOrThrow(handleId);
    await this.ensureWindowAlive(handle);

    const res = await this.driver.callTool("bring_to_front", {
      pid: handle.pid,
      window_id: handle.windowId,
    });
    return this.interpretActionResult(
      handle,
      "bringToFront",
      "foreground",
      { windowId: handle.windowId, pid: handle.pid },
      res,
      "app.getAXState()",
    );
  }

  async setFrame(handleId: string, frame: WindowBounds): Promise<NativeActionResult> {
    await this.ensureToolAvailable("set_window_frame");
    if (
      !frame ||
      !Number.isFinite(frame.x) ||
      !Number.isFinite(frame.y) ||
      !Number.isFinite(frame.width) ||
      !Number.isFinite(frame.height) ||
      frame.width <= 0 ||
      frame.height <= 0
    ) {
      throw new NativeAppError(
        "InvalidWindowFrameError",
        "app.setFrame() requires finite { x, y, width, height } with width > 0 and height > 0.",
      );
    }
    const handle = this.getHandleOrThrow(handleId);
    await this.ensureWindowAlive(handle);

    const res = await this.driver.callTool("set_window_frame", {
      pid: handle.pid,
      window_id: handle.windowId,
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
    });
    const actionResult = this.interpretActionResult(
      handle,
      "setFrame",
      "background",
      {
        windowId: handle.windowId,
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
      },
      res,
      "app.getScreenshot() or app.getAXState()",
    );
    handle.activeZoom = false;
    this.clearCapturesForHandle(handle.handleId);
    return actionResult;
  }

  async kill(handleId: string): Promise<NativeActionResult> {
    await this.ensureToolAvailable("kill_app");
    const handle = this.getHandleOrThrow(handleId);

    const res = await this.driver.callTool("kill_app", {
      pid: handle.pid,
    });
    const actionResult = this.interpretActionResult(
      handle,
      "kill",
      "background",
      { pid: handle.pid, windowId: handle.windowId },
      res,
      "cua.listApps() or cua.listWindows()",
    );
    this.markHandlesForPidClosed(handle.pid, "terminated via app.kill()");
    return actionResult;
  }

  async verifyState(
    handleId: string,
    expect: readonly VerifyStatePredicate[],
    options: VerifyStateOptions = {},
  ): Promise<
    | VerifyStateResult
    | { readonly __cuaObserved: true; readonly data: VerifyStateResult }
  > {
    await this.ensureToolAvailable("verify_state");
    const handle = this.getHandleOrThrow(handleId);
    const normalizedExpect = normalizeVerifyPredicates(expect);

    const args: Record<string, unknown> = {
      pid: handle.pid,
      window_id: handle.windowId,
      expect: normalizedExpect,
    };
    if (options.stableSamples !== undefined) {
      args["stable_samples"] = options.stableSamples;
    }
    if (options.timeoutMs !== undefined) {
      args["timeout_ms"] = options.timeoutMs;
    }
    if (options.includeScreenshot !== undefined) {
      args["include_screenshot"] = options.includeScreenshot;
    }

    const res = await this.driver.callTool("verify_state", args);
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
        "VerifyStateError",
        `verifyState failed on window ${handle.windowId} (${handle.appName}, pid ${handle.pid}) (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const status = parseVerifyStatus(structured);
    const rawPredicates = Array.isArray(structured["predicates"])
      ? structured["predicates"]
      : Array.isArray(structured["results"])
        ? structured["results"]
        : [];
    const predicates = rawPredicates
      .map((item) => asRecord(item))
      .filter((item): item is Record<string, unknown> => item !== null);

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

    const text = getResultText(res);
    const result: VerifyStateResult = {
      status,
      satisfied: status === "satisfied",
      windowId: handle.windowId,
      pid: handle.pid,
      appName: handle.appName,
      predicates,
      screenshot,
      ...(text.length > 0 ? { message: text } : {}),
      ...(Object.keys(structured).length > 0 ? { raw: structured } : {}),
    };

    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "verify",
        text: formatVerifyStateText(result),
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
      return { __cuaObserved: true, data: result };
    }

    return result;
  }

  async readPage(
    handleId: string,
    options: ReadPageOptions,
  ): Promise<
    | ReadPageResult
    | { readonly __cuaObserved: true; readonly data: ReadPageResult }
  > {
    await this.ensureToolAvailable("page");
    if (
      !options ||
      (options.action !== "get_text" && options.action !== "query_dom")
    ) {
      throw new NativeAppError(
        "InvalidReadPageOptionsError",
        'app.readPage() requires options.action to be "get_text" or "query_dom".',
      );
    }
    const handle = this.getHandleOrThrow(handleId);
    const args: Record<string, unknown> = {
      pid: handle.pid,
      window_id: handle.windowId,
      action: options.action,
      session: this.driver.sessionLabel,
    };
    if (options.cssSelector !== undefined) {
      args["css_selector"] = options.cssSelector;
    }
    if (options.attributes && options.attributes.length > 0) {
      args["attributes"] = [...options.attributes];
    }

    const res = await this.driver.callTool("page", args);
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
        "ReadPageError",
        `app.readPage("${options.action}") failed on window ${handle.windowId} (${handle.appName}, pid ${handle.pid}) (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const source =
      typeof structured["source"] === "string" ? structured["source"] : undefined;
    const text =
      typeof structured["text"] === "string"
        ? structured["text"]
        : options.action === "get_text"
          ? getResultText(res)
          : undefined;
    const rawElements = Array.isArray(structured["elements"])
      ? structured["elements"]
      : Array.isArray(structured["matches"])
        ? structured["matches"]
        : undefined;
    const elements = rawElements
      ?.map((item) => asRecord(item))
      .filter((item): item is Record<string, unknown> => item !== null);
    const truncated =
      typeof structured["truncated"] === "boolean"
        ? structured["truncated"]
        : undefined;
    const fallbackError =
      typeof structured["fallback_error"] === "string"
        ? structured["fallback_error"]
        : typeof structured["triggering_error"] === "string"
          ? structured["triggering_error"]
          : undefined;

    const result: ReadPageResult = {
      action: options.action,
      windowId: handle.windowId,
      pid: handle.pid,
      appName: handle.appName,
      ...(source !== undefined ? { source } : {}),
      ...(text !== undefined ? { text } : {}),
      ...(elements !== undefined ? { elements } : {}),
      ...(truncated !== undefined ? { truncated } : {}),
      ...(fallbackError !== undefined ? { fallbackError } : {}),
      ...(Object.keys(structured).length > 0 ? { raw: structured } : {}),
    };

    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "page",
        text: formatReadPageText(result),
      });
      return { __cuaObserved: true, data: result };
    }

    return result;
  }

  async moveCursor(
    handleId: string,
    x: number,
    y: number,
    options: AppMoveCursorOptions = {},
  ): Promise<NativeActionResult> {
    await this.ensureToolAvailable("move_cursor");
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new NativeAppError(
        "InvalidCoordinateError",
        `app.moveCursor() requires finite x and y coordinates, received (${x}, ${y}).`,
      );
    }
    const handle = this.getHandleOrThrow(handleId);
    await this.ensureWindowAlive(handle);

    const args: Record<string, unknown> = {
      target: {
        kind: "window",
        pid: handle.pid,
        window_id: handle.windowId,
      },
      scope: "window",
      x,
      y,
      session: this.driver.sessionLabel,
    };
    if (options.cursorId !== undefined) {
      args["cursor_id"] = options.cursorId;
    }

    const res = await this.driver.callTool("move_cursor", args);
    return this.interpretActionResult(
      handle,
      "moveCursor",
      "background",
      { windowId: handle.windowId, x, y },
      res,
      "app.getAXState() or app.getScreenshot()",
    );
  }

  async zoom(
    handleId: string,
    region: ZoomRegion,
    options: ObservationOptions = {},
  ): Promise<
    | ZoomResult
    | { readonly __cuaObserved: true; readonly data: ZoomResult }
  > {
    await this.ensureToolAvailable("zoom");
    if (
      !region ||
      !Number.isFinite(region.x1) ||
      !Number.isFinite(region.y1) ||
      !Number.isFinite(region.x2) ||
      !Number.isFinite(region.y2) ||
      region.x2 <= region.x1 ||
      region.y2 <= region.y1
    ) {
      throw new NativeAppError(
        "InvalidZoomRegionError",
        "app.zoom() requires finite { x1, y1, x2, y2 } with x2 > x1 and y2 > y1.",
      );
    }
    const handle = this.getHandleOrThrow(handleId);
    await this.ensureWindowAlive(handle);

    const res = await this.driver.callTool("zoom", {
      pid: handle.pid,
      window_id: handle.windowId,
      x1: region.x1,
      y1: region.y1,
      x2: region.x2,
      y2: region.y2,
      session: this.driver.sessionLabel,
    });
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
        "ZoomError",
        `app.zoom() failed on window ${handle.windowId} (${handle.appName}, pid ${handle.pid}) (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }

    const image = extractImageBlock(res);
    if (!image) {
      throw new NativeAppError(
        "ZoomUnavailableError",
        `Driver did not return a zoomed image for window ${handle.windowId} (${handle.appName}, pid ${handle.pid}).`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const width =
      typeof structured["width"] === "number"
        ? structured["width"]
        : typeof structured["zoom_width"] === "number"
          ? structured["zoom_width"]
          : typeof structured["screenshot_width"] === "number"
            ? structured["screenshot_width"]
            : 0;
    const height =
      typeof structured["height"] === "number"
        ? structured["height"]
        : typeof structured["zoom_height"] === "number"
          ? structured["zoom_height"]
          : typeof structured["screenshot_height"] === "number"
            ? structured["screenshot_height"]
            : 0;
    const details = extractActionDetails(structured);

    handle.activeZoom = true;

    const result: ZoomResult = {
      windowId: handle.windowId,
      pid: handle.pid,
      appName: handle.appName,
      region: {
        x1: region.x1,
        y1: region.y1,
        x2: region.x2,
        y2: region.y2,
      },
      width,
      height,
      mimeType: image.mimeType,
      fromZoomReady: true,
      ...(details !== undefined ? { details } : {}),
    };

    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "zoom",
        text: `zoom window=${handle.windowId} (${handle.appName}) region=(${region.x1},${region.y1})-(${region.x2},${region.y2}) ${width}x${height} (${image.mimeType}) — pass { fromZoom: true, x, y } to click/typeText/drag`,
      });
      this.emit({
        kind: "image",
        image: {
          mimeType: image.mimeType,
          dataBase64: image.dataBase64,
        },
      });
      return { __cuaObserved: true, data: result };
    }

    return result;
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
    const details = extractActionDetails(getStructuredContent(res));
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
      ...(details !== undefined ? { details } : {}),
    };
  }
}
