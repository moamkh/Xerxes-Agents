// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const actionPins: Readonly<
  Record<string, Readonly<{ sha: string; version: string }>>
> = Object.freeze({
  "actions/cache": Object.freeze({
    sha: "0057852bfaa89a56745cba8c7296529d2fc39830",
    version: "v4",
  }),
  "actions/checkout": Object.freeze({
    sha: "34e114876b0b11c390a56381ad16ebd13914f8d5",
    version: "v4",
  }),
  "actions/upload-artifact": Object.freeze({
    sha: "ea165f8d65b6e75b540449e92b4886f43607fa02",
    version: "v4",
  }),
  "oven-sh/setup-bun": Object.freeze({
    sha: "0c5077e51419868618aeaa5fe8019c62421857d6",
    version: "v2",
  }),
});

describe("native Bun workflow contracts", () => {
  test("Windows runtime dependencies and version agree with the frozen workspace lockfile", async () => {
    const runtimeDirectory = resolve(repositoryRoot, "xerxes");
    const manifest = record(
      await Bun.file(resolve(runtimeDirectory, "package.json")).json(),
      "runtime manifest",
    );
    const lock = record(
      Bun.JSONC.parse(await Bun.file(resolve(repositoryRoot, "bun.lock")).text()),
      "runtime lockfile",
    );
    const workspace = record(record(lock.workspaces, "lock workspaces")["xerxes"], "runtime workspace");
    expect(workspace.version).toBe(manifest.version);
    expect(workspace.dependencies).toEqual(manifest.dependencies);
  });

  test("upstream merges cannot silently restore Apple host components or packaging", async () => {
    const roots = ["assets", "xerxes/scripts", "xerxes/src", "xerxes/skills"];
    const blocked = /(?:^|\/)(?:packageDesktopMac|machO|macPermissions\w*|macosNotifyStatus|macProbe|mlxConfig|cuaDriver\w*)\.tsx?$|(?:^|\/)apple-reminders\/|\.(?:swift|dmg|icns|dylib)$|^installer\/background\.(?:svg|tiff)$/iu;
    const matches: string[] = [];
    for (const root of roots) {
      const files = new Bun.Glob("**/*").scan({ cwd: resolve(repositoryRoot, root), onlyFiles: true });
      for await (const path of files) {
        if (blocked.test(path.replaceAll("\\", "/"))) matches.push(root + "/" + path);
      }
    }
    expect(matches).toEqual([]);
    for (const path of ["package.json", "xerxes/package.json"]) {
      const pkg = await Bun.file(resolve(repositoryRoot, path)).json();
      expect(JSON.stringify(pkg.scripts)).not.toMatch(/packageDesktopMac|hdiutil|notarytool|darwin-|\.dmg\b/iu);
    }
    const workflows = new Bun.Glob("*.{yml,yaml}").scan({ cwd: resolve(repositoryRoot, ".github/workflows") });
    for await (const name of workflows) {
      expect(await readWorkflow(name)).not.toMatch(/macos-(?:latest|\d+)|darwin-(?:arm64|x64)|\.dmg\b/iu);
    }
  });

  test("Bun CI validates the root native lifecycle without Python commands", async () => {
    const workflow = await readWorkflow("bun-ci.yml");

    expect(() => Bun.YAML.parse(workflow)).not.toThrow();
    expectPinnedActions(workflow);
    expect(workflow).toContain(pinnedUse("oven-sh/setup-bun"));
    expect(workflow).toContain("bun install --frozen-lockfile");
    const gates = ["bun run check", "bun run test:runtime", "bun run test:ui", "bun run --cwd xerxes test:mobile", "bun run build"];
    const commands = [...workflow.matchAll(/^\s*run:\s+(.+)$/gmu)].map(match => match[1]?.trim());
    for (const command of gates) expect(commands).toContain(command);
    expect(commands.filter(command => gates.includes(command ?? ""))).toEqual(gates);
    expect(workflow).toContain("bun run smoke");
    expect(workflow).toContain("bun run docs:build");
    expect(workflow).toContain(pinnedUse("actions/upload-artifact"));
    expect(workflow).not.toMatch(/\b(?:python|pip|pypi|uv)\b/iu);
  });

  test("Bun CI builds and smokes the Windows x64 desktop package", async () => {
    const workflow = await readWorkflow("bun-ci.yml");
    const commands = [
      "bun ./node_modules/electron/install.js",
      "bun run --cwd xerxes build:installer",
      "bun xerxes/scripts/smokeDesktopDaemon.ts './xerxes/dist/Xerxes Agents-win32-x64'",
    ];
    expect(workflow).toContain("bun run build:vscode");
    expect(workflow).toContain("Xerxes-Agents-*-Windows-x64.zip");
    expect(workflow).toContain("xerxes-agents-*-win32-x64.vsix");
    for (const command of commands) expect(workflow).toContain(command);
    expect(commands.map(command => workflow.indexOf(command))).toEqual(
      commands.map(command => workflow.indexOf(command)).toSorted((a, b) => a - b),
    );
  });

  test("Windows CI has no publication jobs or repository write permissions", async () => {
    const workflow = await readWorkflow("bun-ci.yml");
    const parsed = record(Bun.YAML.parse(workflow), "CI workflow");
    const jobs = record(parsed.jobs, "jobs");
    expect(Object.keys(jobs)).toEqual(["windows"]);
    expect(record(jobs.windows, "Windows job")["runs-on"]).toBe("windows-latest");
    expect(parsed.permissions).toEqual({ contents: "read" });
    expect(record(parsed.env, "env").BUN_VERSION).toBe("1.3.14");
    for (const event of ["push", "pull_request"]) {
      expect(record(record(parsed.on, "events")[event], event).branches).toEqual(["windows"]);
    }
    expect(workflow).toContain("persist-credentials: false");
    expect(workflow).not.toMatch(/contents:\s*write|\bpublish\b|\bsecrets\.|action-gh-release/iu);
    for (const name of ["bun-release.yml", "vscode-marketplace.yml"]) {
      expect(await Bun.file(joinWorkflowPath(name)).exists()).toBeFalse();
    }
  });
});

function expectPinnedActions(workflow: string): void {
  const uses = [
    ...workflow.matchAll(
      /^\s*(?:-\s*)?uses:\s+([^\s#]+)(?:\s+#\s+(\S+))?\s*$/gmu,
    ),
  ];

  expect(uses.length).toBeGreaterThan(0);
  for (const match of uses) {
    const reference = match[1];
    const version = match[2];
    expect(reference).toMatch(/^[^@\s]+@[0-9a-f]{40}$/u);

    const separator = reference?.lastIndexOf("@") ?? -1;
    const action = reference?.slice(0, separator);
    const expected = action === undefined ? undefined : actionPins[action];
    expect(expected).toBeDefined();
    if (expected === undefined || action === undefined) continue;

    expect(reference).toBe(`${action}@${expected.sha}`);
    expect(version).toBe(expected.version);
  }
}

function pinnedUse(action: string): string {
  const pin = actionPins[action];
  if (pin === undefined)
    throw new Error(`Missing workflow action pin for ${action}`);
  return `${action}@${pin.sha} # ${pin.version}`;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

async function readWorkflow(name: string): Promise<string> {
  return readFile(joinWorkflowPath(name), "utf8");
}

function joinWorkflowPath(name: string): string {
  return resolve(repositoryRoot, ".github/workflows", name);
}
