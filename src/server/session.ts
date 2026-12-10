import { formatHelpGuide } from "../api/cua.ts";
import { CuaDriverClient, type DriverBridge } from "../driver/client.ts";
import { SessionMetrics, type CellMetric } from "../telemetry/metrics.ts";
import {
  WorkerHost,
  type WorkerEvalResult,
  type WorkerHostLimits,
} from "../worker/host.ts";
import type { EmittedObservation } from "../worker/protocol.ts";

export interface ReplSessionOptions {
  readonly driver?: DriverBridge;
  readonly driverCommand?: string;
  readonly driverArgs?: readonly string[];
  readonly workerLimits?: Partial<WorkerHostLimits>;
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

export class ReplSession {
  readonly metrics: SessionMetrics;
  private readonly driver: DriverBridge;
  private readonly worker: WorkerHost;
  private hasShownGuide = false;

  constructor(options: ReplSessionOptions = {}) {
    this.metrics = new SessionMetrics(options.serverStartedAtMs);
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

  private async handleWorkerRpc(
    method: string,
    _params: readonly unknown[],
  ): Promise<unknown> {
    if (method === "cua.help") {
      const caps = this.driver.isConnected()
        ? this.driver.getCapabilities()
        : undefined;
      return formatHelpGuide(
        caps
          ? {
              nativeApps: caps.nativeApps,
              browserTabs: caps.browserTabs,
              screenshots: caps.screenshots,
            }
          : undefined,
      );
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

    const result: WorkerEvalResult = await this.worker.evaluate(code, timeoutMs);
    const initializedContext = result.initializedContext;
    const metric = this.metrics.finishCell(start, result.ok);

    const caps = this.driver.isConnected()
      ? this.driver.getCapabilities()
      : undefined;
    const apiGuideText = includeApiGuide
      ? formatHelpGuide(
          caps
            ? {
                nativeApps: caps.nativeApps,
                browserTabs: caps.browserTabs,
                screenshots: caps.screenshots,
              }
            : undefined,
        )
      : undefined;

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
      observations: result.observations,
      ...(errorText !== undefined ? { errorText } : {}),
      metric,
    };
  }

  async reset(): Promise<void> {
    await this.worker.reset();
    await this.driver.close();
  }

  async close(): Promise<void> {
    await this.worker.reset();
    await this.driver.close();
  }
}
