export interface SerializedImage {
  readonly mimeType: string;
  readonly dataBase64: string;
  readonly captureId?: string;
}

export interface EmittedObservation {
  readonly kind: "text" | "image";
  readonly label?: string;
  readonly text?: string;
  readonly image?: SerializedImage;
}

export interface EvalRequestMessage {
  readonly type: "eval";
  readonly id: number;
  readonly code: string;
}

export interface RpcResponseMessage {
  readonly type: "rpc_response";
  readonly callId: number;
  readonly ok: boolean;
  readonly value?: unknown;
  readonly error?: SerializedError;
}

export type HostToWorkerMessage = EvalRequestMessage | RpcResponseMessage;

export interface RpcRequestMessage {
  readonly type: "rpc_request";
  readonly callId: number;
  readonly method: string;
  readonly params: readonly unknown[];
}

export interface EvalResponseMessage {
  readonly type: "eval_response";
  readonly id: number;
  readonly ok: boolean;
  readonly valueText?: string;
  readonly hasValue: boolean;
  readonly logs: readonly string[];
  readonly observations: readonly EmittedObservation[];
  readonly error?: SerializedError;
}

export interface WorkerReadyMessage {
  readonly type: "ready";
}

export type WorkerToHostMessage =
  | WorkerReadyMessage
  | RpcRequestMessage
  | EvalResponseMessage;

export interface SerializedError {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
}
