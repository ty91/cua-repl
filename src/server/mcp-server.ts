import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  estimateBase64Bytes,
  truncateUtf8,
  type OutputLimits,
} from "./limits.ts";
import {
  ReplSession,
  type CellExecutionOutput,
  type ReplSessionOptions,
} from "./session.ts";

export interface CuaReplServerBundle {
  readonly server: McpServer;
  readonly session: ReplSession;
}

export function formatCellResult(
  output: CellExecutionOutput,
  limits: OutputLimits,
): CallToolResult {
  const content: CallToolResult["content"] = [];
  let remainingTextBytes = limits.maxTotalTextBytes;
  let emittedImages = 0;

  const pushTextBlock = (rawText: string) => {
    if (remainingTextBytes <= 0) {
      return;
    }
    const blockCap = Math.min(limits.maxTextBlockBytes, remainingTextBytes);
    const { text } = truncateUtf8(rawText, blockCap);
    remainingTextBytes -= Buffer.byteLength(text, "utf8");
    content.push({
      type: "text",
      text,
    });
  };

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
    pushTextBlock(headerLines.join("\n\n"));
  }

  for (const obs of output.observations) {
    if (obs.kind === "text" && obs.text !== undefined) {
      const formatted = obs.label ? `[${obs.label}]\n${obs.text}` : obs.text;
      pushTextBlock(formatted);
    } else if (obs.kind === "image" && obs.image !== undefined) {
      if (emittedImages >= limits.maxImagesPerCell) {
        pushTextBlock(
          `[image omitted: exceeded limit of ${limits.maxImagesPerCell} images per cell]`,
        );
        continue;
      }
      const imageBytes = estimateBase64Bytes(obs.image.dataBase64);
      if (imageBytes > limits.maxImageBytes) {
        pushTextBlock(
          `[image omitted: size ${imageBytes} bytes exceeds limit ${limits.maxImageBytes} bytes]`,
        );
        continue;
      }
      emittedImages += 1;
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
    _meta: {
      metrics: output.metric,
    },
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
      return formatCellResult(output, session.outputLimits);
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
