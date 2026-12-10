export interface DriverCallMetric {
  readonly toolName: string;
  readonly startedAtMs: number;
  readonly durationMs: number;
  readonly ok: boolean;
}

export interface CellMetric {
  readonly cellIndex: number;
  readonly startedAtMs: number;
  readonly finishedAtMs: number;
  readonly durationMs: number;
  readonly gapSincePreviousCellMs: number | null;
  readonly driverCallCount: number;
  readonly driverDurationMs: number;
  readonly nonDriverDurationMs: number;
  readonly reusedWorker: boolean;
  readonly reusedDriver: boolean;
  readonly ok: boolean;
}

export interface InFlightCellMetric {
  readonly cellIndex: number;
  readonly startedAtMs: number;
  readonly elapsedMs: number;
  readonly gapSincePreviousCellMs: number | null;
  readonly driverCallCount: number;
  readonly driverDurationMs: number;
}

export interface SessionMetricsSnapshot {
  readonly serverStartedAtMs: number;
  readonly serverStartupDurationMs: number | null;
  readonly totalCells: number;
  readonly totalDriverCalls: number;
  readonly totalCellDurationMs: number;
  readonly totalDriverDurationMs: number;
  readonly totalNonDriverDurationMs: number;
  readonly cumulativeE2eDurationMs: number;
  readonly workerSpawnCount: number;
  readonly driverConnectCount: number;
  readonly workerReusedCount: number;
  readonly driverReusedCount: number;
  readonly lastCell: CellMetric | null;
  readonly currentCell: InFlightCellMetric | null;
  readonly cells: readonly CellMetric[];
}

export interface CellStartToken {
  readonly cellIndex: number;
  readonly startedAtMs: number;
  readonly gapSincePreviousCellMs: number | null;
}

export class SessionMetrics {
  readonly serverStartedAtMs: number;
  private serverStartupDurationMs: number | null = null;
  private readonly cells: CellMetric[] = [];
  private currentCellStart: CellStartToken | null = null;
  private currentCellDriverCalls: DriverCallMetric[] = [];
  private lastCellFinishedAtMs: number | null = null;
  private workerSpawnCount = 0;
  private driverConnectCount = 0;

  constructor(serverStartedAtMs = Date.now()) {
    this.serverStartedAtMs = serverStartedAtMs;
  }

  markServerReady(nowMs = Date.now()): void {
    if (this.serverStartupDurationMs === null) {
      this.serverStartupDurationMs = Math.max(0, nowMs - this.serverStartedAtMs);
    }
  }

  recordWorkerSpawn(): void {
    this.workerSpawnCount += 1;
  }

  recordDriverConnect(): void {
    this.driverConnectCount += 1;
  }

  getWorkerSpawnCount(): number {
    return this.workerSpawnCount;
  }

  getDriverConnectCount(): number {
    return this.driverConnectCount;
  }

  beginCell(nowMs = Date.now()): CellStartToken {
    this.currentCellDriverCalls = [];
    const gapSincePreviousCellMs =
      this.lastCellFinishedAtMs === null
        ? null
        : Math.max(0, nowMs - this.lastCellFinishedAtMs);
    const token: CellStartToken = {
      cellIndex: this.cells.length + 1,
      startedAtMs: nowMs,
      gapSincePreviousCellMs,
    };
    this.currentCellStart = token;
    return token;
  }

  recordDriverCall(metric: DriverCallMetric): void {
    this.currentCellDriverCalls.push(metric);
  }

  finishCell(
    start: CellStartToken,
    ok: boolean,
    nowMs = Date.now(),
    reuse: { readonly reusedWorker?: boolean; readonly reusedDriver?: boolean } = {},
  ): CellMetric {
    const durationMs = Math.max(0, nowMs - start.startedAtMs);
    const driverDurationMs = this.currentCellDriverCalls.reduce(
      (sum, item) => sum + item.durationMs,
      0,
    );
    const nonDriverDurationMs = Math.max(0, durationMs - driverDurationMs);
    const metric: CellMetric = {
      cellIndex: start.cellIndex,
      startedAtMs: start.startedAtMs,
      finishedAtMs: nowMs,
      durationMs,
      gapSincePreviousCellMs: start.gapSincePreviousCellMs,
      driverCallCount: this.currentCellDriverCalls.length,
      driverDurationMs,
      nonDriverDurationMs,
      reusedWorker: reuse.reusedWorker === true,
      reusedDriver: reuse.reusedDriver === true,
      ok,
    };
    this.cells.push(metric);
    this.lastCellFinishedAtMs = nowMs;
    this.currentCellStart = null;
    this.currentCellDriverCalls = [];
    return metric;
  }

  snapshot(nowMs = Date.now()): SessionMetricsSnapshot {
    const totalDriverCalls = this.cells.reduce(
      (sum, item) => sum + item.driverCallCount,
      0,
    );
    const totalCellDurationMs = this.cells.reduce(
      (sum, item) => sum + item.durationMs,
      0,
    );
    const totalDriverDurationMs = this.cells.reduce(
      (sum, item) => sum + item.driverDurationMs,
      0,
    );
    const totalNonDriverDurationMs = this.cells.reduce(
      (sum, item) => sum + item.nonDriverDurationMs,
      0,
    );
    const workerReusedCount = this.cells.filter((c) => c.reusedWorker).length;
    const driverReusedCount = this.cells.filter((c) => c.reusedDriver).length;
    const lastCell = this.cells.length > 0 ? this.cells[this.cells.length - 1]! : null;
    const firstCell = this.cells.length > 0 ? this.cells[0]! : null;
    const cumulativeE2eDurationMs =
      firstCell && lastCell
        ? Math.max(0, lastCell.finishedAtMs - firstCell.startedAtMs)
        : this.currentCellStart
          ? Math.max(0, nowMs - this.currentCellStart.startedAtMs)
          : 0;

    const currentCell: InFlightCellMetric | null = this.currentCellStart
      ? {
          cellIndex: this.currentCellStart.cellIndex,
          startedAtMs: this.currentCellStart.startedAtMs,
          elapsedMs: Math.max(0, nowMs - this.currentCellStart.startedAtMs),
          gapSincePreviousCellMs: this.currentCellStart.gapSincePreviousCellMs,
          driverCallCount: this.currentCellDriverCalls.length,
          driverDurationMs: this.currentCellDriverCalls.reduce(
            (sum, item) => sum + item.durationMs,
            0,
          ),
        }
      : null;

    return {
      serverStartedAtMs: this.serverStartedAtMs,
      serverStartupDurationMs: this.serverStartupDurationMs,
      totalCells: this.cells.length,
      totalDriverCalls,
      totalCellDurationMs,
      totalDriverDurationMs,
      totalNonDriverDurationMs,
      cumulativeE2eDurationMs,
      workerSpawnCount: this.workerSpawnCount,
      driverConnectCount: this.driverConnectCount,
      workerReusedCount,
      driverReusedCount,
      lastCell,
      currentCell,
      cells: [...this.cells],
    };
  }
}
