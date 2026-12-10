export interface ExcludedDriverTool {
  readonly category: "deprecated" | "superseded_by_repl";
  readonly reason: string;
}

export interface DriverCoverageReport {
  readonly totalDriverTools: number;
  readonly mappedTools: readonly string[];
  readonly excludedTools: readonly string[];
  readonly unmappedTools: readonly string[];
  readonly missingBaselineTools: readonly string[];
  readonly coveragePercent: number;
  readonly isComplete: boolean;
}

export const FIRST_CLASS_TOOL_MAPPINGS: Readonly<Record<string, string>> = {
  agent_display: "cua.displays.create/list/remove",
  bring_to_front: "app.bringToFront",
  browser_click: "tab.click",
  browser_dialog: "tab.dialog",
  browser_download: "tab.download",
  browser_motion_policy: "tab.setMotionPolicy",
  browser_navigate: "tab.goto",
  browser_pointer: "tab.scroll/hover/rightClick/doubleClick/drag",
  browser_prepare: "cua.prepareBrowser",
  browser_select: "tab.select",
  browser_set_input_files: "tab.setInputFiles",
  browser_type: "tab.typeText",
  check_for_update: "cua.system.checkForUpdate",
  check_permissions: "cua.system.checkPermissions",
  click: "app.click / cua.desktop.click",
  clipboard_read: "cua.clipboard.read",
  clipboard_write: "cua.clipboard.write",
  double_click: "app.doubleClick",
  drag: "app.drag / cua.desktop.drag",
  end_session: "session reset/close lifecycle hook",
  get_agent_cursor_state: "cua.cursor.getState",
  get_browser_state: "cua.getBrowser / browser.listTabs / tab.getState / tab.getScreenshot",
  get_config: "cua.system.getConfig",
  get_cursor_position: "cua.desktop.getCursorPosition",
  get_desktop_state: "cua.desktop.getState",
  get_guide: "cua.system.getGuide",
  get_recording_state: "cua.recording.state",
  get_screen_size: "cua.desktop.getScreenSize",
  get_session: "cua.sessions.current",
  get_window_state: "app.getAXState / app.getScreenshot / app.getAXStateAndScreenshot",
  health_report: "cua.system.healthReport",
  hotkey: "app.hotkey / cua.desktop.hotkey",
  install_extension: "cua.system.installExtension",
  invoke_menu: "app.invokeMenu",
  kill_app: "app.kill",
  launch_app: "cua.launch",
  list_apps: "cua.listApps / cua.getState",
  list_sessions: "cua.sessions.list",
  list_windows: "cua.listWindows / cua.getState / cua.getApp",
  move_cursor: "app.moveCursor / cua.desktop.moveCursor",
  page: "app.readPage",
  parse_visual_regions: "cua.parseVisualRegions",
  press_key: "app.pressKey / cua.desktop.pressKey",
  right_click: "app.rightClick",
  scroll: "app.scroll / cua.desktop.scroll",
  set_agent_cursor_badge: "cua.cursor.setBadge",
  set_agent_cursor_enabled: "cua.cursor.setEnabled",
  set_agent_cursor_motion: "cua.cursor.setMotion",
  set_agent_cursor_theme: "cua.cursor.setTheme",
  set_config: "cua.system.setConfig",
  set_value: "app.setValue",
  set_window_frame: "app.setFrame",
  start_recording: "cua.recording.start",
  start_session: "cua.sessions.start",
  stop_recording: "cua.recording.stop",
  type_text: "app.typeText / cua.desktop.typeText",
  verify_state: "app.verifyState",
  zoom: "app.zoom",
};

export const EXCLUDED_DRIVER_TOOLS: Readonly<Record<string, ExcludedDriverTool>> = {
  get_accessibility_tree: {
    category: "deprecated",
    reason: "Deprecated by cua-driver; superseded by get_window_state.",
  },
  install_ffmpeg: {
    category: "deprecated",
    reason: "Deprecated by cua-driver; install ffmpeg via package manager.",
  },
  replay_trajectory: {
    category: "deprecated",
    reason: "Deprecated by cua-driver; replay recorded steps directly in REPL.",
  },
  run_script: {
    category: "superseded_by_repl",
    reason: "Superseded by cua-repl's persistent JavaScript worker.",
  },
  run_steps: {
    category: "superseded_by_repl",
    reason: "Superseded by sequential and branching execution inside REPL cells.",
  },
};

export function auditDriverToolCoverage(
  availableTools: readonly string[],
): DriverCoverageReport {
  const uniqueAvailable = Array.from(new Set(availableTools)).sort();
  const availableSet = new Set(uniqueAvailable);
  const mappedTools: string[] = [];
  const excludedTools: string[] = [];
  const unmappedTools: string[] = [];

  for (const name of uniqueAvailable) {
    if (Object.prototype.hasOwnProperty.call(FIRST_CLASS_TOOL_MAPPINGS, name)) {
      mappedTools.push(name);
    } else if (Object.prototype.hasOwnProperty.call(EXCLUDED_DRIVER_TOOLS, name)) {
      excludedTools.push(name);
    } else {
      unmappedTools.push(name);
    }
  }

  const missingBaselineTools = Object.keys(FIRST_CLASS_TOOL_MAPPINGS)
    .filter((name) => !availableSet.has(name))
    .sort();

  const eligibleCount = mappedTools.length + unmappedTools.length;
  const coveragePercent =
    eligibleCount === 0
      ? 100
      : Math.round((mappedTools.length / eligibleCount) * 10_000) / 100;

  return {
    totalDriverTools: uniqueAvailable.length,
    mappedTools,
    excludedTools,
    unmappedTools,
    missingBaselineTools,
    coveragePercent,
    isComplete: unmappedTools.length === 0,
  };
}
