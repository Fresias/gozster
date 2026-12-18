// Branch and issue of a checkout, read from .git/HEAD without spawning git (cheap enough for every hook call).
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

const cache = new Map();

function gitDirOf(repoRoot) {
  const dotGit = path.join(repoRoot, ".git");
  const st = statSync(dotGit);
  if (st.isDirectory()) return dotGit;
  // Worktree: `.git` is a file with `gitdir: <path>`.
  const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
  return m ? path.resolve(repoRoot, m[1].trim()) : null;
}

/**
 * Current branch of the checkout at repoRoot ("" when detached, unknown or not a git checkout).
 * @param {string} repoRoot
 * @returns {string}
 */
export function readBranch(repoRoot) {
  if (!repoRoot) return "";
  try {
    const gitDir = gitDirOf(repoRoot);
    if (!gitDir) return "";
    const head = readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
    const m = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

function issuePrefix(repoRoot) {
  if (cache.has(repoRoot)) return cache.get(repoRoot);
  let prefix = "";
  try {
    const cfg = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));
    if (typeof cfg.issue_prefix === "string" && /^[A-Za-z][A-Za-z0-9]{0,15}$/.test(cfg.issue_prefix)) prefix = cfg.issue_prefix;
  } catch {
    // no overlay: issue stays empty
  }
  cache.set(repoRoot, prefix);
  return prefix;
}

/**
 * Issue id carried by a branch name: `<tipo>/<n>-<slug>` or any segment with `<PREFIX>-<n>` (agent/* checkouts).
 * @param {string} branch
 * @param {string} prefix issue_prefix of harness/project.json
 * @returns {string}
 */
export function issueFromBranch(branch, prefix) {
  if (!branch || !prefix) return "";
  const explicit = new RegExp(`(?:^|[/_-])(${prefix})-(\\d+)(?=$|[/_-])`, "i").exec(branch);
  if (explicit) return `${prefix}-${explicit[2]}`;
  const numbered = /^[a-z]+\/(\d+)-/.exec(branch);
  return numbered ? `${prefix}-${numbered[1]}` : "";
}

/**
 * Issue id carried by a Multica task folder (`<...>/<prefix>-<n>-<task hex>/workdir/<repo>`), for a gate run
 * directly on an `agent/*` checkout, whose branch has no number (GOZS-1632). Looks at most 3 levels up.
 * @param {string} repoRoot
 * @returns {string}
 */
export function issueFromTaskDir(repoRoot) {
  const prefix = repoRoot ? issuePrefix(repoRoot) : "";
  if (!prefix) return "";
  const re = new RegExp(`^${prefix}-(\\d+)-[0-9a-f]{8,}$`, "i");
  let dir = path.resolve(repoRoot);
  for (let i = 0; i < 3; i++) {
    const m = re.exec(path.basename(dir));
    if (m) return `${prefix}-${m[1]}`;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return "";
}

/**
 * @param {string} repoRoot
 * @returns {{ branch: string, issue: string }}
 */
export function branchInfo(repoRoot) {
  const branch = readBranch(repoRoot);
  return { branch, issue: branch ? issueFromBranch(branch, issuePrefix(repoRoot)) : "" };
}
