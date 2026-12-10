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
  readonly name?: string;
  readonly bundleId?: string;
}

export interface TabTarget {
  readonly tabId?: string;
  readonly url?: string;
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
  getState(options?: AXStateOptions): Promise<unknown>;
  getScreenshot(options?: ScreenshotOptions): Promise<unknown>;
  goto(url: string): Promise<unknown>;
  waitFor(condition: unknown, options?: WaitForOptions): Promise<unknown>;
  getByRole(role: string, options?: Record<string, unknown>): Promise<unknown>;
  click(target: unknown): Promise<unknown>;
  typeText(target: unknown, text: string, options?: Record<string, unknown>): Promise<unknown>;
  scroll(target: unknown, options?: Record<string, unknown>): Promise<unknown>;
}

export interface BrowserHandle {
  readonly kind: "browser";
  readonly handleId: string;
  readonly windowId: string | number;
  listTabs(): Promise<unknown>;
  getTab(target: string | TabTarget): Promise<TabHandle>;
}

export interface CuaApi {
  help(): Promise<string>;
  getState(options?: ObservationOptions): Promise<DesktopDiscoveryState>;
  listApps(options?: ListAppsOptions): Promise<readonly AppInfo[]>;
  listWindows(options?: ListWindowsOptions): Promise<readonly WindowInfo[]>;
  getApp(target: string | AppTarget): Promise<AppHandle | AmbiguousAppResult>;
  launch(bundleId: string, options?: LaunchAppOptions): Promise<AppHandle>;
  getBrowser(target: string | BrowserTarget): Promise<BrowserHandle | unknown>;
  getTab(target: string | TabTarget): Promise<TabHandle | unknown>;
  prepareBrowser(
    target: string | BrowserTarget,
    options?: Record<string, unknown>,
  ): Promise<unknown>;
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
  descriptor: { readonly handleId: string; readonly tabId: string },
  markObserved: boolean,
): TabHandle {
  const { handleId, tabId } = descriptor;
  const handle: TabHandle = {
    kind: "tab",
    handleId,
    tabId,
    getState: async (options?: AXStateOptions) =>
      markIfObserved(await rpc("tab.getState", [handleId, options ?? {}])),
    getScreenshot: async (options?: ScreenshotOptions) =>
      markIfObserved(await rpc("tab.getScreenshot", [handleId, options ?? {}])),
    goto: (url: string) => rpc("tab.goto", [handleId, url]),
    waitFor: async (condition: unknown, options?: WaitForOptions) =>
      markIfObserved(await rpc("tab.waitFor", [handleId, condition, options ?? {}])),
    getByRole: (role: string, options?: Record<string, unknown>) =>
      rpc("tab.getByRole", [handleId, role, options ?? {}]),
    click: (target: unknown) => rpc("tab.click", [handleId, target]),
    typeText: (
      target: unknown,
      text: string,
      options?: Record<string, unknown>,
    ) => rpc("tab.typeText", [handleId, target, text, options ?? {}]),
    scroll: (target: unknown, options?: Record<string, unknown>) =>
      rpc("tab.scroll", [handleId, target, options ?? {}]),
  };

  if (markObserved) {
    attachObservedMarker(handle);
  }

  return Object.freeze(handle);
}

function createBrowserHandle(
  rpc: WorkerRpcInvoker,
  descriptor: { readonly handleId: string; readonly windowId: string | number },
  markObserved: boolean,
): BrowserHandle {
  const { handleId, windowId } = descriptor;
  const handle: BrowserHandle = {
    kind: "browser",
    handleId,
    windowId,
    listTabs: () => rpc("browser.listTabs", [handleId]),
    getTab: async (target: string | TabTarget) => {
      const { value, observed } = unwrapObserved(
        await rpc("browser.getTab", [handleId, target]),
      );
      const record = value as {
        readonly __handleType?: string;
        readonly handleId: string;
        readonly tabId: string;
      };
      if (record && record.__handleType === "tab") {
        return createTabHandle(rpc, record, observed);
      }
      if (observed && typeof value === "object" && value !== null) {
        attachObservedMarker(value);
      }
      return value as TabHandle;
    },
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
    (typeof record["windowId"] === "string" || typeof record["windowId"] === "number")
  ) {
    return createBrowserHandle(
      rpc,
      {
        handleId: record["handleId"],
        windowId: record["windowId"],
      },
      observed,
    );
  }
  if (
    record["__handleType"] === "tab" &&
    typeof record["handleId"] === "string" &&
    typeof record["tabId"] === "string"
  ) {
    return createTabHandle(
      rpc,
      {
        handleId: record["handleId"],
        tabId: record["tabId"],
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
      hydrateHandle(rpc, await rpc("cua.getBrowser", [target])),
    getTab: async (target: string | TabTarget) =>
      hydrateHandle(rpc, await rpc("cua.getTab", [target])),
    prepareBrowser: (
      target: string | BrowserTarget,
      options?: Record<string, unknown>,
    ) => rpc("cua.prepareBrowser", [target, options ?? {}]),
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
    lines.push("  browser.listTabs(), browser.getTab(target)");
    lines.push(
      "  tab.getState(opts?), tab.getScreenshot(opts?), tab.goto(url), tab.waitFor(cond, opts?), tab.getByRole(role, opts?), tab.click(target), tab.typeText(target, text, opts?), tab.scroll(target, opts?)",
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
