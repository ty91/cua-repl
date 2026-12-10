export interface DriverCallMetric {
  readonly toolName: string;
  readonly startedAtMs: number;
  readonly durationMs: number;
  readonly ok: boolean;
}

export interface CellMetric {
  readonly cellIndex: number;
  readonly startedAtMs: number;
  readonly durationMs: number;
  readonly gapSincePreviousCellMs: number | null;
  readonly driverCallCount: number;
  readonly driverDurationMs: number;
  readonly ok: boolean;
}

export interface SessionMetricsSnapshot {
  readonly serverStartedAtMs: number;
  readonly serverStartupDurationMs: number | null;
  readonly totalCells: number;
  readonly totalDriverCalls: number;
  readonly lastCell: CellMetric | null;
}

export class SessionMetrics {
  readonly serverStartedAtMs: number;
  private serverStartupDurationMs: number | null = null;
  private readonly cells: CellMetric[] = [];
  private currentCellDriverCalls: DriverCallMetric[] = [];
  private lastCellFinishedAtMs: number | null = null;

  constructor(serverStartedAtMs = Date.now()) {
    this.serverStartedAtMs = serverStartedAtMs;
  }

  markServerReady(nowMs = Date.now()): void {
    if (this.serverStartupDurationMs === null) {
      this.serverStartupDurationMs = Math.max(0, nowMs - this.serverStartedAtMs);
    }
  }

  beginCell(nowMs = Date.now()): {
    readonly cellIndex: number;
    readonly startedAtMs: number;
    readonly gapSincePreviousCellMs: number | null;
  } {
    this.currentCellDriverCalls = [];
    const gapSincePreviousCellMs =
      this.lastCellFinishedAtMs === null
        ? null
        : Math.max(0, nowMs - this.lastCellFinishedAtMs);
    return {
      cellIndex: this.cells.length + 1,
      startedAtMs: nowMs,
      gapSincePreviousCellMs,
    };
  }

  recordDriverCall(metric: DriverCallMetric): void {
    this.currentCellDriverCalls.push(metric);
  }

  finishCell(
    start: {
      readonly cellIndex: number;
      readonly startedAtMs: number;
      readonly gapSincePreviousCellMs: number | null;
    },
    ok: boolean,
    nowMs = Date.now(),
  ): CellMetric {
    const driverDurationMs = this.currentCellDriverCalls.reduce(
      (sum, item) => sum + item.durationMs,
      0,
    );
    const metric: CellMetric = {
      cellIndex: start.cellIndex,
      startedAtMs: start.startedAtMs,
      durationMs: Math.max(0, nowMs - start.startedAtMs),
      gapSincePreviousCellMs: start.gapSincePreviousCellMs,
      driverCallCount: this.currentCellDriverCalls.length,
      driverDurationMs,
      ok,
    };
    this.cells.push(metric);
    this.lastCellFinishedAtMs = nowMs;
    this.currentCellDriverCalls = [];
    return metric;
  }

  snapshot(): SessionMetricsSnapshot {
    const totalDriverCalls = this.cells.reduce(
      (sum, item) => sum + item.driverCallCount,
      0,
    );
    const lastCell = this.cells.length > 0 ? this.cells[this.cells.length - 1]! : null;
    return {
      serverStartedAtMs: this.serverStartedAtMs,
      serverStartupDurationMs: this.serverStartupDurationMs,
      totalCells: this.cells.length,
      totalDriverCalls,
      lastCell,
    };
  }
}
