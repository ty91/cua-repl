export interface OutputLimits {
  readonly maxTextBlockBytes: number;
  readonly maxTotalTextBytes: number;
  readonly maxImageBytes: number;
  readonly maxImagesPerCell: number;
}

export const DEFAULT_OUTPUT_LIMITS: OutputLimits = {
  maxTextBlockBytes: 48 * 1024,
  maxTotalTextBytes: 128 * 1024,
  maxImageBytes: 4 * 1024 * 1024,
  maxImagesPerCell: 4,
};

export function truncateUtf8(
  text: string,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes <= maxBytes) {
    return { text, truncated: false };
  }
  const suffix = `\n...[truncated to ${maxBytes} bytes]`;
  const suffixBytes = Buffer.byteLength(suffix, "utf8");
  const budget = Math.max(0, maxBytes - suffixBytes);
  const sliced = Buffer.from(text, "utf8").subarray(0, budget).toString("utf8");
  return {
    text: `${sliced}${suffix}`,
    truncated: true,
  };
}

export function estimateBase64Bytes(dataBase64: string): number {
  const trimmed = dataBase64.replace(/=+$/, "");
  return Math.floor((trimmed.length * 3) / 4);
}
