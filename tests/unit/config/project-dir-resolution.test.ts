/**
 * Resolving the project root from what a host reports.
 *
 * Claude Code's `workspace.current_dir` follows every `cd`, so a session inside
 * `docs/` reported `docs` — and a nested `.golem/` there shadowed the real
 * project, drawing "off". `workspace.project_dir` (the launch dir) and the
 * hooks' `CLAUDE_PROJECT_DIR` do not move.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseSessionInput } from "../../../src/cli/statusline.js";
import {
  normalizeHostPath,
  projectDirFor,
  projectDirForHook,
  resolveProjectDir,
} from "../../../src/config/paths.js";
import { useTempDirs } from "../../helpers/tmp.js";

const tmp = useTempDirs("golem-projdir-");

async function golemProject(dir: string): Promise<void> {
  await mkdir(path.join(dir, ".golem"), { recursive: true });
  await writeFile(path.join(dir, ".golem", "settings.json"), "{}\n");
}

/** root/ is a project; root/docs has its OWN nested project marker. */
async function shadowedLayout(): Promise<{ root: string; docs: string; plain: string }> {
  const root = await tmp();
  const docs = path.join(root, "docs");
  const plain = path.join(root, "src", "deep");
  await mkdir(plain, { recursive: true });
  await golemProject(root);
  await golemProject(docs);
  return { root, docs, plain };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveProjectDir", () => {
  it("prefers the launch dir over a nested project the session cd'd into", async () => {
    const { root, docs } = await shadowedLayout();
    expect(resolveProjectDir([root, docs])).toBe(root);
  });

  it("documents the old failure: current_dir alone resolves to the nested project", async () => {
    const { docs } = await shadowedLayout();
    expect(resolveProjectDir([docs])).toBe(docs);
  });

  it("walks up from a plain subdirectory to the project root", async () => {
    const { root, plain } = await shadowedLayout();
    expect(resolveProjectDir([plain])).toBe(root);
  });

  it("falls through to a later candidate when an earlier one is outside any project", async () => {
    const { root, plain } = await shadowedLayout();
    const elsewhere = await tmp();
    expect(resolveProjectDir([elsewhere, plain])).toBe(root);
  });

  it("skips undefined and empty candidates", async () => {
    const { root } = await shadowedLayout();
    expect(resolveProjectDir([undefined, "", root])).toBe(root);
  });

  it("returns the first candidate untouched when none is inside a project", async () => {
    const a = await tmp();
    const b = await tmp();
    expect(resolveProjectDir([a, b])).toBe(a);
  });

  it("projectDirFor keeps its single-candidate behaviour", async () => {
    const { root, plain } = await shadowedLayout();
    expect(projectDirFor(plain)).toBe(root);
  });
});

describe("projectDirForHook", () => {
  it("prefers CLAUDE_PROJECT_DIR over the payload cwd", async () => {
    const { root, docs } = await shadowedLayout();
    vi.stubEnv("CLAUDE_PROJECT_DIR", root);
    expect(projectDirForHook(docs)).toBe(root);
  });

  it("uses the payload cwd when CLAUDE_PROJECT_DIR is not a Golem project", async () => {
    const { root, plain } = await shadowedLayout();
    vi.stubEnv("CLAUDE_PROJECT_DIR", await tmp());
    expect(projectDirForHook(plain)).toBe(root);
  });

  it("uses the payload cwd when CLAUDE_PROJECT_DIR is unset", async () => {
    const { root, plain } = await shadowedLayout();
    vi.stubEnv("CLAUDE_PROJECT_DIR", "");
    expect(projectDirForHook(plain)).toBe(root);
  });
});

describe("normalizeHostPath", () => {
  it("rewrites a Git-Bash style drive path on win32", () => {
    expect(normalizeHostPath("/d/Personal/Projects/Hummingbird", "win32")).toBe(
      "D:\\Personal\\Projects\\Hummingbird",
    );
    expect(normalizeHostPath("/c", "win32")).toBe("C:\\");
  });

  it("leaves a native Windows path alone", () => {
    expect(normalizeHostPath("D:\\Personal\\Projects", "win32")).toBe("D:\\Personal\\Projects");
  });

  it("leaves every path alone off win32", () => {
    expect(normalizeHostPath("/d/Personal/Projects", "linux")).toBe("/d/Personal/Projects");
  });
});

describe("parseSessionInput project_dir", () => {
  it("reads workspace.project_dir next to current_dir", () => {
    const s = parseSessionInput(
      JSON.stringify({ workspace: { current_dir: "/p/docs", project_dir: "/p" } }),
    );
    expect(s.projectDir).toBe("/p");
    expect(s.cwd).toBe("/p/docs");
  });

  it("leaves projectDir undefined when the host omits it", () => {
    expect(
      parseSessionInput(JSON.stringify({ workspace: { current_dir: "/p" } })).projectDir,
    ).toBeUndefined();
  });
});
