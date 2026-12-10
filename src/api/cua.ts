import type { DriverCapabilities } from "../driver/capabilities.ts";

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

export interface AXStateOptions extends ObservationOptions {
  readonly query?: string;
  readonly full?: boolean;
}

export interface WaitForOptions extends ObservationOptions {
  readonly timeoutMs?: number;
  readonly intervalMs?: number;
}

export interface CoordinateTarget {
  readonly captureId: string;
  readonly x: number;
  readonly y: number;
}

export type AppClickTarget = number | CoordinateTarget;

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
  readonly windowId: string | number;
  getAXState(options?: AXStateOptions): Promise<unknown>;
  waitFor(condition: unknown, options?: WaitForOptions): Promise<unknown>;
  getScreenshot(options?: ObservationOptions): Promise<unknown>;
  getAXStateAndScreenshot(options?: AXStateOptions): Promise<unknown>;
  click(target: AppClickTarget): Promise<unknown>;
  typeText(text: string): Promise<unknown>;
  pressKey(key: string): Promise<unknown>;
}

export interface TabHandle {
  readonly kind: "tab";
  readonly handleId: string;
  readonly tabId: string;
  getState(options?: AXStateOptions): Promise<unknown>;
  getScreenshot(options?: ObservationOptions): Promise<unknown>;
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
  getApp(target: string | AppTarget): Promise<AppHandle | unknown>;
  launch(bundleId: string): Promise<AppHandle>;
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

function markIfObserved(value: unknown): unknown {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const record = value as Record<string, unknown>;
  if (record["__cuaObserved"] === true && "data" in record) {
    const data = record["data"];
    if (typeof data === "object" && data !== null) {
      Object.defineProperty(data, OBSERVED_MARKER, {
        value: true,
        enumerable: false,
        configurable: false,
      });
    }
    return data;
  }
  return value;
}

function createAppHandle(
  rpc: WorkerRpcInvoker,
  descriptor: { readonly handleId: string; readonly windowId: string | number },
): AppHandle {
  const { handleId, windowId } = descriptor;
  return Object.freeze({
    kind: "app",
    handleId,
    windowId,
    getAXState: async (options?: AXStateOptions) =>
      markIfObserved(await rpc("app.getAXState", [handleId, options ?? {}])),
    waitFor: async (condition: unknown, options?: WaitForOptions) =>
      markIfObserved(await rpc("app.waitFor", [handleId, condition, options ?? {}])),
    getScreenshot: async (options?: ObservationOptions) =>
      markIfObserved(await rpc("app.getScreenshot", [handleId, options ?? {}])),
    getAXStateAndScreenshot: async (options?: AXStateOptions) =>
      markIfObserved(
        await rpc("app.getAXStateAndScreenshot", [handleId, options ?? {}]),
      ),
    click: (target: AppClickTarget) => rpc("app.click", [handleId, target]),
    typeText: (text: string) => rpc("app.typeText", [handleId, text]),
    pressKey: (key: string) => rpc("app.pressKey", [handleId, key]),
  });
}

function createTabHandle(
  rpc: WorkerRpcInvoker,
  descriptor: { readonly handleId: string; readonly tabId: string },
): TabHandle {
  const { handleId, tabId } = descriptor;
  return Object.freeze({
    kind: "tab",
    handleId,
    tabId,
    getState: async (options?: AXStateOptions) =>
      markIfObserved(await rpc("tab.getState", [handleId, options ?? {}])),
    getScreenshot: async (options?: ObservationOptions) =>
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
  });
}

function createBrowserHandle(
  rpc: WorkerRpcInvoker,
  descriptor: { readonly handleId: string; readonly windowId: string | number },
): BrowserHandle {
  const { handleId, windowId } = descriptor;
  return Object.freeze({
    kind: "browser",
    handleId,
    windowId,
    listTabs: () => rpc("browser.listTabs", [handleId]),
    getTab: async (target: string | TabTarget) => {
      const result = (await rpc("browser.getTab", [handleId, target])) as {
        readonly __handleType?: string;
        readonly handleId: string;
        readonly tabId: string;
      };
      if (result && result.__handleType === "tab") {
        return createTabHandle(rpc, result);
      }
      return result as unknown as TabHandle;
    },
  });
}

function hydrateHandle(rpc: WorkerRpcInvoker, value: unknown): unknown {
  const unwrapped = markIfObserved(value);
  if (typeof unwrapped !== "object" || unwrapped === null) {
    return unwrapped;
  }
  const record = unwrapped as Record<string, unknown>;
  if (
    record["__handleType"] === "app" &&
    typeof record["handleId"] === "string" &&
    (typeof record["windowId"] === "string" || typeof record["windowId"] === "number")
  ) {
    return createAppHandle(rpc, {
      handleId: record["handleId"],
      windowId: record["windowId"],
    });
  }
  if (
    record["__handleType"] === "browser" &&
    typeof record["handleId"] === "string" &&
    (typeof record["windowId"] === "string" || typeof record["windowId"] === "number")
  ) {
    return createBrowserHandle(rpc, {
      handleId: record["handleId"],
      windowId: record["windowId"],
    });
  }
  if (
    record["__handleType"] === "tab" &&
    typeof record["handleId"] === "string" &&
    typeof record["tabId"] === "string"
  ) {
    return createTabHandle(rpc, {
      handleId: record["handleId"],
      tabId: record["tabId"],
    });
  }
  return unwrapped;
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
      hydrateHandle(rpc, await rpc("cua.getApp", [target])),
    launch: async (bundleId: string) =>
      hydrateHandle(rpc, await rpc("cua.launch", [bundleId])) as AppHandle,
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
      !capabilities || capabilities.launchApp ? ", cua.launch(bundleId)" : "";
    lines.push(`- Native apps: cua.getApp(target)${launchPart}`);
    const screenshotPart =
      !capabilities || capabilities.screenshots
        ? ", app.getScreenshot(opts?), app.getAXStateAndScreenshot(opts?)"
        : "";
    lines.push(
      `  app.getAXState(opts?), app.waitFor(cond, opts?)${screenshotPart}, app.click(target), app.typeText(text), app.pressKey(key)`,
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
