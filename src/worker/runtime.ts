import { parentPort } from "node:worker_threads";
import { inspect } from "node:util";
import vm from "node:vm";
import { createCuaApi, OBSERVED_MARKER } from "../api/cua.ts";
import type {
  EmittedObservation,
  EvalResponseMessage,
  HostToWorkerMessage,
  RpcRequestMessage,
  SerializedError,
  WorkerToHostMessage,
} from "./protocol.ts";
import { transformCellCode, type BindingRecord } from "./transform.ts";

if (parentPort === null) {
  throw new Error("Worker runtime must be started inside worker_threads.");
}

const port = parentPort;

interface PendingRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

const pendingRpc = new Map<number, PendingRpc>();
let nextCallId = 1;

function sendMessage(message: WorkerToHostMessage): void {
  port.postMessage(message);
}

function invokeHostRpc(method: string, params: readonly unknown[]): Promise<unknown> {
  const callId = nextCallId++;
  const request: RpcRequestMessage = {
    type: "rpc_request",
    callId,
    method,
    params,
  };
  return new Promise((resolve, reject) => {
    pendingRpc.set(callId, { resolve, reject });
    sendMessage(request);
  });
}

let activeLogs: string[] = [];
let activeObservations: EmittedObservation[] = [];

function formatArg(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  return inspect(value, { depth: 4, maxArrayLength: 50, breakLength: 100 });
}

const sandboxConsole = Object.freeze({
  log: (...args: unknown[]) => {
    activeLogs.push(args.map(formatArg).join(" "));
  },
  info: (...args: unknown[]) => {
    activeLogs.push(args.map(formatArg).join(" "));
  },
  warn: (...args: unknown[]) => {
    activeLogs.push(`[warn] ${args.map(formatArg).join(" ")}`);
  },
  error: (...args: unknown[]) => {
    activeLogs.push(`[error] ${args.map(formatArg).join(" ")}`);
  },
});

const persistentScope: Record<string, unknown> = Object.create(null);
const bindingKinds = new Map<string, "const" | "let">();
const cuaApi = createCuaApi(invokeHostRpc);

const sandboxGlobal: Record<string, unknown> = {
  cua: cuaApi,
  console: sandboxConsole,
  setTimeout,
  clearTimeout,
  URL,
  URLSearchParams,
  structuredClone,
  __scope: persistentScope,
};

const vmContext = vm.createContext(sandboxGlobal, {
  name: "cua-repl-cell",
  codeGeneration: {
    strings: false,
    wasm: false,
  },
});

function serializeError(error: unknown): SerializedError {
  if (error instanceof Error) {
    return error.stack === undefined
      ? { name: error.name, message: error.message }
      : { name: error.name, message: error.message, stack: error.stack };
  }
  return {
    name: "Error",
    message: typeof error === "string" ? error : inspect(error, { depth: 3 }),
  };
}

function getBindingList(): BindingRecord[] {
  return Array.from(bindingKinds.entries()).map(([name, kind]) => ({ name, kind }));
}

async function handleEval(id: number, source: string): Promise<void> {
  activeLogs = [];
  activeObservations = [];

  try {
    const transformed = transformCellCode(source, getBindingList());
    const script = new vm.Script(transformed.code, {
      filename: `cell-${id}.js`,
    });
    const execution = script.runInContext(vmContext) as Promise<{
      readonly hasValue: boolean;
      readonly value: unknown;
    }>;
    const outcome = await execution;

    for (const binding of transformed.declaredBindings) {
      bindingKinds.set(binding.name, binding.kind);
    }

    const isObservedReturn =
      outcome.hasValue &&
      typeof outcome.value === "object" &&
      outcome.value !== null &&
      OBSERVED_MARKER in (outcome.value as object);
    const shouldReturnValue = outcome.hasValue && !isObservedReturn;

    const response: EvalResponseMessage = {
      type: "eval_response",
      id,
      ok: true,
      hasValue: shouldReturnValue,
      ...(shouldReturnValue ? { valueText: formatArg(outcome.value) } : {}),
      logs: activeLogs,
      observations: activeObservations,
    };
    sendMessage(response);
  } catch (error) {
    const response: EvalResponseMessage = {
      type: "eval_response",
      id,
      ok: false,
      hasValue: false,
      logs: activeLogs,
      observations: activeObservations,
      error: serializeError(error),
    };
    sendMessage(response);
  }
}

port.on("message", (message: HostToWorkerMessage) => {
  if (message.type === "rpc_response") {
    const pending = pendingRpc.get(message.callId);
    if (!pending) {
      return;
    }
    pendingRpc.delete(message.callId);
    if (message.ok) {
      pending.resolve(message.value);
    } else {
      const err = new Error(message.error?.message ?? "RPC failed");
      if (message.error?.name) {
        err.name = message.error.name;
      }
      pending.reject(err);
    }
    return;
  }

  if (message.type === "eval") {
    void handleEval(message.id, message.code);
  }
});

sendMessage({ type: "ready" });
