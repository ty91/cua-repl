export interface ObservationOptions {
  readonly emit?: boolean;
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
  getState(options?: ObservationOptions): Promise<unknown>;
  listApps(): Promise<unknown>;
  listWindows(): Promise<unknown>;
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

function createAppHandle(
  rpc: WorkerRpcInvoker,
  descriptor: { readonly handleId: string; readonly windowId: string | number },
): AppHandle {
  const { handleId, windowId } = descriptor;
  return Object.freeze({
    kind: "app",
    handleId,
    windowId,
    getAXState: (options?: AXStateOptions) =>
      rpc("app.getAXState", [handleId, options ?? {}]),
    waitFor: (condition: unknown, options?: WaitForOptions) =>
      rpc("app.waitFor", [handleId, condition, options ?? {}]),
    getScreenshot: (options?: ObservationOptions) =>
      rpc("app.getScreenshot", [handleId, options ?? {}]),
    getAXStateAndScreenshot: (options?: AXStateOptions) =>
      rpc("app.getAXStateAndScreenshot", [handleId, options ?? {}]),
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
    getState: (options?: AXStateOptions) =>
      rpc("tab.getState", [handleId, options ?? {}]),
    getScreenshot: (options?: ObservationOptions) =>
      rpc("tab.getScreenshot", [handleId, options ?? {}]),
    goto: (url: string) => rpc("tab.goto", [handleId, url]),
    waitFor: (condition: unknown, options?: WaitForOptions) =>
      rpc("tab.waitFor", [handleId, condition, options ?? {}]),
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
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const record = value as Record<string, unknown>;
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
  return value;
}

export function createCuaApi(rpc: WorkerRpcInvoker): CuaApi {
  return Object.freeze({
    help: async () => (await rpc("cua.help", [])) as string,
    getState: (options?: ObservationOptions) =>
      rpc("cua.getState", [options ?? {}]),
    listApps: () => rpc("cua.listApps", []),
    listWindows: () => rpc("cua.listWindows", []),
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

export function formatHelpGuide(summary?: {
  readonly nativeApps: boolean;
  readonly browserTabs: boolean;
  readonly screenshots: boolean;
}): string {
  const lines = [
    "cua-repl API:",
    "- Discovery: cua.getState(), cua.listApps(), cua.listWindows(), cua.help()",
    "- Native apps: cua.getApp(target), cua.launch(bundleId)",
    "  app.getAXState(opts?), app.waitFor(cond, opts?), app.getScreenshot(opts?), app.getAXStateAndScreenshot(opts?), app.click(target), app.typeText(text), app.pressKey(key)",
    "- Browser tabs: cua.getBrowser(target), cua.getTab(target), cua.prepareBrowser(target, opts?)",
    "  browser.listTabs(), browser.getTab(target)",
    "  tab.getState(opts?), tab.getScreenshot(opts?), tab.goto(url), tab.waitFor(cond, opts?), tab.getByRole(role, opts?), tab.click(target), tab.typeText(target, text, opts?), tab.scroll(target, opts?)",
    "- Observation output: pass { emit: false } to suppress cell output while keeping the return value.",
  ];
  if (summary) {
    lines.push(
      `- Driver support: nativeApps=${summary.nativeApps}, screenshots=${summary.screenshots}, browserTabs=${summary.browserTabs}`,
    );
  }
  return lines.join("\n");
}
