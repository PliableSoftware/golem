/**
 * Resolving the project root from what a host reports.
 *
 * Claude Code's `workspace.current_dir` follows every `cd`, so a session inside
 * `docs/` reported `docs` — and a nested `.golem/` there shadowed the real
 * project, drawing "off". `workspace.project_dir` (the launch dir) and the
 * hooks' `CLAUDE_PROJECT_DIR` do not move.
 */

import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseSessionInput, resolveSessionProjectDir } from "../../../src/cli/statusline.js";
import {
  findProjectDir,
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
  vi.restoreAllMocks();
});

describe("resolveProjectDir", () => {
  it("prefers the launch project over a nested one the session cd'd into (the shadow case)", async () => {
    const { root, docs } = await shadowedLayout();
    expect(resolveProjectDir({ current: docs, launch: [root] })).toBe(root);
  });

  it("documents the old failure: current_dir alone resolves to the nested project", async () => {
    const { docs } = await shadowedLayout();
    expect(resolveProjectDir({ current: docs })).toBe(docs);
  });

  it("lets an UNRELATED project win: its rules, not the launch project's, must apply", async () => {
    const a = await tmp();
    const b = await tmp();
    await golemProject(a);
    await golemProject(b);
    expect(resolveProjectDir({ current: b, launch: [a] })).toBe(b);
  });

  it("walks up from a plain subdirectory to the project root", async () => {
    const { root, plain } = await shadowedLayout();
    expect(resolveProjectDir({ current: plain })).toBe(root);
    expect(resolveProjectDir({ current: plain, launch: [root] })).toBe(root);
  });

  it("uses the launch project when current is outside any project", async () => {
    const { root } = await shadowedLayout();
    expect(resolveProjectDir({ current: await tmp(), launch: [root] })).toBe(root);
  });

  it("uses the first launch candidate that is inside a project", async () => {
    const { root } = await shadowedLayout();
    expect(resolveProjectDir({ launch: [undefined, await tmp(), root] })).toBe(root);
  });

  it("returns current untouched when nothing is inside a project (never redirects a non-project session)", async () => {
    const cur = await tmp();
    const launch = await tmp();
    expect(resolveProjectDir({ current: cur, launch: [launch] })).toBe(cur);
  });

  it("skips undefined and empty candidates", async () => {
    const { root } = await shadowedLayout();
    expect(resolveProjectDir({ current: "", launch: [undefined, "", root] })).toBe(root);
  });

  it("projectDirFor keeps its single-candidate behaviour", async () => {
    const { root, plain } = await shadowedLayout();
    expect(projectDirFor(plain)).toBe(root);
  });
});

describe("home directory is not a project", () => {
  it("does not resolve to ~ when walking up from a folder beneath it", async () => {
    const home = await tmp();
    await golemProject(home); // user-scope ~/.golem/settings.json
    const code = path.join(home, "code", "projA");
    await mkdir(code, { recursive: true });
    vi.spyOn(os, "homedir").mockReturnValue(home);
    expect(findProjectDir(code)).toBeNull();
    // a launch dir under home must not outrank the real project either
    const projA = code;
    await golemProject(projA);
    expect(resolveProjectDir({ current: projA, launch: [path.join(home, "code")] })).toBe(projA);
  });

  it("still honours a project that IS the home directory when the walk starts there", async () => {
    const home = await tmp();
    await golemProject(home);
    vi.spyOn(os, "homedir").mockReturnValue(home);
    expect(findProjectDir(home)).toBe(home);
  });
});

describe("projectDirForHook", () => {
  it("prefers CLAUDE_PROJECT_DIR over a nested project in the payload cwd", async () => {
    const { root, docs } = await shadowedLayout();
    vi.stubEnv("CLAUDE_PROJECT_DIR", root);
    expect(projectDirForHook(docs)).toBe(root);
  });

  it("uses an unrelated project in the payload cwd over CLAUDE_PROJECT_DIR", async () => {
    const a = await tmp();
    const b = await tmp();
    await golemProject(a);
    await golemProject(b);
    vi.stubEnv("CLAUDE_PROJECT_DIR", a);
    expect(projectDirForHook(b)).toBe(b);
  });

  it("uses the payload cwd when CLAUDE_PROJECT_DIR is not a Golem project", async () => {
    const { root, plain } = await shadowedLayout();
    vi.stubEnv("CLAUDE_PROJECT_DIR", await tmp());
    expect(projectDirForHook(plain)).toBe(root);
  });

  it("returns the payload cwd, not CLAUDE_PROJECT_DIR, when neither is a project", async () => {
    const cwd = await tmp();
    vi.stubEnv("CLAUDE_PROJECT_DIR", await tmp());
    expect(projectDirForHook(cwd)).toBe(cwd);
  });

  it("works with CLAUDE_PROJECT_DIR unset", async () => {
    const { root, plain } = await shadowedLayout();
    vi.stubEnv("CLAUDE_PROJECT_DIR", "");
    expect(projectDirForHook(plain)).toBe(root);
  });
});

describe("resolveSessionProjectDir (status line wiring)", () => {
  it("project_dir beats a nested current_dir", async () => {
    const { root, docs } = await shadowedLayout();
    expect(resolveSessionProjectDir({ cwd: docs, projectDir: root }, {})).toBe(root);
  });

  it("falls back to CLAUDE_PROJECT_DIR when the payload has no project_dir", async () => {
    const { root, docs } = await shadowedLayout();
    expect(resolveSessionProjectDir({ cwd: docs }, { CLAUDE_PROJECT_DIR: root })).toBe(root);
  });

  it("an unrelated current_dir project wins over project_dir", async () => {
    const a = await tmp();
    const b = await tmp();
    await golemProject(a);
    await golemProject(b);
    expect(resolveSessionProjectDir({ cwd: b, projectDir: a }, {})).toBe(b);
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
