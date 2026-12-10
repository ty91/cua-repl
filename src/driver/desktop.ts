import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  AppDragOptions,
  ClipboardReadOptions,
  ClipboardReadResult,
  ClipboardWritePayload,
  ClipboardWriteResult,
  CoordinateTarget,
  CreateDisplayOptions,
  CursorPositionResult,
  DesktopActionResult,
  DesktopClickOptions,
  DesktopHotkeyOptions,
  DesktopMoveCursorOptions,
  DesktopPressKeyOptions,
  DesktopScreenshotResult,
  DesktopScrollOptions,
  DesktopStateOptions,
  DesktopTypeTextOptions,
  ParseVisualRegionsOptions,
  RelativePointTarget,
  RemoveDisplayResult,
  ScreenSizeResult,
  VirtualDisplayInfo,
  VisualRegionsResult,
} from "../api/cua.ts";
import type { EmittedObservation } from "../worker/protocol.ts";
import {
  getResultText,
  getStructuredContent,
  type DriverBridge,
} from "./client.ts";

interface CapturedDesktopScreenshot {
  readonly captureId: string;
  readonly driverCaptureId?: string;
  readonly width: number;
  readonly height: number;
  readonly originalWidth?: number;
  readonly originalHeight?: number;
  readonly screenWidth?: number;
  readonly screenHeight?: number;
  readonly scale: number;
  readonly mimeType: string;
}

export interface WindowCaptureLookup {
  hasCapture(captureId: string): boolean;
  getDriverCaptureId(captureId: string): string | undefined;
}

export class DesktopError extends Error {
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

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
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

function extractExtraDetails(
  structured: Record<string, unknown> | null | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (!structured) {
    return undefined;
  }
  const omitted = new Set([
    "status",
    "effect",
    "message",
    "refusal",
    "code",
    "error_code",
  ]);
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

function isCoordinateTarget(value: unknown): value is CoordinateTarget {
  return (
    typeof value === "object" &&
    value !== null &&
    "captureId" in value &&
    typeof (value as { readonly captureId: unknown }).captureId === "string" &&
    "x" in value &&
    typeof (value as { readonly x: unknown }).x === "number" &&
    Number.isFinite((value as { readonly x: number }).x) &&
    "y" in value &&
    typeof (value as { readonly y: unknown }).y === "number" &&
    Number.isFinite((value as { readonly y: number }).y)
  );
}

function isPointLike(value: unknown): value is RelativePointTarget {
  return (
    typeof value === "object" &&
    value !== null &&
    "x" in value &&
    typeof (value as { readonly x: unknown }).x === "number" &&
    Number.isFinite((value as { readonly x: number }).x) &&
    "y" in value &&
    typeof (value as { readonly y: unknown }).y === "number" &&
    Number.isFinite((value as { readonly y: number }).y)
  );
}

function parseDisplayEntry(raw: unknown): VirtualDisplayInfo | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const displayId = asNumber(rec["display_id"] ?? rec["id"]);
  if (displayId === undefined) {
    return null;
  }
  const name = typeof rec["name"] === "string" ? rec["name"] : "Agent Desktop";
  const width = asNumber(rec["width"]) ?? 0;
  const height = asNumber(rec["height"]) ?? 0;
  const x = asNumber(rec["x"]);
  const y = asNumber(rec["y"]);
  const details = extractExtraDetails(rec);
  return {
    displayId,
    name,
    width,
    height,
    ...(x !== undefined ? { x } : {}),
    ...(y !== undefined ? { y } : {}),
    ...(details !== undefined ? { details } : {}),
  };
}

function formatVisualRegionsText(result: VisualRegionsResult): string {
  const lines = [
    `parseVisualRegions captureId=${result.captureId}: ${result.count} region(s)`,
  ];
  for (let i = 0; i < Math.min(result.regions.length, 40); i += 1) {
    const r = result.regions[i]!;
    const kind = typeof r["kind"] === "string" ? r["kind"] : "region";
    const label =
      typeof r["text"] === "string"
        ? ` ${JSON.stringify(r["text"])}`
        : typeof r["label"] === "string"
          ? ` ${JSON.stringify(r["label"])}`
          : "";
    const conf =
      typeof r["confidence"] === "number"
        ? ` conf=${r["confidence"].toFixed(2)}`
        : "";
    lines.push(`  [${i + 1}] ${kind}${label}${conf}`);
  }
  return lines.join("\n");
}

export class DesktopManager {
  private readonly driver: DriverBridge;
  private readonly emit: (observation: EmittedObservation) => void;
  private readonly windowCaptures: WindowCaptureLookup;
  private readonly captures = new Map<string, CapturedDesktopScreenshot>();
  private nextCaptureSeq = 1;

  constructor(
    driver: DriverBridge,
    emit: (observation: EmittedObservation) => void,
    windowCaptures: WindowCaptureLookup,
  ) {
    this.driver = driver;
    this.emit = emit;
    this.windowCaptures = windowCaptures;
  }

  clear(): void {
    this.captures.clear();
  }

  private async ensureToolAvailable(toolName: string): Promise<void> {
    const caps = await this.driver.connect();
    if (!caps.availableTools.has(toolName)) {
      throw new DesktopError(
        "UnsupportedDriverFeatureError",
        `Driver tool "${toolName}" is not available in the connected cua-driver instance.`,
      );
    }
  }

  private validateDesktopCapture(
    target: CoordinateTarget,
  ): CapturedDesktopScreenshot {
    if (
      target.captureId.startsWith("cap_") ||
      this.windowCaptures.hasCapture(target.captureId)
    ) {
      throw new DesktopError(
        "CaptureScopeMismatchError",
        `Capture "${target.captureId}" belongs to a native window, not the desktop. Call cua.desktop.getState() for desktop coordinates.`,
      );
    }
    if (target.captureId.startsWith("tcap_")) {
      throw new DesktopError(
        "CaptureScopeMismatchError",
        `Capture "${target.captureId}" belongs to a browser tab, not the desktop. Call cua.desktop.getState() for desktop coordinates.`,
      );
    }
    const cap = this.captures.get(target.captureId);
    if (!cap) {
      throw new DesktopError(
        "InvalidCaptureIdError",
        `Desktop capture "${target.captureId}" was not found or has expired. Call cua.desktop.getState() first.`,
      );
    }
    if (
      cap.width > 0 &&
      cap.height > 0 &&
      (target.x < 0 || target.y < 0 || target.x > cap.width || target.y > cap.height)
    ) {
      throw new DesktopError(
        "OutOfBoundsCoordinateError",
        `Coordinates (${target.x}, ${target.y}) are outside desktop capture "${target.captureId}" bounds (${cap.width}x${cap.height}).`,
      );
    }
    return cap;
  }

  private interpretDesktopAction(
    action: string,
    deliveryMode: "background" | "foreground",
    target: Record<string, unknown>,
    res: CallToolResult,
  ): DesktopActionResult {
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      throw new DesktopError(
        "DriverActionError",
        `Desktop action "${action}" (delivery=${deliveryMode}) was refused (${refusal.code ?? "refused"}): ${refusal.message}.`,
      );
    }
    const effect =
      refusal.effect === "unverifiable" ? "unverifiable" : "confirmed";
    const text = getResultText(res);
    const details = extractExtraDetails(getStructuredContent(res));
    return {
      delivered: true,
      effect,
      deliveryMode,
      action,
      target,
      ...(text.length > 0 ? { message: text } : {}),
      ...(effect === "unverifiable"
        ? { nextObservation: "cua.desktop.getState()" }
        : {}),
      ...(details !== undefined ? { details } : {}),
    };
  }

  async getDesktopState(
    options: DesktopStateOptions = {},
  ): Promise<
    | DesktopScreenshotResult
    | { readonly __cuaObserved: true; readonly data: DesktopScreenshotResult }
  > {
    await this.ensureToolAvailable("get_desktop_state");
    const args: Record<string, unknown> = {
      session: this.driver.sessionLabel,
    };
    if (options.maxDimension !== undefined) {
      args["max_image_dimension"] = options.maxDimension;
    }

    const res = await this.driver.callTool("get_desktop_state", args);
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      throw new DesktopError(
        "DesktopStateError",
        `cua.desktop.getState() failed (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }

    const image = extractImageBlock(res);
    if (!image) {
      throw new DesktopError(
        "DesktopScreenshotUnavailableError",
        "Driver did not return a desktop screenshot image.",
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const captureId = `dcap_${this.nextCaptureSeq}`;
    this.nextCaptureSeq += 1;
    const driverCaptureId =
      typeof structured["capture_id"] === "string"
        ? structured["capture_id"]
        : undefined;
    const width =
      asNumber(structured["screenshot_width"] ?? structured["width"]) ?? 0;
    const height =
      asNumber(structured["screenshot_height"] ?? structured["height"]) ?? 0;
    const originalWidth = asNumber(structured["screenshot_original_width"]);
    const originalHeight = asNumber(structured["screenshot_original_height"]);
    const screenWidth = asNumber(
      structured["screen_width"] ?? structured["logical_width"],
    );
    const screenHeight = asNumber(
      structured["screen_height"] ?? structured["logical_height"],
    );
    const scale =
      asNumber(
        structured["screenshot_scale"] ??
          structured["backing_scale_factor"] ??
          structured["scale"],
      ) ?? 1;

    const stored: CapturedDesktopScreenshot = {
      captureId,
      ...(driverCaptureId !== undefined ? { driverCaptureId } : {}),
      width,
      height,
      ...(originalWidth !== undefined ? { originalWidth } : {}),
      ...(originalHeight !== undefined ? { originalHeight } : {}),
      ...(screenWidth !== undefined ? { screenWidth } : {}),
      ...(screenHeight !== undefined ? { screenHeight } : {}),
      scale,
      mimeType: image.mimeType,
    };
    this.captures.set(captureId, stored);

    const result: DesktopScreenshotResult = {
      captureId,
      width,
      height,
      ...(originalWidth !== undefined ? { originalWidth } : {}),
      ...(originalHeight !== undefined ? { originalHeight } : {}),
      ...(screenWidth !== undefined ? { screenWidth } : {}),
      ...(screenHeight !== undefined ? { screenHeight } : {}),
      scale,
      mimeType: image.mimeType,
    };

    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "desktop",
        text: `captureId=${captureId} desktop ${width}x${height} scale=${scale} (${image.mimeType})`,
      });
      this.emit({
        kind: "image",
        image: {
          mimeType: image.mimeType,
          dataBase64: image.dataBase64,
          captureId,
        },
      });
      return { __cuaObserved: true, data: result };
    }

    return result;
  }

  async getScreenSize(): Promise<ScreenSizeResult> {
    await this.ensureToolAvailable("get_screen_size");
    const res = await this.driver.callTool("get_screen_size", {
      session: this.driver.sessionLabel,
    });
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      throw new DesktopError(
        "ScreenSizeError",
        `cua.desktop.getScreenSize() failed (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }
    const structured = getStructuredContent(res) ?? {};
    const width =
      asNumber(structured["width"] ?? structured["logical_width"]) ?? 0;
    const height =
      asNumber(structured["height"] ?? structured["logical_height"]) ?? 0;
    const scale =
      asNumber(
        structured["backing_scale_factor"] ??
          structured["scale_factor"] ??
          structured["scale"],
      ) ?? 1;
    const details = extractExtraDetails(structured);
    return {
      width,
      height,
      scale,
      ...(details !== undefined ? { details } : {}),
    };
  }

  async getCursorPosition(): Promise<CursorPositionResult> {
    await this.ensureToolAvailable("get_cursor_position");
    const res = await this.driver.callTool("get_cursor_position", {
      session: this.driver.sessionLabel,
    });
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      throw new DesktopError(
        "CursorPositionError",
        `cua.desktop.getCursorPosition() failed (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }
    const structured = getStructuredContent(res) ?? {};
    const x = asNumber(structured["x"]) ?? 0;
    const y = asNumber(structured["y"]) ?? 0;
    const details = extractExtraDetails(structured);
    return {
      x,
      y,
      ...(details !== undefined ? { details } : {}),
    };
  }

  async moveCursor(
    x: number,
    y: number,
    options: DesktopMoveCursorOptions = {},
  ): Promise<DesktopActionResult> {
    await this.ensureToolAvailable("move_cursor");
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new DesktopError(
        "InvalidCoordinateError",
        `cua.desktop.moveCursor() requires finite x and y coordinates, received (${x}, ${y}).`,
      );
    }

    const deliveryMode = options.foreground ? "foreground" : "background";
    const args: Record<string, unknown> = {
      x,
      y,
      session: this.driver.sessionLabel,
    };
    if (options.cursorId !== undefined) {
      args["cursor_id"] = options.cursorId;
    }
    if (!options.overlayOnly) {
      args["scope"] = "desktop";
      args["target"] = { kind: "desktop", display_id: "primary" };
      args["delivery_mode"] = deliveryMode;
    }

    const res = await this.driver.callTool("move_cursor", args);
    return this.interpretDesktopAction(
      "moveCursor",
      deliveryMode,
      { scope: options.overlayOnly ? "overlay" : "desktop", x, y },
      res,
    );
  }

  async click(
    target: CoordinateTarget,
    options: DesktopClickOptions = {},
  ): Promise<DesktopActionResult> {
    await this.ensureToolAvailable("click");
    if (!isCoordinateTarget(target)) {
      throw new DesktopError(
        "InvalidClickTargetError",
        "cua.desktop.click() requires { captureId, x, y } from cua.desktop.getState().",
      );
    }
    const cap = this.validateDesktopCapture(target);
    const deliveryMode = options.foreground ? "foreground" : "background";
    const args: Record<string, unknown> = {
      scope: "desktop",
      target: { kind: "desktop", display_id: "primary" },
      x: target.x,
      y: target.y,
      session: this.driver.sessionLabel,
    };
    if (cap.driverCaptureId) {
      args["capture_id"] = cap.driverCaptureId;
    }
    if (options.foreground !== undefined) {
      args["delivery_mode"] = deliveryMode;
    }
    if (options.button) {
      args["button"] = options.button;
    }
    if (options.count !== undefined) {
      args["count"] = options.count;
    }
    if (options.modifiers && options.modifiers.length > 0) {
      args["modifier"] = [...options.modifiers];
    }
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }

    const res = await this.driver.callTool("click", args);
    return this.interpretDesktopAction(
      "click",
      deliveryMode,
      { captureId: target.captureId, x: target.x, y: target.y },
      res,
    );
  }

  async typeText(
    text: string,
    options: DesktopTypeTextOptions = {},
  ): Promise<DesktopActionResult> {
    await this.ensureToolAvailable("type_text");
    const deliveryMode = options.foreground ? "foreground" : "background";
    const args: Record<string, unknown> = {
      scope: "desktop",
      target: { kind: "desktop", display_id: "primary" },
      text,
      literal: options.literal ?? true,
      session: this.driver.sessionLabel,
    };
    if (options.foreground !== undefined) {
      args["delivery_mode"] = deliveryMode;
    }
    if (options.delayMs !== undefined) {
      args["delay_ms"] = options.delayMs;
    }
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }

    const res = await this.driver.callTool("type_text", args);
    return this.interpretDesktopAction(
      "typeText",
      deliveryMode,
      { scope: "desktop" },
      res,
    );
  }

  async pressKey(
    key: string,
    options: DesktopPressKeyOptions = {},
  ): Promise<DesktopActionResult> {
    await this.ensureToolAvailable("press_key");
    const deliveryMode = options.foreground ? "foreground" : "background";
    const args: Record<string, unknown> = {
      scope: "desktop",
      target: { kind: "desktop", display_id: "primary" },
      key,
      session: this.driver.sessionLabel,
    };
    if (options.foreground !== undefined) {
      args["delivery_mode"] = deliveryMode;
    }
    if (options.modifiers && options.modifiers.length > 0) {
      args["modifiers"] = [...options.modifiers];
    }
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }

    const res = await this.driver.callTool("press_key", args);
    return this.interpretDesktopAction(
      "pressKey",
      deliveryMode,
      { scope: "desktop", key },
      res,
    );
  }

  async hotkey(
    keys: readonly string[],
    options: DesktopHotkeyOptions = {},
  ): Promise<DesktopActionResult> {
    await this.ensureToolAvailable("hotkey");
    if (
      !Array.isArray(keys) ||
      keys.length === 0 ||
      keys.some((k) => typeof k !== "string" || k.trim().length === 0)
    ) {
      throw new DesktopError(
        "InvalidHotkeyError",
        'cua.desktop.hotkey() requires a non-empty array of key strings, e.g. ["cmd", "c"].',
      );
    }
    const deliveryMode = options.foreground ? "foreground" : "background";
    const args: Record<string, unknown> = {
      scope: "desktop",
      target: { kind: "desktop", display_id: "primary" },
      keys: [...keys],
      session: this.driver.sessionLabel,
    };
    if (options.foreground !== undefined) {
      args["delivery_mode"] = deliveryMode;
    }
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }

    const res = await this.driver.callTool("hotkey", args);
    return this.interpretDesktopAction(
      "hotkey",
      deliveryMode,
      { scope: "desktop", keys },
      res,
    );
  }

  async scroll(
    target: CoordinateTarget,
    options: DesktopScrollOptions,
  ): Promise<DesktopActionResult> {
    await this.ensureToolAvailable("scroll");
    if (!isCoordinateTarget(target)) {
      throw new DesktopError(
        "InvalidScrollTargetError",
        "cua.desktop.scroll() requires { captureId, x, y } from cua.desktop.getState().",
      );
    }
    if (
      !options ||
      (options.direction !== "up" &&
        options.direction !== "down" &&
        options.direction !== "left" &&
        options.direction !== "right")
    ) {
      throw new DesktopError(
        "InvalidScrollOptionsError",
        'cua.desktop.scroll() requires options.direction to be "up", "down", "left", or "right".',
      );
    }
    this.validateDesktopCapture(target);
    const deliveryMode = options.foreground === false ? "background" : "foreground";
    const args: Record<string, unknown> = {
      scope: "desktop",
      target: { kind: "desktop", display_id: "primary" },
      x: target.x,
      y: target.y,
      direction: options.direction,
      session: this.driver.sessionLabel,
    };
    if (options.foreground === true) {
      args["delivery_mode"] = "foreground";
    } else if (options.foreground === false) {
      args["delivery_mode"] = "background";
    }
    if (options.amount !== undefined) {
      args["amount"] = options.amount;
    }
    if (options.by !== undefined) {
      args["by"] = options.by;
    }
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }

    const res = await this.driver.callTool("scroll", args);
    return this.interpretDesktopAction(
      "scroll",
      deliveryMode,
      {
        captureId: target.captureId,
        x: target.x,
        y: target.y,
        direction: options.direction,
      },
      res,
    );
  }

  async drag(
    from: CoordinateTarget,
    to: CoordinateTarget | RelativePointTarget,
    options: AppDragOptions = {},
  ): Promise<DesktopActionResult> {
    await this.ensureToolAvailable("drag");
    if (!isCoordinateTarget(from)) {
      throw new DesktopError(
        "InvalidDragTargetError",
        "cua.desktop.drag() origin must be { captureId, x, y } from cua.desktop.getState().",
      );
    }
    const fromCap = this.validateDesktopCapture(from);
    if (isCoordinateTarget(to)) {
      this.validateDesktopCapture(to);
    } else if (isPointLike(to)) {
      this.validateDesktopCapture({
        captureId: fromCap.captureId,
        x: to.x,
        y: to.y,
      });
    } else {
      throw new DesktopError(
        "InvalidDragTargetError",
        "cua.desktop.drag() destination must specify { captureId, x, y } or { x, y }.",
      );
    }

    const deliveryMode = options.foreground ? "foreground" : "background";
    const args: Record<string, unknown> = {
      scope: "desktop",
      target: { kind: "desktop", display_id: "primary" },
      from_x: from.x,
      from_y: from.y,
      to_x: to.x,
      to_y: to.y,
      session: this.driver.sessionLabel,
    };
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
      args["modifier"] = [...options.modifiers];
    }
    if (options.postActionWait) {
      args["post_action_wait"] = options.postActionWait;
    }

    const res = await this.driver.callTool("drag", args);
    return this.interpretDesktopAction(
      "drag",
      deliveryMode,
      {
        captureId: from.captureId,
        from: { x: from.x, y: from.y },
        to: { x: to.x, y: to.y },
      },
      res,
    );
  }

  async parseVisualRegions(
    captureId: string,
    options: ParseVisualRegionsOptions = {},
  ): Promise<
    | VisualRegionsResult
    | { readonly __cuaObserved: true; readonly data: VisualRegionsResult }
  > {
    await this.ensureToolAvailable("parse_visual_regions");
    if (typeof captureId !== "string" || captureId.trim().length === 0) {
      throw new DesktopError(
        "InvalidCaptureIdError",
        "cua.parseVisualRegions() requires a captureId returned by app.getScreenshot() or cua.desktop.getState().",
      );
    }
    if (captureId.startsWith("tcap_")) {
      throw new DesktopError(
        "UnsupportedCaptureScopeError",
        `Capture "${captureId}" is a browser tab capture; parse_visual_regions only accepts captures from app.getScreenshot() or cua.desktop.getState().`,
      );
    }

    let driverCaptureId: string | undefined;
    if (captureId.startsWith("dcap_")) {
      const cap = this.captures.get(captureId);
      if (!cap || !cap.driverCaptureId) {
        throw new DesktopError(
          "InvalidCaptureIdError",
          `Desktop capture "${captureId}" was not found or has no driver capture_id. Call cua.desktop.getState() again.`,
        );
      }
      driverCaptureId = cap.driverCaptureId;
    } else if (captureId.startsWith("cap_")) {
      const resolved = this.windowCaptures.getDriverCaptureId(captureId);
      if (!resolved) {
        throw new DesktopError(
          "InvalidCaptureIdError",
          `Window capture "${captureId}" was not found or has no driver capture_id. Call app.getScreenshot() again.`,
        );
      }
      driverCaptureId = resolved;
    } else {
      driverCaptureId = captureId;
    }

    const parseOptions: Record<string, unknown> = {};
    if (options.kinds !== undefined) {
      parseOptions["kinds"] = [...options.kinds];
    }
    if (options.maxRegions !== undefined) {
      parseOptions["max_regions"] = options.maxRegions;
    }
    if (options.minConfidence !== undefined) {
      parseOptions["min_confidence"] = options.minConfidence;
    }

    const args: Record<string, unknown> = {
      capture_id: driverCaptureId,
      session: this.driver.sessionLabel,
    };
    if (Object.keys(parseOptions).length > 0) {
      args["options"] = parseOptions;
    }

    const res = await this.driver.callTool("parse_visual_regions", args);
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      throw new DesktopError(
        "ParseVisualRegionsError",
        `cua.parseVisualRegions("${captureId}") failed (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const rawRegions = Array.isArray(structured["regions"])
      ? structured["regions"]
      : [];
    const regions = rawRegions
      .map((item) => asRecord(item))
      .filter((item): item is Record<string, unknown> => item !== null);

    const result: VisualRegionsResult = {
      captureId,
      regions,
      count: regions.length,
      ...(Object.keys(structured).length > 0 ? { raw: structured } : {}),
    };

    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "visual regions",
        text: formatVisualRegionsText(result),
      });
      return { __cuaObserved: true, data: result };
    }

    return result;
  }

  async createDisplay(
    options: CreateDisplayOptions = {},
  ): Promise<VirtualDisplayInfo> {
    await this.ensureToolAvailable("agent_display");
    const args: Record<string, unknown> = {
      action: "create",
      session: this.driver.sessionLabel,
    };
    if (options.width !== undefined) {
      args["width"] = options.width;
    }
    if (options.height !== undefined) {
      args["height"] = options.height;
    }
    if (options.name !== undefined) {
      args["name"] = options.name;
    }

    const res = await this.driver.callTool("agent_display", args);
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      throw new DesktopError(
        "VirtualDisplayError",
        `cua.displays.create() failed (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const displayObj = asRecord(structured["display"]) ?? structured;
    const parsed = parseDisplayEntry(displayObj);
    if (!parsed) {
      throw new DesktopError(
        "VirtualDisplayError",
        "Driver created a virtual display but did not return a display_id.",
      );
    }
    return parsed;
  }

  async listDisplays(): Promise<readonly VirtualDisplayInfo[]> {
    await this.ensureToolAvailable("agent_display");
    const res = await this.driver.callTool("agent_display", {
      action: "list",
      session: this.driver.sessionLabel,
    });
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      throw new DesktopError(
        "VirtualDisplayError",
        `cua.displays.list() failed (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const rawList = Array.isArray(structured["displays"])
      ? structured["displays"]
      : [];
    return rawList
      .map((item) => parseDisplayEntry(item))
      .filter((item): item is VirtualDisplayInfo => item !== null);
  }

  async removeDisplay(displayId: number): Promise<RemoveDisplayResult> {
    await this.ensureToolAvailable("agent_display");
    if (!Number.isInteger(displayId)) {
      throw new DesktopError(
        "InvalidDisplayIdError",
        "cua.displays.remove() requires an integer displayId.",
      );
    }
    const res = await this.driver.callTool("agent_display", {
      action: "remove",
      display_id: displayId,
      session: this.driver.sessionLabel,
    });
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      throw new DesktopError(
        "VirtualDisplayError",
        `cua.displays.remove(${displayId}) failed (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }
    const text = getResultText(res);
    const details = extractExtraDetails(getStructuredContent(res));
    return {
      removed: true,
      displayId,
      ...(text.length > 0 ? { message: text } : {}),
      ...(details !== undefined ? { details } : {}),
    };
  }

  async readClipboard(
    options: ClipboardReadOptions = {},
  ): Promise<ClipboardReadResult> {
    await this.ensureToolAvailable("clipboard_read");
    const includeText = options.includeText === true;
    const res = await this.driver.callTool("clipboard_read", {
      include_text: includeText,
      session: this.driver.sessionLabel,
    });
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      throw new DesktopError(
        "ClipboardError",
        `cua.clipboard.read() failed (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }
    const structured = getStructuredContent(res) ?? {};
    const types = asStringArray(structured["types"]);
    const text =
      includeText && typeof structured["text"] === "string"
        ? structured["text"]
        : undefined;
    const details = extractExtraDetails(structured);
    return {
      types,
      ...(text !== undefined ? { text } : {}),
      ...(details !== undefined ? { details } : {}),
    };
  }

  async writeClipboard(
    payload: ClipboardWritePayload,
  ): Promise<ClipboardWriteResult> {
    await this.ensureToolAvailable("clipboard_write");
    const hasText = payload?.text !== undefined;
    const hasImage = payload?.imagePath !== undefined;
    const hasFile = payload?.filePath !== undefined;
    const count = Number(hasText) + Number(hasImage) + Number(hasFile);
    if (count !== 1) {
      throw new DesktopError(
        "InvalidClipboardPayloadError",
        "cua.clipboard.write() requires exactly one of { text }, { imagePath }, or { filePath }.",
      );
    }

    const args: Record<string, unknown> = {
      session: this.driver.sessionLabel,
    };
    let kind: "text" | "image" | "file";
    if (hasText) {
      kind = "text";
      args["text"] = payload.text;
    } else if (hasImage) {
      if (typeof payload.imagePath !== "string" || !payload.imagePath.startsWith("/")) {
        throw new DesktopError(
          "InvalidClipboardPayloadError",
          "cua.clipboard.write({ imagePath }) requires an absolute local file path.",
        );
      }
      kind = "image";
      args["image_path"] = payload.imagePath;
    } else {
      if (typeof payload.filePath !== "string" || !payload.filePath.startsWith("/")) {
        throw new DesktopError(
          "InvalidClipboardPayloadError",
          "cua.clipboard.write({ filePath }) requires an absolute local file path.",
        );
      }
      kind = "file";
      args["file_path"] = payload.filePath;
    }

    const res = await this.driver.callTool("clipboard_write", args);
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      throw new DesktopError(
        "ClipboardError",
        `cua.clipboard.write() failed (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }
    const structured = getStructuredContent(res) ?? {};
    const types = asStringArray(structured["types"]);
    const details = extractExtraDetails(structured);
    return {
      written: true,
      kind,
      types,
      ...(details !== undefined ? { details } : {}),
    };
  }
}
