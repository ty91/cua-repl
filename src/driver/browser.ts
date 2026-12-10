import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  AmbiguousAppResult,
  AmbiguousTabResult,
  BrowserNeedsPrepareResult,
  BrowserTarget,
  CoordinateTarget,
  DiscoveredTabInfo,
  ObservationOptions,
  PageElementInfo,
  PageElementLocator,
  PrepareBrowserOptions,
  TabActionResult,
  TabClickOptions,
  TabClickTarget,
  TabCondition,
  TabDialogAction,
  TabDialogOptions,
  TabDialogResult,
  TabDownloadOptions,
  TabDragDestination,
  TabElementRefTarget,
  TabGetByRoleOptions,
  TabMotionPolicyMode,
  TabNavigateResult,
  TabPointerOptions,
  TabScreenshotOptions,
  TabScreenshotResult,
  TabScrollOptions,
  TabScrollTarget,
  TabSelectOption,
  TabStateOptions,
  TabStateResult,
  TabTarget,
  TabTypeOptions,
  TabWaitForOptions,
  WindowInfo,
} from "../api/cua.ts";
import type { EmittedObservation } from "../worker/protocol.ts";
import {
  getResultText,
  getStructuredContent,
  type DriverBridge,
} from "./client.ts";
import {
  fetchApps,
  fetchWindows,
  isChromiumBrowserWindow,
} from "./discovery.ts";

interface ManagedBrowser {
  readonly handleId: string;
  targetId: string;
  readonly pid: number;
  readonly windowId: number;
  readonly appName: string;
  readonly bundleId?: string;
  latestTabs: readonly DiscoveredTabInfo[];
  readonly knownTabs: Map<
    string,
    { readonly targetId: string; readonly tab: DiscoveredTabInfo }
  >;
  closed: boolean;
  closedReason?: string;
}

interface ManagedTab {
  readonly handleId: string;
  readonly browserHandleId: string;
  readonly targetId: string;
  readonly tabId: string;
  readonly pid: number;
  readonly windowId: number;
  readonly appName: string;
  url: string;
  title: string;
  snapshotGeneration: number;
  activeSnapshotId: string | null;
  activeRefs: Map<string, PageElementInfo>;
  readonly expiredRefs: Set<string>;
  latestState: TabStateResult | null;
  viewportCssWidth: number;
  viewportCssHeight: number;
  closed: boolean;
  closedReason?: string;
}

interface CapturedTabScreenshot {
  readonly captureId: string;
  readonly tabHandleId: string;
  readonly tabId: string;
  readonly snapshotGeneration: number;
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly viewportCssWidth: number;
  readonly viewportCssHeight: number;
  readonly pixelToCssScaleX: number;
  readonly pixelToCssScaleY: number;
  readonly mimeType: string;
}

export class BrowserError extends Error {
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

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return undefined;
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

function extractRefusal(result: CallToolResult): {
  readonly refused: boolean;
  readonly code?: string;
  readonly reason?: string;
  readonly message: string;
  readonly effect?: string;
  readonly supportedStrategies: readonly string[];
} {
  const structured = getStructuredContent(result);
  const refusal = asRecord(structured?.["refusal"]);
  const detail = asRecord(refusal?.["detail"]);
  const status = structured?.["status"];
  const effect =
    typeof structured?.["effect"] === "string" ? structured["effect"] : undefined;
  const code =
    typeof refusal?.["code"] === "string"
      ? refusal["code"]
      : typeof structured?.["code"] === "string"
        ? structured["code"]
        : typeof structured?.["error_code"] === "string"
          ? structured["error_code"]
          : undefined;
  const reason =
    typeof detail?.["reason"] === "string" ? detail["reason"] : undefined;
  const rawStrategies = detail?.["supported_strategies"];
  const supportedStrategies = Array.isArray(rawStrategies)
    ? rawStrategies.filter((s): s is string => typeof s === "string")
    : [];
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
    ...(reason !== undefined ? { reason } : {}),
    message,
    ...(effect !== undefined ? { effect } : {}),
    supportedStrategies,
  };
}

function isTabOrTargetGone(code: string | undefined, message: string): boolean {
  if (
    code === "tab_not_found" ||
    code === "target_not_found" ||
    code === "stale_target" ||
    code === "browser_disconnected" ||
    code === "window_id_not_found" ||
    code === "session_not_found"
  ) {
    return true;
  }
  const lower = message.toLowerCase();
  return (
    lower.includes("tab_not_found") ||
    lower.includes("target_not_found") ||
    lower.includes("stale_target") ||
    lower.includes("browser_disconnected")
  );
}

function normalizeUrlForMatch(url: string): string {
  const trimmed = url.trim();
  if (trimmed.endsWith("/") && trimmed.length > 8) {
    return trimmed.slice(0, -1);
  }
  return trimmed;
}

function parseTabs(rawTabs: unknown): DiscoveredTabInfo[] {
  if (!Array.isArray(rawTabs)) {
    return [];
  }
  const out: DiscoveredTabInfo[] = [];
  for (const item of rawTabs) {
    const rec = asRecord(item);
    if (!rec) {
      continue;
    }
    const tabId = asString(rec["tab_id"] ?? rec["id"]);
    if (tabId.length === 0) {
      continue;
    }
    out.push({
      tabId,
      url: asString(rec["url"]),
      title: asString(rec["title"]),
      active: Boolean(rec["active"] ?? rec["selected"]),
    });
  }
  return out;
}

function parsePageElement(raw: unknown): PageElementInfo | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const ref = asString(rec["ref"]);
  const role = asString(rec["role"]);
  if (ref.length === 0 || role.length === 0) {
    return null;
  }
  const name = typeof rec["name"] === "string" ? rec["name"] : undefined;
  const value = asOptionalString(rec["value"]);
  const frame = typeof rec["frame"] === "string" ? rec["frame"] : undefined;
  const visibility =
    typeof rec["visibility"] === "string" ? rec["visibility"] : "unknown";
  const actions = Array.isArray(rec["actions"])
    ? rec["actions"].filter((a): a is string => typeof a === "string")
    : [];
  const statesRaw = asRecord(rec["states"]);
  const states: Record<string, unknown> = statesRaw ? { ...statesRaw } : {};

  return {
    ref,
    role,
    ...(name !== undefined ? { name } : {}),
    ...(value !== undefined ? { value } : {}),
    ...(frame !== undefined ? { frame } : {}),
    visibility,
    actions,
    states,
  };
}

function visibilityRank(visibility: string): number {
  if (visibility === "in_viewport") {
    return 0;
  }
  if (visibility === "offscreen") {
    return 1;
  }
  return 2;
}

function sortElementsForDisplay(
  list: readonly PageElementInfo[],
): PageElementInfo[] {
  return [...list].sort((a, b) => {
    const visDiff = visibilityRank(a.visibility) - visibilityRank(b.visibility);
    if (visDiff !== 0) {
      return visDiff;
    }
    const actDiff = (b.actions.length > 0 ? 1 : 0) - (a.actions.length > 0 ? 1 : 0);
    if (actDiff !== 0) {
      return actDiff;
    }
    return 0;
  });
}

function filterPageElements(
  list: readonly PageElementInfo[],
  options: TabStateOptions,
): PageElementInfo[] {
  return list.filter((el) => {
    if (
      options.role !== undefined &&
      el.role.toLowerCase() !== options.role.toLowerCase()
    ) {
      return false;
    }
    if (
      options.name !== undefined &&
      !(el.name ?? "").toLowerCase().includes(options.name.toLowerCase())
    ) {
      return false;
    }
    if (options.text !== undefined) {
      const needle = options.text.toLowerCase();
      const hit =
        (el.name ?? "").toLowerCase().includes(needle) ||
        (el.value ?? "").toLowerCase().includes(needle);
      if (!hit) {
        return false;
      }
    }
    return true;
  });
}

function formatTabsListText(
  browser: { readonly appName: string; readonly windowId: number; readonly pid: number; readonly targetId: string },
  tabs: readonly DiscoveredTabInfo[],
): string {
  const lines = [
    `${browser.appName} (pid ${browser.pid}, window ${browser.windowId}, target=${browser.targetId}) — ${tabs.length} tab(s):`,
  ];
  for (const tab of tabs) {
    const activeTag = tab.active ? " [active]" : "";
    const titlePart = tab.title.length > 0 ? ` "${tab.title}"` : "";
    lines.push(`- [${tab.tabId}]${titlePart} ${tab.url}${activeTag}`);
  }
  return lines.join("\n");
}

function formatNeedsPrepareText(info: BrowserNeedsPrepareResult): string {
  const reasonPart = info.reason ? ` (${info.reason})` : "";
  const strategiesPart =
    info.supportedStrategies.length > 0
      ? ` Supported strategies: ${info.supportedStrategies.join(", ")}.`
      : "";
  return `${info.appName} (pid ${info.pid}, window ${info.windowId}) requires browser preparation: ${info.code}${reasonPart}.${strategiesPart}\n${info.message}`;
}

function formatTabStateText(state: TabStateResult): string {
  const lines: string[] = [];
  const titlePart = state.title.length > 0 ? ` "${state.title}"` : "";
  lines.push(
    `Tab [${state.tabId}]${titlePart} ${state.url} [semantic_v2, snapshot=${state.snapshotId}]`,
  );

  if (state.elements.length > 0) {
    lines.push("Actionable elements:");
    for (const el of state.elements) {
      const namePart = el.name ? ` "${el.name}"` : "";
      const valuePart =
        el.value !== undefined && el.value.length > 0
          ? ` value=${JSON.stringify(el.value)}`
          : "";
      const actionsPart =
        el.actions.length > 0 ? ` [${el.actions.join(",")}]` : "";
      const visPart = el.visibility !== "in_viewport" ? ` (${el.visibility})` : "";
      lines.push(
        `  [${el.ref}] ${el.role}${namePart}${valuePart}${actionsPart}${visPart}`,
      );
    }
  } else {
    lines.push("Actionable elements: (none matched)");
  }

  if (state.contentElements.length > 0) {
    lines.push("Visible content:");
    for (const el of state.contentElements.slice(0, 30)) {
      const text = el.name ?? el.value ?? "";
      if (text.length === 0) {
        continue;
      }
      const visPart = el.visibility !== "in_viewport" ? ` (${el.visibility})` : "";
      lines.push(`  [${el.ref}] ${el.role} ${JSON.stringify(text)}${visPart}`);
    }
  }

  if (!state.complete) {
    lines.push("(snapshot incomplete; narrow with query/scopeRef or pass continuation)");
  }

  return lines.join("\n");
}

function formatAmbiguousBrowsers(candidates: readonly WindowInfo[]): string {
  const lines = [
    `Multiple matching browser windows (${candidates.length}). Pass an explicit windowId or pid to cua.getBrowser():`,
  ];
  for (const win of candidates) {
    const titlePart = win.title.length > 0 ? ` "${win.title}"` : " (no title)";
    lines.push(`- windowId=${win.windowId} pid=${win.pid} ${win.appName}${titlePart}`);
  }
  return lines.join("\n");
}

function formatAmbiguousTabs(
  candidates: readonly (DiscoveredTabInfo & {
    readonly windowId: number;
    readonly appName: string;
  })[],
): string {
  const lines = [
    `Multiple tabs matched (${candidates.length}). Select one explicitly by tabId:`,
  ];
  for (const tab of candidates) {
    const activeTag = tab.active ? " [active]" : "";
    const titlePart = tab.title.length > 0 ? ` "${tab.title}"` : "";
    lines.push(
      `- [${tab.tabId}] (${tab.appName} window ${tab.windowId})${titlePart} ${tab.url}${activeTag}`,
    );
  }
  return lines.join("\n");
}

export function matchesTabCondition(
  state: TabStateResult,
  condition: TabCondition,
): boolean {
  if (typeof condition === "string") {
    const needle = condition.toLowerCase();
    if (
      state.title.toLowerCase().includes(needle) ||
      state.url.toLowerCase().includes(needle) ||
      state.outline.toLowerCase().includes(needle)
    ) {
      return true;
    }
    for (const el of [...state.elements, ...state.contentElements]) {
      if (
        (el.name ?? "").toLowerCase().includes(needle) ||
        (el.value ?? "").toLowerCase().includes(needle)
      ) {
        return true;
      }
    }
    return false;
  }

  if (
    condition.url !== undefined &&
    !state.url.toLowerCase().includes(condition.url.toLowerCase())
  ) {
    return false;
  }
  if (
    condition.title !== undefined &&
    !state.title.toLowerCase().includes(condition.title.toLowerCase())
  ) {
    return false;
  }
  if (
    condition.role === undefined &&
    condition.name === undefined &&
    condition.value === undefined
  ) {
    if (condition.text !== undefined) {
      return matchesTabCondition(state, condition.text);
    }
    return condition.url !== undefined || condition.title !== undefined;
  }

  return [...state.elements, ...state.contentElements].some((el) => {
    if (
      condition.role !== undefined &&
      el.role.toLowerCase() !== condition.role.toLowerCase()
    ) {
      return false;
    }
    if (
      condition.name !== undefined &&
      !(el.name ?? "").toLowerCase().includes(condition.name.toLowerCase())
    ) {
      return false;
    }
    if (
      condition.value !== undefined &&
      (el.value ?? "") !== condition.value
    ) {
      return false;
    }
    if (condition.text !== undefined) {
      const needle = condition.text.toLowerCase();
      const hit =
        (el.name ?? "").toLowerCase().includes(needle) ||
        (el.value ?? "").toLowerCase().includes(needle);
      if (!hit) {
        return false;
      }
    }
    return true;
  });
}

function normalizeBrowserTarget(
  target: string | BrowserTarget | null | undefined,
): BrowserTarget {
  if (target === null || target === undefined) {
    return {};
  }
  if (typeof target === "string") {
    const trimmed = target.trim();
    if (trimmed.includes(".") && !trimmed.includes(" ")) {
      return { bundleId: trimmed, name: trimmed };
    }
    return { name: trimmed };
  }
  return target;
}

function normalizeTabTarget(target: string | TabTarget): TabTarget {
  if (typeof target === "string") {
    const trimmed = target.trim();
    if (
      trimmed.startsWith("http://") ||
      trimmed.startsWith("https://") ||
      trimmed.startsWith("about:") ||
      trimmed.startsWith("file://")
    ) {
      return { url: trimmed };
    }
    return { tabId: trimmed };
  }
  return target;
}

function isPageElementLocator(value: unknown): value is PageElementLocator {
  const rec = asRecord(value);
  return (
    rec !== null &&
    rec["__elementRef"] === true &&
    typeof rec["ref"] === "string" &&
    typeof rec["tabHandleId"] === "string"
  );
}

function isTabCoordinateTarget(value: unknown): value is CoordinateTarget {
  return (
    typeof value === "object" &&
    value !== null &&
    "captureId" in value &&
    typeof (value as { readonly captureId: unknown }).captureId === "string" &&
    "x" in value &&
    typeof (value as { readonly x: unknown }).x === "number" &&
    "y" in value &&
    typeof (value as { readonly y: unknown }).y === "number"
  );
}

function isTabRefTarget(value: unknown): value is TabElementRefTarget {
  return (
    typeof value === "string" ||
    isPageElementLocator(value) ||
    (typeof value === "object" &&
      value !== null &&
      "ref" in value &&
      typeof (value as { readonly ref: unknown }).ref === "string")
  );
}

function isPointLike(
  value: unknown,
): value is { readonly x: number; readonly y: number } {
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

function extractDialogFromSummary(
  summary: string,
): Readonly<Record<string, unknown>> | undefined {
  const match = summary.match(
    /opened an?\s+(alert|confirm|prompt|beforeunload)\s+dialog[\s\S]*?\(dialog_id\s+([^)\s]+)\)/i,
  );
  if (!match) {
    return undefined;
  }
  return {
    kind: match[1]!.toLowerCase(),
    dialog_id: match[2]!,
  };
}

function extractTabActionDetails(
  structured: Record<string, unknown> | null | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (!structured) {
    return undefined;
  }
  const omitted = new Set([
    "status",
    "effect",
    "summary",
    "message",
    "refusal",
    "code",
    "error_code",
    "dialog",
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

export class BrowserManager {
  private readonly driver: DriverBridge;
  private readonly emit: (observation: EmittedObservation) => void;
  private readonly browsers = new Map<string, ManagedBrowser>();
  private readonly tabs = new Map<string, ManagedTab>();
  private readonly captures = new Map<string, CapturedTabScreenshot>();
  private readonly refOwnerByRef = new Map<string, string>();
  private nextBrowserSeq = 1;
  private nextTabSeq = 1;
  private nextCaptureSeq = 1;

  constructor(
    driver: DriverBridge,
    emit: (observation: EmittedObservation) => void,
  ) {
    this.driver = driver;
    this.emit = emit;
  }

  clear(): void {
    for (const browser of this.browsers.values()) {
      browser.closed = true;
    }
    for (const tab of this.tabs.values()) {
      tab.closed = true;
      tab.activeRefs.clear();
    }
    this.browsers.clear();
    this.tabs.clear();
    this.captures.clear();
    this.refOwnerByRef.clear();
  }

  private getBrowserOrThrow(handleId: string): ManagedBrowser {
    const browser = this.browsers.get(handleId);
    if (!browser) {
      throw new BrowserError(
        "InvalidBrowserHandleError",
        `Browser handle "${handleId}" is not valid in this session. Select the browser again with cua.getBrowser().`,
      );
    }
    if (browser.closed) {
      throw new BrowserError(
        "BrowserClosedError",
        `Browser window ${browser.windowId} (${browser.appName}, pid ${browser.pid}) is no longer connected${browser.closedReason ? ` (${browser.closedReason})` : ""}. Re-attach with cua.getBrowser().`,
      );
    }
    return browser;
  }

  private async ensureToolAvailable(toolName: string): Promise<void> {
    const caps = await this.driver.connect();
    if (!caps.availableTools.has(toolName)) {
      throw new BrowserError(
        "UnsupportedDriverFeatureError",
        `Driver tool "${toolName}" is not available in the connected cua-driver instance.`,
      );
    }
  }

  private getTabOrThrow(handleId: string): ManagedTab {
    const tab = this.tabs.get(handleId);
    if (!tab) {
      throw new BrowserError(
        "InvalidTabHandleError",
        `Tab handle "${handleId}" is not valid in this session. Select the tab again with cua.getTab() or browser.getTab().`,
      );
    }
    if (tab.closed) {
      throw new BrowserError(
        "TabClosedError",
        `Tab "${tab.tabId}" on window ${tab.windowId} (${tab.appName}) is closed, moved, or disconnected${tab.closedReason ? ` (${tab.closedReason})` : ""}. Find and select the tab again.`,
      );
    }
    return tab;
  }

  getTabIdentity(
    tabHandleId: string,
  ): { readonly targetId: string; readonly tabId: string } {
    const tab = this.getTabOrThrow(tabHandleId);
    return { targetId: tab.targetId, tabId: tab.tabId };
  }

  private markTabClosed(tab: ManagedTab, reason: string): void {
    tab.closed = true;
    tab.closedReason = reason;
    this.invalidateTabPageState(tab);
  }

  private invalidateTabPageState(tab: ManagedTab): void {
    for (const ref of tab.activeRefs.keys()) {
      tab.expiredRefs.add(ref);
    }
    tab.activeRefs.clear();
    tab.activeSnapshotId = null;
    tab.snapshotGeneration += 1;
    for (const [captureId, cap] of this.captures.entries()) {
      if (cap.tabHandleId === tab.handleId) {
        this.captures.delete(captureId);
      }
    }
  }

  private registerBrowser(
    win: { readonly pid: number; readonly windowId: number; readonly appName: string; readonly bundleId?: string },
    targetId: string,
    tabs: readonly DiscoveredTabInfo[],
  ): ManagedBrowser {
    for (const existing of this.browsers.values()) {
      if (
        !existing.closed &&
        existing.pid === win.pid &&
        existing.windowId === win.windowId
      ) {
        existing.targetId = targetId;
        existing.latestTabs = tabs;
        for (const tab of tabs) {
          existing.knownTabs.set(tab.tabId, { targetId, tab });
        }
        return existing;
      }
    }
    const handleId = `browser_${this.nextBrowserSeq}`;
    this.nextBrowserSeq += 1;
    const knownTabs = new Map<
      string,
      { readonly targetId: string; readonly tab: DiscoveredTabInfo }
    >();
    for (const tab of tabs) {
      knownTabs.set(tab.tabId, { targetId, tab });
    }
    const managed: ManagedBrowser = {
      handleId,
      targetId,
      pid: win.pid,
      windowId: win.windowId,
      appName: win.appName,
      ...(win.bundleId !== undefined ? { bundleId: win.bundleId } : {}),
      latestTabs: tabs,
      knownTabs,
      closed: false,
    };
    this.browsers.set(handleId, managed);
    return managed;
  }

  private registerTab(
    browser: ManagedBrowser,
    info: DiscoveredTabInfo,
    explicitTargetId?: string,
  ): ManagedTab {
    const targetId = explicitTargetId ?? browser.targetId;
    for (const existing of this.tabs.values()) {
      if (
        !existing.closed &&
        existing.browserHandleId === browser.handleId &&
        existing.tabId === info.tabId &&
        existing.targetId === targetId
      ) {
        existing.url = info.url;
        existing.title = info.title;
        return existing;
      }
    }
    const handleId = `tab_${this.nextTabSeq}`;
    this.nextTabSeq += 1;
    const managed: ManagedTab = {
      handleId,
      browserHandleId: browser.handleId,
      targetId,
      tabId: info.tabId,
      pid: browser.pid,
      windowId: browser.windowId,
      appName: browser.appName,
      url: info.url,
      title: info.title,
      snapshotGeneration: 0,
      activeSnapshotId: null,
      activeRefs: new Map(),
      expiredRefs: new Set(),
      latestState: null,
      viewportCssWidth: 1200,
      viewportCssHeight: 800,
      closed: false,
    };
    this.tabs.set(handleId, managed);
    return managed;
  }

  private async findMatchingBrowserWindows(
    target: BrowserTarget,
  ): Promise<WindowInfo[]> {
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
    const normal = windows.filter((w) => w.layer === 0);
    const pool = normal.length > 0 ? normal : windows;

    const matched = pool.filter((win) => {
      if (
        target.windowId !== undefined &&
        String(win.windowId) !== String(target.windowId)
      ) {
        return false;
      }
      if (target.pid !== undefined && win.pid !== target.pid) {
        return false;
      }
      if (
        target.bundleId !== undefined &&
        target.name !== undefined &&
        target.bundleId === target.name
      ) {
        const needle = target.name.toLowerCase();
        return (
          (win.bundleId ?? "").toLowerCase() === needle ||
          win.appName.toLowerCase().includes(needle)
        );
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
      if (
        target.windowId === undefined &&
        target.pid === undefined &&
        target.name === undefined &&
        target.bundleId === undefined
      ) {
        return isChromiumBrowserWindow(win) && (win.isOnScreen || win.title.length > 0);
      }
      return true;
    });

    return matched;
  }

  private async bindBrowserWindow(win: WindowInfo): Promise<
    | {
        readonly ok: true;
        readonly browser: ManagedBrowser;
        readonly tabs: readonly DiscoveredTabInfo[];
      }
    | {
        readonly ok: false;
        readonly needsPrepare: BrowserNeedsPrepareResult;
      }
  > {
    const res = await this.driver.callTool("get_browser_state", {
      pid: win.pid,
      window_id: win.windowId,
      session: this.driver.sessionLabel,
    });
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      return {
        ok: false,
        needsPrepare: {
          status: "needs_prepare",
          pid: win.pid,
          windowId: win.windowId,
          appName: win.appName,
          ...(win.bundleId !== undefined ? { bundleId: win.bundleId } : {}),
          code: refusal.code ?? "browser_requires_setup",
          ...(refusal.reason !== undefined ? { reason: refusal.reason } : {}),
          message: refusal.message,
          supportedStrategies: refusal.supportedStrategies,
        },
      };
    }

    const structured = getStructuredContent(res) ?? {};
    const targetId = asString(structured["target_id"]);
    if (targetId.length === 0) {
      throw new BrowserError(
        "BrowserBindError",
        `get_browser_state did not return a target_id for window ${win.windowId} (${win.appName}).`,
      );
    }
    const tabs = parseTabs(structured["tabs"]);
    const browser = this.registerBrowser(win, targetId, tabs);
    return { ok: true, browser, tabs };
  }

  async getBrowser(
    rawTarget: string | BrowserTarget,
  ): Promise<
    | {
        readonly __cuaObserved: true;
        readonly data: {
          readonly __handleType: "browser";
          readonly handleId: string;
          readonly windowId: number;
          readonly pid: number;
          readonly appName: string;
          readonly targetId: string;
          readonly bundleId?: string;
        };
      }
    | {
        readonly __cuaObserved: true;
        readonly data: AmbiguousAppResult | BrowserNeedsPrepareResult;
      }
  > {
    const caps = await this.driver.connect();
    if (!caps.browserTabs) {
      throw new BrowserError(
        "UnsupportedDriverFeatureError",
        `Browser tab tools are unavailable in the current driver (missing: ${(caps.missingToolsByFeature["browserTabs"] ?? []).join(", ")}).`,
      );
    }

    const target = normalizeBrowserTarget(rawTarget);
    const matches = await this.findMatchingBrowserWindows(target);

    if (matches.length === 0) {
      throw new BrowserError(
        "BrowserNotFoundError",
        `No running browser window matched target ${JSON.stringify(rawTarget)}. Inspect available windows with cua.getState() or start an isolated browser with cua.prepareBrowser({ mode: "isolated_new" }).`,
      );
    }

    if (matches.length > 1) {
      this.emit({
        kind: "text",
        label: "browser candidates",
        text: formatAmbiguousBrowsers(matches),
      });
      return {
        __cuaObserved: true,
        data: {
          status: "ambiguous",
          candidates: matches,
        },
      };
    }

    const win = matches[0]!;
    const bound = await this.bindBrowserWindow(win);
    if (!bound.ok) {
      this.emit({
        kind: "text",
        label: "browser",
        text: formatNeedsPrepareText(bound.needsPrepare),
      });
      return {
        __cuaObserved: true,
        data: bound.needsPrepare,
      };
    }

    this.emit({
      kind: "text",
      label: "browser",
      text: formatTabsListText(bound.browser, bound.tabs),
    });
    return {
      __cuaObserved: true,
      data: {
        __handleType: "browser",
        handleId: bound.browser.handleId,
        windowId: bound.browser.windowId,
        pid: bound.browser.pid,
        appName: bound.browser.appName,
        targetId: bound.browser.targetId,
        ...(bound.browser.bundleId !== undefined
          ? { bundleId: bound.browser.bundleId }
          : {}),
      },
    };
  }

  async prepareBrowser(
    rawTarget?: string | BrowserTarget | PrepareBrowserOptions | null,
    rawOptions?: PrepareBrowserOptions,
  ): Promise<{
    readonly __cuaObserved: true;
    readonly data: {
      readonly __handleType: "browser";
      readonly handleId: string;
      readonly windowId: number;
      readonly pid: number;
      readonly appName: string;
      readonly targetId: string;
      readonly bundleId?: string;
    };
  }> {
    const caps = await this.driver.connect();
    if (!caps.browserPrepare || !caps.browserTabs) {
      throw new BrowserError(
        "UnsupportedDriverFeatureError",
        "Driver does not support browser_prepare or browser tab tools.",
      );
    }

    let target: BrowserTarget = {};
    let options: PrepareBrowserOptions = rawOptions ?? {};

    const maybeOpts = asRecord(rawTarget);
    if (
      rawOptions === undefined &&
      maybeOpts !== null &&
      ("mode" in maybeOpts ||
        "profile" in maybeOpts ||
        "strategy" in maybeOpts ||
        "allowLaunch" in maybeOpts)
    ) {
      options = maybeOpts as unknown as PrepareBrowserOptions;
    } else if (rawTarget !== null && rawTarget !== undefined) {
      target = normalizeBrowserTarget(rawTarget as string | BrowserTarget);
    }

    const isolatedMode =
      options.profile?.mode ??
      (options.mode === "isolated_new" || options.mode === "isolated_named"
        ? options.mode
        : undefined);
    const isolatedName = options.profile?.name ?? options.name;

    if (isolatedMode !== undefined) {
      const profileArg: Record<string, unknown> = { mode: isolatedMode };
      if (isolatedMode === "isolated_named" && isolatedName) {
        profileArg["name"] = isolatedName;
      }

      const prepRes = await this.driver.callTool("browser_prepare", {
        allow_launch: true,
        profile: profileArg,
        session: this.driver.sessionLabel,
      });
      const refusal = extractRefusal(prepRes);
      if (refusal.refused) {
        throw new BrowserError(
          "BrowserPrepareRefusedError",
          `browser_prepare (isolated ${isolatedMode}) was refused (${refusal.code ?? "refused"}${refusal.reason ? `, ${refusal.reason}` : ""}): ${refusal.message}`,
        );
      }

      const structured = getStructuredContent(prepRes) ?? {};
      const preparedPid =
        typeof structured["prepared_pid"] === "number"
          ? structured["prepared_pid"]
          : typeof structured["pid"] === "number"
            ? structured["pid"]
            : undefined;
      if (preparedPid === undefined) {
        throw new BrowserError(
          "BrowserPrepareError",
          "browser_prepare succeeded but did not report prepared_pid.",
        );
      }

      const timeoutMs = options.timeoutMs ?? 10_000;
      const deadline = Date.now() + timeoutMs;
      let win: WindowInfo | undefined;
      while (!win && Date.now() < deadline) {
        const listed = await fetchWindows(this.driver, { pid: preparedPid });
        win =
          listed.find((w) => w.layer === 0 && w.isOnScreen) ??
          listed.find((w) => w.layer === 0) ??
          listed[0];
        if (!win) {
          await sleep(200);
        }
      }

      if (!win) {
        throw new BrowserError(
          "BrowserWindowTimeoutError",
          `Isolated browser (pid ${preparedPid}) launched but no window became ready within ${timeoutMs}ms.`,
        );
      }

      const bound = await this.bindBrowserWindow(win);
      if (!bound.ok) {
        throw new BrowserError(
          "BrowserBindError",
          `Prepared isolated browser (pid ${preparedPid}, window ${win.windowId}) could not be bound (${bound.needsPrepare.code}): ${bound.needsPrepare.message}`,
        );
      }

      this.emit({
        kind: "text",
        label: "browser",
        text: formatTabsListText(bound.browser, bound.tabs),
      });

      return {
        __cuaObserved: true,
        data: {
          __handleType: "browser",
          handleId: bound.browser.handleId,
          windowId: bound.browser.windowId,
          pid: bound.browser.pid,
          appName: bound.browser.appName,
          targetId: bound.browser.targetId,
          ...(bound.browser.bundleId !== undefined
            ? { bundleId: bound.browser.bundleId }
            : {}),
        },
      };
    }

    const strategyKind =
      typeof options.strategy === "string"
        ? options.strategy
        : options.strategy?.kind;
    if (strategyKind !== "existing_profile") {
      throw new BrowserError(
        "InvalidPrepareOptionsError",
        'cua.prepareBrowser() requires either { mode: "isolated_new" | "isolated_named" } or { strategy: "existing_profile" } with an explicit target window.',
      );
    }

    const matches = await this.findMatchingBrowserWindows(target);
    if (matches.length === 0) {
      throw new BrowserError(
        "BrowserNotFoundError",
        `No running browser window matched target ${JSON.stringify(rawTarget)} for existing_profile preparation.`,
      );
    }
    if (matches.length > 1) {
      this.emit({
        kind: "text",
        label: "browser candidates",
        text: formatAmbiguousBrowsers(matches),
      });
      throw new BrowserError(
        "AmbiguousBrowserTargetError",
        `Multiple browser windows (${matches.length}) matched. Specify an exact windowId and pid for existing_profile preparation.`,
      );
    }

    const win = matches[0]!;
    const deliveryMode = options.foreground ? "foreground" : "background";
    const prepRes = await this.driver.callTool("browser_prepare", {
      pid: win.pid,
      window_id: win.windowId,
      strategy: { kind: "existing_profile" },
      delivery_mode: deliveryMode,
      session: this.driver.sessionLabel,
    });
    const refusal = extractRefusal(prepRes);
    if (refusal.refused) {
      throw new BrowserError(
        "BrowserPrepareRefusedError",
        `Existing-profile browser preparation for ${win.appName} (pid ${win.pid}, window ${win.windowId}) was refused (${refusal.code ?? "refused"}${refusal.reason ? `, ${refusal.reason}` : ""}): ${refusal.message}`,
      );
    }

    const bound = await this.bindBrowserWindow(win);
    if (!bound.ok) {
      throw new BrowserError(
        "BrowserPrepareRefusedError",
        `Browser window ${win.windowId} (${win.appName}) still requires setup (${bound.needsPrepare.code}): ${bound.needsPrepare.message}`,
      );
    }

    this.emit({
      kind: "text",
      label: "browser",
      text: formatTabsListText(bound.browser, bound.tabs),
    });

    return {
      __cuaObserved: true,
      data: {
        __handleType: "browser",
        handleId: bound.browser.handleId,
        windowId: bound.browser.windowId,
        pid: bound.browser.pid,
        appName: bound.browser.appName,
        targetId: bound.browser.targetId,
        ...(bound.browser.bundleId !== undefined
          ? { bundleId: bound.browser.bundleId }
          : {}),
      },
    };
  }

  async listTabs(browserHandleId: string): Promise<readonly DiscoveredTabInfo[]> {
    const browser = this.getBrowserOrThrow(browserHandleId);
    const res = await this.driver.callTool("get_browser_state", {
      pid: browser.pid,
      window_id: browser.windowId,
      session: this.driver.sessionLabel,
    });
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      if (isTabOrTargetGone(refusal.code, refusal.message)) {
        browser.closed = true;
        browser.closedReason = refusal.code ?? "disconnected";
      }
      throw new BrowserError(
        "BrowserListTabsError",
        `Failed to list tabs for ${browser.appName} (window ${browser.windowId}): ${refusal.message}`,
      );
    }
    const structured = getStructuredContent(res) ?? {};
    const nextTargetId = asString(structured["target_id"], browser.targetId);
    const tabs = parseTabs(structured["tabs"]);
    browser.targetId = nextTargetId;
    browser.latestTabs = tabs;
    for (const tab of tabs) {
      browser.knownTabs.set(tab.tabId, { targetId: nextTargetId, tab });
    }
    return tabs;
  }

  async getTabFromBrowser(
    browserHandleId: string,
    rawTarget?: string | TabTarget,
  ): Promise<
    | {
        readonly __cuaObserved: true;
        readonly data: {
          readonly __handleType: "tab";
          readonly handleId: string;
          readonly tabId: string;
          readonly windowId: number;
          readonly url: string;
          readonly title: string;
        };
      }
    | {
        readonly __cuaObserved: true;
        readonly data: AmbiguousTabResult;
      }
  > {
    const browser = this.getBrowserOrThrow(browserHandleId);
    const target =
      rawTarget === undefined ? {} : normalizeTabTarget(rawTarget);

    if (target.tabId !== undefined) {
      const known = browser.knownTabs.get(target.tabId);
      if (known) {
        const managedTab = this.registerTab(browser, known.tab, known.targetId);
        await this.getTabState(managedTab.handleId, { emit: true });
        return {
          __cuaObserved: true,
          data: {
            __handleType: "tab",
            handleId: managedTab.handleId,
            tabId: managedTab.tabId,
            windowId: managedTab.windowId,
            url: managedTab.url,
            title: managedTab.title,
          },
        };
      }
    }

    const tabs =
      browser.latestTabs.length > 0
        ? browser.latestTabs
        : await this.listTabs(browserHandleId);

    const matched = tabs.filter((tab) => {
      if (target.tabId !== undefined && tab.tabId !== target.tabId) {
        return false;
      }
      if (target.url !== undefined) {
        if (normalizeUrlForMatch(tab.url) !== normalizeUrlForMatch(target.url)) {
          return false;
        }
      }
      return true;
    });

    if (matched.length === 0) {
      const refreshed = await this.listTabs(browserHandleId);
      const retryMatched = refreshed.filter((tab) => {
        if (target.tabId !== undefined && tab.tabId !== target.tabId) {
          return false;
        }
        if (target.url !== undefined) {
          if (normalizeUrlForMatch(tab.url) !== normalizeUrlForMatch(target.url)) {
            return false;
          }
        }
        return true;
      });
      if (retryMatched.length === 0) {
        throw new BrowserError(
          "TabNotFoundError",
          `No tab in ${browser.appName} (window ${browser.windowId}) matched ${JSON.stringify(rawTarget)}. Call browser.listTabs() to see available tabs.`,
        );
      }
      if (retryMatched.length > 1) {
        const candidates = retryMatched.map((tab) => ({
          ...tab,
          windowId: browser.windowId,
          appName: browser.appName,
        }));
        this.emit({
          kind: "text",
          label: "tab candidates",
          text: formatAmbiguousTabs(candidates),
        });
        return {
          __cuaObserved: true,
          data: {
            status: "ambiguous",
            candidates,
          },
        };
      }
      const chosenRetry = retryMatched[0]!;
      const managedRetry = this.registerTab(browser, chosenRetry, browser.targetId);
      await this.getTabState(managedRetry.handleId, { emit: true });
      return {
        __cuaObserved: true,
        data: {
          __handleType: "tab",
          handleId: managedRetry.handleId,
          tabId: managedRetry.tabId,
          windowId: managedRetry.windowId,
          url: managedRetry.url,
          title: managedRetry.title,
        },
      };
    }

    if (matched.length > 1) {
      const candidates = matched.map((tab) => ({
        ...tab,
        windowId: browser.windowId,
        appName: browser.appName,
      }));
      this.emit({
        kind: "text",
        label: "tab candidates",
        text: formatAmbiguousTabs(candidates),
      });
      return {
        __cuaObserved: true,
        data: {
          status: "ambiguous",
          candidates,
        },
      };
    }

    const chosen = matched[0]!;
    const knownEntry = browser.knownTabs.get(chosen.tabId);
    const managedTab = this.registerTab(
      browser,
      chosen,
      knownEntry?.targetId ?? browser.targetId,
    );
    await this.getTabState(managedTab.handleId, { emit: true });

    return {
      __cuaObserved: true,
      data: {
        __handleType: "tab",
        handleId: managedTab.handleId,
        tabId: managedTab.tabId,
        windowId: managedTab.windowId,
        url: managedTab.url,
        title: managedTab.title,
      },
    };
  }

  async getTabGlobal(rawTarget: string | TabTarget): Promise<
    | {
        readonly __cuaObserved: true;
        readonly data: {
          readonly __handleType: "tab";
          readonly handleId: string;
          readonly tabId: string;
          readonly windowId: number;
          readonly url: string;
          readonly title: string;
        };
      }
    | {
        readonly __cuaObserved: true;
        readonly data: AmbiguousTabResult;
      }
  > {
    const caps = await this.driver.connect();
    if (!caps.browserTabs) {
      throw new BrowserError(
        "UnsupportedDriverFeatureError",
        `Browser tab tools are unavailable in the current driver (missing: ${(caps.missingToolsByFeature["browserTabs"] ?? []).join(", ")}).`,
      );
    }

    const target = normalizeTabTarget(rawTarget);
    const matches: Array<{
      readonly browser: ManagedBrowser;
      readonly tab: DiscoveredTabInfo;
      readonly targetId: string;
    }> = [];
    const seenBrowserWindowIds = new Set<number>();
    const needsPrepareList: BrowserNeedsPrepareResult[] = [];

    for (const browser of this.browsers.values()) {
      if (browser.closed) {
        continue;
      }
      seenBrowserWindowIds.add(browser.windowId);
      if (target.tabId !== undefined) {
        const known = browser.knownTabs.get(target.tabId);
        if (known) {
          matches.push({ browser, tab: known.tab, targetId: known.targetId });
          continue;
        }
      }
      const tabs =
        browser.latestTabs.length > 0
          ? browser.latestTabs
          : await this.listTabs(browser.handleId).catch(() => []);
      for (const tab of tabs) {
        const idMatch = target.tabId === undefined || tab.tabId === target.tabId;
        const urlMatch =
          target.url === undefined ||
          normalizeUrlForMatch(tab.url) === normalizeUrlForMatch(target.url);
        if (idMatch && urlMatch) {
          const entry = browser.knownTabs.get(tab.tabId);
          matches.push({
            browser,
            tab,
            targetId: entry?.targetId ?? browser.targetId,
          });
        }
      }
    }

    if (matches.length === 0) {
      const windows = await this.findMatchingBrowserWindows({});
      for (const win of windows) {
        if (seenBrowserWindowIds.has(win.windowId)) {
          continue;
        }
        const bound = await this.bindBrowserWindow(win);
        if (!bound.ok) {
          needsPrepareList.push(bound.needsPrepare);
          continue;
        }
        for (const tab of bound.tabs) {
          const idMatch = target.tabId === undefined || tab.tabId === target.tabId;
          const urlMatch =
            target.url === undefined ||
            normalizeUrlForMatch(tab.url) === normalizeUrlForMatch(target.url);
          if (idMatch && urlMatch) {
            matches.push({
              browser: bound.browser,
              tab,
              targetId: bound.browser.targetId,
            });
          }
        }
      }
    }

    if (matches.length === 0) {
      if (needsPrepareList.length > 0) {
        const summary = needsPrepareList
          .map(
            (item) =>
              `${item.appName} (pid ${item.pid}, window ${item.windowId}: ${item.code}${item.reason ? `, ${item.reason}` : ""})`,
          )
          .join("; ");
        throw new BrowserError(
          "BrowserPrepareRequiredError",
          `No attached browser tab matched ${JSON.stringify(rawTarget)}. Unattached browser windows require explicit preparation: ${summary}. Call cua.prepareBrowser() explicitly; cua.getTab() does not auto-attach or fall back to native input.`,
        );
      }
      throw new BrowserError(
        "TabNotFoundError",
        `No attached browser tab matched ${JSON.stringify(rawTarget)}. Call cua.getState() or cua.prepareBrowser({ mode: "isolated_new" }).`,
      );
    }

    if (matches.length > 1) {
      const candidates = matches.map((m) => ({
        ...m.tab,
        windowId: m.browser.windowId,
        appName: m.browser.appName,
      }));
      this.emit({
        kind: "text",
        label: "tab candidates",
        text: formatAmbiguousTabs(candidates),
      });
      return {
        __cuaObserved: true,
        data: {
          status: "ambiguous",
          candidates,
        },
      };
    }

    const chosen = matches[0]!;
    const managedTab = this.registerTab(chosen.browser, chosen.tab, chosen.targetId);
    await this.getTabState(managedTab.handleId, { emit: true });

    return {
      __cuaObserved: true,
      data: {
        __handleType: "tab",
        handleId: managedTab.handleId,
        tabId: managedTab.tabId,
        windowId: managedTab.windowId,
        url: managedTab.url,
        title: managedTab.title,
      },
    };
  }

  async getTabState(
    tabHandleId: string,
    options: TabStateOptions = {},
  ): Promise<
    | TabStateResult
    | { readonly __cuaObserved: true; readonly data: TabStateResult }
  > {
    const tab = this.getTabOrThrow(tabHandleId);
    const args: Record<string, unknown> = {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      snapshot_format: "semantic_v2",
      include_screenshot: false,
      session: this.driver.sessionLabel,
    };
    if (options.query !== undefined) {
      args["query"] = options.query;
    }
    if (options.scopeRef !== undefined) {
      args["scope_ref"] = options.scopeRef;
    }
    if (options.continuation !== undefined) {
      args["continuation"] = options.continuation;
    }

    const res = await this.driver.callTool("get_browser_state", args);
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      if (isTabOrTargetGone(refusal.code, refusal.message)) {
        this.markTabClosed(tab, refusal.code ?? "tab unavailable");
        throw new BrowserError(
          "TabClosedError",
          `Tab "${tab.tabId}" is no longer available (${refusal.code ?? "refused"}): ${refusal.message}. Re-select the tab.`,
        );
      }
      throw new BrowserError(
        "TabStateError",
        `tab.getState() failed on tab "${tab.tabId}": ${refusal.message}`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const pageRec = asRecord(structured["page"]);
    const nextUrl = asString(pageRec?.["url"], tab.url);
    const nextTitle = asString(pageRec?.["title"], tab.title);
    const urlChanged = tab.url.length > 0 && nextUrl.length > 0 && nextUrl !== tab.url;

    const snapRec = asRecord(structured["snapshot"]);
    const snapshotId = asString(snapRec?.["id"], `p${tab.snapshotGeneration + 1}`);
    const complete = snapRec?.["complete"] !== false;
    const continuation =
      typeof snapRec?.["continuation"] === "string"
        ? snapRec["continuation"]
        : null;
    const outline = asString(structured["outline"]);

    const rawRefs = Array.isArray(structured["refs"]) ? structured["refs"] : [];
    const rawContentRefs = Array.isArray(structured["content_refs"])
      ? structured["content_refs"]
      : [];

    const allActionable = sortElementsForDisplay(
      rawRefs
        .map(parsePageElement)
        .filter((el): el is PageElementInfo => el !== null),
    );
    const allContent = sortElementsForDisplay(
      rawContentRefs
        .map(parsePageElement)
        .filter((el): el is PageElementInfo => el !== null),
    );

    if (urlChanged) {
      this.invalidateTabPageState(tab);
    } else {
      for (const oldRef of tab.activeRefs.keys()) {
        tab.expiredRefs.add(oldRef);
      }
      tab.activeRefs.clear();
      tab.snapshotGeneration += 1;
    }

    for (const el of [...allActionable, ...allContent]) {
      tab.activeRefs.set(el.ref, el);
      tab.expiredRefs.delete(el.ref);
      this.refOwnerByRef.set(el.ref, tab.handleId);
    }

    tab.activeSnapshotId = snapshotId;
    tab.url = nextUrl;
    tab.title = nextTitle;

    const filteredElements = filterPageElements(allActionable, options);
    const filteredContent = filterPageElements(allContent, options);

    const state: TabStateResult = {
      tabId: tab.tabId,
      url: nextUrl,
      title: nextTitle,
      snapshotId,
      complete,
      continuation,
      outline,
      elements: filteredElements,
      contentElements: filteredContent,
    };
    tab.latestState = state;

    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "page",
        text: formatTabStateText(state),
      });
      return { __cuaObserved: true, data: state };
    }

    return state;
  }

  emitLatestTabState(
    tabHandleId: string,
    options: ObservationOptions = {},
  ): TabStateResult {
    const tab = this.getTabOrThrow(tabHandleId);
    if (!tab.latestState) {
      throw new BrowserError(
        "NoTabStateObservedError",
        `No page state has been observed yet for tab "${tab.tabId}". Call tab.getState() first.`,
      );
    }
    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "page",
        text: formatTabStateText(tab.latestState),
      });
    }
    return tab.latestState;
  }

  async getTabScreenshot(
    tabHandleId: string,
    options: TabScreenshotOptions = {},
  ): Promise<
    | TabScreenshotResult
    | { readonly __cuaObserved: true; readonly data: TabScreenshotResult }
  > {
    const tab = this.getTabOrThrow(tabHandleId);
    const args: Record<string, unknown> = {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      include_screenshot: true,
      include_snapshot: false,
      screenshot_format: "png",
      session: this.driver.sessionLabel,
    };
    if (options.maxDimension !== undefined) {
      args["max_image_dimension"] = options.maxDimension;
    }
    if (options.clip !== undefined) {
      args["screenshot_clip"] = options.clip;
    }

    const res = await this.driver.callTool("get_browser_state", args);
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      if (isTabOrTargetGone(refusal.code, refusal.message)) {
        this.markTabClosed(tab, refusal.code ?? "tab unavailable");
        throw new BrowserError(
          "TabClosedError",
          `Tab "${tab.tabId}" is no longer available (${refusal.code ?? "refused"}): ${refusal.message}`,
        );
      }
      throw new BrowserError(
        "TabScreenshotError",
        `tab.getScreenshot() failed on tab "${tab.tabId}": ${refusal.message}`,
      );
    }

    const image = extractImageBlock(res);
    if (!image) {
      throw new BrowserError(
        "TabScreenshotUnavailableError",
        `Driver did not return a screenshot image for tab "${tab.tabId}".`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const shotRec = asRecord(structured["screenshot"]);
    const width =
      typeof shotRec?.["width"] === "number"
        ? shotRec["width"]
        : typeof structured["screenshot_width"] === "number"
          ? structured["screenshot_width"]
          : 0;
    const height =
      typeof shotRec?.["height"] === "number"
        ? shotRec["height"]
        : typeof structured["screenshot_height"] === "number"
          ? structured["screenshot_height"]
          : 0;
    const viewportCssWidth =
      typeof shotRec?.["viewport_css_width"] === "number"
        ? shotRec["viewport_css_width"]
        : width;
    const viewportCssHeight =
      typeof shotRec?.["viewport_css_height"] === "number"
        ? shotRec["viewport_css_height"]
        : height;
    const pixelToCssScaleX =
      typeof shotRec?.["pixel_to_css_scale_x"] === "number"
        ? shotRec["pixel_to_css_scale_x"]
        : width > 0
          ? viewportCssWidth / width
          : 1;
    const pixelToCssScaleY =
      typeof shotRec?.["pixel_to_css_scale_y"] === "number"
        ? shotRec["pixel_to_css_scale_y"]
        : height > 0
          ? viewportCssHeight / height
          : 1;

    if (viewportCssWidth > 0 && viewportCssHeight > 0) {
      tab.viewportCssWidth = viewportCssWidth;
      tab.viewportCssHeight = viewportCssHeight;
    }

    const captureId = `tcap_${this.nextCaptureSeq}`;
    this.nextCaptureSeq += 1;
    this.captures.set(captureId, {
      captureId,
      tabHandleId: tab.handleId,
      tabId: tab.tabId,
      snapshotGeneration: tab.snapshotGeneration,
      url: tab.url,
      width,
      height,
      viewportCssWidth,
      viewportCssHeight,
      pixelToCssScaleX,
      pixelToCssScaleY,
      mimeType: image.mimeType,
    });

    const result: TabScreenshotResult = {
      captureId,
      tabId: tab.tabId,
      url: tab.url,
      width,
      height,
      viewportCssWidth,
      viewportCssHeight,
      pixelToCssScaleX,
      pixelToCssScaleY,
      mimeType: image.mimeType,
    };

    if (options.emit !== false) {
      this.emit({
        kind: "text",
        label: "tab screenshot",
        text: `captureId=${captureId} tab=${tab.tabId} ${width}x${height} (viewport ${viewportCssWidth}x${viewportCssHeight} CSS px, scale ${pixelToCssScaleX.toFixed(2)}x${pixelToCssScaleY.toFixed(2)})`,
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

  async goto(tabHandleId: string, url: string): Promise<TabNavigateResult> {
    const tab = this.getTabOrThrow(tabHandleId);
    const res = await this.driver.callTool("browser_navigate", {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      url,
      session: this.driver.sessionLabel,
    });
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      if (isTabOrTargetGone(refusal.code, refusal.message)) {
        this.markTabClosed(tab, refusal.code ?? "tab unavailable");
        throw new BrowserError(
          "TabClosedError",
          `tab.goto("${url}") failed because tab "${tab.tabId}" is no longer available: ${refusal.message}`,
        );
      }
      throw new BrowserError(
        "TabNavigateError",
        `tab.goto("${url}") on tab "${tab.tabId}" was refused (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const finalUrl = asString(structured["url"], url);
    this.invalidateTabPageState(tab);
    tab.url = finalUrl;

    return {
      navigated: true,
      tabId: tab.tabId,
      url: finalUrl,
      refsInvalidated: true,
    };
  }

  async waitFor(
    tabHandleId: string,
    condition: TabCondition,
    options: TabWaitForOptions = {},
  ): Promise<
    | TabStateResult
    | { readonly __cuaObserved: true; readonly data: TabStateResult }
  > {
    const timeoutMs = options.timeoutMs ?? 10_000;
    const intervalMs = Math.max(50, options.intervalMs ?? 250);
    const deadline = Date.now() + timeoutMs;

    let lastState: TabStateResult | null = null;
    while (true) {
      const state = (await this.getTabState(tabHandleId, {
        emit: false,
        ...(options.query !== undefined ? { query: options.query } : {}),
        ...(options.scopeRef !== undefined ? { scopeRef: options.scopeRef } : {}),
      })) as TabStateResult;
      lastState = state;

      if (matchesTabCondition(state, condition)) {
        if (options.emit !== false) {
          this.emit({
            kind: "text",
            label: "page",
            text: formatTabStateText(state),
          });
          return { __cuaObserved: true, data: state };
        }
        return state;
      }

      if (Date.now() >= deadline) {
        const tab = this.getTabOrThrow(tabHandleId);
        throw new BrowserError(
          "WaitForTimeoutError",
          `Condition ${JSON.stringify(condition)} was not met within ${timeoutMs}ms on tab "${tab.tabId}" (${lastState.url}).`,
        );
      }

      await sleep(Math.min(intervalMs, Math.max(10, deadline - Date.now())));
    }
  }

  async getByRole(
    tabHandleId: string,
    role: string,
    options: TabGetByRoleOptions = {},
  ): Promise<PageElementLocator> {
    const tab = this.getTabOrThrow(tabHandleId);
    if (tab.activeRefs.size === 0) {
      await this.getTabState(tabHandleId, { emit: false });
    }

    const candidates = Array.from(tab.activeRefs.values()).filter((el) => {
      if (el.role.toLowerCase() !== role.toLowerCase()) {
        return false;
      }
      if (options.visibleOnly && el.visibility !== "in_viewport") {
        return false;
      }
      if (options.name !== undefined) {
        const actual = el.name ?? "";
        if (options.exact) {
          return actual === options.name;
        }
        return actual.toLowerCase().includes(options.name.toLowerCase());
      }
      return true;
    });

    if (candidates.length === 0) {
      throw new BrowserError(
        "ElementNotFoundError",
        `No element with role "${role}"${options.name !== undefined ? ` and name "${options.name}"` : ""} was found in tab "${tab.tabId}" (${tab.url}). Call tab.getState() to inspect current elements.`,
      );
    }

    if (candidates.length > 1) {
      const summary = candidates
        .slice(0, 10)
        .map((el) => `[${el.ref}] ${el.role}${el.name ? ` "${el.name}"` : ""}`)
        .join(", ");
      throw new BrowserError(
        "AmbiguousElementError",
        `Multiple elements (${candidates.length}) matched role "${role}"${options.name !== undefined ? ` and name "${options.name}"` : ""} in tab "${tab.tabId}": ${summary}. Narrow with a more specific name, exact: true, or pass an explicit ref.`,
      );
    }

    const el = candidates[0]!;
    return {
      __elementRef: true,
      tabHandleId: tab.handleId,
      tabId: tab.tabId,
      snapshotGeneration: tab.snapshotGeneration,
      ref: el.ref,
      role: el.role,
      ...(el.name !== undefined ? { name: el.name } : {}),
      ...(el.value !== undefined ? { value: el.value } : {}),
      actions: el.actions,
      visibility: el.visibility,
    };
  }

  private resolvePageRefOrThrow(
    tab: ManagedTab,
    target: PageElementLocator | string | { readonly ref: string },
  ): PageElementInfo {
    if (isPageElementLocator(target)) {
      if (target.tabHandleId !== tab.handleId || target.tabId !== tab.tabId) {
        throw new BrowserError(
          "CrossTabRefError",
          `Element ref "${target.ref}" belongs to tab "${target.tabId}", not tab "${tab.tabId}". Observe elements on the target tab with tab.getState() or tab.getByRole().`,
        );
      }
      if (target.snapshotGeneration !== tab.snapshotGeneration) {
        throw new BrowserError(
          "StalePageRefError",
          `Element ref "${target.ref}" on tab "${tab.tabId}" is from an earlier snapshot or previous page. Call tab.getState() or tab.getByRole() again.`,
        );
      }
      const current = tab.activeRefs.get(target.ref);
      if (!current) {
        throw new BrowserError(
          "StalePageRefError",
          `Element ref "${target.ref}" on tab "${tab.tabId}" has expired. Call tab.getState() again.`,
        );
      }
      return current;
    }

    const ref = typeof target === "string" ? target : target.ref;
    const active = tab.activeRefs.get(ref);
    if (active) {
      return active;
    }

    if (tab.expiredRefs.has(ref)) {
      throw new BrowserError(
        "StalePageRefError",
        `Element ref "${ref}" on tab "${tab.tabId}" has expired due to navigation or a newer snapshot. Call tab.getState() to observe current elements.`,
      );
    }

    const ownerHandleId = this.refOwnerByRef.get(ref);
    if (ownerHandleId !== undefined && ownerHandleId !== tab.handleId) {
      const ownerTab = this.tabs.get(ownerHandleId);
      throw new BrowserError(
        "CrossTabRefError",
        `Element ref "${ref}" belongs to another tab${ownerTab ? ` ("${ownerTab.tabId}")` : ""}, not tab "${tab.tabId}".`,
      );
    }

    throw new BrowserError(
      "StalePageRefError",
      `Element ref "${ref}" is not active on tab "${tab.tabId}". Call tab.getState() first.`,
    );
  }

  private resolveCaptureOrThrow(
    tab: ManagedTab,
    target: CoordinateTarget,
  ): { readonly cssX: number; readonly cssY: number } {
    const cap = this.captures.get(target.captureId);
    if (!cap) {
      throw new BrowserError(
        "StaleCaptureError",
        `Capture "${target.captureId}" was not found or expired after navigation. Capture a fresh screenshot with tab.getScreenshot().`,
      );
    }
    if (cap.tabHandleId !== tab.handleId || cap.tabId !== tab.tabId) {
      throw new BrowserError(
        "CaptureTabMismatchError",
        `Capture "${target.captureId}" belongs to tab "${cap.tabId}", not tab "${tab.tabId}".`,
      );
    }
    if (cap.url !== tab.url) {
      throw new BrowserError(
        "StaleCaptureError",
        `Capture "${target.captureId}" was taken on a previous page (${cap.url}), not the current URL (${tab.url}). Call tab.getScreenshot() again.`,
      );
    }
    if (
      cap.width > 0 &&
      cap.height > 0 &&
      (target.x < 0 || target.y < 0 || target.x > cap.width || target.y > cap.height)
    ) {
      throw new BrowserError(
        "OutOfBoundsCoordinateError",
        `Coordinates (${target.x}, ${target.y}) are outside capture "${target.captureId}" bounds (${cap.width}x${cap.height}).`,
      );
    }

    return {
      cssX: Math.round(target.x * cap.pixelToCssScaleX),
      cssY: Math.round(target.y * cap.pixelToCssScaleY),
    };
  }

  async click(
    tabHandleId: string,
    target: TabClickTarget,
    options: TabClickOptions = {},
  ): Promise<TabActionResult> {
    const tab = this.getTabOrThrow(tabHandleId);
    const deliveryMode = options.foreground ? "foreground" : "background";
    const args: Record<string, unknown> = {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      delivery_mode: deliveryMode,
      session: this.driver.sessionLabel,
    };
    if (options.inputRoute) {
      args["input_route"] = options.inputRoute;
    }

    let targetSummary: Record<string, unknown>;
    if (
      typeof target === "object" &&
      target !== null &&
      "captureId" in target &&
      typeof target.captureId === "string" &&
      typeof target.x === "number" &&
      typeof target.y === "number"
    ) {
      const { cssX, cssY } = this.resolveCaptureOrThrow(tab, target);
      args["x"] = cssX;
      args["y"] = cssY;
      targetSummary = {
        captureId: target.captureId,
        x: target.x,
        y: target.y,
        viewportCssX: cssX,
        viewportCssY: cssY,
      };
    } else if (
      typeof target === "string" ||
      isPageElementLocator(target) ||
      (typeof target === "object" &&
        target !== null &&
        "ref" in target &&
        typeof (target as { readonly ref: unknown }).ref === "string")
    ) {
      const el = this.resolvePageRefOrThrow(
        tab,
        target as PageElementLocator | string | { readonly ref: string },
      );
      args["ref"] = el.ref;
      targetSummary = { ref: el.ref, role: el.role };
    } else {
      throw new BrowserError(
        "InvalidClickTargetError",
        "tab.click() requires an element locator/ref or { captureId, x, y }.",
      );
    }

    const res = await this.driver.callTool("browser_click", args);
    return this.interpretTabAction(tab, "click", deliveryMode, targetSummary, res);
  }

  async typeText(
    tabHandleId: string,
    target: PageElementLocator | string | { readonly ref: string },
    text: string,
    options: TabTypeOptions = {},
  ): Promise<TabActionResult> {
    const tab = this.getTabOrThrow(tabHandleId);
    const el = this.resolvePageRefOrThrow(tab, target);
    const isEditable =
      el.actions.includes("type") ||
      Boolean(el.states["editable"]) ||
      el.role.toLowerCase() === "textbox" ||
      el.role.toLowerCase() === "searchbox" ||
      el.role.toLowerCase() === "combobox";
    if (!isEditable) {
      throw new BrowserError(
        "NonEditableElementError",
        `Element [${el.ref}] (${el.role}) on tab "${tab.tabId}" is not reported as editable. Select an editable input ref from tab.getState().`,
      );
    }

    const args: Record<string, unknown> = {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      ref: el.ref,
      text,
      session: this.driver.sessionLabel,
    };
    if (options.replace !== undefined) {
      args["replace"] = options.replace;
    }
    if (options.mode !== undefined) {
      args["mode"] = options.mode;
    }

    const res = await this.driver.callTool("browser_type", args);
    return this.interpretTabAction(
      tab,
      "typeText",
      "background",
      { ref: el.ref, role: el.role, replace: options.replace === true },
      res,
    );
  }

  async scroll(
    tabHandleId: string,
    target: TabScrollTarget,
    options: TabScrollOptions = {},
  ): Promise<TabActionResult> {
    const tab = this.getTabOrThrow(tabHandleId);
    const deliveryMode = options.foreground ? "foreground" : "background";
    const amount = options.amount ?? 400;
    let deltaX = options.deltaX ?? 0;
    let deltaY = options.deltaY ?? 0;
    if (options.direction === "down") {
      deltaY = Math.abs(amount);
    } else if (options.direction === "up") {
      deltaY = -Math.abs(amount);
    } else if (options.direction === "right") {
      deltaX = Math.abs(amount);
    } else if (options.direction === "left") {
      deltaX = -Math.abs(amount);
    }
    if (deltaX === 0 && deltaY === 0) {
      deltaY = amount;
    }

    const args: Record<string, unknown> = {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      session: this.driver.sessionLabel,
      action: "scroll",
      delta_x: deltaX,
      delta_y: deltaY,
      delivery_mode: deliveryMode,
    };
    if (options.inputRoute) {
      args["input_route"] = options.inputRoute;
    }

    let targetSummary: Record<string, unknown>;
    const isViewportTarget =
      target === null ||
      target === undefined ||
      target === "viewport" ||
      (typeof target === "object" &&
        "kind" in target &&
        (target as { readonly kind: unknown }).kind === "viewport");

    if (isViewportTarget) {
      const x = Math.max(1, Math.round(tab.viewportCssWidth / 2));
      const y = Math.max(1, Math.round(tab.viewportCssHeight / 2));
      args["x"] = x;
      args["y"] = y;
      targetSummary = { kind: "viewport", x, y, deltaX, deltaY };
    } else {
      const el = this.resolvePageRefOrThrow(
        tab,
        target as PageElementLocator | string | { readonly ref: string },
      );
      const supportsScroll =
        el.actions.includes("scroll") || el.actions.includes("pointer");
      if (!supportsScroll) {
        throw new BrowserError(
          "NonScrollableElementError",
          `Element [${el.ref}] (${el.role}) on tab "${tab.tabId}" does not declare scroll or pointer capability. Scroll "viewport" or pick a scrollable element.`,
        );
      }
      args["ref"] = el.ref;
      targetSummary = { ref: el.ref, role: el.role, deltaX, deltaY };
    }

    const res = await this.driver.callTool("browser_pointer", args);
    return this.interpretTabAction(tab, "scroll", deliveryMode, targetSummary, res);
  }

  async select(
    tabHandleId: string,
    target: TabElementRefTarget,
    option: TabSelectOption,
  ): Promise<TabActionResult> {
    await this.ensureToolAvailable("browser_select");
    const hasLabel = option?.label !== undefined;
    const hasValue = option?.value !== undefined;
    if (hasLabel === hasValue) {
      throw new BrowserError(
        "InvalidSelectOptionError",
        "tab.select() requires exactly one of { label } or { value }.",
      );
    }
    const tab = this.getTabOrThrow(tabHandleId);
    const el = this.resolvePageRefOrThrow(tab, target);

    const args: Record<string, unknown> = {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      ref: el.ref,
      session: this.driver.sessionLabel,
    };
    if (option.label !== undefined) {
      args["label"] = option.label;
    } else if (option.value !== undefined) {
      args["value"] = option.value;
    }

    const res = await this.driver.callTool("browser_select", args);
    return this.interpretTabAction(
      tab,
      "select",
      "background",
      {
        ref: el.ref,
        role: el.role,
        ...(option.label !== undefined ? { label: option.label } : {}),
        ...(option.value !== undefined ? { value: option.value } : {}),
      },
      res,
    );
  }

  async dialog(
    tabHandleId: string,
    action: TabDialogAction,
    options: TabDialogOptions = {},
  ): Promise<TabDialogResult> {
    await this.ensureToolAvailable("browser_dialog");
    if (action !== "inspect" && action !== "accept" && action !== "dismiss") {
      throw new BrowserError(
        "InvalidDialogOptionsError",
        'tab.dialog() requires action to be "inspect", "accept", or "dismiss".',
      );
    }
    if ((action === "accept" || action === "dismiss") && !options.dialogId) {
      throw new BrowserError(
        "InvalidDialogOptionsError",
        `tab.dialog("${action}") requires options.dialogId obtained from tab.dialog("inspect") or a click result.`,
      );
    }
    if (options.promptText !== undefined && action !== "accept") {
      throw new BrowserError(
        "InvalidDialogOptionsError",
        'options.promptText is only valid when action is "accept".',
      );
    }

    const tab = this.getTabOrThrow(tabHandleId);
    const deliveryMode = options.foreground ? "foreground" : "background";
    const args: Record<string, unknown> = {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      action,
      session: this.driver.sessionLabel,
    };
    if (action !== "inspect") {
      args["delivery_mode"] = deliveryMode;
    }
    if (options.dialogId !== undefined) {
      args["dialog_id"] = options.dialogId;
    }
    if (options.promptText !== undefined) {
      args["prompt_text"] = options.promptText;
    }

    const res = await this.driver.callTool("browser_dialog", args);
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      if (isTabOrTargetGone(refusal.code, refusal.message)) {
        this.markTabClosed(tab, refusal.code ?? "tab unavailable");
        throw new BrowserError(
          "TabClosedError",
          `tab.dialog("${action}") failed because tab "${tab.tabId}" is no longer available: ${refusal.message}`,
        );
      }
      throw new BrowserError(
        "BrowserActionError",
        `tab.dialog("${action}") on tab "${tab.tabId}" was refused (${refusal.code ?? "refused"}): ${refusal.message}`,
      );
    }

    const structured = getStructuredContent(res) ?? {};
    const dialogRec = asRecord(structured["dialog"]) ?? structured;
    const dialogId =
      typeof dialogRec["dialog_id"] === "string"
        ? dialogRec["dialog_id"]
        : options.dialogId;
    const dialogType =
      typeof dialogRec["kind"] === "string"
        ? dialogRec["kind"]
        : typeof dialogRec["dialog_type"] === "string"
          ? dialogRec["dialog_type"]
          : typeof dialogRec["type"] === "string"
            ? dialogRec["type"]
            : undefined;
    const dialogMessage =
      typeof dialogRec["message"] === "string"
        ? dialogRec["message"]
        : getResultText(res) || undefined;
    const defaultPrompt =
      typeof dialogRec["default_prompt"] === "string"
        ? dialogRec["default_prompt"]
        : undefined;
    const open =
      action === "inspect"
        ? typeof structured["present"] === "boolean"
          ? structured["present"]
          : typeof structured["open"] === "boolean"
            ? structured["open"]
            : asRecord(structured["dialog"]) !== null || typeof dialogRec["dialog_id"] === "string"
        : false;
    const details = extractTabActionDetails(structured);

    return {
      action,
      tabId: tab.tabId,
      windowId: tab.windowId,
      open,
      ...(dialogId !== undefined ? { dialogId } : {}),
      ...(dialogType !== undefined ? { type: dialogType } : {}),
      ...(dialogMessage !== undefined ? { message: dialogMessage } : {}),
      ...(defaultPrompt !== undefined ? { defaultPrompt } : {}),
      ...(action !== "inspect" ? { resolved: true } : {}),
      deliveryMode,
      ...(details !== undefined ? { details } : {}),
    };
  }

  async setInputFiles(
    tabHandleId: string,
    target: TabElementRefTarget,
    files: readonly string[],
  ): Promise<TabActionResult> {
    await this.ensureToolAvailable("browser_set_input_files");
    if (
      !Array.isArray(files) ||
      files.length < 1 ||
      files.length > 32 ||
      files.some((f) => typeof f !== "string" || !f.startsWith("/"))
    ) {
      throw new BrowserError(
        "InvalidInputFilesError",
        "tab.setInputFiles() requires 1 to 32 absolute local file paths.",
      );
    }
    const tab = this.getTabOrThrow(tabHandleId);
    const el = this.resolvePageRefOrThrow(tab, target);

    const res = await this.driver.callTool("browser_set_input_files", {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      ref: el.ref,
      files: [...files],
      session: this.driver.sessionLabel,
    });
    return this.interpretTabAction(
      tab,
      "setInputFiles",
      "background",
      { ref: el.ref, role: el.role, fileCount: files.length },
      res,
    );
  }

  async download(
    tabHandleId: string,
    target: TabElementRefTarget,
    options: TabDownloadOptions,
  ): Promise<TabActionResult> {
    await this.ensureToolAvailable("browser_download");
    if (
      !options ||
      typeof options.destinationRoot !== "string" ||
      !options.destinationRoot.startsWith("/")
    ) {
      throw new BrowserError(
        "InvalidDownloadOptionsError",
        "tab.download() requires options.destinationRoot to be an absolute directory path.",
      );
    }
    if (
      options.timeoutMs !== undefined &&
      (!Number.isInteger(options.timeoutMs) ||
        options.timeoutMs < 1 ||
        options.timeoutMs > 600_000)
    ) {
      throw new BrowserError(
        "InvalidDownloadOptionsError",
        "tab.download() options.timeoutMs must be an integer between 1 and 600000.",
      );
    }

    const tab = this.getTabOrThrow(tabHandleId);
    const el = this.resolvePageRefOrThrow(tab, target);

    const args: Record<string, unknown> = {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      ref: el.ref,
      destination_root: options.destinationRoot,
      session: this.driver.sessionLabel,
    };
    if (options.timeoutMs !== undefined) {
      args["timeout_ms"] = options.timeoutMs;
    }

    const res = await this.driver.callTool("browser_download", args);
    return this.interpretTabAction(
      tab,
      "download",
      "background",
      { ref: el.ref, role: el.role },
      res,
    );
  }

  private async dispatchSimplePointer(
    tabHandleId: string,
    action: "hover" | "right_click" | "double_click",
    methodName: string,
    target: TabClickTarget,
    options: TabPointerOptions = {},
  ): Promise<TabActionResult> {
    await this.ensureToolAvailable("browser_pointer");
    const tab = this.getTabOrThrow(tabHandleId);
    const deliveryMode = options.foreground ? "foreground" : "background";
    const args: Record<string, unknown> = {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      session: this.driver.sessionLabel,
      action,
      delivery_mode: deliveryMode,
    };
    if (options.inputRoute) {
      args["input_route"] = options.inputRoute;
    }

    let targetSummary: Record<string, unknown>;
    if (isTabCoordinateTarget(target)) {
      if (options.inputRoute === "dom_event") {
        throw new BrowserError(
          "InvalidPointerOptionsError",
          `${methodName} with inputRoute "dom_event" requires a page ref, not coordinates.`,
        );
      }
      const { cssX, cssY } = this.resolveCaptureOrThrow(tab, target);
      args["x"] = cssX;
      args["y"] = cssY;
      targetSummary = {
        captureId: target.captureId,
        x: target.x,
        y: target.y,
        viewportCssX: cssX,
        viewportCssY: cssY,
      };
    } else if (isTabRefTarget(target)) {
      const el = this.resolvePageRefOrThrow(tab, target);
      args["ref"] = el.ref;
      targetSummary = { ref: el.ref, role: el.role };
    } else {
      throw new BrowserError(
        "InvalidPointerTargetError",
        `${methodName} requires a page element locator/ref or { captureId, x, y }.`,
      );
    }

    const res = await this.driver.callTool("browser_pointer", args);
    return this.interpretTabAction(tab, methodName, deliveryMode, targetSummary, res);
  }

  async hover(
    tabHandleId: string,
    target: TabClickTarget,
    options: TabPointerOptions = {},
  ): Promise<TabActionResult> {
    return this.dispatchSimplePointer(tabHandleId, "hover", "hover", target, options);
  }

  async rightClick(
    tabHandleId: string,
    target: TabClickTarget,
    options: TabPointerOptions = {},
  ): Promise<TabActionResult> {
    return this.dispatchSimplePointer(
      tabHandleId,
      "right_click",
      "rightClick",
      target,
      options,
    );
  }

  async doubleClick(
    tabHandleId: string,
    target: TabClickTarget,
    options: TabPointerOptions = {},
  ): Promise<TabActionResult> {
    return this.dispatchSimplePointer(
      tabHandleId,
      "double_click",
      "doubleClick",
      target,
      options,
    );
  }

  async drag(
    tabHandleId: string,
    from: TabClickTarget,
    to: TabDragDestination,
    options: TabPointerOptions = {},
  ): Promise<TabActionResult> {
    await this.ensureToolAvailable("browser_pointer");
    const tab = this.getTabOrThrow(tabHandleId);
    const deliveryMode = options.foreground ? "foreground" : "background";
    const args: Record<string, unknown> = {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      session: this.driver.sessionLabel,
      action: "drag",
      delivery_mode: deliveryMode,
    };
    if (options.inputRoute) {
      args["input_route"] = options.inputRoute;
    }

    let fromCaptureId: string | null = null;
    let fromSummary: Record<string, unknown>;
    if (isTabCoordinateTarget(from)) {
      if (options.inputRoute === "dom_event") {
        throw new BrowserError(
          "InvalidPointerOptionsError",
          'tab.drag() with inputRoute "dom_event" requires a page ref origin, not coordinates.',
        );
      }
      const { cssX, cssY } = this.resolveCaptureOrThrow(tab, from);
      fromCaptureId = from.captureId;
      args["x"] = cssX;
      args["y"] = cssY;
      fromSummary = {
        captureId: from.captureId,
        x: from.x,
        y: from.y,
        viewportCssX: cssX,
        viewportCssY: cssY,
      };
    } else if (isTabRefTarget(from)) {
      const fromEl = this.resolvePageRefOrThrow(tab, from);
      args["ref"] = fromEl.ref;
      fromSummary = { ref: fromEl.ref, role: fromEl.role };
    } else {
      throw new BrowserError(
        "InvalidDragTargetError",
        "tab.drag() origin must be a page element locator/ref or { captureId, x, y }.",
      );
    }

    let toSummary: Record<string, unknown>;
    if (isTabCoordinateTarget(to)) {
      const { cssX, cssY } = this.resolveCaptureOrThrow(tab, to);
      args["to_x"] = cssX;
      args["to_y"] = cssY;
      toSummary = {
        captureId: to.captureId,
        x: to.x,
        y: to.y,
        viewportCssX: cssX,
        viewportCssY: cssY,
      };
    } else if (isTabRefTarget(to)) {
      const toEl = this.resolvePageRefOrThrow(tab, to);
      args["destination_ref"] = toEl.ref;
      toSummary = { ref: toEl.ref, role: toEl.role };
    } else if (isPointLike(to) && fromCaptureId !== null) {
      const { cssX, cssY } = this.resolveCaptureOrThrow(tab, {
        captureId: fromCaptureId,
        x: to.x,
        y: to.y,
      });
      args["to_x"] = cssX;
      args["to_y"] = cssY;
      toSummary = {
        captureId: fromCaptureId,
        x: to.x,
        y: to.y,
        viewportCssX: cssX,
        viewportCssY: cssY,
      };
    } else {
      throw new BrowserError(
        "InvalidDragTargetError",
        "tab.drag() destination must be a page element locator/ref, { captureId, x, y }, or { x, y } when origin uses a captureId.",
      );
    }

    const res = await this.driver.callTool("browser_pointer", args);
    return this.interpretTabAction(
      tab,
      "drag",
      deliveryMode,
      { from: fromSummary, to: toSummary },
      res,
    );
  }

  async setMotionPolicy(
    tabHandleId: string,
    mode: TabMotionPolicyMode,
  ): Promise<TabActionResult> {
    await this.ensureToolAvailable("browser_motion_policy");
    if (mode !== "reduce" && mode !== "default") {
      throw new BrowserError(
        "InvalidMotionPolicyError",
        'tab.setMotionPolicy() requires mode to be "reduce" or "default".',
      );
    }
    const tab = this.getTabOrThrow(tabHandleId);
    const res = await this.driver.callTool("browser_motion_policy", {
      target_id: tab.targetId,
      tab_id: tab.tabId,
      mode,
      session: this.driver.sessionLabel,
    });
    return this.interpretTabAction(
      tab,
      "setMotionPolicy",
      "background",
      { mode },
      res,
    );
  }

  private interpretTabAction(
    tab: ManagedTab,
    action: string,
    deliveryMode: "background" | "foreground",
    target: Record<string, unknown>,
    res: CallToolResult,
  ): TabActionResult {
    const refusal = extractRefusal(res);
    if (refusal.refused) {
      if (isTabOrTargetGone(refusal.code, refusal.message)) {
        this.markTabClosed(tab, refusal.code ?? "tab unavailable");
        throw new BrowserError(
          "TabClosedError",
          `Action "${action}" failed because tab "${tab.tabId}" is no longer available (${refusal.code ?? "refused"}): ${refusal.message}. Re-select the tab.`,
        );
      }
      throw new BrowserError(
        "BrowserActionError",
        `Action "${action}" on tab "${tab.tabId}" (${tab.appName}, window ${tab.windowId}, delivery=${deliveryMode}) was refused (${refusal.code ?? "refused"}): ${refusal.message}. Next observation: tab.getState().`,
      );
    }

    const structured = getStructuredContent(res);
    const summary =
      typeof structured?.["summary"] === "string"
        ? structured["summary"]
        : getResultText(res);
    const effect =
      refusal.effect === "unverifiable" ? "unverifiable" : "confirmed";
    const dialog =
      asRecord(structured?.["dialog"]) ?? extractDialogFromSummary(summary);
    const details = extractTabActionDetails(structured);

    return {
      delivered: true,
      effect,
      deliveryMode,
      tabId: tab.tabId,
      windowId: tab.windowId,
      action,
      target,
      ...(summary.length > 0 ? { message: summary } : {}),
      ...(effect === "unverifiable" ? { nextObservation: "tab.getState()" } : {}),
      ...(dialog !== undefined ? { dialog } : {}),
      ...(details !== undefined ? { details } : {}),
    };
  }
}
