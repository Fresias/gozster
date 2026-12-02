import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module without .d.mts declaration
import { CONFLICT_MARKER_PREFIX, SYNC_PR_TITLE, checkSyncState, notifySyncConflictWebhook, parseMergeTreeConflicts, syncMainToDevelop } from "../../scripts/sync-main-to-develop.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const workflowPath = path.join(repoRoot, ".github", "workflows", "sync-main-to-develop.yml");

const tempDirs: string[] = [];

function createSyncRepo(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "gozster-sync-main-dev-"));
  tempDirs.push(dir);
  const git = (args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

  git(["init"]);
  git(["config", "user.name", "AgentsMultica"]);
  git(["config", "user.email", "356475546+AgentsMultica@users.noreply.github.com"]);

  writeFileSync(path.join(dir, "shared.txt"), "linea 1\nlinea 2\n", "utf8");
  git(["add", "shared.txt"]);
  git(["commit", "-m", "chore: initial commit"]);
  git(["branch", "-M", "main"]);
  git(["branch", "develop"]);
  git(["update-ref", "refs/remotes/origin/main", "main"]);
  git(["update-ref", "refs/remotes/origin/develop", "develop"]);

  return dir;
}

function gitIn(dir: string, args: string[]): string {
  return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

afterEach(() => {
  for (const dir of tempDirs) {
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  tempDirs.length = 0;
});

describe("GOZS-1036: sync automático main → develop", () => {
  it("GIVEN develop ya contiene main WHEN corre syncMainToDevelop THEN no abre PR ni llama a gh", async () => {
    const dir = createSyncRepo();
    const ghCalls: string[][] = [];

    const res = await syncMainToDevelop({
      cwd: dir,
      runGh: (args: string[]) => {
        ghCalls.push(args);
        return "[]";
      },
      log: () => {},
      warn: () => {},
    });

    expect(res.action).toBe("noop");
    expect(res.reason).toBe("up_to_date");
    expect(ghCalls).toHaveLength(0);
  });

  it("GIVEN un merge a main que develop no contiene y sin conflictos WHEN no existe PR abierto THEN abre PR main → develop con título chore: sync main into develop", async () => {
    const dir = createSyncRepo();
    gitIn(dir, ["checkout", "main"]);
    writeFileSync(path.join(dir, "main-only.txt"), "cambio en main\n", "utf8");
    gitIn(dir, ["add", "main-only.txt"]);
    gitIn(dir, ["commit", "-m", "fix(harness): cambio en main"]);
    gitIn(dir, ["update-ref", "refs/remotes/origin/main", "main"]);

    const ghCalls: string[][] = [];
    const res = await syncMainToDevelop({
      cwd: dir,
      runUrl: "https://github.com/Fresias/gozster/actions/runs/123",
      runGh: (args: string[]) => {
        ghCalls.push(args);
        if (args[0] === "pr" && args[1] === "list") return "[]";
        if (args[0] === "api" && args.includes("POST") && args.includes("repos/{owner}/{repo}/pulls")) {
          return JSON.stringify({ number: 801, html_url: "https://github.com/Fresias/gozster/pull/801" });
        }
        throw new Error(`Unexpected gh call: ${args.join(" ")}`);
      },
      log: () => {},
      warn: () => {},
    });

    expect(res.action).toBe("created");
    expect(res.prNumber).toBe(801);
    expect(res.hasConflicts).toBe(false);
    expect(res.commented).toBe(false);
    expect(res.webhook).toBeNull();

    const createCall = ghCalls.find((c) => c.includes("POST") && c.includes("repos/{owner}/{repo}/pulls"));
    expect(createCall).toBeDefined();
    expect(createCall).toContain(`title=${SYNC_PR_TITLE}`);
    expect(createCall).toContain("head=main");
    expect(createCall).toContain("base=develop");
  });

  it("GIVEN un PR main → develop ya abierto WHEN entra un nuevo commit a main THEN actualiza el PR existente con PATCH sin crear uno nuevo", async () => {
    const dir = createSyncRepo();
    gitIn(dir, ["checkout", "main"]);
    writeFileSync(path.join(dir, "main-2.txt"), "segundo cambio\n", "utf8");
    gitIn(dir, ["add", "main-2.txt"]);
    gitIn(dir, ["commit", "-m", "chore(harness): segundo cambio"]);
    gitIn(dir, ["update-ref", "refs/remotes/origin/main", "main"]);

    const ghCalls: string[][] = [];
    const res = await syncMainToDevelop({
      cwd: dir,
      runGh: (args: string[]) => {
        ghCalls.push(args);
        if (args[0] === "pr" && args[1] === "list") {
          return JSON.stringify([
            { number: 801, url: "https://github.com/Fresias/gozster/pull/801", title: SYNC_PR_TITLE, headRefName: "main" },
          ]);
        }
        if (args[0] === "api" && args.includes("PATCH") && args.includes("repos/{owner}/{repo}/pulls/801")) {
          return JSON.stringify({ number: 801, html_url: "https://github.com/Fresias/gozster/pull/801" });
        }
        throw new Error(`Unexpected gh call: ${args.join(" ")}`);
      },
      log: () => {},
      warn: () => {},
    });

    expect(res.action).toBe("updated");
    expect(res.prNumber).toBe(801);
    expect(ghCalls.some((c) => c.includes("PATCH") && c.includes("repos/{owner}/{repo}/pulls/801"))).toBe(true);
    expect(ghCalls.some((c) => c.includes("POST") && c.includes("repos/{owner}/{repo}/pulls"))).toBe(false);
  });

  it("GIVEN un conflicto real entre main y develop WHEN corre syncMainToDevelop THEN deja el PR abierto, comenta notificando a @PM-GOZster y dispara webhook si existe", async () => {
    const dir = createSyncRepo();

    gitIn(dir, ["checkout", "main"]);
    writeFileSync(path.join(dir, "shared.txt"), "linea desde main\nlinea 2\n", "utf8");
    gitIn(dir, ["add", "shared.txt"]);
    gitIn(dir, ["commit", "-m", "fix: cambio en main"]);
    gitIn(dir, ["update-ref", "refs/remotes/origin/main", "main"]);

    gitIn(dir, ["checkout", "develop"]);
    writeFileSync(path.join(dir, "shared.txt"), "linea desde develop\nlinea 2\n", "utf8");
    gitIn(dir, ["add", "shared.txt"]);
    gitIn(dir, ["commit", "-m", "feat: cambio conflictivo en develop"]);
    gitIn(dir, ["update-ref", "refs/remotes/origin/develop", "develop"]);

    const state = checkSyncState({ cwd: dir });
    expect(state.status).toBe("needs_sync");
    expect(state.hasConflicts).toBe(true);
    expect(state.conflictingFiles).toContain("shared.txt");

    const ghCalls: string[][] = [];
    const webhookCalls: Array<{ url: string; init: RequestInit }> = [];
    const warnings: string[] = [];

    const res = await syncMainToDevelop({
      cwd: dir,
      webhookUrl: "https://hooks.multica.example/secret-token",
      runUrl: "https://github.com/Fresias/gozster/actions/runs/999",
      fetchImpl: async (url: string, init: RequestInit) => {
        webhookCalls.push({ url, init });
        return { status: 200, text: async () => JSON.stringify({ status: "accepted" }) };
      },
      runGh: (args: string[]) => {
        ghCalls.push(args);
        if (args[0] === "pr" && args[1] === "list") return "[]";
        if (args[0] === "api" && args.includes("POST") && args.includes("repos/{owner}/{repo}/pulls")) {
          return JSON.stringify({ number: 805, html_url: "https://github.com/Fresias/gozster/pull/805" });
        }
        if (args[0] === "api" && args.includes("repos/{owner}/{repo}/issues/805/comments?per_page=100")) {
          return "[]";
        }
        if (args[0] === "api" && args.includes("POST") && args.includes("repos/{owner}/{repo}/issues/805/comments")) {
          return JSON.stringify({ id: 1 });
        }
        throw new Error(`Unexpected gh call: ${args.join(" ")}`);
      },
      log: () => {},
      warn: (msg: string) => warnings.push(msg),
    });

    expect(res.action).toBe("created");
    expect(res.hasConflicts).toBe(true);
    expect(res.conflictingFiles).toContain("shared.txt");
    expect(res.commented).toBe(true);
    expect(res.webhook).toMatchObject({ notified: true, reason: "ok", httpStatus: 200 });

    const commentCall = ghCalls.find((c) => c.includes("POST") && c.includes("repos/{owner}/{repo}/issues/805/comments"));
    expect(commentCall).toBeDefined();
    const bodyArg = commentCall?.find((a) => a.startsWith("body=")) || "";
    expect(bodyArg).toContain("@PM-GOZster");
    expect(bodyArg).toContain("shared.txt");
    expect(bodyArg).toContain(`${CONFLICT_MARKER_PREFIX}${state.mainSha} -->`);

    expect(webhookCalls).toHaveLength(1);
    const payload = JSON.parse(String(webhookCalls[0]?.init.body ?? "{}"));
    expect(payload).toMatchObject({
      event: "git.sync_main_develop.conflict",
      assignee: "PM-GOZster",
      pr_number: 805,
      conflicting_files: ["shared.txt"],
    });
    expect(warnings.join("\n")).toContain("@PM-GOZster");
  });

  it("GIVEN el mismo conflicto ya notificado para el mismo mainSha WHEN re-ejecuta THEN no duplica comentario en el PR", async () => {
    const dir = createSyncRepo();
    gitIn(dir, ["checkout", "main"]);
    writeFileSync(path.join(dir, "shared.txt"), "main-v1\n", "utf8");
    gitIn(dir, ["add", "shared.txt"]);
    gitIn(dir, ["commit", "-m", "fix: main-v1"]);
    const mainSha = gitIn(dir, ["rev-parse", "main"]);
    gitIn(dir, ["update-ref", "refs/remotes/origin/main", "main"]);

    gitIn(dir, ["checkout", "develop"]);
    writeFileSync(path.join(dir, "shared.txt"), "dev-v1\n", "utf8");
    gitIn(dir, ["add", "shared.txt"]);
    gitIn(dir, ["commit", "-m", "feat: dev-v1"]);
    gitIn(dir, ["update-ref", "refs/remotes/origin/develop", "develop"]);

    const ghCalls: string[][] = [];
    const res = await syncMainToDevelop({
      cwd: dir,
      webhookUrl: "",
      runGh: (args: string[]) => {
        ghCalls.push(args);
        if (args[0] === "pr" && args[1] === "list") {
          return JSON.stringify([{ number: 805, url: "https://github.com/Fresias/gozster/pull/805", headRefName: "main" }]);
        }
        if (args[0] === "api" && args.includes("PATCH")) {
          return JSON.stringify({ number: 805, html_url: "https://github.com/Fresias/gozster/pull/805" });
        }
        if (args[0] === "api" && args.some((a) => a.includes("comments?per_page=100"))) {
          return JSON.stringify([{ body: `${CONFLICT_MARKER_PREFIX}${mainSha} -->\n@PM-GOZster ya notificado` }]);
        }
        throw new Error(`Unexpected gh call: ${args.join(" ")}`);
      },
      log: () => {},
      warn: () => {},
    });

    expect(res.action).toBe("updated");
    expect(res.hasConflicts).toBe(true);
    expect(res.commented).toBe(false);
    expect(ghCalls.some((c) => c.includes("POST") && c.includes("/comments"))).toBe(false);
  });

  it("GIVEN error de red en notifySyncConflictWebhook THEN sanitiza la URL secreta y no lanza excepción", async () => {
    const secretUrl = "https://hooks.multica.example/very-secret-token";
    const warnings: string[] = [];
    const res = await notifySyncConflictWebhook({
      webhookUrl: secretUrl,
      mainSha: "a".repeat(40),
      developSha: "b".repeat(40),
      prNumber: 900,
      prUrl: "https://github.com/Fresias/gozster/pull/900",
      conflictingFiles: ["a.ts"],
      fetchImpl: async () => {
        throw new Error(`ECONNREFUSED ${secretUrl}`);
      },
      log: () => {},
      warn: (msg: string) => warnings.push(msg),
    });

    expect(res).toMatchObject({ notified: false, reason: "network_error" });
    expect(warnings.join("\n")).not.toContain(secretUrl);
    expect(warnings.join("\n")).toContain("[REDACTED]");
  });

  it("parseMergeTreeConflicts extrae archivos en conflicto de la salida de git merge-tree --name-only", () => {
    const out = [
      "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
      "src/a.ts",
      "harness/project.json",
      "",
      "Auto-merging src/a.ts",
      "CONFLICT (content): Merge conflict in src/a.ts",
      "CONFLICT (modify/delete): harness/project.json deleted in HEAD and modified in origin/main.",
    ].join("\n");
    expect(parseMergeTreeConflicts(out)).toEqual(["src/a.ts", "harness/project.json"]);
  });

  it("GIVEN .github/workflows/sync-main-to-develop.yml THEN dispara en push a main, hace fetch de main y develop, usa actions v7 y ejecuta scripts/sync-main-to-develop.mjs", () => {
    expect(existsSync(workflowPath)).toBe(true);
    const yml = readFileSync(workflowPath, "utf8");
    expect(yml).toMatch(/push:\s*\r?\n\s*branches:\s*\[main\]/);
    expect(yml).toContain("workflow_dispatch:");
    expect(yml).toContain("uses: actions/checkout@v7");
    expect(yml).toContain("fetch-depth: 0");
    expect(yml).toContain("git fetch origin main develop");
    expect(yml).toContain("uses: actions/setup-node@v7");
    expect(yml).not.toMatch(/uses:\s*actions\/(checkout|setup-node)@v4/);
    expect(yml).toMatch(/pull-requests:\s*write/);
    expect(yml).toMatch(/issues:\s*write/);
    expect(yml).toContain("node scripts/sync-main-to-develop.mjs");
    expect(yml).not.toMatch(/set\s+-x|echo\s+.*MULTICA_SYNC_CONFLICT_WEBHOOK_URL/);
  });
});
