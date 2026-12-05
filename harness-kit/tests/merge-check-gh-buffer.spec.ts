import { describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { GH_MAX_BUFFER, fetchPrFiles, gh } from "../core/scripts/harness-merge-check.mjs";
// @ts-expect-error - mjs module
import { defaultRunGh as prStatusRunGh } from "../core/scripts/harness-pr-status.mjs";

type ExecCall = { cmd: string; args: unknown; opts: Record<string, unknown> };

function stubExec(output: string) {
  const calls: ExecCall[] = [];
  const exec = (cmd: string, argsOrOpts: unknown, maybeOpts?: Record<string, unknown>) => {
    const opts = (maybeOpts ?? argsOrOpts) as Record<string, unknown>;
    calls.push({ cmd, args: maybeOpts ? argsOrOpts : undefined, opts });
    return output;
  };
  return { exec, calls };
}

function first(calls: ExecCall[]): ExecCall {
  const call = calls[0];
  if (!call) throw new Error("exec no fue invocado");
  return call;
}

describe("GOZS-983: gh() en harness-merge-check evita ENOBUFS en PRs grandes", () => {
  it("GIVEN la constante GH_MAX_BUFFER THEN es >= 64 MB (default de Node: 1 MB)", () => {
    expect(GH_MAX_BUFFER).toBeGreaterThanOrEqual(64 * 1024 * 1024);
  });

  it("GIVEN Linux/macOS WHEN gh(args) THEN pasa maxBuffer >= 64 MB y conserva los argumentos sin shell", () => {
    const { exec, calls } = stubExec("[]");
    gh(["api", "--paginate", "repos/{owner}/{repo}/pulls/1/files?per_page=100"], exec, "linux");
    expect(calls).toHaveLength(1);
    expect(first(calls).cmd).toBe("gh");
    expect(first(calls).args).toEqual(["api", "--paginate", "repos/{owner}/{repo}/pulls/1/files?per_page=100"]);
    expect(first(calls).opts.maxBuffer).toBeGreaterThanOrEqual(64 * 1024 * 1024);
    expect(first(calls).opts.shell).toBeUndefined();
  });

  it("GIVEN Windows WHEN gh(args) THEN mantiene el contrato de shim (.cmd) y también pasa maxBuffer >= 64 MB", () => {
    const { exec, calls } = stubExec("[]");
    gh(["pr", "view", "12"], exec, "win32");
    expect(first(calls).cmd).toBe('gh "pr" "view" "12"');
    expect(first(calls).opts.shell).toBe(true);
    expect(first(calls).opts.maxBuffer).toBeGreaterThanOrEqual(64 * 1024 * 1024);
  });

  it("GIVEN un payload paginado > 1 MB WHEN fetchPrFiles vía gh() THEN devuelve todos los archivos", () => {
    const page = (start: number, n: number) =>
      JSON.stringify(
        Array.from({ length: n }, (_, i) => ({ filename: `harness/experience/GOZS-${start + i}.jsonl`, patch: "x".repeat(6000) })),
      );
    const raw = page(0, 100) + page(100, 100) + page(200, 50);
    expect(raw.length).toBeGreaterThan(1024 * 1024);
    const { exec, calls } = stubExec(raw);
    const files = fetchPrFiles((args: string[]) => gh(args, exec, "linux"), 983, 250);
    expect(files).toHaveLength(250);
    expect(files[249]).toEqual({ path: "harness/experience/GOZS-249.jsonl" });
    expect(first(calls).opts.maxBuffer).toBeGreaterThanOrEqual(raw.length);
  });
});

describe("GOZS-1143 (5): harness-pr-status evita ENOBUFS en PRs grandes", () => {
  const bigPages = () => {
    const page = (start: number, n: number) =>
      JSON.stringify(Array.from({ length: n }, (_, i) => ({ filename: `src/f-${start + i}.ts`, patch: "x".repeat(6000) })));
    return page(0, 100) + page(100, 100) + page(200, 50);
  };

  it("GIVEN una salida de gh > 1 MB WHEN defaultRunGh (runner de harness-pr-status) THEN pasa maxBuffer >= la salida", () => {
    const raw = bigPages();
    expect(raw.length).toBeGreaterThan(1024 * 1024);
    const { exec, calls } = stubExec(raw);
    expect(prStatusRunGh(["api", "--paginate", "repos/{owner}/{repo}/pulls/874/files?per_page=100"], exec)).toBe(raw);
    expect(first(calls).opts.maxBuffer).toBe(GH_MAX_BUFFER);
    expect(first(calls).opts.maxBuffer).toBeGreaterThanOrEqual(raw.length);
  });

  it("GIVEN fetchPrFiles THEN pide a gh solo filename (--jq) y sigue aceptando páginas concatenadas", () => {
    const seen: string[][] = [];
    const files = fetchPrFiles((args: string[]) => (seen.push(args), bigPages()), 874, 250);
    expect(seen[0]).toEqual(["api", "--paginate", "repos/{owner}/{repo}/pulls/874/files?per_page=100", "--jq", "map({filename})"]);
    expect(files).toHaveLength(250);
    expect(fetchPrFiles(() => '[{"filename":"a"}]\n[{"filename":"b"}]', 1, 2)).toEqual([{ path: "a" }, { path: "b" }]);
  });
});
