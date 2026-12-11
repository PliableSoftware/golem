/**
 * Settings file locations (E1). Cross-platform: node:path + node:os only.
 *
 * Spec §5.1 / Decision 19 pin the user scope to the literal `~/.golem/`
 * directory (mirroring Claude Code's `~/.claude/`), so the user dir is
 * resolved via os.homedir() rather than env-paths platform config dirs —
 * recorded in docs/plan/verification-notes.md §17. env-paths remains the tool for
 * cache/data/log dirs elsewhere in WS-E.
 */

import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const USER_DIR_NAME = ".golem";
export const PROJECT_DIR_NAME = ".golem";
export const SETTINGS_FILE = "settings.json";
export const LOCAL_SETTINGS_FILE = "settings.local.json";

/** `~/.golem` for the current platform user. */
export function defaultUserDir(): string {
  return path.join(os.homedir(), USER_DIR_NAME);
}

/** Resolved absolute paths of the three settings files. */
export interface SettingsFilePaths {
  /** `<userDir>/settings.json` (user scope, lowest file layer). */
  readonly user: string;
  /** `<project>/.golem/settings.json` (project scope, committable). */
  readonly project: string;
  /** `<project>/.golem/settings.local.json` (personal overrides, gitignored). */
  readonly local: string;
}

/**
 * Walk up from `startDir` looking for a `.golem/settings.json` marker.
 * Returns the directory that contains the `.golem/` folder, or `null` when no
 * ancestor is a Golem project.
 *
 * `rootDir` caps how far up the tree the walk goes — the search stops (returning
 * `null`) at `rootDir`'s parent. This keeps tests isolated from the developer's
 * real home-directory `.golem/`: on Windows the system temp dir nests under the
 * user home, so an uncapped walk would otherwise find it.
 */
export function findProjectDir(startDir: string = process.cwd(), rootDir?: string): string | null {
  const start = path.resolve(startDir);
  let dir = start;
  const root = rootDir !== undefined ? path.resolve(rootDir) : undefined;
  const home = path.resolve(os.homedir());
  while (true) {
    // `~/.golem/settings.json` is the USER layer, not a project marker. Reached
    // by walking UP from somewhere else it would make the home directory the
    // "project" of every folder beneath it (state written into `~/.golem`, a
    // proxy.pid that never exists, "off"). Honoured only when the walk starts
    // at home itself.
    const isHomeAboveStart = dir === home && start !== home;
    if (!isHomeAboveStart && existsSync(path.join(dir, PROJECT_DIR_NAME, SETTINGS_FILE))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    if (root !== undefined && parent === root) return null;
    dir = parent;
  }
}

/**
 * Git-Bash / MSYS report Windows paths as `/d/Projects/x`, which `existsSync` on
 * Windows cannot resolve. Rewrite that form to `D:\Projects\x`; every other
 * input (and every other platform) is returned untouched.
 */
export function normalizeHostPath(p: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32") return p;
  const m = /^\/([a-zA-Z])(?:\/(.*))?$/.exec(p);
  if (m === null) return p;
  return `${m[1]?.toUpperCase()}:\\${(m[2] ?? "").replaceAll("/", "\\")}`;
}

/** True when `child` is `parent` or lies beneath it. */
function isWithin(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * The project directory for what a host reports.
 *
 * - `current` is the session's CURRENT directory (`workspace.current_dir`, a hook
 *   payload's `cwd`). It follows every `cd`, so it is often a subdirectory.
 * - `launch` lists directories the session was LAUNCHED from
 *   (`workspace.project_dir`, `CLAUDE_PROJECT_DIR`), best first. They do not move.
 *
 * Each is resolved to the nearest `.golem/settings.json` at or above it. When
 * both resolve, the CURRENT project wins — the user may have `cd`'d into an
 * unrelated Golem project, and its redaction rules, autonomy level and state are
 * the ones that must apply — EXCEPT when the current project is nested inside the
 * launch project (a stray `docs/.golem/settings.json` shadowing the real root),
 * where the launch project wins. With one side unresolved the other is used; with
 * neither, `current` is returned as-is (so a non-project session never has its
 * state redirected), and `process.cwd()` is used only when nothing was reported.
 */
export function resolveProjectDir(opts: {
  readonly current?: string | undefined;
  readonly launch?: ReadonlyArray<string | undefined>;
}): string {
  const given = (v: string | undefined): string | undefined =>
    typeof v === "string" && v.length > 0 ? normalizeHostPath(v) : undefined;
  const current = given(opts.current);
  const launches = (opts.launch ?? []).map(given).filter((v): v is string => v !== undefined);
  if (current === undefined && launches.length === 0) {
    const cwd = process.cwd();
    return findProjectDir(cwd) ?? cwd;
  }
  const cur = current !== undefined ? findProjectDir(current) : null;
  let launched: string | null = null;
  for (const l of launches) {
    launched = findProjectDir(l);
    if (launched !== null) break;
  }
  if (cur !== null && launched !== null) {
    return cur !== launched && isWithin(cur, launched) ? launched : cur;
  }
  return cur ?? launched ?? current ?? launches[0] ?? process.cwd();
}

/**
 * The project directory for a hook/status payload's `cwd`. A host reports the
 * session's CURRENT directory, which follows every `cd`, so it is often a
 * subdirectory; per-project state (`.golem/proxy.pid`, settings, session state)
 * lives at the project root. Falls back to `cwd` itself outside any project.
 */
export function projectDirFor(cwd?: string): string {
  return resolveProjectDir({ current: cwd });
}

/**
 * {@link projectDirFor} for a hook entry point. Claude Code exports
 * `CLAUDE_PROJECT_DIR` to hook commands (docs: code.claude.com/docs/en/hooks) —
 * the launch directory, which does not follow `cd`.
 */
export function projectDirForHook(cwd?: string): string {
  return resolveProjectDir({ current: cwd, launch: [process.env.CLAUDE_PROJECT_DIR] });
}

export function settingsFilePaths(opts: {
  readonly projectDir?: string;
  readonly userDir?: string;
}): SettingsFilePaths {
  const projectDir = path.resolve(opts.projectDir ?? process.cwd());
  const userDir = path.resolve(opts.userDir ?? defaultUserDir());
  return {
    user: path.join(userDir, SETTINGS_FILE),
    project: path.join(projectDir, PROJECT_DIR_NAME, SETTINGS_FILE),
    local: path.join(projectDir, PROJECT_DIR_NAME, LOCAL_SETTINGS_FILE),
  };
}
