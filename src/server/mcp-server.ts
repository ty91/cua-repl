import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  ReplSession,
  type CellExecutionOutput,
  type ReplSessionOptions,
} from "./session.ts";

export interface CuaReplServerBundle {
  readonly server: McpServer;
  readonly session: ReplSession;
}

function formatCellResult(output: CellExecutionOutput): CallToolResult {
  const content: CallToolResult["content"] = [];
  const headerLines: string[] = [];

  if (output.initializedContext) {
    headerLines.push("[session] Initialized a fresh JavaScript REPL context.");
  }
  if (output.includeApiGuide && output.apiGuideText) {
    headerLines.push(output.apiGuideText);
  }
  if (output.logs.length > 0) {
    headerLines.push(output.logs.join("\n"));
  }
  if (output.hasValue && output.valueText !== undefined) {
    headerLines.push(`=> ${output.valueText}`);
  }
  if (!output.ok && output.errorText) {
    headerLines.push(`Error: ${output.errorText}`);
  }

  if (headerLines.length > 0) {
    content.push({
      type: "text",
      text: headerLines.join("\n\n"),
    });
  }

  for (const obs of output.observations) {
    if (obs.kind === "text" && obs.text !== undefined) {
      content.push({
        type: "text",
        text: obs.label ? `[${obs.label}]\n${obs.text}` : obs.text,
      });
    } else if (obs.kind === "image" && obs.image !== undefined) {
      content.push({
        type: "image",
        data: obs.image.dataBase64,
        mimeType: obs.image.mimeType,
      });
    }
  }

  if (content.length === 0) {
    content.push({
      type: "text",
      text: "(ok)",
    });
  }

  return {
    content,
    ...(output.ok ? {} : { isError: true }),
  };
}

export function createCuaReplServer(
  options: ReplSessionOptions = {},
): CuaReplServerBundle {
  const session = new ReplSession(options);
  const server = new McpServer({
    name: "cua-repl",
    version: "0.1.0",
  });

  server.registerTool(
    "cua_driver_repl",
    {
      description:
        "Execute a JavaScript cell in a persistent REPL context connected to Cua Driver.",
      inputSchema: {
        code: z.string().describe("JavaScript source code to evaluate."),
        timeout_ms: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Optional timeout in milliseconds for this cell."),
      },
    },
    async ({ code, timeout_ms }) => {
      const output = await session.executeCell(code, timeout_ms);
      return formatCellResult(output);
    },
  );

  server.registerTool(
    "cua_driver_repl_reset",
    {
      description:
        "Reset the JavaScript worker and Cua Driver session for the current MCP connection.",
    },
    async () => {
      await session.reset();
      return {
        content: [
          {
            type: "text",
            text: "REPL worker and Cua Driver session have been reset. The next cell will start in a fresh context.",
          },
        ],
      };
    },
  );

  return { server, session };
}
