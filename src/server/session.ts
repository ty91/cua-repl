import {
  formatHelpGuide,
  type AppClickOptions,
  type AppClickTarget,
  type AppDoubleClickOptions,
  type AppDragEndpoint,
  type AppDragOptions,
  type AppElementRefTarget,
  type AppHotkeyOptions,
  type AppMoveCursorOptions,
  type AppRightClickOptions,
  type AppScrollOptions,
  type AppTarget,
  type AXStateOptions,
  type BrowserTarget,
  type CheckPermissionsOptions,
  type ClipboardReadOptions,
  type ClipboardWritePayload,
  type CoordinateTarget,
  type CreateDisplayOptions,
  type CursorMotionOptions,
  type CursorThemeOptions,
  type DesktopClickOptions,
  type DesktopHotkeyOptions,
  type DesktopMoveCursorOptions,
  type DesktopPressKeyOptions,
  type DesktopScrollOptions,
  type DesktopStateOptions,
  type DesktopTypeTextOptions,
  type DriverCallOptions,
  type HealthReportOptions,
  type InputActionOptions,
  type InstallExtensionOptions,
  type InvokeMenuOptions,
  type LaunchAppOptions,
  type LaunchAppTarget,
  type ListAppsOptions,
  type ListSessionsOptions,
  type ListWindowsOptions,
  type ObservationOptions,
  type PageElementLocator,
  type ParseVisualRegionsOptions,
  type PrepareBrowserOptions,
  type PressKeyOptions,
  type ReadPageOptions,
  type RelativePointTarget,
  type ScreenshotOptions,
  type SetValueOptions,
  type StartRecordingOptions,
  type StartSessionOptions,
  type TabClickOptions,
  type TabClickTarget,
  type TabCondition,
  type TabDialogAction,
  type TabDialogOptions,
  type TabDownloadOptions,
  type TabDragDestination,
  type TabElementRefTarget,
  type TabGetByRoleOptions,
  type TabMotionPolicyMode,
  type TabPointerOptions,
  type TabScreenshotOptions,
  type TabScrollOptions,
  type TabScrollTarget,
  type TabSelectOption,
  type TabStateOptions,
  type TabTarget,
  type TabTypeOptions,
  type TabWaitForOptions,
  type VerifyStateOptions,
  type VerifyStatePredicate,
  type WaitForOptions,
  type WindowBounds,
  type ZoomCoordinateTarget,
  type ZoomRegion,
} from "../api/cua.ts";
import { BrowserManager } from "../driver/browser.ts";
import { CuaDriverClient, type DriverBridge } from "../driver/client.ts";
import { DesktopManager } from "../driver/desktop.ts";
import { NamespacesManager } from "../driver/namespaces.ts";
import {
  fetchApps,
  fetchDesktopState,
  fetchWindows,
  formatDesktopStateText,
} from "../driver/discovery.ts";
import { NativeAppManager } from "../driver/native-app.ts";
import type { AXCondition } from "../driver/native-ax.ts";
import { SessionMetrics, type CellMetric } from "../telemetry/metrics.ts";
import {
  WorkerHost,
  type WorkerEvalResult,
  type WorkerHostLimits,
} from "../worker/host.ts";
import type { EmittedObservation } from "../worker/protocol.ts";
import { DEFAULT_OUTPUT_LIMITS, type OutputLimits } from "./limits.ts";

export interface ReplSessionOptions {
  readonly driver?: DriverBridge;
  readonly driverCommand?: string;
  readonly driverArgs?: readonly string[];
  readonly workerLimits?: Partial<WorkerHostLimits>;
  readonly outputLimits?: Partial<OutputLimits>;
  readonly serverStartedAtMs?: number;
}

export interface CellExecutionOutput {
  readonly ok: boolean;
  readonly initializedContext: boolean;
  readonly includeApiGuide: boolean;
  readonly apiGuideText?: string;
  readonly valueText?: string;
  readonly hasValue: boolean;
  readonly logs: readonly string[];
  readonly observations: readonly EmittedObservation[];
  readonly errorText?: string;
  readonly metric: CellMetric;
}

function asOptions<T extends object>(value: unknown): T {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as T;
  }
  return {} as T;
}

function asHandleId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Invalid handle identifier.");
  }
  return value;
}

export class ReplSession {
  readonly metrics: SessionMetrics;
  readonly outputLimits: OutputLimits;
  private readonly driver: DriverBridge;
  private readonly worker: WorkerHost;
  private readonly nativeApps: NativeAppManager;
  private readonly browsers: BrowserManager;
  private readonly desktop: DesktopManager;
  private readonly namespaces: NamespacesManager;
  private hasShownGuide = false;
  private currentCellObservations: EmittedObservation[] = [];

  constructor(options: ReplSessionOptions = {}) {
    this.metrics = new SessionMetrics(options.serverStartedAtMs);
    this.outputLimits = { ...DEFAULT_OUTPUT_LIMITS, ...options.outputLimits };
    this.driver =
      options.driver ??
      new CuaDriverClient({
        ...(options.driverCommand !== undefined
          ? { command: options.driverCommand }
          : {}),
        ...(options.driverArgs !== undefined ? { args: options.driverArgs } : {}),
        metrics: this.metrics,
      });
    const emit = (obs: EmittedObservation) => this.emitObservation(obs);
    this.nativeApps = new NativeAppManager(this.driver, emit);
    this.browsers = new BrowserManager(this.driver, emit);
    this.desktop = new DesktopManager(this.driver, emit, this.nativeApps);
    this.namespaces = new NamespacesManager(this.driver, emit);
    this.worker = new WorkerHost(
      (method, params) => this.handleWorkerRpc(method, params),
      options.workerLimits,
      () => this.metrics.recordWorkerSpawn(),
    );
  }

  private emitObservation(observation: EmittedObservation): void {
    this.currentCellObservations.push(observation);
  }

  private async handleWorkerRpc(
    method: string,
    params: readonly unknown[],
  ): Promise<unknown> {
    switch (method) {
      case "cua.help": {
        try {
          const caps = await this.driver.connect();
          return formatHelpGuide(caps);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          return formatHelpGuide(undefined, reason);
        }
      }
      case "cua.metrics":
        return this.metrics.snapshot();
      case "cua.listApps":
        return fetchApps(this.driver, asOptions<ListAppsOptions>(params[0]));
      case "cua.listWindows":
        return fetchWindows(
          this.driver,
          asOptions<ListWindowsOptions>(params[0]),
        );
      case "cua.getState": {
        const options = asOptions<ObservationOptions>(params[0]);
        const state = await fetchDesktopState(this.driver);
        if (options.emit !== false) {
          this.emitObservation({
            kind: "text",
            label: "state",
            text: formatDesktopStateText(state),
          });
          return { __cuaObserved: true, data: state };
        }
        return state;
      }
      case "cua.getApp":
        return this.nativeApps.getApp(params[0] as string | AppTarget);
      case "cua.launch":
        return this.nativeApps.launch(
          params[0] as string | LaunchAppTarget,
          asOptions<LaunchAppOptions>(params[1]),
        );
      case "app.getAXState":
        return this.nativeApps.getAXState(
          asHandleId(params[0]),
          asOptions<AXStateOptions>(params[1]),
        );
      case "app.emitLatestState":
        return this.nativeApps.emitLatestState(
          asHandleId(params[0]),
          asOptions<ObservationOptions>(params[1]),
        );
      case "app.waitFor":
        return this.nativeApps.waitFor(
          asHandleId(params[0]),
          params[1] as AXCondition,
          asOptions<WaitForOptions>(params[2]),
        );
      case "app.getScreenshot":
        return this.nativeApps.getScreenshot(
          asHandleId(params[0]),
          asOptions<ScreenshotOptions>(params[1]),
        );
      case "app.getAXStateAndScreenshot":
        return this.nativeApps.getAXStateAndScreenshot(
          asHandleId(params[0]),
          asOptions<AXStateOptions & ScreenshotOptions>(params[1]),
        );
      case "app.click":
        return this.nativeApps.click(
          asHandleId(params[0]),
          params[1] as AppClickTarget,
          asOptions<AppClickOptions>(params[2]),
        );
      case "app.doubleClick":
        return this.nativeApps.doubleClick(
          asHandleId(params[0]),
          params[1] as AppClickTarget,
          asOptions<AppDoubleClickOptions>(params[2]),
        );
      case "app.rightClick":
        return this.nativeApps.rightClick(
          asHandleId(params[0]),
          params[1] as AppClickTarget,
          asOptions<AppRightClickOptions>(params[2]),
        );
      case "app.typeText":
        return this.nativeApps.typeText(
          asHandleId(params[0]),
          String(params[1] ?? ""),
          asOptions<InputActionOptions>(params[2]),
        );
      case "app.pressKey":
        return this.nativeApps.pressKey(
          asHandleId(params[0]),
          String(params[1] ?? ""),
          asOptions<PressKeyOptions>(params[2]),
        );
      case "app.hotkey":
        return this.nativeApps.hotkey(
          asHandleId(params[0]),
          params[1] as readonly string[],
          asOptions<AppHotkeyOptions>(params[2]),
        );
      case "app.setValue":
        return this.nativeApps.setValue(
          asHandleId(params[0]),
          params[1] as AppElementRefTarget,
          String(params[2] ?? ""),
          asOptions<SetValueOptions>(params[3]),
        );
      case "app.invokeMenu":
        return this.nativeApps.invokeMenu(
          asHandleId(params[0]),
          params[1] as readonly string[],
          asOptions<InvokeMenuOptions>(params[2]),
        );
      case "app.scroll":
        return this.nativeApps.scroll(
          asHandleId(params[0]),
          params[1] as AppClickTarget | null | undefined,
          asOptions<AppScrollOptions>(params[2]),
        );
      case "app.drag":
        return this.nativeApps.drag(
          asHandleId(params[0]),
          params[1] as CoordinateTarget | ZoomCoordinateTarget,
          params[2] as AppDragEndpoint,
          asOptions<AppDragOptions>(params[3]),
        );
      case "app.bringToFront":
        return this.nativeApps.bringToFront(asHandleId(params[0]));
      case "app.setFrame":
        return this.nativeApps.setFrame(
          asHandleId(params[0]),
          params[1] as WindowBounds,
        );
      case "app.kill":
        return this.nativeApps.kill(asHandleId(params[0]));
      case "app.verifyState":
        return this.nativeApps.verifyState(
          asHandleId(params[0]),
          params[1] as readonly VerifyStatePredicate[],
          asOptions<VerifyStateOptions>(params[2]),
        );
      case "app.readPage":
        return this.nativeApps.readPage(
          asHandleId(params[0]),
          asOptions<ReadPageOptions>(params[1]),
        );
      case "app.moveCursor":
        return this.nativeApps.moveCursor(
          asHandleId(params[0]),
          Number(params[1]),
          Number(params[2]),
          asOptions<AppMoveCursorOptions>(params[3]),
        );
      case "app.zoom":
        return this.nativeApps.zoom(
          asHandleId(params[0]),
          params[1] as ZoomRegion,
          asOptions<ObservationOptions>(params[2]),
        );
      case "app.driverCall": {
        const identity = this.nativeApps.getHandleIdentity(asHandleId(params[0]));
        return this.namespaces.callDriverTool(
          String(params[1] ?? ""),
          asOptions<Record<string, unknown>>(params[2]),
          asOptions<DriverCallOptions>(params[3]),
          { pid: identity.pid, window_id: identity.windowId },
        );
      }
      case "cua.parseVisualRegions":
        return this.desktop.parseVisualRegions(
          String(params[0] ?? ""),
          asOptions<ParseVisualRegionsOptions>(params[1]),
        );
      case "desktop.getState":
        return this.desktop.getDesktopState(asOptions<DesktopStateOptions>(params[0]));
      case "desktop.getScreenSize":
        return this.desktop.getScreenSize();
      case "desktop.getCursorPosition":
        return this.desktop.getCursorPosition();
      case "desktop.moveCursor":
        return this.desktop.moveCursor(
          Number(params[0]),
          Number(params[1]),
          asOptions<DesktopMoveCursorOptions>(params[2]),
        );
      case "desktop.click":
        return this.desktop.click(
          params[0] as CoordinateTarget,
          asOptions<DesktopClickOptions>(params[1]),
        );
      case "desktop.typeText":
        return this.desktop.typeText(
          String(params[0] ?? ""),
          asOptions<DesktopTypeTextOptions>(params[1]),
        );
      case "desktop.pressKey":
        return this.desktop.pressKey(
          String(params[0] ?? ""),
          asOptions<DesktopPressKeyOptions>(params[1]),
        );
      case "desktop.hotkey":
        return this.desktop.hotkey(
          params[0] as readonly string[],
          asOptions<DesktopHotkeyOptions>(params[1]),
        );
      case "desktop.scroll":
        return this.desktop.scroll(
          params[0] as CoordinateTarget,
          asOptions<DesktopScrollOptions>(params[1]),
        );
      case "desktop.drag":
        return this.desktop.drag(
          params[0] as CoordinateTarget,
          params[1] as CoordinateTarget | RelativePointTarget,
          asOptions<AppDragOptions>(params[2]),
        );
      case "displays.create":
        return this.desktop.createDisplay(asOptions<CreateDisplayOptions>(params[0]));
      case "displays.list":
        return this.desktop.listDisplays();
      case "displays.remove":
        return this.desktop.removeDisplay(Number(params[0]));
      case "clipboard.read":
        return this.desktop.readClipboard(asOptions<ClipboardReadOptions>(params[0]));
      case "clipboard.write":
        return this.desktop.writeClipboard(
          asOptions<ClipboardWritePayload>(params[0]),
        );
      case "cua.getBrowser":
        return this.browsers.getBrowser(params[0] as string | BrowserTarget);
      case "cua.prepareBrowser":
        return this.browsers.prepareBrowser(
          params[0] as string | BrowserTarget | PrepareBrowserOptions | null | undefined,
          params[1] as PrepareBrowserOptions | undefined,
        );
      case "cua.getTab":
        return this.browsers.getTabGlobal(params[0] as string | TabTarget);
      case "browser.listTabs":
        return this.browsers.listTabs(asHandleId(params[0]));
      case "browser.getTab":
        return this.browsers.getTabFromBrowser(
          asHandleId(params[0]),
          params[1] as string | TabTarget | undefined,
        );
      case "tab.getState":
        return this.browsers.getTabState(
          asHandleId(params[0]),
          asOptions<TabStateOptions>(params[1]),
        );
      case "tab.emitLatestState":
        return this.browsers.emitLatestTabState(
          asHandleId(params[0]),
          asOptions<ObservationOptions>(params[1]),
        );
      case "tab.getScreenshot":
        return this.browsers.getTabScreenshot(
          asHandleId(params[0]),
          asOptions<TabScreenshotOptions>(params[1]),
        );
      case "tab.goto":
        return this.browsers.goto(asHandleId(params[0]), String(params[1] ?? ""));
      case "tab.waitFor":
        return this.browsers.waitFor(
          asHandleId(params[0]),
          params[1] as TabCondition,
          asOptions<TabWaitForOptions>(params[2]),
        );
      case "tab.getByRole":
        return this.browsers.getByRole(
          asHandleId(params[0]),
          String(params[1] ?? ""),
          asOptions<TabGetByRoleOptions>(params[2]),
        );
      case "tab.click":
        return this.browsers.click(
          asHandleId(params[0]),
          params[1] as TabClickTarget,
          asOptions<TabClickOptions>(params[2]),
        );
      case "tab.typeText":
        return this.browsers.typeText(
          asHandleId(params[0]),
          params[1] as PageElementLocator | string | { readonly ref: string },
          String(params[2] ?? ""),
          asOptions<TabTypeOptions>(params[3]),
        );
      case "tab.scroll":
        return this.browsers.scroll(
          asHandleId(params[0]),
          params[1] as TabScrollTarget,
          asOptions<TabScrollOptions>(params[2]),
        );
      case "tab.select":
        return this.browsers.select(
          asHandleId(params[0]),
          params[1] as TabElementRefTarget,
          asOptions<TabSelectOption>(params[2]),
        );
      case "tab.dialog":
        return this.browsers.dialog(
          asHandleId(params[0]),
          params[1] as TabDialogAction,
          asOptions<TabDialogOptions>(params[2]),
        );
      case "tab.setInputFiles":
        return this.browsers.setInputFiles(
          asHandleId(params[0]),
          params[1] as TabElementRefTarget,
          params[2] as readonly string[],
        );
      case "tab.download":
        return this.browsers.download(
          asHandleId(params[0]),
          params[1] as TabElementRefTarget,
          asOptions<TabDownloadOptions>(params[2]),
        );
      case "tab.hover":
        return this.browsers.hover(
          asHandleId(params[0]),
          params[1] as TabClickTarget,
          asOptions<TabPointerOptions>(params[2]),
        );
      case "tab.rightClick":
        return this.browsers.rightClick(
          asHandleId(params[0]),
          params[1] as TabClickTarget,
          asOptions<TabPointerOptions>(params[2]),
        );
      case "tab.doubleClick":
        return this.browsers.doubleClick(
          asHandleId(params[0]),
          params[1] as TabClickTarget,
          asOptions<TabPointerOptions>(params[2]),
        );
      case "tab.drag":
        return this.browsers.drag(
          asHandleId(params[0]),
          params[1] as TabClickTarget,
          params[2] as TabDragDestination,
          asOptions<TabPointerOptions>(params[3]),
        );
      case "tab.setMotionPolicy":
        return this.browsers.setMotionPolicy(
          asHandleId(params[0]),
          params[1] as TabMotionPolicyMode,
        );
      case "tab.driverCall": {
        const identity = this.browsers.getTabIdentity(asHandleId(params[0]));
        return this.namespaces.callDriverTool(
          String(params[1] ?? ""),
          asOptions<Record<string, unknown>>(params[2]),
          asOptions<DriverCallOptions>(params[3]),
          { target_id: identity.targetId, tab_id: identity.tabId },
        );
      }
      case "system.checkPermissions":
        return this.namespaces.checkPermissions(
          asOptions<CheckPermissionsOptions>(params[0]),
        );
      case "system.healthReport":
        return this.namespaces.healthReport(
          asOptions<HealthReportOptions>(params[0]),
        );
      case "system.getConfig":
        return this.namespaces.getConfig();
      case "system.setConfig":
        return this.namespaces.setConfig(
          asOptions<Record<string, unknown>>(params[0]),
        );
      case "system.getGuide":
        return this.namespaces.getGuide(
          typeof params[0] === "string" ? params[0] : undefined,
        );
      case "system.checkForUpdate":
        return this.namespaces.checkForUpdate();
      case "system.installExtension":
        return this.namespaces.installExtension(
          String(params[0] ?? ""),
          asOptions<InstallExtensionOptions>(params[1]),
        );
      case "recording.start":
        return this.namespaces.startRecording(
          asOptions<StartRecordingOptions>(params[0]),
        );
      case "recording.stop":
        return this.namespaces.stopRecording();
      case "recording.state":
        return this.namespaces.getRecordingState();
      case "cursor.getState":
        return this.namespaces.getCursorState();
      case "cursor.setEnabled":
        return this.namespaces.setCursorEnabled(params[0] as boolean);
      case "cursor.setMotion":
        return this.namespaces.setCursorMotion(
          asOptions<CursorMotionOptions>(params[0]),
        );
      case "cursor.setTheme":
        return this.namespaces.setCursorTheme(
          String(params[0] ?? ""),
          asOptions<CursorThemeOptions>(params[1]),
        );
      case "cursor.setBadge":
        return this.namespaces.setCursorBadge(params[0] as boolean);
      case "sessions.start":
        return this.namespaces.startSession(
          asOptions<StartSessionOptions>(params[0]),
        );
      case "sessions.current":
        return this.namespaces.getSession(
          typeof params[0] === "string" ? params[0] : undefined,
        );
      case "sessions.list":
        return this.namespaces.listSessions(
          asOptions<ListSessionsOptions>(params[0]),
        );
      case "driver.list":
        return this.namespaces.listDriverTools();
      case "driver.describe":
        return this.namespaces.describeDriverTool(String(params[0] ?? ""));
      case "driver.call":
        return this.namespaces.callDriverTool(
          String(params[0] ?? ""),
          asOptions<Record<string, unknown>>(params[1]),
          asOptions<DriverCallOptions>(params[2]),
        );
      default:
        throw new Error(`RPC method "${method}" is not implemented yet.`);
    }
  }

  async executeCell(
    code: string,
    timeoutMs?: number,
  ): Promise<CellExecutionOutput> {
    const start = this.metrics.beginCell();
    const includeApiGuide = !this.hasShownGuide;
    this.hasShownGuide = true;
    this.currentCellObservations = [];
    const driverWasConnected = this.driver.isConnected();
    const driverConnectCountBefore = this.metrics.getDriverConnectCount();

    const result: WorkerEvalResult = await this.worker.evaluate(code, timeoutMs);
    const initializedContext = result.initializedContext;
    if (result.workerTerminated) {
      this.nativeApps.clear();
      this.browsers.clear();
      this.desktop.clear();
    }
    const observations = [
      ...this.currentCellObservations,
      ...result.observations,
    ];
    this.currentCellObservations = [];
    const reusedWorker = !initializedContext;
    const reusedDriver =
      driverWasConnected &&
      this.driver.isConnected() &&
      this.metrics.getDriverConnectCount() === driverConnectCountBefore;
    const metric = this.metrics.finishCell(start, result.ok, Date.now(), {
      reusedWorker,
      reusedDriver,
    });

    const caps = this.driver.isConnected()
      ? this.driver.getCapabilities()
      : undefined;
    const apiGuideText = includeApiGuide ? formatHelpGuide(caps) : undefined;

    const errorText = result.error
      ? `${result.error.name}: ${result.error.message}`
      : undefined;

    return {
      ok: result.ok,
      initializedContext,
      includeApiGuide,
      ...(apiGuideText !== undefined ? { apiGuideText } : {}),
      ...(result.valueText !== undefined ? { valueText: result.valueText } : {}),
      hasValue: result.hasValue,
      logs: result.logs,
      observations,
      ...(errorText !== undefined ? { errorText } : {}),
      metric,
    };
  }

  async reset(): Promise<void> {
    this.currentCellObservations = [];
    this.nativeApps.clear();
    this.browsers.clear();
    this.desktop.clear();
    await this.worker.reset();
    await this.driver.close();
  }

  async close(): Promise<void> {
    this.currentCellObservations = [];
    this.nativeApps.clear();
    this.browsers.clear();
    this.desktop.clear();
    await this.worker.reset();
    await this.driver.close();
  }
}
