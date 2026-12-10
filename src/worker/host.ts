import { Worker, type ResourceLimits } from "node:worker_threads";
import type {
  EmittedObservation,
  EvalResponseMessage,
  HostToWorkerMessage,
  SerializedError,
  WorkerToHostMessage,
} from "./protocol.ts";

export interface WorkerHostLimits {
  readonly defaultTimeoutMs: number;
  readonly maxTimeoutMs: number;
  readonly maxDriverCallsPerCell: number;
  readonly maxOldGenerationSizeMb: number;
  readonly maxYoungGenerationSizeMb: number;
}

export const DEFAULT_WORKER_LIMITS: WorkerHostLimits = {
  defaultTimeoutMs: 30_000,
  maxTimeoutMs: 120_000,
  maxDriverCallsPerCell: 100,
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 64,
};

export type HostRpcHandler = (
  method: string,
  params: readonly unknown[],
) => Promise<unknown>;

export interface WorkerEvalResult {
  readonly ok: boolean;
  readonly initializedContext: boolean;
  readonly hasValue: boolean;
  readonly valueText?: string;
  readonly logs: readonly string[];
  readonly observations: readonly EmittedObservation[];
  readonly error?: SerializedError;
  readonly timedOut: boolean;
  readonly workerTerminated: boolean;
}

interface PendingEval {
  readonly id: number;
  readonly initializedContext: boolean;
  readonly resolve: (result: WorkerEvalResult) => void;
  readonly timer: NodeJS.Timeout;
}

export class WorkerHost {
  private readonly rpcHandler: HostRpcHandler;
  private readonly limits: WorkerHostLimits;
  private readonly onWorkerSpawn: (() => void) | undefined;
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private pendingEval: PendingEval | null = null;
  private nextEvalId = 1;
  private cellRpcCount = 0;
  private queue: Promise<void> = Promise.resolve();
  private contextFresh = true;

  constructor(
    rpcHandler: HostRpcHandler,
    limits: Partial<WorkerHostLimits> = {},
    onWorkerSpawn?: () => void,
  ) {
    this.rpcHandler = rpcHandler;
    this.limits = { ...DEFAULT_WORKER_LIMITS, ...limits };
    this.onWorkerSpawn = onWorkerSpawn;
  }

  isContextFresh(): boolean {
    return this.contextFresh;
  }

  consumeFreshFlag(): boolean {
    const fresh = this.contextFresh;
    this.contextFresh = false;
    return fresh;
  }

  private getWorkerUrl(): URL {
    const extension = import.meta.url.endsWith(".ts") ? ".ts" : ".js";
    return new URL(`./runtime${extension}`, import.meta.url);
  }

  private async ensureWorker(): Promise<Worker> {
    if (this.worker !== null && this.readyPromise !== null) {
      await this.readyPromise;
      return this.worker;
    }

    const resourceLimits: ResourceLimits = {
      maxOldGenerationSizeMb: this.limits.maxOldGenerationSizeMb,
      maxYoungGenerationSizeMb: this.limits.maxYoungGenerationSizeMb,
    };

    const worker = new Worker(this.getWorkerUrl(), {
      env: {},
      execArgv: [],
      resourceLimits,
    });

    this.worker = worker;
    this.contextFresh = true;
    this.onWorkerSpawn?.();

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const onMessage = (message: WorkerToHostMessage) => {
        if (message.type === "ready") {
          worker.off("error", onStartupError);
          worker.off("exit", onStartupExit);
          resolve();
          return;
        }
        this.handleWorkerMessage(worker, message);
      };

      const onStartupError = (error: Error) => {
        reject(error);
      };

      const onStartupExit = (code: number) => {
        reject(new Error(`Worker exited before ready (code ${code})`));
      };

      worker.on("message", onMessage);
      worker.once("error", onStartupError);
      worker.once("exit", onStartupExit);
    });

    worker.on("exit", (code) => {
      if (this.worker === worker) {
        this.worker = null;
        this.readyPromise = null;
        this.contextFresh = true;
      }
      if (this.pendingEval !== null) {
        const pending = this.pendingEval;
        this.pendingEval = null;
        clearTimeout(pending.timer);
        pending.resolve({
          ok: false,
          initializedContext: pending.initializedContext,
          hasValue: false,
          logs: [],
          observations: [],
          error: {
            name: "WorkerTerminatedError",
            message: `Worker terminated unexpectedly (exit code ${code}). Previous REPL bindings were cleared.`,
          },
          timedOut: false,
          workerTerminated: true,
        });
      }
    });

    await this.readyPromise;
    return worker;
  }

  private handleWorkerMessage(worker: Worker, message: WorkerToHostMessage): void {
    if (message.type === "rpc_request") {
      void this.handleRpcRequest(worker, message.callId, message.method, message.params);
      return;
    }

    if (message.type === "eval_response") {
      this.handleEvalResponse(message);
    }
  }

  private async handleRpcRequest(
    worker: Worker,
    callId: number,
    method: string,
    params: readonly unknown[],
  ): Promise<void> {
    if (this.cellRpcCount >= this.limits.maxDriverCallsPerCell) {
      const limitMessage: HostToWorkerMessage = {
        type: "rpc_response",
        callId,
        ok: false,
        error: {
          name: "CellLimitError",
          message: `Exceeded maximum driver calls per cell (${this.limits.maxDriverCallsPerCell}).`,
        },
      };
      if (this.worker === worker) {
        worker.postMessage(limitMessage);
      }
      return;
    }

    this.cellRpcCount += 1;

    try {
      const value = await this.rpcHandler(method, params);
      const response: HostToWorkerMessage = {
        type: "rpc_response",
        callId,
        ok: true,
        value,
      };
      if (this.worker === worker) {
        worker.postMessage(response);
      }
    } catch (error) {
      const serialized: SerializedError =
        error instanceof Error
          ? error.stack === undefined
            ? { name: error.name, message: error.message }
            : { name: error.name, message: error.message, stack: error.stack }
          : { name: "Error", message: String(error) };
      const response: HostToWorkerMessage = {
        type: "rpc_response",
        callId,
        ok: false,
        error: serialized,
      };
      if (this.worker === worker) {
        worker.postMessage(response);
      }
    }
  }

  private handleEvalResponse(message: EvalResponseMessage): void {
    if (this.pendingEval === null || this.pendingEval.id !== message.id) {
      return;
    }
    const pending = this.pendingEval;
    this.pendingEval = null;
    clearTimeout(pending.timer);
    pending.resolve({
      ok: message.ok,
      initializedContext: pending.initializedContext,
      hasValue: message.hasValue,
      ...(message.valueText !== undefined ? { valueText: message.valueText } : {}),
      logs: message.logs,
      observations: message.observations,
      ...(message.error !== undefined ? { error: message.error } : {}),
      timedOut: false,
      workerTerminated: false,
    });
  }

  evaluate(code: string, timeoutMs?: number): Promise<WorkerEvalResult> {
    const run = async () => this.evaluateSequential(code, timeoutMs);
    const next = this.queue.then(run, run);
    this.queue = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  private async evaluateSequential(
    code: string,
    requestedTimeoutMs?: number,
  ): Promise<WorkerEvalResult> {
    const effectiveTimeoutMs = Math.min(
      Math.max(100, requestedTimeoutMs ?? this.limits.defaultTimeoutMs),
      this.limits.maxTimeoutMs,
    );

    const worker = await this.ensureWorker();
    const initializedContext = this.consumeFreshFlag();
    this.cellRpcCount = 0;
    const id = this.nextEvalId++;

    return new Promise<WorkerEvalResult>((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingEval?.id !== id) {
          return;
        }
        this.pendingEval = null;
        void this.terminateWorker().then(() => {
          resolve({
            ok: false,
            initializedContext,
            hasValue: false,
            logs: [],
            observations: [],
            error: {
              name: "TimeoutError",
              message: `Cell timed out after ${effectiveTimeoutMs}ms. Worker was reset; inspect current state before retrying any side-effecting action.`,
            },
            timedOut: true,
            workerTerminated: true,
          });
        });
      }, effectiveTimeoutMs);

      this.pendingEval = { id, initializedContext, resolve, timer };
      const message: HostToWorkerMessage = { type: "eval", id, code };
      worker.postMessage(message);
    });
  }

  async reset(): Promise<void> {
    await this.terminateWorker();
    this.contextFresh = true;
  }

  private async terminateWorker(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    this.readyPromise = null;
    this.contextFresh = true;
    if (worker !== null) {
      await worker.terminate().catch(() => {});
    }
  }
}
