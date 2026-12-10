export interface DriverToolInfo {
  readonly name: string;
  readonly description?: string;
}

export interface DriverCapabilities {
  readonly availableTools: ReadonlySet<string>;
  readonly nativeApps: boolean;
  readonly screenshots: boolean;
  readonly browserTabs: boolean;
  readonly browserPrepare: boolean;
  readonly missingRequiredTools: readonly string[];
}

const NATIVE_APP_TOOLS = [
  "list_apps",
  "list_windows",
  "get_window_state",
  "get_accessibility_tree",
  "click",
  "type_text",
  "press_key",
] as const;

const BROWSER_TAB_TOOLS = [
  "get_browser_state",
  "browser_navigate",
  "browser_click",
  "browser_type",
] as const;

export function detectDriverCapabilities(
  tools: readonly DriverToolInfo[],
): DriverCapabilities {
  const availableTools = new Set(tools.map((tool) => tool.name));
  const missingNative = NATIVE_APP_TOOLS.filter((name) => !availableTools.has(name));
  const hasBrowser = BROWSER_TAB_TOOLS.every((name) => availableTools.has(name));
  const hasScreenshots =
    availableTools.has("get_window_state") || availableTools.has("get_desktop_state");
  const hasBrowserPrepare = availableTools.has("browser_prepare");

  return {
    availableTools,
    nativeApps: missingNative.length === 0,
    screenshots: hasScreenshots,
    browserTabs: hasBrowser,
    browserPrepare: hasBrowserPrepare,
    missingRequiredTools: missingNative,
  };
}

export function createEmptyCapabilities(): DriverCapabilities {
  return {
    availableTools: new Set(),
    nativeApps: false,
    screenshots: false,
    browserTabs: false,
    browserPrepare: false,
    missingRequiredTools: [...NATIVE_APP_TOOLS],
  };
}
