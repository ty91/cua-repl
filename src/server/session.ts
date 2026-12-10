import {
  formatHelpGuide,
  type ListAppsOptions,
  type ListWindowsOptions,
  type ObservationOptions,
} from "../api/cua.ts";
import { CuaDriverClient, type DriverBridge } from "../driver/client.ts";
import {
  fetchApps,
  fetchDesktopState,
  fetchWindows,
  formatDesktopStateText,
} from "../driver/discovery.ts";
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

export class ReplSession {
  readonly metrics: SessionMetrics;
  readonly outputLimits: OutputLimits;
  private readonly driver: DriverBridge;
  private readonly worker: WorkerHost;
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
    if (method === "cua.help") {
      try {
        const caps = await this.driver.connect();
        return formatHelpGuide(caps);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return formatHelpGuide(undefined, reason);
      }
    }

    if (method === "cua.listApps") {
      const options = asOptions<ListAppsOptions>(params[0]);
      return fetchApps(this.driver, options);
    }

    if (method === "cua.listWindows") {
      const options = asOptions<ListWindowsOptions>(params[0]);
      return fetchWindows(this.driver, options);
    }

    if (method === "cua.getState") {
      const options = asOptions<ObservationOptions>(params[0]);
      const state = await fetchDesktopState(this.driver);
      const shouldEmit = options.emit !== false;
      if (shouldEmit) {
        this.emitObservation({
          kind: "text",
          label: "state",
          text: formatDesktopStateText(state),
        });
        return { __cuaObserved: true, data: state };
      }
      return state;
    }

    throw new Error(`RPC method "${method}" is not implemented yet.`);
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
    await this.worker.reset();
    await this.driver.close();
  }

  async close(): Promise<void> {
    this.currentCellObservations = [];
    await this.worker.reset();
    await this.driver.close();
  }
}
