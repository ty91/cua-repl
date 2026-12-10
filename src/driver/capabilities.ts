export interface DriverToolInfo {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: Readonly<Record<string, unknown>>;
}

export interface DriverCapabilities {
  readonly availableTools: ReadonlySet<string>;
  readonly tools: readonly DriverToolInfo[];
  readonly toolsByName: ReadonlyMap<string, DriverToolInfo>;
  readonly discovery: boolean;
  readonly nativeApps: boolean;
  readonly launchApp: boolean;
  readonly screenshots: boolean;
  readonly browserTabs: boolean;
  readonly browserPrepare: boolean;
  readonly sessionLifecycle: boolean;
  readonly unavailableFeatures: readonly string[];
  readonly missingToolsByFeature: Readonly<Record<string, readonly string[]>>;
}

const DISCOVERY_TOOLS = ["list_apps", "list_windows"] as const;

const NATIVE_APP_TOOLS = [
  "list_apps",
  "list_windows",
  "get_window_state",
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

function missingFrom(
  available: ReadonlySet<string>,
  required: readonly string[],
): string[] {
  return required.filter((name) => !available.has(name));
}

export function detectDriverCapabilities(
  tools: readonly DriverToolInfo[],
): DriverCapabilities {
  const availableTools = new Set(tools.map((tool) => tool.name));
  const toolsByName = new Map<string, DriverToolInfo>();
  for (const tool of tools) {
    toolsByName.set(tool.name, tool);
  }
  const missingDiscovery = missingFrom(availableTools, DISCOVERY_TOOLS);
  const missingNative = missingFrom(availableTools, NATIVE_APP_TOOLS);
  const missingBrowser = missingFrom(availableTools, BROWSER_TAB_TOOLS);
  const missingLaunch = availableTools.has("launch_app") ? [] : ["launch_app"];
  const missingPrepare = availableTools.has("browser_prepare")
    ? []
    : ["browser_prepare"];
  const screenshots =
    availableTools.has("get_window_state") || availableTools.has("get_desktop_state");
  const missingScreenshots = screenshots
    ? []
    : ["get_window_state", "get_desktop_state"];

  const missingToolsByFeature: Record<string, readonly string[]> = {};
  const unavailableFeatures: string[] = [];

  if (missingDiscovery.length > 0) {
    missingToolsByFeature["discovery"] = missingDiscovery;
    unavailableFeatures.push(
      `discovery (missing: ${missingDiscovery.join(", ")})`,
    );
  }
  if (missingNative.length > 0) {
    missingToolsByFeature["nativeApps"] = missingNative;
    unavailableFeatures.push(
      `nativeApps (missing: ${missingNative.join(", ")})`,
    );
  }
  if (missingLaunch.length > 0) {
    missingToolsByFeature["launchApp"] = missingLaunch;
    unavailableFeatures.push(
      `launchApp (missing: ${missingLaunch.join(", ")})`,
    );
  }
  if (missingScreenshots.length > 0) {
    missingToolsByFeature["screenshots"] = missingScreenshots;
    unavailableFeatures.push(
      `screenshots (missing: ${missingScreenshots.join(", ")})`,
    );
  }
  if (missingBrowser.length > 0) {
    missingToolsByFeature["browserTabs"] = missingBrowser;
    unavailableFeatures.push(
      `browserTabs (missing: ${missingBrowser.join(", ")})`,
    );
  }
  if (missingPrepare.length > 0) {
    missingToolsByFeature["browserPrepare"] = missingPrepare;
    unavailableFeatures.push(
      `browserPrepare (missing: ${missingPrepare.join(", ")})`,
    );
  }

  return {
    availableTools,
    tools: [...tools],
    toolsByName,
    discovery: missingDiscovery.length === 0,
    nativeApps: missingNative.length === 0,
    launchApp: missingLaunch.length === 0,
    screenshots,
    browserTabs: missingBrowser.length === 0,
    browserPrepare: missingPrepare.length === 0,
    sessionLifecycle: availableTools.has("end_session"),
    unavailableFeatures,
    missingToolsByFeature,
  };
}

export function createEmptyCapabilities(): DriverCapabilities {
  return detectDriverCapabilities([]);
}
