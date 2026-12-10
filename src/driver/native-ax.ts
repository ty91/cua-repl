export interface AXFrame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface RawAXElement {
  readonly elementIndex: number;
  readonly elementToken: string;
  readonly role: string;
  readonly subrole?: string;
  readonly label?: string;
  readonly title?: string;
  readonly value?: string;
  readonly enabled?: boolean;
  readonly focused?: boolean;
  readonly actions: readonly string[];
  readonly frame?: AXFrame;
  readonly depth: number;
  readonly parentIndex?: number;
  readonly identifier?: string;
  readonly url?: string;
}

export interface AXElement {
  readonly ref: number;
  readonly role: string;
  readonly subrole?: string;
  readonly label?: string;
  readonly value?: string;
  readonly enabled?: boolean;
  readonly focused?: boolean;
  readonly actions: readonly string[];
  readonly frame?: AXFrame;
  readonly depth: number;
  readonly url?: string;
}

export interface AXObservation {
  readonly role: string;
  readonly label?: string;
  readonly value?: string;
  readonly depth: number;
  readonly frame?: AXFrame;
}

export interface AXElementChange {
  readonly ref: number;
  readonly element: AXElement;
  readonly changedFields: readonly string[];
}

export interface AXDiff {
  readonly isDiff: boolean;
  readonly added: readonly AXElement[];
  readonly changed: readonly AXElementChange[];
  readonly removed: readonly AXElement[];
}

export interface AXStateResult {
  readonly windowId: number;
  readonly pid: number;
  readonly appName: string;
  readonly windowTitle: string;
  readonly snapshotId: string;
  readonly revision: number | null;
  readonly scopeQuery?: string;
  readonly truncated: boolean;
  readonly focusedRef: number | null;
  readonly elements: readonly AXElement[];
  readonly observations: readonly AXObservation[];
  readonly diff: AXDiff;
}

export interface DeclarativeAXCondition {
  readonly text?: string;
  readonly role?: string;
  readonly label?: string;
  readonly value?: string;
  readonly enabled?: boolean;
  readonly focused?: boolean;
  readonly ref?: number;
}

export type AXCondition = string | DeclarativeAXCondition;

interface TrackedElement {
  readonly ref: number;
  readonly identityKey: string;
  readonly elementToken: string;
  readonly element: AXElement;
}

interface ScopeSnapshot {
  readonly windowTitle: string;
  readonly elementsByRef: ReadonlyMap<number, AXElement>;
  readonly identityToRef: ReadonlyMap<string, number>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return undefined;
}

function parseFrame(value: unknown): AXFrame | undefined {
  const rec = asRecord(value);
  if (!rec) {
    return undefined;
  }
  const x = rec["x"];
  const y = rec["y"];
  const w = rec["w"] ?? rec["width"];
  const h = rec["h"] ?? rec["height"];
  if (
    typeof x === "number" &&
    typeof y === "number" &&
    typeof w === "number" &&
    typeof h === "number"
  ) {
    return { x, y, w, h };
  }
  return undefined;
}

export function parseRawAXElements(rawList: unknown): RawAXElement[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const out: RawAXElement[] = [];
  for (const item of rawList) {
    const rec = asRecord(item);
    if (!rec) {
      continue;
    }
    const elementIndex = rec["element_index"];
    const elementToken = rec["element_token"];
    const role = rec["role"];
    if (
      typeof elementIndex !== "number" ||
      typeof elementToken !== "string" ||
      typeof role !== "string"
    ) {
      continue;
    }
    const subrole = typeof rec["subrole"] === "string" ? rec["subrole"] : undefined;
    const title = typeof rec["title"] === "string" ? rec["title"] : undefined;
    const label =
      typeof rec["label"] === "string" ? rec["label"] : title;
    const value = asOptionalString(rec["value"]);
    const enabled =
      typeof rec["enabled"] === "boolean" ? rec["enabled"] : undefined;
    const focused =
      typeof rec["focused"] === "boolean" ? rec["focused"] : undefined;
    const actions = Array.isArray(rec["actions"])
      ? rec["actions"].filter((a): a is string => typeof a === "string")
      : [];
    const frame = parseFrame(rec["frame"]);
    const depth = typeof rec["depth"] === "number" ? rec["depth"] : 0;
    const parentIndex =
      typeof rec["parent_index"] === "number" ? rec["parent_index"] : undefined;
    const identifier =
      typeof rec["identifier"] === "string"
        ? rec["identifier"]
        : typeof rec["ax_identifier"] === "string"
          ? rec["ax_identifier"]
          : undefined;
    const url = typeof rec["url"] === "string" ? rec["url"] : undefined;

    out.push({
      elementIndex,
      elementToken,
      role,
      ...(subrole !== undefined ? { subrole } : {}),
      ...(label !== undefined ? { label } : {}),
      ...(title !== undefined ? { title } : {}),
      ...(value !== undefined ? { value } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
      ...(focused !== undefined ? { focused } : {}),
      actions,
      ...(frame !== undefined ? { frame } : {}),
      depth,
      ...(parentIndex !== undefined ? { parentIndex } : {}),
      ...(identifier !== undefined ? { identifier } : {}),
      ...(url !== undefined ? { url } : {}),
    });
  }
  return out;
}

export function parseAXObservations(rawList: unknown): AXObservation[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const out: AXObservation[] = [];
  for (const item of rawList) {
    const rec = asRecord(item);
    if (!rec || typeof rec["role"] !== "string") {
      continue;
    }
    const label = typeof rec["label"] === "string" ? rec["label"] : undefined;
    const value = asOptionalString(rec["value"]);
    const depth = typeof rec["depth"] === "number" ? rec["depth"] : 0;
    const frame = parseFrame(rec["frame"]);
    out.push({
      role: rec["role"],
      ...(label !== undefined ? { label } : {}),
      ...(value !== undefined ? { value } : {}),
      depth,
      ...(frame !== undefined ? { frame } : {}),
    });
  }
  return out;
}

function quantizeFrame(frame: AXFrame | undefined, root: AXFrame | undefined): string {
  if (!frame) {
    return "noframe";
  }
  const rx = root ? frame.x - root.x : frame.x;
  const ry = root ? frame.y - root.y : frame.y;
  const qx = Math.round(rx / 4);
  const qy = Math.round(ry / 4);
  const qw = Math.round(frame.w / 4);
  const qh = Math.round(frame.h / 4);
  return `${qx},${qy},${qw}x${qh}`;
}

function computeIdentityKeys(elements: readonly RawAXElement[]): string[] {
  const byIndex = new Map<number, RawAXElement>();
  for (const el of elements) {
    byIndex.set(el.elementIndex, el);
  }
  const rootFrame = elements.find((el) => el.depth === 0 && el.frame)?.frame;

  const siblingCountByParent = new Map<string, number>();
  const siblingOrdinal = new Map<number, number>();
  for (const el of elements) {
    const parentKey = el.parentIndex === undefined ? "root" : String(el.parentIndex);
    const sig = `${parentKey}|${el.role}|${el.subrole ?? ""}|${el.identifier ?? ""}|${el.label ?? ""}`;
    const count = siblingCountByParent.get(sig) ?? 0;
    siblingCountByParent.set(sig, count + 1);
    siblingOrdinal.set(el.elementIndex, count);
  }

  const segmentMemo = new Map<number, string>();
  const buildPath = (index: number, visited = new Set<number>()): string => {
    const cached = segmentMemo.get(index);
    if (cached !== undefined) {
      return cached;
    }
    if (visited.has(index)) {
      return "cycle";
    }
    visited.add(index);
    const el = byIndex.get(index);
    if (!el) {
      return "missing";
    }
    const ord = siblingOrdinal.get(index) ?? 0;
    const own = `${el.role}:${el.subrole ?? ""}:${el.identifier ?? ""}:${el.label ?? ""}#${ord}`;
    const full =
      el.parentIndex !== undefined && byIndex.has(el.parentIndex)
        ? `${buildPath(el.parentIndex, visited)}/${own}`
        : own;
    segmentMemo.set(index, full);
    return full;
  };

  return elements.map((el) => {
    const path = buildPath(el.elementIndex);
    const actionsSig = [...el.actions].sort().join(",");
    const frameSig = quantizeFrame(el.frame, rootFrame);
    return JSON.stringify([
      path,
      el.identifier ?? "",
      el.url ?? "",
      actionsSig,
      frameSig,
    ]);
  });
}

function diffElementFields(prev: AXElement, next: AXElement): string[] {
  const changed: string[] = [];
  if (prev.label !== next.label) {
    changed.push("label");
  }
  if (prev.value !== next.value) {
    changed.push("value");
  }
  if (prev.enabled !== next.enabled) {
    changed.push("enabled");
  }
  if (prev.focused !== next.focused) {
    changed.push("focused");
  }
  if (prev.url !== next.url) {
    changed.push("url");
  }
  return changed;
}

export class WindowAXTracker {
  private nextRefId = 1;
  private activeRefs = new Map<number, TrackedElement>();
  private readonly expiredRefs = new Set<number>();
  private readonly scopes = new Map<string, ScopeSnapshot>();
  private latestSnapshotId: string | null = null;
  private latestRevision: number | null = null;

  getLatestSnapshotId(): string | null {
    return this.latestSnapshotId;
  }

  getLatestRevision(): number | null {
    return this.latestRevision;
  }

  resolveRef(ref: number): {
    readonly ok: true;
    readonly elementToken: string;
    readonly element: AXElement;
  } | {
    readonly ok: false;
    readonly expired: boolean;
  } {
    const tracked = this.activeRefs.get(ref);
    if (tracked) {
      return {
        ok: true,
        elementToken: tracked.elementToken,
        element: tracked.element,
      };
    }
    return {
      ok: false,
      expired: this.expiredRefs.has(ref),
    };
  }

  invalidateAll(): void {
    for (const ref of this.activeRefs.keys()) {
      this.expiredRefs.add(ref);
    }
    this.activeRefs.clear();
    this.scopes.clear();
  }

  ingestSnapshot(params: {
    readonly windowId: number;
    readonly pid: number;
    readonly appName: string;
    readonly windowTitle: string;
    readonly snapshotId: string;
    readonly revision: number | null;
    readonly truncated: boolean;
    readonly rawElements: readonly RawAXElement[];
    readonly observations: readonly AXObservation[];
    readonly scopeQuery?: string;
    readonly full: boolean;
  }): AXStateResult {
    const scopeKey = params.scopeQuery ?? "";
    const previousScope = this.scopes.get(scopeKey);
    const identityKeys = computeIdentityKeys(params.rawElements);

    const keyFrequency = new Map<string, number>();
    for (const key of identityKeys) {
      keyFrequency.set(key, (keyFrequency.get(key) ?? 0) + 1);
    }

    let screenReplaced = false;
    if (previousScope) {
      if (
        previousScope.windowTitle.length > 0 &&
        params.windowTitle.length > 0 &&
        previousScope.windowTitle !== params.windowTitle
      ) {
        screenReplaced = true;
      } else if (previousScope.identityToRef.size >= 3) {
        let matched = 0;
        for (const key of identityKeys) {
          if (keyFrequency.get(key) === 1 && previousScope.identityToRef.has(key)) {
            matched += 1;
          }
        }
        const retentionRatio = matched / previousScope.identityToRef.size;
        if (retentionRatio < 0.35) {
          screenReplaced = true;
        }
      }
    }

    const nextActiveRefs = new Map<number, TrackedElement>();
    const nextElementsByRef = new Map<number, AXElement>();
    const nextIdentityToRef = new Map<string, number>();
    const resultElements: AXElement[] = [];
    const added: AXElement[] = [];
    const changed: AXElementChange[] = [];
    const matchedPrevRefs = new Set<number>();

    for (let i = 0; i < params.rawElements.length; i += 1) {
      const raw = params.rawElements[i]!;
      const identityKey = identityKeys[i]!;
      const uniqueInSnapshot = keyFrequency.get(identityKey) === 1;

      let assignedRef: number | undefined;
      if (!screenReplaced && uniqueInSnapshot && previousScope) {
        const candidateRef = previousScope.identityToRef.get(identityKey);
        if (
          candidateRef !== undefined &&
          !matchedPrevRefs.has(candidateRef) &&
          this.activeRefs.has(candidateRef)
        ) {
          assignedRef = candidateRef;
          matchedPrevRefs.add(candidateRef);
        }
      }

      if (assignedRef === undefined) {
        assignedRef = this.nextRefId;
        this.nextRefId += 1;
      }

      const element: AXElement = {
        ref: assignedRef,
        role: raw.role,
        ...(raw.subrole !== undefined ? { subrole: raw.subrole } : {}),
        ...(raw.label !== undefined ? { label: raw.label } : {}),
        ...(raw.value !== undefined ? { value: raw.value } : {}),
        ...(raw.enabled !== undefined ? { enabled: raw.enabled } : {}),
        ...(raw.focused !== undefined ? { focused: raw.focused } : {}),
        actions: raw.actions,
        ...(raw.frame !== undefined ? { frame: raw.frame } : {}),
        depth: raw.depth,
        ...(raw.url !== undefined ? { url: raw.url } : {}),
      };

      resultElements.push(element);
      nextActiveRefs.set(assignedRef, {
        ref: assignedRef,
        identityKey,
        elementToken: raw.elementToken,
        element,
      });
      nextElementsByRef.set(assignedRef, element);
      if (uniqueInSnapshot) {
        nextIdentityToRef.set(identityKey, assignedRef);
      }

      if (previousScope) {
        const prevElement = previousScope.elementsByRef.get(assignedRef);
        if (!prevElement) {
          added.push(element);
        } else {
          const changedFields = diffElementFields(prevElement, element);
          if (changedFields.length > 0) {
            changed.push({
              ref: assignedRef,
              element,
              changedFields,
            });
          }
        }
      }
    }

    const removed: AXElement[] = [];
    if (previousScope) {
      for (const [prevRef, prevElement] of previousScope.elementsByRef.entries()) {
        if (!nextElementsByRef.has(prevRef)) {
          removed.push(prevElement);
        }
      }
    }

    for (const oldRef of this.activeRefs.keys()) {
      if (!nextActiveRefs.has(oldRef)) {
        this.expiredRefs.add(oldRef);
      }
    }
    this.activeRefs = nextActiveRefs;
    this.latestSnapshotId = params.snapshotId;
    this.latestRevision = params.revision;
    this.scopes.set(scopeKey, {
      windowTitle: params.windowTitle,
      elementsByRef: nextElementsByRef,
      identityToRef: nextIdentityToRef,
    });

    const focusedEl = resultElements.find((el) => el.focused === true);
    const isDiff = previousScope !== undefined && !params.full;

    return {
      windowId: params.windowId,
      pid: params.pid,
      appName: params.appName,
      windowTitle: params.windowTitle,
      snapshotId: params.snapshotId,
      revision: params.revision,
      ...(params.scopeQuery !== undefined ? { scopeQuery: params.scopeQuery } : {}),
      truncated: params.truncated,
      focusedRef: focusedEl ? focusedEl.ref : null,
      elements: resultElements,
      observations: params.observations,
      diff: {
        isDiff,
        added,
        changed,
        removed,
      },
    };
  }
}

function formatElementLine(el: AXElement, prefix = ""): string {
  const indent = "  ".repeat(Math.min(el.depth, 6));
  const rolePart = el.subrole ? `${el.role}/${el.subrole}` : el.role;
  const labelPart = el.label !== undefined && el.label.length > 0 ? ` "${el.label}"` : "";
  const valuePart =
    el.value !== undefined && el.value.length > 0 ? ` value=${JSON.stringify(el.value)}` : "";
  const flags: string[] = [];
  if (el.enabled === false) {
    flags.push("disabled");
  }
  if (el.focused === true) {
    flags.push("focused");
  }
  const flagPart = flags.length > 0 ? ` (${flags.join(", ")})` : "";
  return `${prefix}${indent}[${el.ref}] ${rolePart}${labelPart}${valuePart}${flagPart}`;
}

export function formatAXStateText(state: AXStateResult): string {
  const lines: string[] = [];
  const titlePart = state.windowTitle.length > 0 ? ` "${state.windowTitle}"` : "";
  const queryPart = state.scopeQuery ? ` query=${JSON.stringify(state.scopeQuery)}` : "";
  const modeTag = state.diff.isDiff ? "diff" : "full";
  lines.push(
    `${state.appName} (pid ${state.pid}, window ${state.windowId})${titlePart} [${modeTag}, snapshot=${state.snapshotId}${queryPart}]`,
  );

  if (state.focusedRef !== null) {
    const focused = state.elements.find((el) => el.ref === state.focusedRef);
    if (focused) {
      lines.push(`Focused: ${formatElementLine(focused).trim()}`);
    }
  }

  if (state.diff.isDiff) {
    const { added, changed, removed } = state.diff;
    if (added.length === 0 && changed.length === 0 && removed.length === 0) {
      lines.push("No element changes since previous observation in this scope.");
    } else {
      for (const item of added) {
        lines.push(formatElementLine(item, "+ "));
      }
      for (const item of changed) {
        lines.push(
          `${formatElementLine(item.element, "~ ")} [changed: ${item.changedFields.join(", ")}]`,
        );
      }
      for (const item of removed) {
        lines.push(formatElementLine(item, "- "));
      }
    }
  } else {
    for (const item of state.elements) {
      lines.push(formatElementLine(item));
    }
    if (state.observations.length > 0) {
      lines.push("Observations:");
      for (const obs of state.observations) {
        const labelPart = obs.label ? ` "${obs.label}"` : "";
        const valuePart =
          obs.value !== undefined && obs.value.length > 0
            ? ` value=${JSON.stringify(obs.value)}`
            : "";
        lines.push(`  - ${obs.role}${labelPart}${valuePart}`);
      }
    }
  }

  if (state.truncated) {
    lines.push("(tree truncated; narrow with query or pass higher maxElements)");
  }

  return lines.join("\n");
}

export function matchesAXCondition(
  state: AXStateResult,
  condition: AXCondition,
): boolean {
  if (typeof condition === "string") {
    const needle = condition.toLowerCase();
    for (const el of state.elements) {
      if (
        el.label?.toLowerCase().includes(needle) ||
        el.value?.toLowerCase().includes(needle)
      ) {
        return true;
      }
    }
    for (const obs of state.observations) {
      if (
        obs.label?.toLowerCase().includes(needle) ||
        obs.value?.toLowerCase().includes(needle)
      ) {
        return true;
      }
    }
    return false;
  }

  if (
    condition.text !== undefined &&
    condition.role === undefined &&
    condition.label === undefined &&
    condition.value === undefined &&
    condition.enabled === undefined &&
    condition.focused === undefined &&
    condition.ref === undefined
  ) {
    return matchesAXCondition(state, condition.text);
  }

  return state.elements.some((el) => {
    if (condition.ref !== undefined && el.ref !== condition.ref) {
      return false;
    }
    if (
      condition.role !== undefined &&
      el.role.toLowerCase() !== condition.role.toLowerCase()
    ) {
      return false;
    }
    if (
      condition.label !== undefined &&
      !(el.label ?? "").toLowerCase().includes(condition.label.toLowerCase())
    ) {
      return false;
    }
    if (
      condition.value !== undefined &&
      (el.value ?? "") !== condition.value
    ) {
      return false;
    }
    if (condition.enabled !== undefined && el.enabled !== condition.enabled) {
      return false;
    }
    if (condition.focused !== undefined && el.focused !== condition.focused) {
      return false;
    }
    if (condition.text !== undefined) {
      const needle = condition.text.toLowerCase();
      const hit =
        (el.label ?? "").toLowerCase().includes(needle) ||
        (el.value ?? "").toLowerCase().includes(needle);
      if (!hit) {
        return false;
      }
    }
    return true;
  });
}
