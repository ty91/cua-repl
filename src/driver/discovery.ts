import type {
  AppInfo,
  BrowserDiscoveryEntry,
  DesktopDiscoveryState,
  DiscoveredTabInfo,
  ListAppsOptions,
  ListWindowsOptions,
  WindowBounds,
  WindowInfo,
} from "../api/cua.ts";
import {
  getResultText,
  getStructuredContent,
  type DriverBridge,
} from "./client.ts";

const CHROMIUM_BUNDLE_IDS = new Set([
  "com.google.chrome",
  "com.google.chrome.beta",
  "com.google.chrome.dev",
  "com.google.chrome.canary",
  "com.microsoft.edgemac",
  "com.microsoft.edgemac.beta",
  "com.microsoft.edgemac.dev",
  "com.microsoft.edgemac.canary",
  "com.brave.browser",
  "com.brave.browser.beta",
  "com.brave.browser.nightly",
  "org.chromium.chromium",
  "com.vivaldi.vivaldi",
]);

const CHROMIUM_NAME_PATTERNS = [
  "google chrome",
  "chromium",
  "microsoft edge",
  "brave browser",
  "vivaldi",
];

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function parseBounds(value: unknown): WindowBounds | undefined {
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

function parseAppInfo(raw: unknown): AppInfo | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const name = asString(rec["name"]);
  if (name.length === 0) {
    return null;
  }
  const bundleId = typeof rec["bundle_id"] === "string" ? rec["bundle_id"] : undefined;
  const launchPath =
    typeof rec["launch_path"] === "string" ? rec["launch_path"] : undefined;
  const kind = typeof rec["kind"] === "string" ? rec["kind"] : undefined;
  const lastUsed = typeof rec["last_used"] === "string" ? rec["last_used"] : undefined;

  return {
    name,
    pid: asNumber(rec["pid"], 0),
    running: asBoolean(rec["running"], false),
    active: asBoolean(rec["active"], false),
    ...(bundleId !== undefined ? { bundleId } : {}),
    ...(launchPath !== undefined ? { launchPath } : {}),
    ...(kind !== undefined ? { kind } : {}),
    ...(lastUsed !== undefined ? { lastUsed } : {}),
  };
}

function parseWindowInfo(
  raw: unknown,
  bundleByPid?: ReadonlyMap<number, string>,
): WindowInfo | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  if (rec["kind"] === "window_sharing_indicator") {
    return null;
  }
  if (typeof rec["window_id"] !== "number" || typeof rec["pid"] !== "number") {
    return null;
  }
  const pid = rec["pid"];
  const bounds = parseBounds(rec["bounds"]);
  const spaceIds = Array.isArray(rec["space_ids"])
    ? rec["space_ids"].filter((item): item is number => typeof item === "number")
    : [];
  const zIndex = typeof rec["z_index"] === "number" ? rec["z_index"] : null;
  const currentSpaceId =
    typeof rec["current_space_id"] === "number" ? rec["current_space_id"] : null;
  const bundleId = bundleByPid?.get(pid);

  return {
    windowId: rec["window_id"],
    pid,
    appName: asString(rec["app_name"]),
    title: asString(rec["title"]),
    ...(bounds !== undefined ? { bounds } : {}),
    layer: asNumber(rec["layer"], 0),
    zIndex,
    isOnScreen: asBoolean(rec["is_on_screen"], false),
    onCurrentSpace: asBoolean(rec["on_current_space"], false),
    spaceIds,
    currentSpaceId,
    ...(bundleId !== undefined ? { bundleId } : {}),
  };
}

export function isChromiumBrowserWindow(window: WindowInfo): boolean {
  if (window.layer !== 0) {
    return false;
  }
  if (window.bundleId && CHROMIUM_BUNDLE_IDS.has(window.bundleId.toLowerCase())) {
    return true;
  }
  const lowerName = window.appName.toLowerCase();
  return CHROMIUM_NAME_PATTERNS.some((pattern) => lowerName.includes(pattern));
}

function parseTabInfo(raw: unknown): DiscoveredTabInfo | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const tabId = asString(rec["tab_id"] ?? rec["id"]);
  if (tabId.length === 0) {
    return null;
  }
  return {
    tabId,
    url: asString(rec["url"]),
    title: asString(rec["title"]),
    active: asBoolean(rec["active"] ?? rec["selected"], false),
  };
}

export async function fetchApps(
  driver: DriverBridge,
  options: ListAppsOptions = {},
): Promise<readonly AppInfo[]> {
  const caps = await driver.connect();
  if (!caps.availableTools.has("list_apps")) {
    throw new Error("Driver does not support list_apps.");
  }
  const result = await driver.callTool("list_apps", {});
  if (result.isError) {
    throw new Error(`list_apps failed: ${getResultText(result)}`);
  }
  const structured = getStructuredContent(result);
  const rawApps = Array.isArray(structured?.["apps"]) ? structured["apps"] : [];
  const apps: AppInfo[] = [];
  for (const item of rawApps) {
    const parsed = parseAppInfo(item);
    if (!parsed) {
      continue;
    }
    if (options.runningOnly && !parsed.running) {
      continue;
    }
    apps.push(parsed);
  }
  return apps;
}

export async function fetchWindows(
  driver: DriverBridge,
  options: ListWindowsOptions = {},
  bundleByPid?: ReadonlyMap<number, string>,
): Promise<readonly WindowInfo[]> {
  const caps = await driver.connect();
  if (!caps.availableTools.has("list_windows")) {
    throw new Error("Driver does not support list_windows.");
  }
  const args: Record<string, unknown> = {};
  if (options.app !== undefined) {
    args["app"] = options.app;
  }
  if (options.pid !== undefined) {
    args["pid"] = options.pid;
  }
  if (options.onScreenOnly !== undefined) {
    args["on_screen_only"] = options.onScreenOnly;
  }

  const result = await driver.callTool("list_windows", args);
  if (result.isError) {
    throw new Error(`list_windows failed: ${getResultText(result)}`);
  }
  const structured = getStructuredContent(result);
  const rawWindows = Array.isArray(structured?.["windows"])
    ? structured["windows"]
    : [];
  const windows: WindowInfo[] = [];
  for (const item of rawWindows) {
    const parsed = parseWindowInfo(item, bundleByPid);
    if (parsed) {
      windows.push(parsed);
    }
  }
  return windows;
}

async function inspectBrowserWindow(
  driver: DriverBridge,
  window: WindowInfo,
): Promise<BrowserDiscoveryEntry | null> {
  const result = await driver.callTool("get_browser_state", {
    pid: window.pid,
    window_id: window.windowId,
    session: driver.sessionLabel,
  });
  const structured = getStructuredContent(result);
  if (!structured) {
    if (result.isError) {
      return {
        status: "needs_prepare",
        pid: window.pid,
        windowId: window.windowId,
        appName: window.appName,
        ...(window.bundleId !== undefined ? { bundleId: window.bundleId } : {}),
        code: "browser_inspection_error",
        message: getResultText(result),
        supportedStrategies: [],
      };
    }
    return null;
  }

  const refusal = asRecord(structured["refusal"]);
  if (structured["status"] === "refused" || refusal !== null) {
    const detail = asRecord(refusal?.["detail"]);
    const rawStrategies = detail?.["supported_strategies"];
    const supportedStrategies = Array.isArray(rawStrategies)
      ? rawStrategies.filter((item): item is string => typeof item === "string")
      : [];
    const reason =
      typeof detail?.["reason"] === "string" ? detail["reason"] : undefined;
    return {
      status: "needs_prepare",
      pid: window.pid,
      windowId: window.windowId,
      appName: window.appName,
      ...(window.bundleId !== undefined ? { bundleId: window.bundleId } : {}),
      code: asString(refusal?.["code"], "browser_requires_setup"),
      ...(reason !== undefined ? { reason } : {}),
      message: asString(refusal?.["message"], getResultText(result)),
      supportedStrategies,
    };
  }

  const targetId = asString(structured["target_id"]);
  const rawTabs = Array.isArray(structured["tabs"]) ? structured["tabs"] : [];
  const tabs: DiscoveredTabInfo[] = [];
  for (const rawTab of rawTabs) {
    const parsed = parseTabInfo(rawTab);
    if (parsed) {
      tabs.push(parsed);
    }
  }
  if (targetId.length > 0 || tabs.length > 0) {
    return {
      status: "attached",
      pid: window.pid,
      windowId: window.windowId,
      appName: window.appName,
      ...(window.bundleId !== undefined ? { bundleId: window.bundleId } : {}),
      targetId,
      tabs,
    };
  }

  return null;
}

export async function fetchDesktopState(
  driver: DriverBridge,
): Promise<DesktopDiscoveryState> {
  const caps = await driver.connect();
  if (!caps.discovery) {
    throw new Error(
      `Driver does not support discovery (missing: ${(caps.missingToolsByFeature["discovery"] ?? []).join(", ")}).`,
    );
  }

  const allApps = await fetchApps(driver);
  const runningApps = allApps.filter((app) => app.running);
  const installedAppCount = allApps.length - runningApps.length;

  const bundleByPid = new Map<number, string>();
  for (const app of runningApps) {
    if (app.pid > 0 && app.bundleId) {
      bundleByPid.set(app.pid, app.bundleId);
    }
  }

  const windows = await fetchWindows(driver, {}, bundleByPid);

  const browsers: BrowserDiscoveryEntry[] = [];
  if (caps.availableTools.has("get_browser_state")) {
    const candidateWindows = windows.filter(
      (win) =>
        isChromiumBrowserWindow(win) &&
        (win.isOnScreen || win.title.trim().length > 0),
    );
    for (const win of candidateWindows) {
      const entry = await inspectBrowserWindow(driver, win);
      if (entry) {
        browsers.push(entry);
      }
    }
  }

  return {
    capabilities: {
      discovery: caps.discovery,
      nativeApps: caps.nativeApps,
      launchApp: caps.launchApp,
      screenshots: caps.screenshots,
      browserTabs: caps.browserTabs,
      browserPrepare: caps.browserPrepare,
      unavailableFeatures: caps.unavailableFeatures,
    },
    runningApps,
    installedAppCount,
    windows,
    browsers,
  };
}

export function formatDesktopStateText(state: DesktopDiscoveryState): string {
  const lines: string[] = [];

  lines.push(
    `Running apps (${state.runningApps.length}; ${state.installedAppCount} installed not running):`,
  );
  for (const app of state.runningApps) {
    const activeTag = app.active ? " [active]" : "";
    const bundlePart = app.bundleId ? ` [${app.bundleId}]` : "";
    lines.push(`- ${app.name} (pid ${app.pid})${bundlePart}${activeTag}`);
  }

  lines.push("");
  lines.push(`Windows (${state.windows.length}):`);
  for (const win of state.windows) {
    const titlePart = win.title.length > 0 ? ` "${win.title}"` : " (no title)";
    const flags: string[] = [];
    if (!win.isOnScreen) {
      flags.push("off-screen");
    }
    if (!win.onCurrentSpace) {
      flags.push("other-space");
    }
    const flagPart = flags.length > 0 ? ` [${flags.join(", ")}]` : "";
    lines.push(
      `- [${win.windowId}] ${win.appName} (pid ${win.pid})${titlePart}${flagPart}`,
    );
  }

  if (state.browsers.length > 0) {
    lines.push("");
    lines.push(`Browsers (${state.browsers.length}):`);
    for (const browser of state.browsers) {
      if (browser.status === "attached") {
        lines.push(
          `- [${browser.windowId}] ${browser.appName} (pid ${browser.pid}) attached (target_id=${browser.targetId}, ${browser.tabs.length} tabs)`,
        );
        for (const tab of browser.tabs) {
          const activeTag = tab.active ? " [active]" : "";
          const titlePart = tab.title.length > 0 ? ` "${tab.title}"` : "";
          lines.push(`  - [${tab.tabId}]${titlePart} ${tab.url}${activeTag}`);
        }
      } else {
        const reasonPart = browser.reason ? ` (${browser.reason})` : "";
        const strategiesPart =
          browser.supportedStrategies.length > 0
            ? ` strategies=[${browser.supportedStrategies.join(", ")}]`
            : "";
        lines.push(
          `- [${browser.windowId}] ${browser.appName} (pid ${browser.pid}) needs prepare: ${browser.code}${reasonPart}${strategiesPart}`,
        );
      }
    }
  }

  if (state.capabilities.unavailableFeatures.length > 0) {
    lines.push("");
    lines.push(
      `Unavailable driver features: ${state.capabilities.unavailableFeatures.join("; ")}`,
    );
  }

  return lines.join("\n");
}
