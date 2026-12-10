import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  CheckPermissionsOptions,
  CursorMotionOptions,
  CursorThemeOptions,
  DriverCallOptions,
  DriverCallResult,
  DriverToolDescription,
  DriverToolSummary,
  GuideResult,
  HealthReportOptions,
  InstallExtensionOptions,
  ListSessionsOptions,
  NamespaceResult,
  StartRecordingOptions,
  StartSessionOptions,
} from "../api/cua.ts";
import type { EmittedObservation } from "../worker/protocol.ts";
import type { DriverToolInfo } from "./capabilities.ts";
import {
  getResultText,
  getStructuredContent,
  type DriverBridge,
} from "./client.ts";

export class NamespaceError extends Error {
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

function extractRefusal(result: CallToolResult): {
  readonly refused: boolean;
  readonly code?: string;
  readonly message: string;
} {
  const structured = getStructuredContent(result);
  const refusal = asRecord(structured?.["refusal"]);
  const status = structured?.["status"];
  const effect = structured?.["effect"];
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
  };
}

function extractImageBlocks(
  result: CallToolResult,
): Array<{ readonly mimeType: string; readonly dataBase64: string }> {
  const images: Array<{ readonly mimeType: string; readonly dataBase64: string }> = [];
  for (const item of result.content) {
    if (item.type === "image" && typeof item.data === "string") {
      images.push({
        mimeType: typeof item.mimeType === "string" ? item.mimeType : "image/png",
        dataBase64: item.data,
      });
    }
  }
  return images;
}

function schemaHasProperty(
  tool: DriverToolInfo,
  propName: string,
): boolean | null {
  const schema = tool.inputSchema;
  if (!schema) {
    return null;
  }
  const props = asRecord(schema["properties"]);
  if (!props) {
    return null;
  }
  return Object.prototype.hasOwnProperty.call(props, propName);
}

function toNamespaceResult(
  toolName: string,
  res: CallToolResult,
): NamespaceResult {
  const refusal = extractRefusal(res);
  if (refusal.refused) {
    throw new NamespaceError(
      "DriverToolError",
      `${toolName} failed (${refusal.code ?? "refused"}): ${refusal.message}`,
    );
  }
  const structured = getStructuredContent(res);
  const text = getResultText(res);
  return {
    ok: true,
    ...(text.length > 0 ? { text } : {}),
    ...(structured !== null ? { data: structured } : {}),
  };
}

function mapMotionOptions(options: CursorMotionOptions): Record<string, unknown> {
  const keyMap: Readonly<Record<string, string>> = {
    arcFlow: "arc_flow",
    arcSize: "arc_size",
    dwellAfterClickMs: "dwell_after_click_ms",
    endHandle: "end_handle",
    glideDurationMs: "glide_duration_ms",
    idleHideMs: "idle_hide_ms",
    startHandle: "start_handle",
    turnRadius: "turn_radius",
  };
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined) {
      continue;
    }
    const mapped = keyMap[key] ?? key;
    out[mapped] = value;
  }
  return out;
}

function mapConfigPatch(patch: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const keyMap: Readonly<Record<string, string>> = {
    maxImageDimension: "max_image_dimension",
    fastPath: "fast_path",
  };
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }
    const mapped = keyMap[key] ?? key;
    out[mapped] = value;
  }
  return out;
}

export class NamespacesManager {
  private readonly driver: DriverBridge;
  private readonly emit: (observation: EmittedObservation) => void;

  constructor(
    driver: DriverBridge,
    emit: (observation: EmittedObservation) => void,
  ) {
    this.driver = driver;
    this.emit = emit;
  }

  private async ensureToolAvailable(toolName: string): Promise<DriverToolInfo> {
    const caps = await this.driver.connect();
    const info = caps.toolsByName.get(toolName);
    if (!info) {
      throw new NamespaceError(
        "UnsupportedDriverFeatureError",
        `Driver tool "${toolName}" is not available in the connected cua-driver instance.`,
      );
    }
    return info;
  }

  async checkPermissions(
    options: CheckPermissionsOptions = {},
  ): Promise<NamespaceResult> {
    await this.ensureToolAvailable("check_permissions");
    const args: Record<string, unknown> = {
      session: this.driver.sessionLabel,
    };
    if (options.prompt !== undefined) {
      args["prompt"] = options.prompt;
    }
    if (options.probeDirectCapture !== undefined) {
      args["probe_direct_capture"] = options.probeDirectCapture;
    }
    const res = await this.driver.callTool("check_permissions", args);
    return toNamespaceResult("check_permissions", res);
  }

  async healthReport(
    options: HealthReportOptions = {},
  ): Promise<NamespaceResult> {
    await this.ensureToolAvailable("health_report");
    const args: Record<string, unknown> = {
      session: this.driver.sessionLabel,
    };
    if (options.include && options.include.length > 0) {
      args["include"] = [...options.include];
    }
    if (options.skip && options.skip.length > 0) {
      args["skip"] = [...options.skip];
    }
    const res = await this.driver.callTool("health_report", args);
    return toNamespaceResult("health_report", res);
  }

  async getConfig(): Promise<NamespaceResult> {
    await this.ensureToolAvailable("get_config");
    const res = await this.driver.callTool("get_config", {
      session: this.driver.sessionLabel,
    });
    return toNamespaceResult("get_config", res);
  }

  async setConfig(
    patch: Readonly<Record<string, unknown>>,
  ): Promise<NamespaceResult> {
    await this.ensureToolAvailable("set_config");
    const rec = asRecord(patch);
    if (!rec || Object.keys(rec).length === 0) {
      throw new NamespaceError(
        "InvalidConfigPatchError",
        "cua.system.setConfig() requires a non-empty config patch object.",
      );
    }
    const args: Record<string, unknown> = {
      ...mapConfigPatch(rec),
      session: this.driver.sessionLabel,
    };
    const res = await this.driver.callTool("set_config", args);
    return toNamespaceResult("set_config", res);
  }

  async getGuide(topic?: string): Promise<GuideResult> {
    await this.ensureToolAvailable("get_guide");
    const args: Record<string, unknown> = {
      session: this.driver.sessionLabel,
    };
    if (topic !== undefined && topic.trim().length > 0) {
      args["topic"] = topic;
    }
    const res = await this.driver.callTool("get_guide", args);
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      throw new NamespaceError(
        "DriverToolError",
        `get_guide failed (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }
    const structured = getStructuredContent(res);
    const text = getResultText(res);
    const topics = Array.isArray(structured?.["topics"])
      ? structured["topics"].filter((t): t is string => typeof t === "string")
      : undefined;
    return {
      ...(topic !== undefined ? { topic } : {}),
      text,
      ...(topics !== undefined ? { topics } : {}),
      ...(structured !== null ? { data: structured } : {}),
    };
  }

  async checkForUpdate(): Promise<NamespaceResult> {
    await this.ensureToolAvailable("check_for_update");
    const res = await this.driver.callTool("check_for_update", {
      session: this.driver.sessionLabel,
    });
    return toNamespaceResult("check_for_update", res);
  }

  async installExtension(
    name: string,
    options: InstallExtensionOptions = {},
  ): Promise<NamespaceResult> {
    await this.ensureToolAvailable("install_extension");
    if (typeof name !== "string" || name.trim().length === 0) {
      throw new NamespaceError(
        "InvalidExtensionNameError",
        "cua.system.installExtension() requires a non-empty extension name.",
      );
    }
    const args: Record<string, unknown> = {
      name,
      session: this.driver.sessionLabel,
    };
    if (options.confirm !== undefined) {
      args["confirm"] = options.confirm;
    }
    const res = await this.driver.callTool("install_extension", args);
    return toNamespaceResult("install_extension", res);
  }

  async startRecording(
    options: StartRecordingOptions,
  ): Promise<NamespaceResult> {
    await this.ensureToolAvailable("start_recording");
    if (
      !options ||
      typeof options.outputDir !== "string" ||
      options.outputDir.trim().length === 0
    ) {
      throw new NamespaceError(
        "InvalidRecordingOptionsError",
        "cua.recording.start() requires a non-empty options.outputDir.",
      );
    }
    const args: Record<string, unknown> = {
      output_dir: options.outputDir,
      session: this.driver.sessionLabel,
    };
    if (options.includeAccessibilityTree !== undefined) {
      args["include_accessibility_tree"] = options.includeAccessibilityTree;
    }
    if (options.recordVideo !== undefined) {
      args["record_video"] = options.recordVideo;
    }
    if (options.redactValues !== undefined) {
      args["redact_values"] = [...options.redactValues];
    }
    if (options.stateTimeoutMs !== undefined) {
      args["state_timeout_ms"] = options.stateTimeoutMs;
    }
    const res = await this.driver.callTool("start_recording", args);
    return toNamespaceResult("start_recording", res);
  }

  async stopRecording(): Promise<NamespaceResult> {
    await this.ensureToolAvailable("stop_recording");
    const res = await this.driver.callTool("stop_recording", {
      session: this.driver.sessionLabel,
    });
    return toNamespaceResult("stop_recording", res);
  }

  async getRecordingState(): Promise<NamespaceResult> {
    await this.ensureToolAvailable("get_recording_state");
    const res = await this.driver.callTool("get_recording_state", {
      session: this.driver.sessionLabel,
    });
    return toNamespaceResult("get_recording_state", res);
  }

  async getCursorState(): Promise<NamespaceResult> {
    await this.ensureToolAvailable("get_agent_cursor_state");
    const res = await this.driver.callTool("get_agent_cursor_state", {
      session: this.driver.sessionLabel,
    });
    return toNamespaceResult("get_agent_cursor_state", res);
  }

  async setCursorEnabled(enabled: boolean): Promise<NamespaceResult> {
    await this.ensureToolAvailable("set_agent_cursor_enabled");
    if (typeof enabled !== "boolean") {
      throw new NamespaceError(
        "InvalidCursorOptionsError",
        "cua.cursor.setEnabled() requires a boolean.",
      );
    }
    const res = await this.driver.callTool("set_agent_cursor_enabled", {
      session: this.driver.sessionLabel,
      enabled,
    });
    return toNamespaceResult("set_agent_cursor_enabled", res);
  }

  async setCursorMotion(
    options: CursorMotionOptions,
  ): Promise<NamespaceResult> {
    await this.ensureToolAvailable("set_agent_cursor_motion");
    const rec = asRecord(options);
    if (!rec) {
      throw new NamespaceError(
        "InvalidCursorOptionsError",
        "cua.cursor.setMotion() requires an options object.",
      );
    }
    const args: Record<string, unknown> = {
      ...mapMotionOptions(options),
      session: this.driver.sessionLabel,
    };
    const res = await this.driver.callTool("set_agent_cursor_motion", args);
    return toNamespaceResult("set_agent_cursor_motion", res);
  }

  async setCursorTheme(
    themeId: string,
    options: CursorThemeOptions = {},
  ): Promise<NamespaceResult> {
    await this.ensureToolAvailable("set_agent_cursor_theme");
    if (typeof themeId !== "string" || themeId.trim().length === 0) {
      throw new NamespaceError(
        "InvalidCursorOptionsError",
        "cua.cursor.setTheme() requires a non-empty themeId.",
      );
    }
    const args: Record<string, unknown> = {
      session: this.driver.sessionLabel,
      theme_id: themeId,
    };
    if (options.reducedMotion !== undefined) {
      args["reduced_motion"] = options.reducedMotion;
    }
    const res = await this.driver.callTool("set_agent_cursor_theme", args);
    return toNamespaceResult("set_agent_cursor_theme", res);
  }

  async setCursorBadge(showSessionLabel: boolean): Promise<NamespaceResult> {
    await this.ensureToolAvailable("set_agent_cursor_badge");
    if (typeof showSessionLabel !== "boolean") {
      throw new NamespaceError(
        "InvalidCursorOptionsError",
        "cua.cursor.setBadge() requires a boolean.",
      );
    }
    const res = await this.driver.callTool("set_agent_cursor_badge", {
      session: this.driver.sessionLabel,
      show_session_label: showSessionLabel,
    });
    return toNamespaceResult("set_agent_cursor_badge", res);
  }

  async startSession(
    options: StartSessionOptions = {},
  ): Promise<NamespaceResult> {
    await this.ensureToolAvailable("start_session");
    const args: Record<string, unknown> = {
      session: options.session ?? this.driver.sessionLabel,
    };
    if (options.captureScope !== undefined) {
      args["capture_scope"] = options.captureScope;
    }
    if (options.cursorBadge !== undefined) {
      args["cursor_badge"] = options.cursorBadge;
    }
    if (options.cursorMotion !== undefined) {
      args["cursor_motion"] = mapMotionOptions(options.cursorMotion);
    }
    if (options.cursorTheme !== undefined) {
      args["cursor_theme"] = options.cursorTheme;
    }
    const res = await this.driver.callTool("start_session", args);
    return toNamespaceResult("start_session", res);
  }

  async getSession(sessionLabel?: string): Promise<NamespaceResult> {
    await this.ensureToolAvailable("get_session");
    const res = await this.driver.callTool("get_session", {
      session: sessionLabel ?? this.driver.sessionLabel,
    });
    return toNamespaceResult("get_session", res);
  }

  async listSessions(
    options: ListSessionsOptions = {},
  ): Promise<NamespaceResult> {
    await this.ensureToolAvailable("list_sessions");
    const args: Record<string, unknown> = {};
    if (options.cursor !== undefined) {
      args["cursor"] = options.cursor;
    }
    if (options.limit !== undefined) {
      args["limit"] = options.limit;
    }
    const res = await this.driver.callTool("list_sessions", args);
    return toNamespaceResult("list_sessions", res);
  }

  async listDriverTools(): Promise<readonly DriverToolSummary[]> {
    const caps = await this.driver.connect();
    return caps.tools.map((tool) => ({
      name: tool.name,
      ...(tool.description !== undefined ? { description: tool.description } : {}),
    }));
  }

  async describeDriverTool(toolName: string): Promise<DriverToolDescription> {
    const caps = await this.driver.connect();
    const tool = caps.toolsByName.get(toolName);
    if (!tool) {
      throw new NamespaceError(
        "UnknownDriverToolError",
        `Driver tool "${toolName}" is not exposed by the connected cua-driver instance. Call cua.driver.list() to inspect available tools.`,
      );
    }
    return {
      name: tool.name,
      ...(tool.description !== undefined ? { description: tool.description } : {}),
      ...(tool.inputSchema !== undefined ? { inputSchema: tool.inputSchema } : {}),
    };
  }

  async callDriverTool(
    toolName: string,
    rawArgs: Readonly<Record<string, unknown>> = {},
    options: DriverCallOptions = {},
    injectedDefaults: Readonly<Record<string, unknown>> = {},
  ): Promise<
    | DriverCallResult
    | { readonly __cuaObserved: true; readonly data: DriverCallResult }
  > {
    const caps = await this.driver.connect();
    const tool = caps.toolsByName.get(toolName);
    if (!tool) {
      throw new NamespaceError(
        "UnknownDriverToolError",
        `Driver tool "${toolName}" is not exposed by the connected cua-driver instance. Call cua.driver.list() to inspect available tools.`,
      );
    }

    const argsRecord = asRecord(rawArgs) ?? {};
    const merged: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(injectedDefaults)) {
      if (argsRecord[key] !== undefined) {
        continue;
      }
      const hasProp = schemaHasProperty(tool, key);
      if (hasProp === true || hasProp === null) {
        merged[key] = value;
      }
    }

    for (const [key, value] of Object.entries(argsRecord)) {
      if (value !== undefined) {
        merged[key] = value;
      }
    }

    if (merged["session"] === undefined) {
      const acceptsSession = schemaHasProperty(tool, "session");
      if (
        acceptsSession === true ||
        (acceptsSession === null && toolName !== "list_sessions")
      ) {
        merged["session"] = this.driver.sessionLabel;
      }
    }

    const res = await this.driver.callTool(toolName, merged);
    const text = getResultText(res);
    const structuredContent = getStructuredContent(res);
    const images = extractImageBlocks(res);
    const isError = res.isError === true;

    let emitted = false;
    if (options.emit === true && text.length > 0) {
      this.emit({
        kind: "text",
        label: toolName,
        text,
      });
      emitted = true;
    }
    if (options.emit !== false && images.length > 0) {
      for (const img of images) {
        this.emit({
          kind: "image",
          image: img,
        });
      }
      emitted = true;
    }

    const result: DriverCallResult = {
      toolName,
      ok: !isError,
      isError,
      ...(text.length > 0 ? { text } : {}),
      ...(structuredContent !== null ? { structuredContent } : {}),
      imageCount: images.length,
    };

    if (emitted) {
      return { __cuaObserved: true, data: result };
    }
    return result;
  }
}
