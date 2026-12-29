import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const ctxScript = path.resolve(here, "..", "adapters", "multica", "scripts", "multica-ctx.mjs");
const postScript = path.resolve(here, "..", "adapters", "multica", "scripts", "multica-post.mjs");

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

interface StubConfig {
  issue?: Record<string, unknown>;
  roots?: Array<Record<string, unknown>>;
  threads?: Record<string, Array<Record<string, unknown>>>;
  children?: Record<string, unknown> | Array<Record<string, unknown>>;
  pullRequests?: Record<string, unknown> | Array<Record<string, unknown>>;
  agents?: Array<Record<string, unknown>>;
  members?: Array<Record<string, unknown>> | Record<string, unknown>;
  commentAddStderr?: string;
  issuesList?: Array<Record<string, unknown>>;
  searchResults?: Array<Record<string, unknown>>;
  commentAddId?: string;
  /** Extra fields of the `comment add` JSON (replaces the trigger_outcomes the stub derives from the body). */
  commentAddJson?: Record<string, unknown>;
  failSubcommands?: Record<string, { times: number; code?: number; stderr?: string }>;
}

function createStubEnv(config: StubConfig): {
  dir: string;
  stubPath: string;
  logPath: string;
  readCalls: () => string[][];
} {
  const dir = makeTempDir("multica-cli-stub-");
  // Initialize a minimal git repo so `git rev-parse --git-common-dir` points to `<dir>/.git`.
  execFileSync("git", ["init"], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });

  const configPath = path.join(dir, "stub-config.json");
  const logPath = path.join(dir, "stub-calls.jsonl");
  const statePath = path.join(dir, "stub-state.json");
  const stubPath = path.join(dir, "multica-stub.mjs");

  writeFileSync(configPath, JSON.stringify(config, null, 2), "utf8");
  writeFileSync(statePath, JSON.stringify({ counts: {} }), "utf8");

  const stubSource = `import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const cfg = JSON.parse(readFileSync(${JSON.stringify(configPath)}, "utf8"));
const state = JSON.parse(readFileSync(${JSON.stringify(statePath)}, "utf8"));
appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(args) + "\\n", "utf8");

const key3 = args.slice(0, 3).join(" ");
const key2 = args.slice(0, 2).join(" ");
const failRule = cfg.failSubcommands?.[key3] ?? cfg.failSubcommands?.[key2];
if (failRule) {
  const seen = (state.counts[key3] ?? 0) + 1;
  state.counts[key3] = seen;
  writeFileSync(${JSON.stringify(statePath)}, JSON.stringify(state), "utf8");
  if (seen <= failRule.times) {
    process.stderr.write((failRule.stderr ?? "simulated CLI failure") + "\\n");
    process.exit(failRule.code ?? 1);
  }
}

if (args[0] === "issue" && args[1] === "get") {
  process.stdout.write(JSON.stringify(cfg.issue ?? {}));
  process.exit(0);
}
if (args[0] === "issue" && args[1] === "comment" && args[2] === "list") {
  const threadIdx = args.indexOf("--thread");
  if (threadIdx !== -1) {
    const tid = args[threadIdx + 1];
    process.stdout.write(JSON.stringify(cfg.threads?.[tid] ?? []));
    process.exit(0);
  }
  process.stdout.write(JSON.stringify(cfg.roots ?? []));
  process.exit(0);
}
if (args[0] === "issue" && args[1] === "children") {
  process.stdout.write(JSON.stringify(cfg.children ?? { stages: [], total: 0, unstaged: [] }));
  process.exit(0);
}
if (args[0] === "issue" && args[1] === "pull-requests") {
  process.stdout.write(JSON.stringify(cfg.pullRequests ?? { pull_requests: [] }));
  process.exit(0);
}
if (args[0] === "agent" && args[1] === "list") {
  process.stdout.write(JSON.stringify(cfg.agents ?? []));
  process.exit(0);
}
// Como la CLI real (GOZS-1796): "workspace member list" existe; "workspace members" no y cae en el error del final.
if (args[0] === "workspace" && args[1] === "member" && args[2] === "list") {
  process.stdout.write(JSON.stringify(cfg.members ?? []));
  process.exit(0);
}
if (args[0] === "issue" && args[1] === "list") {
  process.stdout.write(JSON.stringify(cfg.issuesList ?? []));
  process.exit(0);
}
if (args[0] === "issue" && args[1] === "search") {
  process.stdout.write(JSON.stringify(cfg.searchResults ?? []));
  process.exit(0);
}
if (args[0] === "issue" && args[1] === "comment" && args[2] === "add") {
  process.stderr.write((cfg.commentAddStderr ?? "Comment posted (warning on stderr must not break JSON)") + "\\n");
  // Like the real CLI: one trigger_outcomes entry per agent mention in the body (queued unless the test overrides it).
  const fi = args.indexOf("--content-file");
  let body = "";
  try { body = fi === -1 ? "" : readFileSync(args[fi + 1], "utf8"); } catch {}
  const outcomes = [...body.matchAll(/mention:\\/\\/agent\\/([0-9a-z-]+)/gi)].map((m) => ({ reason_code: "queued", status: "queued", target_id: m[1], target_type: "agent" }));
  const extra = cfg.commentAddJson ?? (outcomes.length ? { trigger_outcomes: outcomes } : {});
  process.stdout.write(JSON.stringify({ id: cfg.commentAddId ?? "c0000001-0000-4000-8000-000000000001", ...extra }));
  process.exit(0);
}
if (args[0] === "issue" && args[1] === "status") {
  process.stdout.write("Issue status changed.\\n");
  process.exit(0);
}
process.stderr.write("Unexpected stub args: " + args.join(" ") + "\\n");
process.exit(2);
`;

  writeFileSync(stubPath, stubSource, "utf8");

  return {
    dir,
    stubPath,
    logPath,
    readCalls: () => {
      if (!existsSync(logPath)) return [];
      return readFileSync(logPath, "utf8")
        .split(/\r?\n/)
        .filter((l) => l.trim().length > 0)
        .map((l) => JSON.parse(l) as string[]);
    },
  };
}

function runScript(
  scriptPath: string,
  args: string[],
  cwd: string,
  stubPath: string,
  extraEnv: Record<string, string> = {},
): { code: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [scriptPath, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, MULTICA_CLI_PATH: stubPath, ...extraEnv },
    });
    return { code: 0, stdout: stdout.replace(/\r\n/g, "\n").trimEnd(), stderr: "" };
  } catch (err) {
    const e = err as { status?: number | null; stdout?: Buffer | string; stderr?: Buffer | string };
    return {
      code: typeof e.status === "number" ? e.status : 1,
      stdout: (e.stdout ? e.stdout.toString() : "").replace(/\r\n/g, "\n").trimEnd(),
      stderr: (e.stderr ? e.stderr.toString() : "").replace(/\r\n/g, "\n").trimEnd(),
    };
  }
}

describe("multica-ctx.mjs", () => {
  it("GIVEN un issue con 30 comentarios WHEN corre multica-ctx THEN la salida tiene <= 120 líneas, incluye raíces y último hilo en una sola invocación", () => {
    const roots = Array.from({ length: 15 }, (_, idx) => {
      const n = idx + 1;
      const ts = `2026-11-23T10:${String(n).padStart(2, "0")}:00Z`;
      return {
        id: `root-${String(n).padStart(2, "0")}`,
        author_id: "agent-pm",
        author_type: "agent",
        content: `Root comment #${n} summary text`,
        created_at: ts,
        last_activity_at: ts,
        reply_count: n === 15 ? 15 : 1,
      };
    });

    const latestThreadEntries = Array.from({ length: 15 }, (_, idx) => {
      const n = idx + 1;
      return {
        id: `entry-${String(n).padStart(2, "0")}`,
        parent_id: n === 1 ? null : "root-15",
        author_id: "agent-qa",
        author_type: "agent",
        content: `Thread entry #${n} detail line`,
        created_at: `2026-11-23T11:${String(n).padStart(2, "0")}:00Z`,
      };
    });

    const longDesc = Array.from({ length: 60 }, (_, idx) => `Description line ${idx + 1}`).join("\n");

    const env = createStubEnv({
      issue: {
        id: "iss-772",
        identifier: "GOZS-772",
        title: "CLI de Multica",
        status: "in_progress",
        assignee_id: "agent-backend",
        assignee_type: "agent",
        priority: "high",
        description: longDesc,
      },
      roots,
      threads: {
        "root-15": latestThreadEntries,
        "root-07": [
          {
            id: "entry-custom",
            parent_id: null,
            author_id: "agent-pm",
            author_type: "agent",
            content: "Specific thread root-07 content",
            created_at: "2026-11-23T10:07:00Z",
          },
        ],
      },
      children: {
        stages: [
          {
            stage: 1,
            issues: [
              { id: "c1", identifier: "GOZS-780", title: "Subtask 1", status: "done" },
              { id: "c2", identifier: "GOZS-781", title: "Subtask 2", status: "in_progress" },
            ],
          },
        ],
        total: 2,
        unstaged: [],
      },
      pullRequests: {
        pull_requests: [
          { id: "pr-1", number: 641, state: "open", title: "chore(harness): multica cli", url: "https://github.com/Fresias/gozster/pull/641" },
        ],
      },
    });

    const res = runScript(ctxScript, ["GOZS-772"], env.dir, env.stubPath);
    expect(res.code).toBe(0);

    const lines = res.stdout.split("\n");
    expect(lines.length).toBeLessThanOrEqual(120);
    expect(res.stdout).toContain("ISSUE: GOZS-772 [in_progress] CLI de Multica");
    expect(res.stdout).toContain("DESCRIPTION (first 40 of 60 lines):");
    expect(res.stdout).toContain("Description line 40");
    expect(res.stdout).not.toContain("Description line 41");
    expect(res.stdout).toContain("ROOTS (10/15):");
    expect(res.stdout).toContain("root-15");
    expect(res.stdout).not.toContain("root-01");
    expect(res.stdout).toContain("THREAD root-15 (10/15):");
    expect(res.stdout).toContain("entry-15");
    expect(res.stdout).not.toContain("entry-01");
    expect(res.stdout).toContain("GOZS-780 [done stage:1]");
    expect(res.stdout).toContain("#641 [open]");

    // Verify bounded subcommands were called with expected flags.
    const calls = env.readCalls();
    expect(calls.some((c) => c.includes("--roots-only") && c.includes("--summary") && c.includes("--compact"))).toBe(true);
    expect(calls.some((c) => c.includes("--thread") && c.includes("root-15") && c.includes("--tail") && c.includes("10"))).toBe(true);

    // Explicit --thread selects that thread, and --json returns bounded JSON.
    const jsonRes = runScript(ctxScript, ["GOZS-772", "--thread", "root-07", "--json"], env.dir, env.stubPath);
    expect(jsonRes.code).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout) as {
      issue: { description_truncated: boolean; description: string };
      roots: { total: number; showing: number };
      thread: { id: string; items: Array<{ content: string }> };
    };
    expect(parsed.issue.description_truncated).toBe(true);
    expect(parsed.issue.description.split("\n").length).toBe(40);
    expect(parsed.roots.total).toBe(15);
    expect(parsed.roots.showing).toBe(10);
    expect(parsed.thread.id).toBe("root-07");
    expect(parsed.thread.items[0]?.content).toContain("Specific thread root-07 content");
  });

  it("GIVEN una caché de agentes de menos de 24 h WHEN corre multica-ctx --agents THEN no se invoca el CLI", () => {
    const env = createStubEnv({
      agents: [
        { id: "a1", name: "PM-GOZster", description: "Product Manager de GOZSter. Detalle extra.", status: "idle" },
        { id: "a2", name: "backend-eng", description: "Backend & DB Engineer", status: "running" },
      ],
    });

    // First call populates cache under <git-common-dir>/harness/cache/multica-agents.json
    const first = runScript(ctxScript, ["--agents"], env.dir, env.stubPath);
    expect(first.code).toBe(0);
    expect(first.stdout).toContain("PM-GOZster");
    expect(first.stdout).toContain("backend-eng");
    expect(first.stdout).toContain("[refreshed");
    expect(env.readCalls()).toHaveLength(1);

    const cachePath = path.join(env.dir, ".git", "harness", "cache", "multica-agents.json");
    expect(existsSync(cachePath)).toBe(true);

    // Second call within 24h must NOT invoke the CLI.
    const second = runScript(ctxScript, ["--agents"], env.dir, env.stubPath);
    expect(second.code).toBe(0);
    expect(second.stdout).toContain("[cached");
    expect(second.stdout).toContain("PM-GOZster");
    expect(env.readCalls()).toHaveLength(1);

    // --refresh forces a CLI call.
    const refreshed = runScript(ctxScript, ["--agents", "--refresh"], env.dir, env.stubPath);
    expect(refreshed.code).toBe(0);
    expect(refreshed.stdout).toContain("[refreshed");
    expect(env.readCalls()).toHaveLength(2);

    // Expired cache (> 24h) refreshes automatically.
    const oldCache = JSON.parse(readFileSync(cachePath, "utf8")) as { cached_at: string; agents: unknown[] };
    oldCache.cached_at = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    writeFileSync(cachePath, JSON.stringify(oldCache), "utf8");

    const afterExpiry = runScript(ctxScript, ["--agents"], env.dir, env.stubPath);
    expect(afterExpiry.code).toBe(0);
    expect(afterExpiry.stdout).toContain("[refreshed");
    expect(env.readCalls()).toHaveLength(3);
  });

  it("GIVEN un listado WHEN el script consulta el CLI THEN siempre pasa --limit <= 15 (y --search exige --project)", () => {
    const env = createStubEnv({
      issuesList: [
        { id: "i1", identifier: "GOZS-772", status: "in_progress", priority: "high", title: "CLI Multica" },
      ],
      searchResults: [
        { id: "i2", identifier: "GOZS-765", status: "in_progress", match_source: "title", title: "EPIC L-002" },
      ],
    });

    // Even when requesting --limit 50, the CLI receives --limit 15.
    const listRes = runScript(ctxScript, ["--list", "--limit", "50", "--status", "in_progress"], env.dir, env.stubPath);
    expect(listRes.code).toBe(0);
    expect(listRes.stdout).toContain("GOZS-772");

    // Default --list also passes --limit 15.
    const listDefault = runScript(ctxScript, ["--list"], env.dir, env.stubPath);
    expect(listDefault.code).toBe(0);

    // --search without --project fails before invoking CLI.
    const badSearch = runScript(ctxScript, ["--search", "L-002"], env.dir, env.stubPath);
    expect(badSearch.code).not.toBe(0);
    expect(badSearch.stderr).toContain("--project");

    // --search with --project and --limit 30 clamps to 15.
    const goodSearch = runScript(ctxScript, ["--search", "L-002", "--project", "proj-1", "--limit", "30"], env.dir, env.stubPath);
    expect(goodSearch.code).toBe(0);
    expect(goodSearch.stdout).toContain("GOZS-765");

    const calls = env.readCalls();
    expect(calls).toHaveLength(3);
    for (const args of calls) {
      const limitIdx = args.indexOf("--limit");
      expect(limitIdx).toBeGreaterThan(-1);
      expect(Number(args[limitIdx + 1])).toBeLessThanOrEqual(15);
      expect(Number(args[limitIdx + 1])).toBeGreaterThanOrEqual(1);
    }
  });

  it("GIVEN --help THEN sale con código 0 y documenta --max-lines; GIVEN fallo del CLI THEN reintenta máximo 2 veces y falla con código != 0", () => {
    const env = createStubEnv({
      failSubcommands: {
        "issue get": { times: 5, code: 1, stderr: "network timeout" },
      },
    });

    const helpRes = runScript(ctxScript, ["--help"], env.dir, env.stubPath);
    expect(helpRes.code).toBe(0);
    expect(helpRes.stdout).toContain("--max-lines");

    const failRes = runScript(ctxScript, ["GOZS-772"], env.dir, env.stubPath);
    expect(failRes.code).not.toBe(0);
    expect(failRes.stderr).toContain("network timeout");
    expect(env.readCalls()).toHaveLength(2);
  });
});

describe("multica-post.mjs", () => {
  it("GIVEN un archivo con BOM WHEN corre multica-post THEN falla sin publicar y explica por qué", () => {
    const env = createStubEnv({});
    const bomFile = path.join(env.dir, "reply-bom.md");
    writeFileSync(bomFile, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("Hola con BOM\n", "utf8")]));

    const res = runScript(postScript, ["GOZS-772", "--file", bomFile], env.dir, env.stubPath);
    expect(res.code).not.toBe(0);
    expect(res.stderr).toMatch(/BOM/i);
    expect(env.readCalls()).toHaveLength(0);
    expect(existsSync(bomFile)).toBe(true);
  });

  it("GIVEN un archivo con U+FFFD WHEN corre multica-post THEN falla sin publicar y explica por qué", () => {
    const env = createStubEnv({});
    const corruptFile = path.join(env.dir, "reply-fffd.md");
    writeFileSync(corruptFile, "Texto corrupto \uFFFD aquí\n", "utf8");

    const res = runScript(postScript, ["GOZS-772", "--file", corruptFile], env.dir, env.stubPath);
    expect(res.code).not.toBe(0);
    expect(res.stderr).toContain("U+FFFD");
    expect(env.readCalls()).toHaveLength(0);
    expect(existsSync(corruptFile)).toBe(true);
  });

  it("GIVEN una publicación exitosa WHEN termina multica-post THEN el archivo se borró y se imprimió el id del comentario", () => {
    const commentId = "01a20b99-1111-7222-8333-444455556666";
    const env = createStubEnv({ commentAddId: commentId });
    const file = path.join(env.dir, "reply.md");
    writeFileSync(file, "Entrega limpia en español: áéíóú ñ.\n", "utf8");

    const res = runScript(postScript, ["GOZS-772", "--file", "reply.md"], env.dir, env.stubPath);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain(commentId);
    expect(existsSync(file)).toBe(false);

    const calls = env.readCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(["issue", "comment", "add", "GOZS-772", "--content-file", "reply.md", "--output", "json"]);
  });

  it("GIVEN --status in_review y --parent WHEN corre multica-post THEN publica el comentario y cambia el estado en una sola invocación", () => {
    const commentId = "01a20b99-aaaa-7bbb-8ccc-ddddeeeeffff";
    const env = createStubEnv({ commentAddId: commentId });
    const file = path.join(env.dir, "handoff.md");
    writeFileSync(file, "PR abierto y listo para QA.\n", "utf8");

    const res = runScript(
      postScript,
      ["GOZS-772", "--file", "handoff.md", "--parent", "root-01", "--status", "in_review"],
      env.dir,
      env.stubPath,
    );
    expect(res.code).toBe(0);
    expect(res.stdout).toContain(commentId);
    expect(res.stdout).toContain("in_review");
    expect(existsSync(file)).toBe(false);

    const calls = env.readCalls();
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual([
      "issue",
      "comment",
      "add",
      "GOZS-772",
      "--content-file",
      "handoff.md",
      "--output",
      "json",
      "--parent",
      "root-01",
    ]);
    expect(calls[1]).toEqual(["issue", "status", "GOZS-772", "in_review"]);
  });

  it("GIVEN --keep THEN conserva el archivo tras publicar; GIVEN fallo transitorio en intento 1 THEN reintenta una vez y completa", () => {
    const commentId = "01a20b99-9999-7888-8777-666655554444";
    const env = createStubEnv({
      commentAddId: commentId,
      failSubcommands: {
        "issue comment add": { times: 1, code: 1, stderr: "temporary 503" },
      },
    });
    const file = path.join(env.dir, "keep-me.md");
    writeFileSync(file, "Contenido preservado.\n", "utf8");

    const res = runScript(postScript, ["GOZS-772", "--file", "keep-me.md", "--keep", "--json"], env.dir, env.stubPath);
    expect(res.code).toBe(0);
    const parsed = JSON.parse(res.stdout) as { ok: boolean; comment_id: string; file_deleted: boolean };
    expect(parsed.ok).toBe(true);
    expect(parsed.comment_id).toBe(commentId);
    expect(parsed.file_deleted).toBe(false);
    expect(existsSync(file)).toBe(true);
    expect(env.readCalls()).toHaveLength(2);
  });

  it("GOZS-993: GIVEN --mentions y caché de agentes vigente THEN resuelve @nombre a mención sin llamar a `agent list` y borra el archivo auxiliar", () => {
    const env = createStubEnv({ commentAddId: "01a20b99-1234-7234-8234-123412341234" });
    const cacheDir = path.join(env.dir, ".git", "harness", "cache");
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(
      path.join(cacheDir, "multica-agents.json"),
      JSON.stringify({ cached_at: new Date().toISOString(), agents: [{ id: "a-qa", name: "qa-eng", role: "QA" }] }),
      "utf8",
    );
    writeFileSync(path.join(cacheDir, "multica-members.json"), JSON.stringify({ cached_at: new Date().toISOString(), members: [] }), "utf8");
    const file = path.join(env.dir, "handoff.md");
    writeFileSync(file, "Listo para @qa-eng; `@qa-eng` en código y @desconocido quedan igual.\n", "utf8");

    const res = runScript(postScript, ["GOZS-993", "--file", "handoff.md", "--mentions", "--allow-plain-mentions", "--json"], env.dir, env.stubPath);
    expect(res.code).toBe(0);
    const parsed = JSON.parse(res.stdout) as { mentions: string[]; unknown_mentions: string[] };
    expect(parsed.mentions).toEqual(["qa-eng"]);
    expect(parsed.unknown_mentions).toEqual(["desconocido"]);

    const calls = env.readCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.slice(0, 6)).toEqual(["issue", "comment", "add", "GOZS-993", "--content-file", "handoff.mentions.md"]);
    expect(calls.some((c) => c[0] === "agent" || c[0] === "workspace")).toBe(false);
    expect(existsSync(path.join(env.dir, "handoff.mentions.md"))).toBe(false);
    expect(existsSync(file)).toBe(false);
  });

  it("GOZS-993: resolveMentions respeta código, enlaces existentes y emails", async () => {
    const { resolveMentions } = await import(pathToFileURL(postScript).href);
    const out = resolveMentions("Hola @QA-ENG, `@qa-eng`, [@qa-eng](mention://agent/x), a@qa-eng.com y @otro.", [
      { id: "a-qa", name: "qa-eng" },
    ]);
    expect(out.text).toBe("Hola [@qa-eng](mention://agent/a-qa), `@qa-eng`, [@qa-eng](mention://agent/x), a@qa-eng.com y @otro.");
    expect(out.resolved).toEqual(["qa-eng"]);
    expect(out.unknown).toEqual(["otro"]);
  });

  it("L-005: GIVEN --no-mentions o HARNESS_MULTICA_POST_MENTIONS=off THEN publica el archivo tal cual, sin consultar agentes ni miembros", () => {
    for (const [args, extraEnv] of [
      [["--no-mentions"], {}],
      [[], { HARNESS_MULTICA_POST_MENTIONS: "off" }],
    ] as Array<[string[], Record<string, string>]>) {
      const env = createStubEnv({});
      writeFileSync(path.join(env.dir, "plain.md"), "Gracias @qa-eng.\n", "utf8");
      const res = runScript(postScript, ["GOZS-993", "--file", "plain.md", ...args], env.dir, env.stubPath, extraEnv);
      expect(res.code).toBe(0);
      expect(env.readCalls()).toHaveLength(1);
      expect(env.readCalls()[0]?.[5]).toBe("plain.md");
    }
  });

  it("GIVEN fallo persistente del CLI THEN reintenta máximo 2 veces, falla con código != 0 y conserva el archivo", () => {
    const env = createStubEnv({
      failSubcommands: {
        "issue comment add": { times: 5, code: 1, stderr: "server down" },
      },
    });
    const file = path.join(env.dir, "failed.md");
    writeFileSync(file, "No borrar si falla.\n", "utf8");

    const res = runScript(postScript, ["GOZS-772", "--file", "failed.md"], env.dir, env.stubPath);
    expect(res.code).not.toBe(0);
    expect(res.stderr).toContain("server down");
    expect(existsSync(file)).toBe(true);
    expect(env.readCalls()).toHaveLength(2);
  });
});

describe("multica-post.mjs como camino único para comentar (L-005)", () => {
  const AGENT_ID = "a1111111-1111-4111-8111-111111111111";
  const OWNER_ID = "u2222222-2222-4222-8222-222222222222";
  const directory = {
    agents: [
      { id: AGENT_ID, name: "qa-eng" },
      { id: "a3333333-3333-4333-8333-333333333333", name: "UI/UX & Art Director" },
    ],
    members: [
      { id: "row-1", user_id: OWNER_ID, name: "Fresias", role: "owner" },
      { id: "row-2", user_id: "u4444444-4444-4444-8444-444444444444", name: "Ana Pérez", role: "member" },
    ],
  };
  const NO_AGENT = "This comment triggered no agent through mentions or squad routing";

  /** Runs multica-post keeping stderr also on success (the warnings go there). */
  function post(args: string[], cwd: string, stubPath: string, extraEnv: Record<string, string> = {}) {
    const res = spawnSync(process.execPath, [postScript, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, MULTICA_CLI_PATH: stubPath, ...extraEnv },
    });
    return { code: res.status ?? 1, stdout: res.stdout.trimEnd(), stderr: res.stderr.trimEnd() };
  }

  /**
   * A fake CLI in front of the stub: like the real one it rejects a --content-file outside the current
   * directory, and it keeps a copy of the body it was asked to post.
   */
  function createCapturingEnv(config: StubConfig) {
    const env = createStubEnv(config);
    const wrapper = path.join(env.dir, "multica-capture.mjs");
    const captured = path.join(env.dir, "captured-body.txt");
    writeFileSync(
      wrapper,
      `import { copyFileSync, existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
const args = process.argv.slice(2);
const i = args.indexOf("--content-file");
if (i !== -1) {
  const rel = path.relative(process.cwd(), path.resolve(args[i + 1]));
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    process.stderr.write('--content-file path "' + args[i + 1] + '" resolves outside the current working directory\\n');
    process.exit(1);
  }
  if (existsSync(args[i + 1])) copyFileSync(args[i + 1], ${JSON.stringify(captured)});
}
const res = spawnSync(process.execPath, [${JSON.stringify(env.stubPath)}, ...args], { encoding: "utf8" });
process.stdout.write(res.stdout ?? "");
process.stderr.write(res.stderr ?? "");
process.exit(res.status ?? 1);
`,
      "utf8",
    );
    return { ...env, stubPath: wrapper, readBody: () => readFileSync(captured, "utf8") };
  }

  it("GIVEN --file ../reply.md (fuera del directorio actual) THEN publica una copia temporal de adentro, la limpia y borra el original", () => {
    const env = createCapturingEnv({});
    const repo = path.join(env.dir, "repo");
    mkdirSync(repo);
    const outside = path.join(env.dir, "reply.md");
    writeFileSync(outside, "Entrega sin menciones.\n", "utf8");

    const res = post(["GOZS-1", "--file", "../reply.md"], repo, env.stubPath);
    expect(res.stderr).toBe("");
    expect(res.code).toBe(0);
    const call = env.readCalls()[0]!;
    expect(call[5]).toMatch(/^\.multica-post-\d+-reply\.md$/);
    expect(call).not.toContain("--allow-external-file");
    expect(env.readBody()).toBe("Entrega sin menciones.\n");
    expect(readdirSync(repo)).toEqual([]);
    expect(existsSync(outside)).toBe(false);
  });

  it("GIVEN una ruta absoluta externa y un fallo del CLI THEN limpia la copia y conserva el original; con HARNESS_MULTICA_POST_STAGE=off pasa la ruta tal cual", () => {
    const env = createCapturingEnv({ failSubcommands: { "issue comment add": { times: 2, stderr: "server down" } } });
    const repo = path.join(env.dir, "repo");
    mkdirSync(repo);
    const outside = path.join(env.dir, "final.md");
    writeFileSync(outside, "Texto.\n", "utf8");

    const failed = post(["GOZS-1", "--file", outside], repo, env.stubPath);
    expect(failed.code).not.toBe(0);
    expect(failed.stderr).toContain("server down");
    expect(readdirSync(repo)).toEqual([]);
    expect(existsSync(outside)).toBe(true);

    const off = post(["GOZS-1", "--file", "../final.md"], repo, env.stubPath, { HARNESS_MULTICA_POST_STAGE: "off" });
    expect(off.code).not.toBe(0);
    expect(off.stderr).toContain("resolves outside the current working directory");
  });

  it("GIVEN @agente y @miembro WHEN publica THEN los convierte al enlace canónico (agent / member con user_id) y cachea las dos listas", () => {
    const env = createCapturingEnv(directory);
    writeFileSync(path.join(env.dir, "v.md"), "APPROVED. Falta la aprobación de @Fresias; aviso a @qa-eng, @UI/UX & Art Director y @ana.\n", "utf8");

    const res = post(["GOZS-2", "--file", "v.md", "--json"], env.dir, env.stubPath);
    expect(res.code).toBe(0);
    expect(env.readBody()).toBe(
      `APPROVED. Falta la aprobación de [@Fresias](mention://member/${OWNER_ID}); aviso a [@qa-eng](mention://agent/${AGENT_ID}), ` +
        "[@UI/UX & Art Director](mention://agent/a3333333-3333-4333-8333-333333333333) y [@Ana Pérez](mention://member/u4444444-4444-4444-8444-444444444444).\n",
    );
    expect(JSON.parse(res.stdout).mentions).toEqual(["Fresias", "qa-eng", "UI/UX & Art Director", "Ana Pérez"]);
    expect(existsSync(path.join(env.dir, ".git", "harness", "cache", "multica-members.json"))).toBe(true);
    expect(existsSync(path.join(env.dir, "v.md"))).toBe(false);
    expect(existsSync(path.join(env.dir, "v.mentions.md"))).toBe(false);

    // Second post: both lists come from the cache.
    writeFileSync(path.join(env.dir, "w.md"), "Gracias @fresias.\n", "utf8");
    const before = env.readCalls().length;
    expect(post(["GOZS-2", "--file", "w.md"], env.dir, env.stubPath).code).toBe(0);
    expect(env.readCalls().slice(before).map((c) => c[0])).toEqual(["issue"]);
  });

  it("GIVEN una mención que no se puede resolver THEN no publica, sale con 3 y dice cuál y qué hacer; --allow-plain-mentions la deja pasar con aviso", () => {
    const env = createCapturingEnv(directory);
    const file = path.join(env.dir, "v.md");
    writeFileSync(file, "Listo @qa-eng, falta @Gabriel.\n", "utf8");

    const res = post(["GOZS-3", "--file", "v.md"], env.dir, env.stubPath);
    expect(res.code).toBe(3);
    expect(res.stderr).toContain("no publiqué nada: @Gabriel");
    expect(res.stderr).toContain("@Fresias");
    expect(res.stderr).toContain("--allow-plain-mentions");
    expect(env.readCalls().some((c) => c[1] === "comment")).toBe(false);
    expect(existsSync(file)).toBe(true);
    expect(readdirSync(env.dir).filter((n) => n.includes("mentions") || n.startsWith(".multica-post"))).toEqual([]);

    const allowed = post(["GOZS-3", "--file", "v.md", "--allow-plain-mentions"], env.dir, env.stubPath);
    expect(allowed.code).toBe(0);
    expect(allowed.stderr).toContain("@Gabriel se publica como texto");
    expect(env.readBody()).toBe(`Listo [@qa-eng](mention://agent/${AGENT_ID}), falta @Gabriel.\n`);
  });

  it("GIVEN la CLI sin `agent list` ni `workspace member list` THEN una mención no se publica y el error dice qué lista faltó; sin menciones publica igual", () => {
    const env = createCapturingEnv({
      failSubcommands: { "agent list": { times: 9, stderr: "offline" }, "workspace member list": { times: 9, stderr: "unknown command" } },
    });
    writeFileSync(path.join(env.dir, "a.md"), "Hola @qa-eng.\n", "utf8");
    const res = post(["GOZS-3", "--file", "a.md"], env.dir, env.stubPath);
    expect(res.code).toBe(3);
    expect(res.stderr).toContain("No pude cargar la lista de agentes ni la de miembros");

    writeFileSync(path.join(env.dir, "b.md"), "Sin menciones.\n", "utf8");
    expect(post(["GOZS-3", "--file", "b.md"], env.dir, env.stubPath).code).toBe(0);
  });

  it("GOZS-1796: GIVEN un comentario que menciona a Gabriel WHEN publica THEN lo resuelve con `workspace member list` (salida real de la CLI) y publica", () => {
    // Forma exacta de `multica workspace member list --output json` en el host (GOZS-1794): id de la fila, user_id y rol.
    const GABRIEL = "2d8b33a1-c445-4a39-bd16-b8d395b00274";
    const env = createCapturingEnv({
      agents: directory.agents,
      members: [
        {
          avatar_url: null,
          created_at: "2026-10-16T20:22:37Z",
          email: "owner@example.test",
          id: "c7899b18-af48-4ca9-b342-72d979efa25f",
          name: "Gabriel",
          role: "owner",
          user_id: GABRIEL,
          workspace_id: "f6274d5a-f79b-4c94-bf47-384912dcdd71",
        },
      ],
    });
    writeFileSync(path.join(env.dir, "g.md"), "Listo para revisar, @Gabriel.\n", "utf8");

    const res = post(["GOZS-4", "--file", "g.md", "--json"], env.dir, env.stubPath);
    expect(res.stderr).not.toContain("no publiqué nada");
    expect(res.code).toBe(0);
    expect(env.readBody()).toBe(`Listo para revisar, [@Gabriel](mention://member/${GABRIEL}).\n`);
    expect(env.readCalls()).toContainEqual(["workspace", "member", "list", "--output", "json"]);
    expect(env.readCalls().some((c) => c[0] === "workspace" && c[1] === "members")).toBe(false);

    // Sin una mención resoluble sigue saliendo con 3 y sin publicar.
    writeFileSync(path.join(env.dir, "h.md"), "Falta @Nadie.\n", "utf8");
    const unknown = post(["GOZS-4", "--file", "h.md"], env.dir, env.stubPath);
    expect(unknown.code).toBe(3);
    expect(unknown.stderr).toContain("no publiqué nada: @Nadie");
  });

  it("GIVEN menciones dentro de bloques de código, enlaces ya hechos, emails y paquetes THEN no las toca ni las cuenta como desconocidas", async () => {
    const { resolveMentions } = await import(pathToFileURL(postScript).href);
    const entries = [
      { id: "a-qa", name: "qa-eng", type: "agent" },
      { id: "u-1", name: "Fresias", type: "member" },
    ];
    const body = [
      "Para @qa-eng:",
      "```ts",
      "// @qa-eng y @Fresias y @desconocido quedan igual",
      "```",
      "~~~",
      "@Fresias",
      "~~~",
      "Inline `@qa-eng`, enlace [@Fresias](mention://member/otro), [ver @qa-eng](https://x.test/@qa-eng),",
      "correo dev@fresias.dev, paquete @supabase/ssr y @qa-engineer.",
    ].join("\n");
    const out = resolveMentions(body, entries);
    expect(out.text).toBe(body.replace("Para @qa-eng:", "Para [@qa-eng](mention://agent/a-qa):"));
    expect(out.resolved).toEqual(["qa-eng"]);
    expect(out.unknown).toEqual(["qa-engineer"]);
    // An unterminated fence protects everything after it.
    expect(resolveMentions("```\n@Fresias", entries).text).toBe("```\n@Fresias");
  });

  it("GIVEN un bloque de código con menciones WHEN publica por CLI THEN el cuerpo publicado conserva el bloque intacto", () => {
    const env = createCapturingEnv(directory);
    const body = "Revisá @qa-eng:\n\n```sh\necho @Fresias @nadie\n```\n";
    writeFileSync(path.join(env.dir, "c.md"), body, "utf8");
    const res = post(["GOZS-6", "--file", "c.md"], env.dir, env.stubPath);
    expect(res.code).toBe(0);
    expect(env.readBody()).toBe(body.replace("@qa-eng:", `[@qa-eng](mention://agent/${AGENT_ID}):`));
  });

  it("GIVEN --expect-handoff y la CLI responde no_agent_route THEN sale con 4 y dice cómo arreglarlo; sin el flag es un aviso con código 0", () => {
    const commentId = "01a20b99-5555-7555-8555-555555555555";
    const env = createCapturingEnv({ ...directory, commentAddId: commentId, commentAddStderr: NO_AGENT, commentAddJson: { no_agent_route: true } });
    writeFileSync(path.join(env.dir, "h.md"), "PR listo para QA.\n", "utf8");

    const res = post(["GOZS-4", "--file", "h.md", "--expect-handoff", "--status", "in_review"], env.dir, env.stubPath);
    expect(res.code).toBe(4);
    expect(res.stdout).toContain(commentId);
    expect(res.stderr).toContain("no disparó a ningún agente");
    expect(res.stderr).toContain(`--parent ${commentId} --expect-handoff`);
    expect(res.stderr).toContain("no lo repitas");
    // The comment is published: the status change and the cleanup still happen.
    expect(env.readCalls().at(-1)).toEqual(["issue", "status", "GOZS-4", "in_review"]);
    expect(existsSync(path.join(env.dir, "h.md"))).toBe(false);

    writeFileSync(path.join(env.dir, "n.md"), "Nota de cierre.\n", "utf8");
    const warn = post(["GOZS-4", "--file", "n.md", "--json"], env.dir, env.stubPath);
    expect(warn.code).toBe(0);
    expect(warn.stderr).toMatch(/^aviso: el comentario no disparó a ningún agente/);
    expect(JSON.parse(warn.stdout)).toMatchObject({ ok: true, triggered_agent: false });

    writeFileSync(path.join(env.dir, "o.md"), "Otra nota.\n", "utf8");
    const off = post(["GOZS-4", "--file", "o.md", "--expect-handoff"], env.dir, env.stubPath, { HARNESS_MULTICA_POST_HANDOFF: "off" });
    expect(off.code).toBe(0);
    expect(off.stderr).toMatch(/^aviso:/);
  });

  it("GIVEN --expect-handoff y la CLI no avisa nada THEN código 0 sin avisos; GIVEN el aviso «is plain text» de la CLI THEN lo repite como aviso", () => {
    const env = createCapturingEnv(directory);
    writeFileSync(path.join(env.dir, "h.md"), "Tu turno, @qa-eng.\n", "utf8");
    const ok = post(["GOZS-5", "--file", "h.md", "--expect-handoff", "--json"], env.dir, env.stubPath);
    expect(ok.code).toBe(0);
    expect(ok.stderr).toBe("");
    expect(JSON.parse(ok.stdout).triggered_agent).toBe(true);

    const plain = createCapturingEnv({ commentAddStderr: '"@Fresias" is plain text and did not mention anyone' });
    writeFileSync(path.join(plain.dir, "p.md"), "Falta @Fresias.\n", "utf8");
    const res = post(["GOZS-5", "--file", "p.md", "--no-mentions"], plain.dir, plain.stubPath);
    expect(res.code).toBe(0);
    expect(res.stderr).toContain("la CLI dejó como texto @Fresias");
  });

  // GOZS-1801: the handoff is read from `trigger_outcomes` in the CLI's JSON, not from the stderr wording.
  const REAL_NO_AGENT =
    "This comment triggered no agent. If another agent should act on it and no wakeup covers that, mention the agent in a follow-up comment. Otherwise nothing is needed.";

  it("GIVEN una mención de agente que la CLI encola (trigger_outcomes queued) aunque stderr diga «triggered no agent» WHEN --expect-handoff THEN sale con 0 (falso negativo de GOZS-1794)", () => {
    const env = createCapturingEnv({ ...directory, commentAddStderr: `Comment added to issue GOZS-7.\n${REAL_NO_AGENT}` });
    writeFileSync(path.join(env.dir, "h.md"), "@qa-eng: el PR está listo para revisar.\n", "utf8");
    const res = post(["GOZS-7", "--file", "h.md", "--expect-handoff", "--json"], env.dir, env.stubPath);
    expect(res.code).toBe(0);
    expect(res.stderr).toBe("");
    expect(JSON.parse(res.stdout)).toMatchObject({
      ok: true,
      triggered_agent: true,
      triggered: [{ target_id: AGENT_ID, status: "queued" }],
    });
  });

  it("GIVEN trigger_outcomes coalesced, deferred o steered WHEN --expect-handoff THEN cuenta como entregado (código 0)", () => {
    for (const status of ["coalesced", "deferred", "steered"]) {
      const env = createCapturingEnv({
        ...directory,
        commentAddJson: { trigger_outcomes: [{ reason_code: status === "deferred" ? "already_active" : status, status, target_id: AGENT_ID, target_type: "agent" }] },
      });
      writeFileSync(path.join(env.dir, "h.md"), "@qa-eng: revisá el PR.\n", "utf8");
      const res = post(["GOZS-8", "--file", "h.md", "--expect-handoff"], env.dir, env.stubPath);
      expect(res.code, status).toBe(0);
      expect(res.stdout, status).not.toContain("handoff: none");
    }
  });

  it("GIVEN una mención que la CLI devuelve bloqueada WHEN --expect-handoff THEN sale con 4, nombra el motivo y no pide repetir la mención", () => {
    const commentId = "01a20b99-6666-7666-8666-666666666666";
    const env = createCapturingEnv({
      ...directory,
      commentAddId: commentId,
      commentAddJson: { trigger_outcomes: [{ reason_code: "runtime_unusable", status: "blocked", target_id: AGENT_ID, target_type: "agent" }] },
    });
    writeFileSync(path.join(env.dir, "h.md"), "@qa-eng: revisá el PR.\n", "utf8");
    const res = post(["GOZS-9", "--file", "h.md", "--expect-handoff", "--json"], env.dir, env.stubPath);
    expect(res.code).toBe(4);
    expect(JSON.parse(res.stdout)).toMatchObject({
      ok: false,
      comment_id: commentId,
      triggered_agent: false,
      blocked: [{ target_id: AGENT_ID, reason_code: "runtime_unusable" }],
    });
    expect(res.stderr).toContain(`agent ${AGENT_ID} (runtime_unusable)`);
    expect(res.stderr).toContain("no se vuelve a mencionar");
  });

  it("GIVEN no_agent_route o una respuesta sin trigger_outcomes WHEN --expect-handoff THEN sale con 4 aunque stderr no diga nada", () => {
    const routed = createCapturingEnv({ ...directory, commentAddJson: { no_agent_route: true } });
    writeFileSync(path.join(routed.dir, "h.md"), "PR listo para QA.\n", "utf8");
    const a = post(["GOZS-10", "--file", "h.md", "--expect-handoff", "--json"], routed.dir, routed.stubPath);
    expect(a.code).toBe(4);
    expect(JSON.parse(a.stdout).triggered_agent).toBe(false);
    expect(a.stderr).toContain("no disparó a ningún agente");
    expect(a.stderr).not.toContain("no pude confirmar");

    const silent = createCapturingEnv(directory);
    writeFileSync(path.join(silent.dir, "h.md"), "PR listo para QA, sin mención.\n", "utf8");
    const b = post(["GOZS-10", "--file", "h.md", "--expect-handoff"], silent.dir, silent.stubPath);
    expect(b.code).toBe(4);
    expect(b.stdout).toContain("handoff: none");
    expect(b.stderr).toContain("no pude confirmar que se encolara una corrida");
  });
});

describe("Integración tool_guidance + harness-tools + AGENTS.md (GOZS-772)", () => {
  it("harness-tools renderizado incluye la sección Multica con multica-ctx y multica-post", () => {
    for (const rel of [
      ".claude/skills/harness-tools/SKILL.md",
      ".agents/skills/harness-tools/SKILL.md",
    ]) {
      const content = readFileSync(path.join(repoRoot, rel), "utf8");
      expect(content, rel).toContain("## Multica");
      expect(content, rel).toContain("multica-ctx.mjs");
      expect(content, rel).toContain("multica-post.mjs");
    }
  });

  it("AGENTS.md reduce su tamaño tras condensar tool_guidance.md manteniendo presupuesto <= 8000 y < 150 líneas", () => {
    const agents = readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8").replace(/\r\n/g, "\n");
    // GOZS-1302: +F12 (Ask First en corridas desatendidas); mismo presupuesto que claim-check y bloque5 (5.250).
    expect(agents.length).toBeLessThanOrEqual(5250);
    expect(agents.split("\n").length).toBeLessThan(150);
    expect(agents).toContain("harness-tools");
    // GOZS-1366: los wrappers siguen en la skill harness-tools, no en AGENTS.md.
    expect(agents).not.toContain("multica-ctx.mjs");
    expect(agents).not.toContain("multica-post.mjs");
  });
});

describe("GOZS-1129 (11): multica-ctx --batch (canal pre-block de multica.prefer-ctx)", () => {
  const issue = { id: "iss-1", identifier: "GOZS-1", title: "Batch", status: "todo", description: "d" };

  it("GIVEN --batch con un sub-issue y su padre THEN devuelve ambos contextos en una sola invocación", () => {
    const env = createStubEnv({ issue });
    const res = runScript(ctxScript, ["--batch", "GOZS-1129", "GOZS-1124"], env.dir, env.stubPath);
    expect(res.code).toBe(0);
    const gets = env.readCalls().filter((a) => a[0] === "issue" && a[1] === "get").map((a) => a[2]);
    expect(gets).toEqual(["GOZS-1129", "GOZS-1124"]);
    expect(res.stdout.split("\n---\n")).toHaveLength(2);
  });

  it("GIVEN --batch --json THEN devuelve { issues: [...] }", () => {
    const env = createStubEnv({ issue });
    const res = runScript(ctxScript, ["GOZS-1", "--batch", "GOZS-2", "--json"], env.dir, env.stubPath);
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout).issues).toHaveLength(2);
  });

  it("GIVEN --batch sin issues o con más de 5 THEN falla sin invocar el CLI", () => {
    const env = createStubEnv({ issue });
    expect(runScript(ctxScript, ["--batch"], env.dir, env.stubPath).code).toBe(1);
    expect(runScript(ctxScript, ["--batch", "A-1", "A-2", "A-3", "A-4", "A-5", "A-6"], env.dir, env.stubPath).code).toBe(1);
    expect(env.readCalls()).toHaveLength(0);
  });
});

describe("GOZS-1142: multica-ctx --thread no trunca comentarios largos", () => {
  const issue = { id: "iss-1", identifier: "GOZS-1", title: "Hilo", status: "todo", description: "d" };
  const longBody = Array.from({ length: 12 }, (_, i) => `Línea ${i + 1}: ${"x".repeat(60)}`).join("\n") + "\nFIN-DEL-COMENTARIO";
  const roots = [{ id: "root-1", author_id: "a", author_type: "agent", content: longBody, created_at: "2026-12-05T10:00:00Z", reply_count: 0 }];
  const threads = { "root-1": [{ id: "root-1", parent_id: null, author_id: "a", author_type: "agent", content: longBody, created_at: "2026-12-05T10:00:00Z" }] };

  it("GIVEN un comentario > 500 chars WHEN --thread <id> --json THEN devuelve el texto completo", () => {
    expect(longBody.length).toBeGreaterThan(500);
    const env = createStubEnv({ issue, roots, threads });
    const res = runScript(ctxScript, ["GOZS-1", "--thread", "root-1", "--json"], env.dir, env.stubPath);
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout).thread.items[0].content).toBe(longBody);
  });

  it("GIVEN un comentario > 500 chars WHEN --thread <id> en texto THEN conserva todas las líneas dentro de --max-lines", () => {
    const env = createStubEnv({ issue, roots, threads });
    const res = runScript(ctxScript, ["GOZS-1", "--thread", "root-1"], env.dir, env.stubPath);
    expect(res.code).toBe(0);
    for (const line of longBody.split("\n")) expect(res.stdout).toContain(line);
    expect(res.stdout.split("\n").length).toBeLessThanOrEqual(120);
  });

  it("GIVEN sin --thread WHEN corre el contexto por defecto THEN el hilo automático sigue recortado a 220 chars", () => {
    const env = createStubEnv({ issue, roots, threads });
    const res = runScript(ctxScript, ["GOZS-1", "--json"], env.dir, env.stubPath);
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout).thread.items[0].content.length).toBeLessThanOrEqual(220);
  });
});
