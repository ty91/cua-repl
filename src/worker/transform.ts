import { parse, type Node } from "acorn";

export interface BindingRecord {
  readonly name: string;
  readonly kind: "const" | "let";
}

export interface TransformedCell {
  readonly code: string;
  readonly declaredBindings: readonly BindingRecord[];
}

interface AcornProgram extends Node {
  readonly body: readonly AcornStatement[];
}

interface AcornStatement extends Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly kind?: "var" | "let" | "const";
  readonly declarations?: readonly AcornVariableDeclarator[];
  readonly id?: AcornIdentifier | null;
  readonly expression?: Node & { readonly start: number; readonly end: number };
}

interface AcornVariableDeclarator extends Node {
  readonly id: AcornPattern;
}

interface AcornIdentifier extends Node {
  readonly type: "Identifier";
  readonly name: string;
}

interface AcornPattern extends Node {
  readonly type: string;
  readonly name?: string;
  readonly properties?: readonly (Node & { readonly value?: AcornPattern; readonly argument?: AcornPattern })[];
  readonly elements?: readonly (AcornPattern | null)[];
  readonly left?: AcornPattern;
  readonly argument?: AcornPattern;
}

function collectPatternNames(pattern: AcornPattern, out: Set<string>): void {
  switch (pattern.type) {
    case "Identifier":
      if (pattern.name) {
        out.add(pattern.name);
      }
      return;
    case "ObjectPattern":
      for (const prop of pattern.properties ?? []) {
        if (prop.value) {
          collectPatternNames(prop.value, out);
        } else if (prop.argument) {
          collectPatternNames(prop.argument, out);
        }
      }
      return;
    case "ArrayPattern":
      for (const element of pattern.elements ?? []) {
        if (element) {
          collectPatternNames(element, out);
        }
      }
      return;
    case "AssignmentPattern":
      if (pattern.left) {
        collectPatternNames(pattern.left, out);
      }
      return;
    case "RestElement":
      if (pattern.argument) {
        collectPatternNames(pattern.argument, out);
      }
      return;
    default:
      return;
  }
}

export function transformCellCode(
  source: string,
  existingBindings: readonly BindingRecord[],
): TransformedCell {
  const ast = parse(source, {
    ecmaVersion: "latest",
    sourceType: "script",
    allowAwaitOutsideFunction: true,
    allowReturnOutsideFunction: true,
  }) as unknown as AcornProgram;

  const declaredMap = new Map<string, "const" | "let">();
  for (const stmt of ast.body) {
    if (stmt.type === "VariableDeclaration" && stmt.declarations) {
      const kind: "const" | "let" = stmt.kind === "const" ? "const" : "let";
      const names = new Set<string>();
      for (const decl of stmt.declarations) {
        collectPatternNames(decl.id, names);
      }
      for (const name of names) {
        declaredMap.set(name, kind);
      }
    } else if (
      (stmt.type === "FunctionDeclaration" || stmt.type === "ClassDeclaration") &&
      stmt.id?.name
    ) {
      declaredMap.set(stmt.id.name, "let");
    }
  }

  let bodySource = source;
  const lastStmt = ast.body.length > 0 ? ast.body[ast.body.length - 1] : undefined;
  if (lastStmt && lastStmt.type === "ExpressionStatement" && lastStmt.expression) {
    const before = source.slice(0, lastStmt.start);
    const expr = source.slice(lastStmt.expression.start, lastStmt.expression.end);
    const after = source.slice(lastStmt.end);
    bodySource = `${before}__cellResult = (${expr}); __hasCellResult = true;${after}`;
  }

  const prologueLines: string[] = [];
  const existingLetSyncNames: string[] = [];

  for (const binding of existingBindings) {
    if (!declaredMap.has(binding.name)) {
      const keyword = binding.kind === "const" ? "const" : "let";
      prologueLines.push(`${keyword} ${binding.name} = __scope[${JSON.stringify(binding.name)}];`);
      if (binding.kind === "let") {
        existingLetSyncNames.push(binding.name);
      }
    }
  }

  const declaredSyncLines = Array.from(declaredMap.keys()).map(
    (name) => `__scope[${JSON.stringify(name)}] = ${name};`,
  );

  const existingSyncLines = existingLetSyncNames.map(
    (name) => `__scope[${JSON.stringify(name)}] = ${name};`,
  );

  const wrapped = [
    "(async () => {",
    "  let __cellResult = undefined;",
    "  let __hasCellResult = false;",
    ...prologueLines.map((line) => `  ${line}`),
    "  try {",
    bodySource,
    ...declaredSyncLines.map((line) => `    ${line}`),
    "  } finally {",
    ...existingSyncLines.map((line) => `    ${line}`),
    "  }",
    "  return { hasValue: __hasCellResult, value: __cellResult };",
    "})()",
  ].join("\n");

  const declaredBindings: BindingRecord[] = Array.from(declaredMap.entries()).map(
    ([name, kind]) => ({ name, kind }),
  );

  return {
    code: wrapped,
    declaredBindings,
  };
}
