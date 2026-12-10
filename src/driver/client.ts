import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  createEmptyCapabilities,
  detectDriverCapabilities,
  type DriverCapabilities,
  type DriverToolInfo,
} from "./capabilities.ts";
import type { SessionMetrics } from "../telemetry/metrics.ts";

export interface DriverClientOptions {
  readonly command?: string;
  readonly args?: readonly string[];
  readonly metrics?: SessionMetrics;
  readonly sessionLabel?: string;
}

export interface DriverBridge {
  readonly sessionLabel: string;
  connect(): Promise<DriverCapabilities>;
  getCapabilities(): DriverCapabilities;
  isConnected(): boolean;
  callTool(name: string, args: Record<string, unknown>): Promise<CallToolResult>;
  close(): Promise<void>;
}

export function getStructuredContent(
  result: CallToolResult,
): Record<string, unknown> | null {
  const candidate = (result as { readonly structuredContent?: unknown })
    .structuredContent;
  if (typeof candidate === "object" && candidate !== null && !Array.isArray(candidate)) {
    return candidate as Record<string, unknown>;
  }
  return null;
}

export function getResultText(result: CallToolResult): string {
  const parts: string[] = [];
  for (const item of result.content) {
    if (item.type === "text" && typeof item.text === "string") {
      parts.push(item.text);
    }
  }
  return parts.join("\n");
}

export class CuaDriverClient implements DriverBridge {
  readonly sessionLabel: string;
  private readonly command: string;
  private readonly args: readonly string[];
  private readonly metrics: SessionMetrics | undefined;
  private client: Client | null = null;
  private transport: StdioClientTransport | null = null;
  private capabilities: DriverCapabilities = createEmptyCapabilities();
  private connectPromise: Promise<DriverCapabilities> | null = null;

  constructor(options: DriverClientOptions = {}) {
    this.sessionLabel = options.sessionLabel ?? `cua-repl-${randomUUID().slice(0, 8)}`;
    this.command = options.command ?? "cua-driver";
    this.args = options.args ?? ["mcp"];
    this.metrics = options.metrics;
  }

  isConnected(): boolean {
    return this.client !== null;
  }

  getCapabilities(): DriverCapabilities {
    return this.capabilities;
  }

  async connect(): Promise<DriverCapabilities> {
    if (this.client !== null) {
      return this.capabilities;
    }
    if (this.connectPromise !== null) {
      return this.connectPromise;
    }

    this.connectPromise = this.performConnect();
    try {
      return await this.connectPromise;
    } finally {
      this.connectPromise = null;
    }
  }

  private async performConnect(): Promise<DriverCapabilities> {
    const transport = new StdioClientTransport({
      command: this.command,
      args: [...this.args],
      stderr: "pipe",
    });
    const client = new Client(
      {
        name: "cua-repl",
        version: "0.1.0",
      },
      {
        capabilities: {},
      },
    );

    await client.connect(transport);
    const listed = await client.listTools();
    const tools: DriverToolInfo[] = listed.tools.map((tool) => ({
      name: tool.name,
      ...(tool.description !== undefined ? { description: tool.description } : {}),
      ...(tool.inputSchema !== undefined
        ? { inputSchema: tool.inputSchema as Readonly<Record<string, unknown>> }
        : {}),
    }));

    this.transport = transport;
    this.client = client;
    this.capabilities = detectDriverCapabilities(tools);
    this.metrics?.recordDriverConnect();
    return this.capabilities;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<CallToolResult> {
    if (this.client === null) {
      await this.connect();
    }
    const startedAtMs = Date.now();
    try {
      const result = (await this.client!.callTool({
        name,
        arguments: args,
      })) as CallToolResult;
      this.metrics?.recordDriverCall({
        toolName: name,
        startedAtMs,
        durationMs: Math.max(0, Date.now() - startedAtMs),
        ok: result.isError !== true,
      });
      return result;
    } catch (error) {
      this.metrics?.recordDriverCall({
        toolName: name,
        startedAtMs,
        durationMs: Math.max(0, Date.now() - startedAtMs),
        ok: false,
      });
      throw error;
    }
  }

  async close(): Promise<void> {
    const transport = this.transport;
    const client = this.client;
    const canEndSession = this.capabilities.sessionLifecycle;
    this.transport = null;
    this.client = null;
    this.capabilities = createEmptyCapabilities();
    if (client !== null) {
      if (canEndSession) {
        await client
          .callTool({
            name: "end_session",
            arguments: { session: this.sessionLabel },
          })
          .catch(() => {});
      }
      await client.close().catch(() => {});
    }
    if (transport !== null) {
      await transport.close().catch(() => {});
    }
  }
}
