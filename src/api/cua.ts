import type { DriverCapabilities } from "../driver/capabilities.ts";
import type { AXCondition, AXStateResult } from "../driver/native-ax.ts";
import type { SessionMetricsSnapshot } from "../telemetry/metrics.ts";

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

export interface LaunchAppTarget {
  readonly bundleId?: string;
  readonly name?: string;
}

export interface LaunchAppOptions {
  readonly bundleId?: string;
  readonly name?: string;
  readonly urls?: readonly string[];
  readonly additionalArguments?: readonly string[];
  readonly webkitInspectorPort?: number;
  readonly newInstance?: boolean;
  readonly timeoutMs?: number;
}

export interface CoordinateTarget {
  readonly captureId: string;
  readonly x: number;
  readonly y: number;
}

export interface ZoomCoordinateTarget {
  readonly fromZoom: true;
  readonly x: number;
  readonly y: number;
}

export interface RelativePointTarget {
  readonly x: number;
  readonly y: number;
}

export type AppElementRefTarget = number | { readonly ref: number };

export type AppClickTarget =
  | AppElementRefTarget
  | CoordinateTarget
  | ZoomCoordinateTarget;

export type AppDragEndpoint =
  | CoordinateTarget
  | ZoomCoordinateTarget
  | RelativePointTarget;

export interface AppClickOptions {
  readonly button?: "left" | "right" | "middle";
  readonly action?: string;
  readonly count?: number;
  readonly modifiers?: readonly string[];
  readonly foreground?: boolean;
  readonly postActionWait?: "default" | "none";
  readonly debugImageOut?: string;
}

export interface InputActionOptions {
  readonly ref?: number;
  readonly coordinate?: CoordinateTarget | ZoomCoordinateTarget;
  readonly foreground?: boolean;
  readonly delayMs?: number;
  readonly lockedInput?: boolean;
  readonly literal?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface PressKeyOptions {
  readonly ref?: number;
  readonly coordinate?: CoordinateTarget;
  readonly modifiers?: readonly string[];
  readonly foreground?: boolean;
  readonly lockedInput?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface SetValueOptions {
  readonly postActionWait?: "default" | "none";
}

export interface InvokeMenuOptions {
  readonly foreground?: boolean;
}

export interface AppScrollOptions {
  readonly direction: "up" | "down" | "left" | "right";
  readonly amount?: number;
  readonly by?: "line" | "page";
  readonly foreground?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface AppDragOptions {
  readonly button?: "left" | "right" | "middle";
  readonly durationMs?: number;
  readonly steps?: number;
  readonly modifiers?: readonly string[];
  readonly foreground?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface AppDoubleClickOptions {
  readonly foreground?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface AppRightClickOptions {
  readonly modifiers?: readonly string[];
  readonly foreground?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface AppHotkeyOptions {
  readonly ref?: number;
  readonly coordinate?: CoordinateTarget;
  readonly foreground?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface VerifyStateElementSelector {
  readonly role?: string;
  readonly labelContains?: string;
  readonly label_contains?: string;
}

export interface VerifyStateElementPredicate {
  readonly selector: VerifyStateElementSelector;
  readonly exists?: boolean;
  readonly enabled?: boolean;
  readonly selected?: boolean;
  readonly valueEquals?: string;
  readonly value_equals?: string;
}

export interface VerifyStateWindowBoundsExpectation extends WindowBounds {
  readonly tolerancePx?: number;
  readonly tolerance_px?: number;
}

export interface VerifyStateWindowPredicate {
  readonly exists?: boolean;
  readonly bounds?: VerifyStateWindowBoundsExpectation;
}

export interface VerifyStatePredicate {
  readonly element?: VerifyStateElementPredicate;
  readonly window?: VerifyStateWindowPredicate;
}

export interface VerifyStateOptions extends ObservationOptions {
  readonly stableSamples?: number;
  readonly timeoutMs?: number;
  readonly includeScreenshot?: boolean;
}

export interface VerifyStateResult {
  readonly status: "satisfied" | "unsatisfied" | "unknown";
  readonly satisfied: boolean;
  readonly windowId: number;
  readonly pid: number;
  readonly appName: string;
  readonly predicates: readonly Readonly<Record<string, unknown>>[];
  readonly screenshot: ScreenshotResult | null;
  readonly message?: string;
  readonly raw?: Readonly<Record<string, unknown>>;
}

export interface ZoomRegion {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface ZoomResult {
  readonly windowId: number;
  readonly pid: number;
  readonly appName: string;
  readonly region: ZoomRegion;
  readonly width: number;
  readonly height: number;
  readonly mimeType: string;
  readonly fromZoomReady: true;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface AppMoveCursorOptions {
  readonly cursorId?: string;
}

export interface DesktopStateOptions extends ObservationOptions {
  readonly maxDimension?: number;
}

export interface DesktopScreenshotResult {
  readonly captureId: string;
  readonly width: number;
  readonly height: number;
  readonly originalWidth?: number;
  readonly originalHeight?: number;
  readonly screenWidth?: number;
  readonly screenHeight?: number;
  readonly scale: number;
  readonly mimeType: string;
}

export interface ScreenSizeResult {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface CursorPositionResult {
  readonly x: number;
  readonly y: number;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface DesktopMoveCursorOptions {
  readonly foreground?: boolean;
  readonly cursorId?: string;
  readonly overlayOnly?: boolean;
}

export interface DesktopClickOptions {
  readonly button?: "left" | "right" | "middle";
  readonly count?: number;
  readonly modifiers?: readonly string[];
  readonly foreground?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface DesktopTypeTextOptions {
  readonly delayMs?: number;
  readonly literal?: boolean;
  readonly foreground?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface DesktopPressKeyOptions {
  readonly modifiers?: readonly string[];
  readonly foreground?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface DesktopHotkeyOptions {
  readonly foreground?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface DesktopScrollOptions {
  readonly direction: "up" | "down" | "left" | "right";
  readonly amount?: number;
  readonly by?: "line" | "page";
  readonly foreground?: boolean;
  readonly postActionWait?: "default" | "none";
}

export interface DesktopActionResult {
  readonly delivered: boolean;
  readonly effect: "confirmed" | "unverifiable";
  readonly deliveryMode: "background" | "foreground";
  readonly action: string;
  readonly target: Record<string, unknown>;
  readonly message?: string;
  readonly nextObservation?: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface ParseVisualRegionsOptions extends ObservationOptions {
  readonly kinds?: readonly ("text" | "icon")[];
  readonly maxRegions?: number;
  readonly minConfidence?: number;
}

export interface VisualRegionsResult {
  readonly captureId: string;
  readonly regions: readonly Readonly<Record<string, unknown>>[];
  readonly count: number;
  readonly raw?: Readonly<Record<string, unknown>>;
}

export interface CreateDisplayOptions {
  readonly width?: number;
  readonly height?: number;
  readonly name?: string;
}

export interface VirtualDisplayInfo {
  readonly displayId: number;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly x?: number;
  readonly y?: number;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface RemoveDisplayResult {
  readonly removed: boolean;
  readonly displayId: number;
  readonly message?: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface ClipboardReadOptions {
  readonly includeText?: boolean;
}

export interface ClipboardReadResult {
  readonly types: readonly string[];
  readonly text?: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface ClipboardWritePayload {
  readonly text?: string;
  readonly imagePath?: string;
  readonly filePath?: string;
}

export interface ClipboardWriteResult {
  readonly written: boolean;
  readonly kind: "text" | "image" | "file";
  readonly types: readonly string[];
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface DesktopApi {
  getState(options?: DesktopStateOptions): Promise<DesktopScreenshotResult>;
  getScreenSize(): Promise<ScreenSizeResult>;
  getCursorPosition(): Promise<CursorPositionResult>;
  moveCursor(
    x: number,
    y: number,
    options?: DesktopMoveCursorOptions,
  ): Promise<DesktopActionResult>;
  click(
    target: CoordinateTarget,
    options?: DesktopClickOptions,
  ): Promise<DesktopActionResult>;
  typeText(
    text: string,
    options?: DesktopTypeTextOptions,
  ): Promise<DesktopActionResult>;
  pressKey(
    key: string,
    options?: DesktopPressKeyOptions,
  ): Promise<DesktopActionResult>;
  hotkey(
    keys: readonly string[],
    options?: DesktopHotkeyOptions,
  ): Promise<DesktopActionResult>;
  scroll(
    target: CoordinateTarget,
    options: DesktopScrollOptions,
  ): Promise<DesktopActionResult>;
  drag(
    from: CoordinateTarget,
    to: CoordinateTarget | RelativePointTarget,
    options?: AppDragOptions,
  ): Promise<DesktopActionResult>;
}

export interface DisplaysApi {
  create(options?: CreateDisplayOptions): Promise<VirtualDisplayInfo>;
  list(): Promise<readonly VirtualDisplayInfo[]>;
  remove(displayId: number): Promise<RemoveDisplayResult>;
}

export interface ClipboardApi {
  read(options?: ClipboardReadOptions): Promise<ClipboardReadResult>;
  write(payload: ClipboardWritePayload): Promise<ClipboardWriteResult>;
}

export interface NamespaceResult {
  readonly ok: boolean;
  readonly text?: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

export interface GuideResult {
  readonly topic?: string;
  readonly text: string;
  readonly topics?: readonly string[];
  readonly data?: Readonly<Record<string, unknown>>;
}

export interface CheckPermissionsOptions {
  readonly prompt?: boolean;
  readonly probeDirectCapture?: boolean;
}

export interface HealthReportOptions {
  readonly include?: readonly string[];
  readonly skip?: readonly string[];
}

export interface InstallExtensionOptions {
  readonly confirm?: boolean;
}

export interface StartRecordingOptions {
  readonly outputDir: string;
  readonly includeAccessibilityTree?: boolean;
  readonly recordVideo?: boolean;
  readonly redactValues?: readonly string[];
  readonly stateTimeoutMs?: number;
}

export interface CursorMotionOptions {
  readonly style?: string;
  readonly timing?: string;
  readonly effects?: Readonly<Record<string, unknown>>;
  readonly arcFlow?: number;
  readonly arcSize?: number;
  readonly dwellAfterClickMs?: number;
  readonly endHandle?: number;
  readonly glideDurationMs?: number;
  readonly idleHideMs?: number;
  readonly spring?: number;
  readonly startHandle?: number;
  readonly turnRadius?: number;
  readonly [key: string]: unknown;
}

export interface CursorThemeOptions {
  readonly reducedMotion?: "auto" | "on" | "off";
}

export interface StartSessionOptions {
  readonly session?: string;
  readonly captureScope?: "auto" | "window" | "desktop";
  readonly cursorBadge?: Readonly<Record<string, unknown>>;
  readonly cursorMotion?: CursorMotionOptions;
  readonly cursorTheme?: Readonly<Record<string, unknown>>;
}

export interface ListSessionsOptions {
  readonly cursor?: string;
  readonly limit?: number;
}

export interface DriverToolSummary {
  readonly name: string;
  readonly description?: string;
}

export interface DriverToolDescription extends DriverToolSummary {
  readonly inputSchema?: Readonly<Record<string, unknown>>;
}

export interface DriverCallOptions extends ObservationOptions {}

export interface DriverCallResult {
  readonly toolName: string;
  readonly ok: boolean;
  readonly isError: boolean;
  readonly text?: string;
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly imageCount: number;
}

export interface SystemApi {
  checkPermissions(options?: CheckPermissionsOptions): Promise<NamespaceResult>;
  healthReport(options?: HealthReportOptions): Promise<NamespaceResult>;
  getConfig(): Promise<NamespaceResult>;
  setConfig(patch: Readonly<Record<string, unknown>>): Promise<NamespaceResult>;
  getGuide(topic?: string): Promise<GuideResult>;
  checkForUpdate(): Promise<NamespaceResult>;
  installExtension(
    name: string,
    options?: InstallExtensionOptions,
  ): Promise<NamespaceResult>;
}

export interface RecordingApi {
  start(options: StartRecordingOptions): Promise<NamespaceResult>;
  stop(): Promise<NamespaceResult>;
  state(): Promise<NamespaceResult>;
}

export interface CursorApi {
  getState(): Promise<NamespaceResult>;
  setEnabled(enabled: boolean): Promise<NamespaceResult>;
  setMotion(options: CursorMotionOptions): Promise<NamespaceResult>;
  setTheme(
    themeId: string,
    options?: CursorThemeOptions,
  ): Promise<NamespaceResult>;
  setBadge(showSessionLabel: boolean): Promise<NamespaceResult>;
}

export interface SessionsApi {
  start(options?: StartSessionOptions): Promise<NamespaceResult>;
  current(sessionLabel?: string): Promise<NamespaceResult>;
  list(options?: ListSessionsOptions): Promise<NamespaceResult>;
}

export interface DriverDynamicApi {
  list(): Promise<readonly DriverToolSummary[]>;
  describe(toolName: string): Promise<DriverToolDescription>;
  call(
    toolName: string,
    args?: Readonly<Record<string, unknown>>,
    options?: DriverCallOptions,
  ): Promise<DriverCallResult>;
}

export interface ReadPageOptions extends ObservationOptions {
  readonly action: "get_text" | "query_dom";
  readonly cssSelector?: string;
  readonly attributes?: readonly string[];
}

export interface ReadPageResult {
  readonly action: "get_text" | "query_dom";
  readonly windowId: number;
  readonly pid: number;
  readonly appName: string;
  readonly source?: string;
  readonly text?: string;
  readonly elements?: readonly Readonly<Record<string, unknown>>[];
  readonly truncated?: boolean;
  readonly fallbackError?: string;
  readonly raw?: Readonly<Record<string, unknown>>;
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
  readonly details?: Readonly<Record<string, unknown>>;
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

export type TabElementRefTarget =
  | PageElementLocator
  | string
  | { readonly ref: string };

export type TabClickTarget = TabElementRefTarget | CoordinateTarget;

export interface TabClickOptions {
  readonly foreground?: boolean;
  readonly inputRoute?: "trusted" | "dom_event";
}

export interface TabPointerOptions {
  readonly foreground?: boolean;
  readonly inputRoute?: "trusted" | "dom_event";
}

export type TabDragDestination =
  | TabElementRefTarget
  | CoordinateTarget
  | RelativePointTarget;

export interface TabSelectOption {
  readonly label?: string;
  readonly value?: string;
}

export type TabDialogAction = "inspect" | "accept" | "dismiss";

export interface TabDialogOptions {
  readonly dialogId?: string;
  readonly promptText?: string;
  readonly foreground?: boolean;
}

export interface TabDialogResult {
  readonly action: TabDialogAction;
  readonly tabId: string;
  readonly windowId: number;
  readonly open: boolean;
  readonly dialogId?: string;
  readonly type?: string;
  readonly message?: string;
  readonly defaultPrompt?: string;
  readonly resolved?: boolean;
  readonly deliveryMode: "background" | "foreground";
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface TabDownloadOptions {
  readonly destinationRoot: string;
  readonly timeoutMs?: number;
}

export type TabMotionPolicyMode = "reduce" | "default";

export interface TabTypeOptions {
  readonly replace?: boolean;
  readonly mode?: "insert_text" | "keystrokes";
}

export type TabScrollTarget =
  | "viewport"
  | { readonly kind: "viewport" }
  | TabElementRefTarget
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
  readonly dialog?: Readonly<Record<string, unknown>>;
  readonly details?: Readonly<Record<string, unknown>>;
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
  doubleClick(
    target: AppClickTarget,
    options?: AppDoubleClickOptions,
  ): Promise<NativeActionResult>;
  rightClick(
    target: AppClickTarget,
    options?: AppRightClickOptions,
  ): Promise<NativeActionResult>;
  typeText(
    text: string,
    options?: InputActionOptions,
  ): Promise<NativeActionResult>;
  pressKey(
    key: string,
    options?: PressKeyOptions,
  ): Promise<NativeActionResult>;
  hotkey(
    keys: readonly string[],
    options?: AppHotkeyOptions,
  ): Promise<NativeActionResult>;
  setValue(
    target: AppElementRefTarget,
    value: string,
    options?: SetValueOptions,
  ): Promise<NativeActionResult>;
  invokeMenu(
    path: readonly string[],
    options?: InvokeMenuOptions,
  ): Promise<NativeActionResult>;
  scroll(options: AppScrollOptions): Promise<NativeActionResult>;
  scroll(
    target: AppClickTarget | null | undefined,
    options: AppScrollOptions,
  ): Promise<NativeActionResult>;
  drag(
    from: CoordinateTarget | ZoomCoordinateTarget,
    to: AppDragEndpoint,
    options?: AppDragOptions,
  ): Promise<NativeActionResult>;
  bringToFront(): Promise<NativeActionResult>;
  setFrame(frame: WindowBounds): Promise<NativeActionResult>;
  kill(): Promise<NativeActionResult>;
  verifyState(
    expect: readonly VerifyStatePredicate[],
    options?: VerifyStateOptions,
  ): Promise<VerifyStateResult>;
  readPage(options: ReadPageOptions): Promise<ReadPageResult>;
  moveCursor(
    x: number,
    y: number,
    options?: AppMoveCursorOptions,
  ): Promise<NativeActionResult>;
  zoom(
    region: ZoomRegion,
    options?: ObservationOptions,
  ): Promise<ZoomResult>;
  driverCall(
    toolName: string,
    args?: Readonly<Record<string, unknown>>,
    options?: DriverCallOptions,
  ): Promise<DriverCallResult>;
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
    target: TabElementRefTarget,
    text: string,
    options?: TabTypeOptions,
  ): Promise<TabActionResult>;
  scroll(
    target?: TabScrollTarget,
    options?: TabScrollOptions,
  ): Promise<TabActionResult>;
  select(
    target: TabElementRefTarget,
    option: TabSelectOption,
  ): Promise<TabActionResult>;
  dialog(
    action: TabDialogAction,
    options?: TabDialogOptions,
  ): Promise<TabDialogResult>;
  setInputFiles(
    target: TabElementRefTarget,
    files: readonly string[],
  ): Promise<TabActionResult>;
  download(
    target: TabElementRefTarget,
    options: TabDownloadOptions,
  ): Promise<TabActionResult>;
  hover(
    target: TabClickTarget,
    options?: TabPointerOptions,
  ): Promise<TabActionResult>;
  rightClick(
    target: TabClickTarget,
    options?: TabPointerOptions,
  ): Promise<TabActionResult>;
  doubleClick(
    target: TabClickTarget,
    options?: TabPointerOptions,
  ): Promise<TabActionResult>;
  drag(
    from: TabClickTarget,
    to: TabDragDestination,
    options?: TabPointerOptions,
  ): Promise<TabActionResult>;
  setMotionPolicy(mode: TabMotionPolicyMode): Promise<TabActionResult>;
  driverCall(
    toolName: string,
    args?: Readonly<Record<string, unknown>>,
    options?: DriverCallOptions,
  ): Promise<DriverCallResult>;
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
  metrics(): Promise<SessionMetricsSnapshot>;
  getState(options?: ObservationOptions): Promise<DesktopDiscoveryState>;
  listApps(options?: ListAppsOptions): Promise<readonly AppInfo[]>;
  listWindows(options?: ListWindowsOptions): Promise<readonly WindowInfo[]>;
  getApp(target: string | AppTarget): Promise<AppHandle | AmbiguousAppResult>;
  launch(
    target: string | LaunchAppTarget,
    options?: LaunchAppOptions,
  ): Promise<AppHandle>;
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
  parseVisualRegions(
    captureId: string,
    options?: ParseVisualRegionsOptions,
  ): Promise<VisualRegionsResult>;
  readonly desktop: DesktopApi;
  readonly displays: DisplaysApi;
  readonly clipboard: ClipboardApi;
  readonly system: SystemApi;
  readonly recording: RecordingApi;
  readonly cursor: CursorApi;
  readonly sessions: SessionsApi;
  readonly driver: DriverDynamicApi;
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
    doubleClick: (target: AppClickTarget, options?: AppDoubleClickOptions) =>
      rpc("app.doubleClick", [
        handleId,
        target,
        options ?? {},
      ]) as Promise<NativeActionResult>,
    rightClick: (target: AppClickTarget, options?: AppRightClickOptions) =>
      rpc("app.rightClick", [
        handleId,
        target,
        options ?? {},
      ]) as Promise<NativeActionResult>,
    typeText: (text: string, options?: InputActionOptions) =>
      rpc("app.typeText", [handleId, text, options ?? {}]) as Promise<NativeActionResult>,
    pressKey: (key: string, options?: PressKeyOptions) =>
      rpc("app.pressKey", [handleId, key, options ?? {}]) as Promise<NativeActionResult>,
    hotkey: (keys: readonly string[], options?: AppHotkeyOptions) =>
      rpc("app.hotkey", [handleId, keys, options ?? {}]) as Promise<NativeActionResult>,
    setValue: (
      target: AppElementRefTarget,
      value: string,
      options?: SetValueOptions,
    ) =>
      rpc("app.setValue", [
        handleId,
        target,
        value,
        options ?? {},
      ]) as Promise<NativeActionResult>,
    invokeMenu: (path: readonly string[], options?: InvokeMenuOptions) =>
      rpc("app.invokeMenu", [
        handleId,
        path,
        options ?? {},
      ]) as Promise<NativeActionResult>,
    scroll: (
      targetOrOptions: AppClickTarget | AppScrollOptions | null | undefined,
      maybeOptions?: AppScrollOptions,
    ) => {
      if (maybeOptions !== undefined) {
        return rpc("app.scroll", [
          handleId,
          targetOrOptions,
          maybeOptions,
        ]) as Promise<NativeActionResult>;
      }
      return rpc("app.scroll", [
        handleId,
        null,
        targetOrOptions ?? {},
      ]) as Promise<NativeActionResult>;
    },
    drag: (
      from: CoordinateTarget | ZoomCoordinateTarget,
      to: AppDragEndpoint,
      options?: AppDragOptions,
    ) =>
      rpc("app.drag", [
        handleId,
        from,
        to,
        options ?? {},
      ]) as Promise<NativeActionResult>,
    bringToFront: () =>
      rpc("app.bringToFront", [handleId]) as Promise<NativeActionResult>,
    setFrame: (frame: WindowBounds) =>
      rpc("app.setFrame", [handleId, frame]) as Promise<NativeActionResult>,
    kill: () => rpc("app.kill", [handleId]) as Promise<NativeActionResult>,
    verifyState: async (
      expect: readonly VerifyStatePredicate[],
      options?: VerifyStateOptions,
    ) =>
      markIfObserved(
        await rpc("app.verifyState", [handleId, expect, options ?? {}]),
      ) as VerifyStateResult,
    readPage: async (options: ReadPageOptions) =>
      markIfObserved(
        await rpc("app.readPage", [handleId, options]),
      ) as ReadPageResult,
    moveCursor: (
      x: number,
      y: number,
      options?: AppMoveCursorOptions,
    ) =>
      rpc("app.moveCursor", [
        handleId,
        x,
        y,
        options ?? {},
      ]) as Promise<NativeActionResult>,
    zoom: async (region: ZoomRegion, options?: ObservationOptions) =>
      markIfObserved(
        await rpc("app.zoom", [handleId, region, options ?? {}]),
      ) as ZoomResult,
    driverCall: async (
      toolName: string,
      args?: Readonly<Record<string, unknown>>,
      options?: DriverCallOptions,
    ) =>
      markIfObserved(
        await rpc("app.driverCall", [handleId, toolName, args ?? {}, options ?? {}]),
      ) as DriverCallResult,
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
    select: (target: TabElementRefTarget, option: TabSelectOption) =>
      rpc("tab.select", [handleId, target, option]) as Promise<TabActionResult>,
    dialog: (action: TabDialogAction, options?: TabDialogOptions) =>
      rpc("tab.dialog", [
        handleId,
        action,
        options ?? {},
      ]) as Promise<TabDialogResult>,
    setInputFiles: (target: TabElementRefTarget, files: readonly string[]) =>
      rpc("tab.setInputFiles", [
        handleId,
        target,
        files,
      ]) as Promise<TabActionResult>,
    download: (target: TabElementRefTarget, options: TabDownloadOptions) =>
      rpc("tab.download", [
        handleId,
        target,
        options,
      ]) as Promise<TabActionResult>,
    hover: (target: TabClickTarget, options?: TabPointerOptions) =>
      rpc("tab.hover", [handleId, target, options ?? {}]) as Promise<TabActionResult>,
    rightClick: (target: TabClickTarget, options?: TabPointerOptions) =>
      rpc("tab.rightClick", [
        handleId,
        target,
        options ?? {},
      ]) as Promise<TabActionResult>,
    doubleClick: (target: TabClickTarget, options?: TabPointerOptions) =>
      rpc("tab.doubleClick", [
        handleId,
        target,
        options ?? {},
      ]) as Promise<TabActionResult>,
    drag: (
      from: TabClickTarget,
      to: TabDragDestination,
      options?: TabPointerOptions,
    ) =>
      rpc("tab.drag", [
        handleId,
        from,
        to,
        options ?? {},
      ]) as Promise<TabActionResult>,
    setMotionPolicy: (mode: TabMotionPolicyMode) =>
      rpc("tab.setMotionPolicy", [handleId, mode]) as Promise<TabActionResult>,
    driverCall: async (
      toolName: string,
      args?: Readonly<Record<string, unknown>>,
      options?: DriverCallOptions,
    ) =>
      markIfObserved(
        await rpc("tab.driverCall", [handleId, toolName, args ?? {}, options ?? {}]),
      ) as DriverCallResult,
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
    metrics: async () => (await rpc("cua.metrics", [])) as SessionMetricsSnapshot,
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
    launch: async (
      target: string | LaunchAppTarget,
      options?: LaunchAppOptions,
    ) =>
      hydrateHandle(
        rpc,
        await rpc("cua.launch", [target, options ?? {}]),
      ) as AppHandle,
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
    parseVisualRegions: async (
      captureId: string,
      options?: ParseVisualRegionsOptions,
    ) =>
      markIfObserved(
        await rpc("cua.parseVisualRegions", [captureId, options ?? {}]),
      ) as VisualRegionsResult,
    desktop: Object.freeze({
      getState: async (options?: DesktopStateOptions) =>
        markIfObserved(
          await rpc("desktop.getState", [options ?? {}]),
        ) as DesktopScreenshotResult,
      getScreenSize: async () =>
        (await rpc("desktop.getScreenSize", [])) as ScreenSizeResult,
      getCursorPosition: async () =>
        (await rpc("desktop.getCursorPosition", [])) as CursorPositionResult,
      moveCursor: (
        x: number,
        y: number,
        options?: DesktopMoveCursorOptions,
      ) =>
        rpc("desktop.moveCursor", [
          x,
          y,
          options ?? {},
        ]) as Promise<DesktopActionResult>,
      click: (target: CoordinateTarget, options?: DesktopClickOptions) =>
        rpc("desktop.click", [target, options ?? {}]) as Promise<DesktopActionResult>,
      typeText: (text: string, options?: DesktopTypeTextOptions) =>
        rpc("desktop.typeText", [text, options ?? {}]) as Promise<DesktopActionResult>,
      pressKey: (key: string, options?: DesktopPressKeyOptions) =>
        rpc("desktop.pressKey", [key, options ?? {}]) as Promise<DesktopActionResult>,
      hotkey: (keys: readonly string[], options?: DesktopHotkeyOptions) =>
        rpc("desktop.hotkey", [keys, options ?? {}]) as Promise<DesktopActionResult>,
      scroll: (target: CoordinateTarget, options: DesktopScrollOptions) =>
        rpc("desktop.scroll", [target, options]) as Promise<DesktopActionResult>,
      drag: (
        from: CoordinateTarget,
        to: CoordinateTarget | RelativePointTarget,
        options?: AppDragOptions,
      ) =>
        rpc("desktop.drag", [from, to, options ?? {}]) as Promise<DesktopActionResult>,
    }),
    displays: Object.freeze({
      create: async (options?: CreateDisplayOptions) =>
        (await rpc("displays.create", [options ?? {}])) as VirtualDisplayInfo,
      list: async () =>
        (await rpc("displays.list", [])) as readonly VirtualDisplayInfo[],
      remove: async (displayId: number) =>
        (await rpc("displays.remove", [displayId])) as RemoveDisplayResult,
    }),
    clipboard: Object.freeze({
      read: async (options?: ClipboardReadOptions) =>
        (await rpc("clipboard.read", [options ?? {}])) as ClipboardReadResult,
      write: async (payload: ClipboardWritePayload) =>
        (await rpc("clipboard.write", [payload])) as ClipboardWriteResult,
    }),
    system: Object.freeze({
      checkPermissions: async (options?: CheckPermissionsOptions) =>
        (await rpc("system.checkPermissions", [options ?? {}])) as NamespaceResult,
      healthReport: async (options?: HealthReportOptions) =>
        (await rpc("system.healthReport", [options ?? {}])) as NamespaceResult,
      getConfig: async () =>
        (await rpc("system.getConfig", [])) as NamespaceResult,
      setConfig: async (patch: Readonly<Record<string, unknown>>) =>
        (await rpc("system.setConfig", [patch])) as NamespaceResult,
      getGuide: async (topic?: string) =>
        (await rpc("system.getGuide", [topic])) as GuideResult,
      checkForUpdate: async () =>
        (await rpc("system.checkForUpdate", [])) as NamespaceResult,
      installExtension: async (name: string, options?: InstallExtensionOptions) =>
        (await rpc("system.installExtension", [
          name,
          options ?? {},
        ])) as NamespaceResult,
    }),
    recording: Object.freeze({
      start: async (options: StartRecordingOptions) =>
        (await rpc("recording.start", [options])) as NamespaceResult,
      stop: async () => (await rpc("recording.stop", [])) as NamespaceResult,
      state: async () => (await rpc("recording.state", [])) as NamespaceResult,
    }),
    cursor: Object.freeze({
      getState: async () =>
        (await rpc("cursor.getState", [])) as NamespaceResult,
      setEnabled: async (enabled: boolean) =>
        (await rpc("cursor.setEnabled", [enabled])) as NamespaceResult,
      setMotion: async (options: CursorMotionOptions) =>
        (await rpc("cursor.setMotion", [options])) as NamespaceResult,
      setTheme: async (themeId: string, options?: CursorThemeOptions) =>
        (await rpc("cursor.setTheme", [themeId, options ?? {}])) as NamespaceResult,
      setBadge: async (showSessionLabel: boolean) =>
        (await rpc("cursor.setBadge", [showSessionLabel])) as NamespaceResult,
    }),
    sessions: Object.freeze({
      start: async (options?: StartSessionOptions) =>
        (await rpc("sessions.start", [options ?? {}])) as NamespaceResult,
      current: async (sessionLabel?: string) =>
        (await rpc("sessions.current", [sessionLabel])) as NamespaceResult,
      list: async (options?: ListSessionsOptions) =>
        (await rpc("sessions.list", [options ?? {}])) as NamespaceResult,
    }),
    driver: Object.freeze({
      list: async () =>
        (await rpc("driver.list", [])) as readonly DriverToolSummary[],
      describe: async (toolName: string) =>
        (await rpc("driver.describe", [toolName])) as DriverToolDescription,
      call: async (
        toolName: string,
        args?: Readonly<Record<string, unknown>>,
        options?: DriverCallOptions,
      ) =>
        markIfObserved(
          await rpc("driver.call", [toolName, args ?? {}, options ?? {}]),
        ) as DriverCallResult,
    }),
  });
}

export function formatHelpGuide(
  capabilities?: DriverCapabilities,
  driverError?: string,
): string {
  const lines = ["cua-repl API:"];

  if (!capabilities || capabilities.discovery) {
    lines.push(
      "- Discovery: cua.getState(opts?), cua.listApps(opts?), cua.listWindows(opts?), cua.help(), cua.metrics()",
    );
  }
  if (!capabilities || capabilities.nativeApps) {
    const launchPart =
      !capabilities || capabilities.launchApp ? ", cua.launch(target, opts?)" : "";
    lines.push(`- Native apps: cua.getApp(target)${launchPart}`);
    const screenshotPart =
      !capabilities || capabilities.screenshots
        ? ", app.getScreenshot(opts?), app.getAXStateAndScreenshot(opts?)"
        : "";
    lines.push(
      `  app.getAXState(opts?), app.waitFor(cond, opts?)${screenshotPart}, app.click(target, opts?), app.typeText(text, opts?), app.pressKey(key, opts?)`,
    );
    const hasTool = (name: string) =>
      !capabilities || capabilities.availableTools.has(name);
    const extendedNative: string[] = [];
    if (hasTool("double_click")) extendedNative.push("app.doubleClick(target, opts?)");
    if (hasTool("right_click")) extendedNative.push("app.rightClick(target, opts?)");
    if (hasTool("hotkey")) extendedNative.push("app.hotkey(keys, opts?)");
    if (hasTool("set_value")) extendedNative.push("app.setValue(ref, value, opts?)");
    if (hasTool("invoke_menu")) extendedNative.push("app.invokeMenu(path, opts?)");
    if (hasTool("scroll")) extendedNative.push("app.scroll(target?, opts)");
    if (hasTool("drag")) extendedNative.push("app.drag(from, to, opts?)");
    if (hasTool("bring_to_front")) extendedNative.push("app.bringToFront()");
    if (hasTool("set_window_frame")) extendedNative.push("app.setFrame(frame)");
    if (hasTool("kill_app")) extendedNative.push("app.kill()");
    if (hasTool("verify_state")) extendedNative.push("app.verifyState(expect, opts?)");
    if (hasTool("page")) extendedNative.push("app.readPage(opts)");
    if (hasTool("move_cursor")) extendedNative.push("app.moveCursor(x, y, opts?)");
    if (hasTool("zoom")) extendedNative.push("app.zoom({ x1, y1, x2, y2 }, opts?)");
    if (extendedNative.length > 0) {
      lines.push(`  ${extendedNative.join(", ")}`);
    }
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
    const hasTool = (name: string) =>
      !capabilities || capabilities.availableTools.has(name);
    const extendedBrowser: string[] = [];
    if (hasTool("browser_select")) extendedBrowser.push("tab.select(target, opt)");
    if (hasTool("browser_dialog")) extendedBrowser.push("tab.dialog(action, opts?)");
    if (hasTool("browser_set_input_files")) extendedBrowser.push("tab.setInputFiles(target, files)");
    if (hasTool("browser_download")) extendedBrowser.push("tab.download(target, opts)");
    if (hasTool("browser_pointer")) {
      extendedBrowser.push(
        "tab.hover(target, opts?)",
        "tab.rightClick(target, opts?)",
        "tab.doubleClick(target, opts?)",
        "tab.drag(from, to, opts?)",
      );
    }
    if (hasTool("browser_motion_policy")) extendedBrowser.push("tab.setMotionPolicy(mode)");
    if (extendedBrowser.length > 0) {
      lines.push(`  ${extendedBrowser.join(", ")}`);
    }
  }

  const hasToolGlobal = (name: string) =>
    !capabilities || capabilities.availableTools.has(name);
  const desktopParts: string[] = [];
  if (hasToolGlobal("get_desktop_state")) desktopParts.push("cua.desktop.getState(opts?)");
  if (hasToolGlobal("get_screen_size")) desktopParts.push("cua.desktop.getScreenSize()");
  if (hasToolGlobal("get_cursor_position")) desktopParts.push("cua.desktop.getCursorPosition()");
  if (hasToolGlobal("move_cursor")) desktopParts.push("cua.desktop.moveCursor(x, y, opts?)");
  if (hasToolGlobal("click")) {
    desktopParts.push("cua.desktop.click/typeText/pressKey/hotkey/scroll/drag(...)");
  }
  if (hasToolGlobal("parse_visual_regions")) {
    desktopParts.push("cua.parseVisualRegions(captureId, opts?)");
  }
  if (desktopParts.length > 0) {
    lines.push(`- Desktop & Vision: ${desktopParts.join(", ")}`);
  }
  if (hasToolGlobal("agent_display")) {
    lines.push("- Displays: cua.displays.create(opts?), cua.displays.list(), cua.displays.remove(displayId)");
  }
  if (hasToolGlobal("clipboard_read") || hasToolGlobal("clipboard_write")) {
    lines.push("- Clipboard: cua.clipboard.read({ includeText? }), cua.clipboard.write({ text | imagePath | filePath })");
  }
  const systemTools = [
    "check_permissions",
    "health_report",
    "get_config",
    "set_config",
    "get_guide",
    "check_for_update",
    "install_extension",
  ];
  if (systemTools.some((t) => hasToolGlobal(t))) {
    lines.push(
      "- System: cua.system.checkPermissions/healthReport/getConfig/setConfig/getGuide/checkForUpdate/installExtension",
    );
  }
  if (
    hasToolGlobal("start_recording") ||
    hasToolGlobal("stop_recording") ||
    hasToolGlobal("get_recording_state")
  ) {
    lines.push("- Recording: cua.recording.start(opts), cua.recording.stop(), cua.recording.state()");
  }
  if (hasToolGlobal("get_agent_cursor_state") || hasToolGlobal("set_agent_cursor_enabled")) {
    lines.push(
      "- Cursor: cua.cursor.getState/setEnabled/setMotion/setTheme/setBadge",
    );
  }
  if (
    hasToolGlobal("start_session") ||
    hasToolGlobal("get_session") ||
    hasToolGlobal("list_sessions")
  ) {
    lines.push("- Sessions: cua.sessions.start(opts?), cua.sessions.current(), cua.sessions.list(opts?)");
  }
  lines.push(
    "- Dynamic driver bridge: cua.driver.list(), cua.driver.describe(tool), cua.driver.call(tool, args?, opts?), app.driverCall(...), tab.driverCall(...)",
  );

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
