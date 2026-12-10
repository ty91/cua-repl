import type { DriverCapabilities } from "../driver/capabilities.ts";
import type { AXCondition, AXStateResult } from "../driver/native-ax.ts";

export interface ObservationOptions {
  readonly emit?: boolean;
}

export interface ListAppsOptions {
  readonly runningOnly?: boolean;
}

export interface ListWindowsOptions {
  readonly app?: string;
  readonly pid?: number;
  readonly onScreenOnly?: boolean;
}

export interface WindowBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AppInfo {
  readonly name: string;
  readonly pid: number;
  readonly running: boolean;
  readonly active: boolean;
  readonly bundleId?: string;
  readonly launchPath?: string;
  readonly kind?: string;
  readonly lastUsed?: string;
}

export interface WindowInfo {
  readonly windowId: number;
  readonly pid: number;
  readonly appName: string;
  readonly title: string;
  readonly bounds?: WindowBounds;
  readonly layer: number;
  readonly zIndex: number | null;
  readonly isOnScreen: boolean;
  readonly onCurrentSpace: boolean;
  readonly spaceIds: readonly number[];
  readonly currentSpaceId: number | null;
  readonly bundleId?: string;
}

export interface DiscoveredTabInfo {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly active: boolean;
}

export interface AttachedBrowserDiscovery {
  readonly status: "attached";
  readonly pid: number;
  readonly windowId: number;
  readonly appName: string;
  readonly bundleId?: string;
  readonly targetId: string;
  readonly tabs: readonly DiscoveredTabInfo[];
}

export interface NeedsPrepareBrowserDiscovery {
  readonly status: "needs_prepare";
  readonly pid: number;
  readonly windowId: number;
  readonly appName: string;
  readonly bundleId?: string;
  readonly code: string;
  readonly reason?: string;
  readonly message: string;
  readonly supportedStrategies: readonly string[];
}

export type BrowserDiscoveryEntry =
  | AttachedBrowserDiscovery
  | NeedsPrepareBrowserDiscovery;

export interface DesktopDiscoveryState {
  readonly capabilities: {
    readonly discovery: boolean;
    readonly nativeApps: boolean;
    readonly launchApp: boolean;
    readonly screenshots: boolean;
    readonly browserTabs: boolean;
    readonly browserPrepare: boolean;
    readonly unavailableFeatures: readonly string[];
  };
  readonly runningApps: readonly AppInfo[];
  readonly installedAppCount: number;
  readonly windows: readonly WindowInfo[];
  readonly browsers: readonly BrowserDiscoveryEntry[];
}

export interface AmbiguousAppResult {
  readonly status: "ambiguous";
  readonly candidates: readonly WindowInfo[];
}

export interface AmbiguousTabResult {
  readonly status: "ambiguous";
  readonly candidates: readonly (DiscoveredTabInfo & {
    readonly windowId: number;
    readonly appName: string;
  })[];
}

export type BrowserNeedsPrepareResult = NeedsPrepareBrowserDiscovery;

export interface AXStateOptions extends ObservationOptions {
  readonly query?: string;
  readonly full?: boolean;
  readonly maxElements?: number;
  readonly maxDepth?: number;
  readonly timeoutMs?: number;
}

export interface ScreenshotOptions extends ObservationOptions {
  readonly maxDimension?: number;
}

export interface ScreenshotResult {
  readonly captureId: string;
  readonly windowId: number;
  readonly pid: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly mimeType: string;
  readonly windowBounds?: WindowBounds;
}

export interface AXAndScreenshotResult {
  readonly ax: AXStateResult;
  readonly screenshot: ScreenshotResult | null;
}

export interface WaitForOptions extends ObservationOptions {
  readonly timeoutMs?: number;
  readonly intervalMs?: number;
  readonly query?: string;
  readonly full?: boolean;
}

export type WaitForPredicate = (
  state: AXStateResult,
) => boolean | Promise<boolean>;

export interface LaunchAppOptions {
  readonly newInstance?: boolean;
  readonly timeoutMs?: number;
}

export interface CoordinateTarget {
  readonly captureId: string;
  readonly x: number;
  readonly y: number;
}

export type AppClickTarget =
  | number
  | { readonly ref: number }
  | CoordinateTarget;

export interface AppClickOptions {
  readonly button?: "left" | "right" | "middle";
  readonly action?: string;
  readonly count?: number;
  readonly modifiers?: readonly string[];
  readonly foreground?: boolean;
}

export interface InputActionOptions {
  readonly ref?: number;
  readonly foreground?: boolean;
}

export interface PressKeyOptions extends InputActionOptions {
  readonly modifiers?: readonly string[];
}

export interface NativeActionResult {
  readonly delivered: boolean;
  readonly effect: "confirmed" | "unverifiable";
  readonly deliveryMode: "background" | "foreground";
  readonly windowId: number;
  readonly pid: number;
  readonly appName: string;
  readonly action: string;
  readonly target: Record<string, unknown>;
  readonly message?: string;
  readonly nextObservation?: string;
}

export interface AppTarget {
  readonly name?: string;
  readonly bundleId?: string;
  readonly pid?: number;
  readonly windowId?: string | number;
}

export interface BrowserTarget {
  readonly windowId?: string | number;
  readonly pid?: number;
  readonly name?: string;
  readonly bundleId?: string;
}

export interface PrepareBrowserOptions {
  readonly mode?: "isolated_new" | "isolated_named";
  readonly name?: string;
  readonly profile?: {
    readonly mode: "isolated_new" | "isolated_named";
    readonly name?: string;
  };
  readonly strategy?: "existing_profile" | { readonly kind: "existing_profile" };
  readonly foreground?: boolean;
  readonly allowLaunch?: boolean;
  readonly timeoutMs?: number;
}

export interface TabTarget {
  readonly tabId?: string;
  readonly url?: string;
}

export interface PageElementInfo {
  readonly ref: string;
  readonly role: string;
  readonly name?: string;
  readonly value?: string;
  readonly frame?: string;
  readonly visibility: string;
  readonly actions: readonly string[];
  readonly states: Readonly<Record<string, unknown>>;
}

export interface PageElementLocator {
  readonly __elementRef: true;
  readonly tabHandleId: string;
  readonly tabId: string;
  readonly snapshotGeneration: number;
  readonly ref: string;
  readonly role: string;
  readonly name?: string;
  readonly value?: string;
  readonly actions: readonly string[];
  readonly visibility: string;
}

export interface TabStateOptions extends ObservationOptions {
  readonly query?: string;
  readonly scopeRef?: string;
  readonly continuation?: string;
  readonly role?: string;
  readonly name?: string;
  readonly text?: string;
}

export interface TabStateResult {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly snapshotId: string;
  readonly complete: boolean;
  readonly continuation: string | null;
  readonly outline: string;
  readonly elements: readonly PageElementInfo[];
  readonly contentElements: readonly PageElementInfo[];
}

export interface TabScreenshotOptions extends ObservationOptions {
  readonly maxDimension?: number;
  readonly clip?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface TabScreenshotResult {
  readonly captureId: string;
  readonly tabId: string;
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly viewportCssWidth: number;
  readonly viewportCssHeight: number;
  readonly pixelToCssScaleX: number;
  readonly pixelToCssScaleY: number;
  readonly mimeType: string;
}

export interface TabNavigateResult {
  readonly navigated: boolean;
  readonly tabId: string;
  readonly url: string;
  readonly refsInvalidated: boolean;
}

export interface DeclarativeTabCondition {
  readonly text?: string;
  readonly role?: string;
  readonly name?: string;
  readonly value?: string;
  readonly url?: string;
  readonly title?: string;
}

export type TabCondition = string | DeclarativeTabCondition;

export type TabWaitForPredicate = (
  state: TabStateResult,
) => boolean | Promise<boolean>;

export interface TabWaitForOptions extends ObservationOptions {
  readonly timeoutMs?: number;
  readonly intervalMs?: number;
  readonly query?: string;
  readonly scopeRef?: string;
}

export interface TabGetByRoleOptions {
  readonly name?: string;
  readonly exact?: boolean;
  readonly visibleOnly?: boolean;
}

export type TabClickTarget =
  | PageElementLocator
  | string
  | { readonly ref: string }
  | CoordinateTarget;

export interface TabClickOptions {
  readonly foreground?: boolean;
  readonly inputRoute?: "trusted" | "dom_event";
}

export interface TabTypeOptions {
  readonly replace?: boolean;
  readonly mode?: "insert_text" | "keystrokes";
}

export type TabScrollTarget =
  | "viewport"
  | { readonly kind: "viewport" }
  | PageElementLocator
  | string
  | { readonly ref: string }
  | null
  | undefined;

export interface TabScrollOptions {
  readonly deltaX?: number;
  readonly deltaY?: number;
  readonly direction?: "up" | "down" | "left" | "right";
  readonly amount?: number;
  readonly foreground?: boolean;
  readonly inputRoute?: "trusted" | "dom_event";
}

export interface TabActionResult {
  readonly delivered: boolean;
  readonly effect: "confirmed" | "unverifiable";
  readonly deliveryMode: "background" | "foreground";
  readonly tabId: string;
  readonly windowId: number;
  readonly action: string;
  readonly target: Record<string, unknown>;
  readonly message?: string;
  readonly nextObservation?: string;
}

export interface AppHandle {
  readonly kind: "app";
  readonly handleId: string;
  readonly windowId: number;
  readonly pid: number;
  readonly appName: string;
  readonly bundleId?: string;
  getAXState(options?: AXStateOptions): Promise<AXStateResult>;
  waitFor(
    condition: AXCondition | WaitForPredicate,
    options?: WaitForOptions,
  ): Promise<AXStateResult>;
  getScreenshot(options?: ScreenshotOptions): Promise<ScreenshotResult>;
  getAXStateAndScreenshot(
    options?: AXStateOptions & ScreenshotOptions,
  ): Promise<AXAndScreenshotResult>;
  click(
    target: AppClickTarget,
    options?: AppClickOptions,
  ): Promise<NativeActionResult>;
  typeText(
    text: string,
    options?: InputActionOptions,
  ): Promise<NativeActionResult>;
  pressKey(
    key: string,
    options?: PressKeyOptions,
  ): Promise<NativeActionResult>;
}

export interface TabHandle {
  readonly kind: "tab";
  readonly handleId: string;
  readonly tabId: string;
  readonly windowId: number;
  readonly url: string;
  readonly title: string;
  getState(options?: TabStateOptions): Promise<TabStateResult>;
  getScreenshot(options?: TabScreenshotOptions): Promise<TabScreenshotResult>;
  goto(url: string): Promise<TabNavigateResult>;
  waitFor(
    condition: TabCondition | TabWaitForPredicate,
    options?: TabWaitForOptions,
  ): Promise<TabStateResult>;
  getByRole(
    role: string,
    options?: TabGetByRoleOptions,
  ): Promise<PageElementLocator>;
  click(
    target: TabClickTarget,
    options?: TabClickOptions,
  ): Promise<TabActionResult>;
  typeText(
    target: PageElementLocator | string | { readonly ref: string },
    text: string,
    options?: TabTypeOptions,
  ): Promise<TabActionResult>;
  scroll(
    target?: TabScrollTarget,
    options?: TabScrollOptions,
  ): Promise<TabActionResult>;
}

export interface BrowserHandle {
  readonly kind: "browser";
  readonly handleId: string;
  readonly windowId: number;
  readonly pid: number;
  readonly appName: string;
  readonly targetId: string;
  readonly bundleId?: string;
  listTabs(): Promise<readonly DiscoveredTabInfo[]>;
  getTab(
    target?: string | TabTarget,
  ): Promise<TabHandle | AmbiguousTabResult>;
}

export interface CuaApi {
  help(): Promise<string>;
  getState(options?: ObservationOptions): Promise<DesktopDiscoveryState>;
  listApps(options?: ListAppsOptions): Promise<readonly AppInfo[]>;
  listWindows(options?: ListWindowsOptions): Promise<readonly WindowInfo[]>;
  getApp(target: string | AppTarget): Promise<AppHandle | AmbiguousAppResult>;
  launch(bundleId: string, options?: LaunchAppOptions): Promise<AppHandle>;
  getBrowser(
    target: string | BrowserTarget,
  ): Promise<BrowserHandle | AmbiguousAppResult | BrowserNeedsPrepareResult>;
  getTab(
    target: string | TabTarget,
  ): Promise<TabHandle | AmbiguousTabResult>;
  prepareBrowser(
    target?: string | BrowserTarget | PrepareBrowserOptions | null,
    options?: PrepareBrowserOptions,
  ): Promise<BrowserHandle>;
}

export type WorkerRpcInvoker = (
  method: string,
  params: readonly unknown[],
) => Promise<unknown>;

export const OBSERVED_MARKER = Symbol.for("cua-repl.observed");

function attachObservedMarker<T extends object>(value: T): T {
  Object.defineProperty(value, OBSERVED_MARKER, {
    value: true,
    enumerable: false,
    configurable: false,
  });
  return value;
}

function unwrapObserved(value: unknown): {
  readonly value: unknown;
  readonly observed: boolean;
} {
  if (typeof value !== "object" || value === null) {
    return { value, observed: false };
  }
  const record = value as Record<string, unknown>;
  if (record["__cuaObserved"] === true && "data" in record) {
    return { value: record["data"], observed: true };
  }
  return { value, observed: false };
}

function markIfObserved(value: unknown): unknown {
  const { value: unwrapped, observed } = unwrapObserved(value);
  if (observed && typeof unwrapped === "object" && unwrapped !== null) {
    attachObservedMarker(unwrapped);
  }
  return unwrapped;
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createAppHandle(
  rpc: WorkerRpcInvoker,
  descriptor: {
    readonly handleId: string;
    readonly windowId: number;
    readonly pid: number;
    readonly appName: string;
    readonly bundleId?: string;
  },
  markObserved: boolean,
): AppHandle {
  const { handleId, windowId, pid, appName, bundleId } = descriptor;

  const getAXState = async (options?: AXStateOptions): Promise<AXStateResult> =>
    markIfObserved(
      await rpc("app.getAXState", [handleId, options ?? {}]),
    ) as AXStateResult;

  const waitFor = async (
    condition: AXCondition | WaitForPredicate,
    options?: WaitForOptions,
  ): Promise<AXStateResult> => {
    if (typeof condition === "function") {
      const timeoutMs = options?.timeoutMs ?? 10_000;
      const intervalMs = Math.max(50, options?.intervalMs ?? 200);
      const deadline = Date.now() + timeoutMs;

      while (true) {
        const state = await getAXState({
          emit: false,
          ...(options?.query !== undefined ? { query: options.query } : {}),
          ...(options?.full !== undefined ? { full: options.full } : {}),
        });
        if (await condition(state)) {
          if (options?.emit !== false) {
            await rpc("app.emitLatestState", [handleId, { emit: true }]);
            attachObservedMarker(state);
          }
          return state;
        }
        if (Date.now() >= deadline) {
          throw new Error(
            `WaitForTimeoutError: predicate was not satisfied within ${timeoutMs}ms on window ${windowId} (${appName}).`,
          );
        }
        await delayMs(Math.min(intervalMs, Math.max(10, deadline - Date.now())));
      }
    }

    return markIfObserved(
      await rpc("app.waitFor", [handleId, condition, options ?? {}]),
    ) as AXStateResult;
  };

  const handle: AppHandle = {
    kind: "app",
    handleId,
    windowId,
    pid,
    appName,
    ...(bundleId !== undefined ? { bundleId } : {}),
    getAXState,
    waitFor,
    getScreenshot: async (options?: ScreenshotOptions) =>
      markIfObserved(
        await rpc("app.getScreenshot", [handleId, options ?? {}]),
      ) as ScreenshotResult,
    getAXStateAndScreenshot: async (
      options?: AXStateOptions & ScreenshotOptions,
    ) =>
      markIfObserved(
        await rpc("app.getAXStateAndScreenshot", [handleId, options ?? {}]),
      ) as AXAndScreenshotResult,
    click: (target: AppClickTarget, options?: AppClickOptions) =>
      rpc("app.click", [handleId, target, options ?? {}]) as Promise<NativeActionResult>,
    typeText: (text: string, options?: InputActionOptions) =>
      rpc("app.typeText", [handleId, text, options ?? {}]) as Promise<NativeActionResult>,
    pressKey: (key: string, options?: PressKeyOptions) =>
      rpc("app.pressKey", [handleId, key, options ?? {}]) as Promise<NativeActionResult>,
  };

  if (markObserved) {
    attachObservedMarker(handle);
  }

  return Object.freeze(handle);
}

function createTabHandle(
  rpc: WorkerRpcInvoker,
  descriptor: {
    readonly handleId: string;
    readonly tabId: string;
    readonly windowId: number;
    readonly url: string;
    readonly title: string;
  },
  markObserved: boolean,
): TabHandle {
  const { handleId, tabId, windowId } = descriptor;
  let currentUrl = descriptor.url;
  let currentTitle = descriptor.title;

  const getState = async (options?: TabStateOptions): Promise<TabStateResult> => {
    const state = markIfObserved(
      await rpc("tab.getState", [handleId, options ?? {}]),
    ) as TabStateResult;
    currentUrl = state.url;
    currentTitle = state.title;
    return state;
  };

  const waitFor = async (
    condition: TabCondition | TabWaitForPredicate,
    options?: TabWaitForOptions,
  ): Promise<TabStateResult> => {
    if (typeof condition === "function") {
      const timeoutMs = options?.timeoutMs ?? 10_000;
      const intervalMs = Math.max(50, options?.intervalMs ?? 250);
      const deadline = Date.now() + timeoutMs;

      while (true) {
        const state = await getState({
          emit: false,
          ...(options?.query !== undefined ? { query: options.query } : {}),
          ...(options?.scopeRef !== undefined ? { scopeRef: options.scopeRef } : {}),
        });
        if (await condition(state)) {
          if (options?.emit !== false) {
            await rpc("tab.emitLatestState", [handleId, { emit: true }]);
            attachObservedMarker(state);
          }
          return state;
        }
        if (Date.now() >= deadline) {
          throw new Error(
            `WaitForTimeoutError: predicate was not satisfied within ${timeoutMs}ms on tab "${tabId}".`,
          );
        }
        await delayMs(Math.min(intervalMs, Math.max(10, deadline - Date.now())));
      }
    }

    const state = markIfObserved(
      await rpc("tab.waitFor", [handleId, condition, options ?? {}]),
    ) as TabStateResult;
    currentUrl = state.url;
    currentTitle = state.title;
    return state;
  };

  const handle: TabHandle = {
    kind: "tab",
    handleId,
    tabId,
    windowId,
    get url() {
      return currentUrl;
    },
    get title() {
      return currentTitle;
    },
    getState,
    getScreenshot: async (options?: TabScreenshotOptions) =>
      markIfObserved(
        await rpc("tab.getScreenshot", [handleId, options ?? {}]),
      ) as TabScreenshotResult,
    goto: async (url: string) => {
      const result = (await rpc("tab.goto", [handleId, url])) as TabNavigateResult;
      currentUrl = result.url;
      return result;
    },
    waitFor,
    getByRole: (role: string, options?: TabGetByRoleOptions) =>
      rpc("tab.getByRole", [handleId, role, options ?? {}]) as Promise<PageElementLocator>,
    click: (target: TabClickTarget, options?: TabClickOptions) =>
      rpc("tab.click", [handleId, target, options ?? {}]) as Promise<TabActionResult>,
    typeText: (
      target: PageElementLocator | string | { readonly ref: string },
      text: string,
      options?: TabTypeOptions,
    ) =>
      rpc("tab.typeText", [
        handleId,
        target,
        text,
        options ?? {},
      ]) as Promise<TabActionResult>,
    scroll: (target?: TabScrollTarget, options?: TabScrollOptions) =>
      rpc("tab.scroll", [
        handleId,
        target ?? "viewport",
        options ?? {},
      ]) as Promise<TabActionResult>,
  };

  if (markObserved) {
    attachObservedMarker(handle);
  }

  return Object.freeze(handle);
}

function createBrowserHandle(
  rpc: WorkerRpcInvoker,
  descriptor: {
    readonly handleId: string;
    readonly windowId: number;
    readonly pid: number;
    readonly appName: string;
    readonly targetId: string;
    readonly bundleId?: string;
  },
  markObserved: boolean,
): BrowserHandle {
  const { handleId, windowId, pid, appName, targetId, bundleId } = descriptor;
  const handle: BrowserHandle = {
    kind: "browser",
    handleId,
    windowId,
    pid,
    appName,
    targetId,
    ...(bundleId !== undefined ? { bundleId } : {}),
    listTabs: () =>
      rpc("browser.listTabs", [handleId]) as Promise<readonly DiscoveredTabInfo[]>,
    getTab: async (target?: string | TabTarget) =>
      hydrateHandle(
        rpc,
        await rpc("browser.getTab", [handleId, target]),
      ) as TabHandle | AmbiguousTabResult,
  };

  if (markObserved) {
    attachObservedMarker(handle);
  }

  return Object.freeze(handle);
}

function hydrateHandle(rpc: WorkerRpcInvoker, rawValue: unknown): unknown {
  const { value, observed } = unwrapObserved(rawValue);
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const record = value as Record<string, unknown>;
  if (
    record["__handleType"] === "app" &&
    typeof record["handleId"] === "string" &&
    typeof record["windowId"] === "number" &&
    typeof record["pid"] === "number" &&
    typeof record["appName"] === "string"
  ) {
    const bundleId =
      typeof record["bundleId"] === "string" ? record["bundleId"] : undefined;
    return createAppHandle(
      rpc,
      {
        handleId: record["handleId"],
        windowId: record["windowId"],
        pid: record["pid"],
        appName: record["appName"],
        ...(bundleId !== undefined ? { bundleId } : {}),
      },
      observed,
    );
  }
  if (
    record["__handleType"] === "browser" &&
    typeof record["handleId"] === "string" &&
    typeof record["windowId"] === "number" &&
    typeof record["pid"] === "number" &&
    typeof record["appName"] === "string" &&
    typeof record["targetId"] === "string"
  ) {
    const bundleId =
      typeof record["bundleId"] === "string" ? record["bundleId"] : undefined;
    return createBrowserHandle(
      rpc,
      {
        handleId: record["handleId"],
        windowId: record["windowId"],
        pid: record["pid"],
        appName: record["appName"],
        targetId: record["targetId"],
        ...(bundleId !== undefined ? { bundleId } : {}),
      },
      observed,
    );
  }
  if (
    record["__handleType"] === "tab" &&
    typeof record["handleId"] === "string" &&
    typeof record["tabId"] === "string" &&
    typeof record["windowId"] === "number"
  ) {
    return createTabHandle(
      rpc,
      {
        handleId: record["handleId"],
        tabId: record["tabId"],
        windowId: record["windowId"],
        url: typeof record["url"] === "string" ? record["url"] : "",
        title: typeof record["title"] === "string" ? record["title"] : "",
      },
      observed,
    );
  }
  if (observed) {
    attachObservedMarker(value);
  }
  return value;
}

export function createCuaApi(rpc: WorkerRpcInvoker): CuaApi {
  return Object.freeze({
    help: async () => (await rpc("cua.help", [])) as string,
    getState: async (options?: ObservationOptions) =>
      markIfObserved(
        await rpc("cua.getState", [options ?? {}]),
      ) as DesktopDiscoveryState,
    listApps: async (options?: ListAppsOptions) =>
      (await rpc("cua.listApps", [options ?? {}])) as readonly AppInfo[],
    listWindows: async (options?: ListWindowsOptions) =>
      (await rpc("cua.listWindows", [options ?? {}])) as readonly WindowInfo[],
    getApp: async (target: string | AppTarget) =>
      hydrateHandle(rpc, await rpc("cua.getApp", [target])) as
        | AppHandle
        | AmbiguousAppResult,
    launch: async (bundleId: string, options?: LaunchAppOptions) =>
      hydrateHandle(rpc, await rpc("cua.launch", [bundleId, options ?? {}])) as AppHandle,
    getBrowser: async (target: string | BrowserTarget) =>
      hydrateHandle(rpc, await rpc("cua.getBrowser", [target])) as
        | BrowserHandle
        | AmbiguousAppResult
        | BrowserNeedsPrepareResult,
    getTab: async (target: string | TabTarget) =>
      hydrateHandle(rpc, await rpc("cua.getTab", [target])) as
        | TabHandle
        | AmbiguousTabResult,
    prepareBrowser: async (
      target?: string | BrowserTarget | PrepareBrowserOptions | null,
      options?: PrepareBrowserOptions,
    ) =>
      hydrateHandle(
        rpc,
        await rpc("cua.prepareBrowser", [target, options]),
      ) as BrowserHandle,
  });
}

export function formatHelpGuide(
  capabilities?: DriverCapabilities,
  driverError?: string,
): string {
  const lines = ["cua-repl API:"];

  if (!capabilities || capabilities.discovery) {
    lines.push(
      "- Discovery: cua.getState(opts?), cua.listApps(opts?), cua.listWindows(opts?), cua.help()",
    );
  }
  if (!capabilities || capabilities.nativeApps) {
    const launchPart =
      !capabilities || capabilities.launchApp ? ", cua.launch(bundleId, opts?)" : "";
    lines.push(`- Native apps: cua.getApp(target)${launchPart}`);
    const screenshotPart =
      !capabilities || capabilities.screenshots
        ? ", app.getScreenshot(opts?), app.getAXStateAndScreenshot(opts?)"
        : "";
    lines.push(
      `  app.getAXState(opts?), app.waitFor(cond, opts?)${screenshotPart}, app.click(target, opts?), app.typeText(text, opts?), app.pressKey(key, opts?)`,
    );
  }
  if (!capabilities || capabilities.browserTabs) {
    const preparePart =
      !capabilities || capabilities.browserPrepare
        ? ", cua.prepareBrowser(target, opts?)"
        : "";
    lines.push(
      `- Browser tabs: cua.getBrowser(target), cua.getTab(target)${preparePart}`,
    );
    lines.push("  browser.listTabs(), browser.getTab(target?)");
    lines.push(
      "  tab.getState(opts?), tab.getScreenshot(opts?), tab.goto(url), tab.waitFor(cond, opts?), tab.getByRole(role, opts?), tab.click(target, opts?), tab.typeText(target, text, opts?), tab.scroll(target?, opts?)",
    );
  }

  lines.push(
    "- Observation output: observations emit to cell output by default; pass { emit: false } to keep only the return value.",
  );

  if (capabilities && capabilities.unavailableFeatures.length > 0) {
    lines.push(
      `- Unavailable in current driver: ${capabilities.unavailableFeatures.join("; ")}`,
    );
  }
  if (driverError) {
    lines.push(`- Driver status: unavailable (${driverError})`);
  }

  return lines.join("\n");
}
