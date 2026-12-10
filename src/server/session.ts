import {
  formatHelpGuide,
  type AppClickOptions,
  type AppClickTarget,
  type AppDoubleClickOptions,
  type AppDragEndpoint,
  type AppDragOptions,
  type AppElementRefTarget,
  type AppHotkeyOptions,
  type AppRightClickOptions,
  type AppScrollOptions,
  type AppTarget,
  type AXStateOptions,
  type BrowserTarget,
  type CoordinateTarget,
  type InputActionOptions,
  type InvokeMenuOptions,
  type LaunchAppOptions,
  type LaunchAppTarget,
  type ListAppsOptions,
  type ListWindowsOptions,
  type ObservationOptions,
  type PageElementLocator,
  type PrepareBrowserOptions,
  type PressKeyOptions,
  type ReadPageOptions,
  type ScreenshotOptions,
  type SetValueOptions,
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
} from "../api/cua.ts";
import { BrowserManager } from "../driver/browser.ts";
import { CuaDriverClient, type DriverBridge } from "../driver/client.ts";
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
    this.worker = new WorkerHost(
      (method, params) => this.handleWorkerRpc(method, params),
      options.workerLimits,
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

    const result: WorkerEvalResult = await this.worker.evaluate(code, timeoutMs);
    const initializedContext = result.initializedContext;
    if (result.workerTerminated) {
      this.nativeApps.clear();
      this.browsers.clear();
    }
    const observations = [
      ...this.currentCellObservations,
      ...result.observations,
    ];
    this.currentCellObservations = [];
    const metric = this.metrics.finishCell(start, result.ok);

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
    await this.worker.reset();
    await this.driver.close();
  }

  async close(): Promise<void> {
    this.currentCellObservations = [];
    this.nativeApps.clear();
    this.browsers.clear();
    await this.worker.reset();
    await this.driver.close();
  }
}
