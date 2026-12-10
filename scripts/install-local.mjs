import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const home = homedir();
const installRoot = join(home, ".local", "share", "cua-repl");
const appDir = join(installRoot, "app");
const binDir = join(home, ".local", "bin");
const binPath = join(binDir, "cua-repl");
const nodeBin = process.execPath;

const major = Number(process.versions.node.split(".")[0]);
if (!Number.isFinite(major) || major < 24) {
  throw new Error(
    `Node.js >= 24 is required to install cua-repl (current: ${process.versions.node}).`,
  );
}

execFileSync("pnpm", ["run", "build"], { cwd: repoRoot, stdio: "inherit" });

const packTmp = mkdtempSync(join(tmpdir(), "cua-repl-pack-"));
try {
  const packOut = execFileSync(
    "pnpm",
    ["pack", "--pack-destination", packTmp],
    { cwd: repoRoot, encoding: "utf8" },
  );
  const tgzLine = packOut
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.endsWith(".tgz"))
    .pop();
  if (!tgzLine) {
    throw new Error(`Could not locate packed tarball from pnpm pack output:\n${packOut}`);
  }
  const tgzPath = tgzLine.startsWith("/") ? tgzLine : join(packTmp, tgzLine);

  const stageDir = join(installRoot, `app-staging-${Date.now()}`);
  mkdirSync(stageDir, { recursive: true });
  execFileSync("tar", ["-xzf", tgzPath, "-C", stageDir, "--strip-components=1"], {
    stdio: "inherit",
  });
  execFileSync("pnpm", ["install", "--prod", "--ignore-scripts"], {
    cwd: stageDir,
    stdio: "inherit",
  });

  const backupDir = join(installRoot, `app-prev-${Date.now()}`);
  if (existsSync(appDir)) {
    rmSync(backupDir, { recursive: true, force: true });
    execFileSync("mv", [appDir, backupDir]);
  }
  try {
    execFileSync("mv", [stageDir, appDir]);
    if (existsSync(backupDir)) {
      rmSync(backupDir, { recursive: true, force: true });
    }
  } catch (error) {
    if (existsSync(backupDir) && !existsSync(appDir)) {
      execFileSync("mv", [backupDir, appDir]);
    }
    throw error;
  }

  mkdirSync(binDir, { recursive: true });
  const launcher = [
    "#!/bin/sh",
    "set -eu",
    `export PATH="${binDir}:$PATH"`,
    `exec "${nodeBin}" "${join(appDir, "dist", "cli.js")}" "$@"`,
    "",
  ].join("\n");
  writeFileSync(binPath, launcher, "utf8");
  chmodSync(binPath, 0o755);

  process.stdout.write(
    [
      "Installed cua-repl locally:",
      `  binary: ${binPath}`,
      `  app:    ${appDir}`,
      `  skill:  ${join(appDir, "skills", "cua")}`,
      `  node:   ${nodeBin}`,
    ].join("\n") + "\n",
  );
} finally {
  rmSync(packTmp, { recursive: true, force: true });
}
