import {
  formatHelpGuide,
  type AppClickOptions,
  type AppClickTarget,
  type AppTarget,
  type AXStateOptions,
  type InputActionOptions,
  type LaunchAppOptions,
  type ListAppsOptions,
  type ListWindowsOptions,
  type ObservationOptions,
  type PressKeyOptions,
  type ScreenshotOptions,
  type WaitForOptions,
} from "../api/cua.ts";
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
    this.nativeApps = new NativeAppManager(this.driver, (obs) =>
      this.emitObservation(obs),
    );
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
          String(params[0] ?? ""),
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
    await this.worker.reset();
    await this.driver.close();
  }

  async close(): Promise<void> {
    this.currentCellObservations = [];
    this.nativeApps.clear();
    await this.worker.reset();
    await this.driver.close();
  }
}
