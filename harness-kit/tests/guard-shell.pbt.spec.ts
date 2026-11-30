import fc from "fast-check";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { classifyNativeRead, detectGhPrCommands } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { tokenizeSegment } from "../core/guard/heredoc.mjs";
// @ts-expect-error - mjs module
import { redactSecrets } from "../core/guard/telemetry.mjs";

/**
 * Property-based specs (L-003 / GOZS-987): deterministic (fixed seed) and bounded (numRuns <= 200)
 * so they stay well under 5 s inside the gate.
 */
const PBT = { seed: 20261130, numRuns: 200 } as const;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const classify = (cmd: string): string | null => classifyNativeRead(cmd, repoRoot, repoRoot);

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

/** Relative repo path (always inside the repo). */
const repoFileArb = fc
  .array(fc.stringMatching(/^[a-z][a-z0-9_]{0,7}$/), { minLength: 1, maxLength: 3 })
  .chain((dirs) => fc.constantFrom(".ts", ".mjs", ".md", ".json").map((ext) => `${dirs.join("/")}${ext}`));

/** Search pattern safe to quote (no quotes/backslashes/redirections) that always contains a `|`. */
const quotedPipePatternArb = fc
  .tuple(fc.stringMatching(/^[a-z0-9 .;&|]{0,8}$/), fc.stringMatching(/^[a-z0-9 .;&|]{0,8}$/))
  .map(([a, b]) => `a${a}|${b}z`);

/** A pure native read of a repo file (standalone, first segment of the pipeline). */
const readCmdArb = fc.oneof(
  repoFileArb.map((f) => `cat ${f}`),
  fc.tuple(fc.integer({ min: 1, max: 500 }), repoFileArb).map(([n, f]) => `head -n ${n} ${f}`),
  fc.tuple(fc.integer({ min: 1, max: 500 }), repoFileArb).map(([n, f]) => `tail -n ${n} ${f}`),
  fc.tuple(fc.integer({ min: 1, max: 500 }), repoFileArb).map(([n, f]) => `sed -n '${n},${n + 20}p' ${f}`),
  fc.tuple(fc.constantFrom("grep", "grep -n", "rg", "rg -n"), fc.stringMatching(/^[a-z]{1,8}$/), repoFileArb).map(
    ([bin, pat, f]) => `${bin} ${pat} ${f}`,
  ),
);

/** Pure output limiters accepted downstream of a native read. */
const limiterArb = fc.constantFrom("head", "head -n 20", "tail -n 5", "wc -l", "sort", "uniq", "less", "more");

/** Downstream consumers that are NOT limiters (they transform/execute the read output). */
const nonLimiterArb = fc.constantFrom(
  "jq .",
  "node -e 'process.stdin.pipe(process.stdout)'",
  "python -c 'import sys'",
  "python3 -",
  "awk '{print $1}'",
  "xargs echo",
  "tee out.txt",
  "bash",
);

const listOperatorArb = fc.constantFrom(" ; ", " && ", " || ", "\n", " & ");

// ---------------------------------------------------------------------------
// (a) classifyNativeRead
// ---------------------------------------------------------------------------

describe("PBT (a): classifyNativeRead", () => {
  it("a pure read piped only to limiters is 'read'; appending `| <non-limiter>` makes it null", () => {
    fc.assert(
      fc.property(readCmdArb, fc.array(limiterArb, { maxLength: 3 }), nonLimiterArb, (base, limiters, sink) => {
        const pipeline = [base, ...limiters].join(" | ");
        expect(classify(pipeline)).toBe("read");
        expect(classify(`${pipeline} | ${sink}`)).toBeNull();
      }),
      PBT,
    );
  });

  it("a `|` inside single or double quotes never splits the pipeline", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("grep", "grep -n", "rg", "rg -n"),
        fc.constantFrom("'", '"'),
        quotedPipePatternArb,
        repoFileArb,
        nonLimiterArb,
        (bin, q, pattern, file, sink) => {
          const cmd = `${bin} ${q}${pattern}${q} ${file}`;
          // Quoted `|` (and `;`/`&`) is part of the pattern: still a single-segment read.
          expect(classify(cmd)).toBe("read");
          // An unquoted `|` after it is a real pipe and is still detected.
          expect(classify(`${cmd} | ${sink}`)).toBeNull();
        },
      ),
      PBT,
    );
  });
});

// ---------------------------------------------------------------------------
// (b) firstPipelineOf / shell segmentation
// ---------------------------------------------------------------------------

describe("PBT (b): shell segmentation (firstPipelineOf + tokenizeSegment)", () => {
  it("every downstream segment is kept: a non-limiter at any position of the pipeline is detected", () => {
    fc.assert(
      fc.property(
        readCmdArb,
        fc.array(limiterArb, { maxLength: 4 }),
        nonLimiterArb,
        fc.nat(),
        (base, limiters, sink, at) => {
          const segs: string[] = [...limiters];
          segs.splice(at % (limiters.length + 1), 0, sink);
          expect(classify([base, ...segs].join(" | "))).toBeNull();
        },
      ),
      PBT,
    );
  });

  it("the first pipeline ends at `;`, `&&`, `||`, `&` or newline: what follows never changes the result", () => {
    fc.assert(
      fc.property(
        readCmdArb,
        fc.array(limiterArb, { maxLength: 2 }),
        listOperatorArb,
        fc.oneof(nonLimiterArb, readCmdArb, fc.constant("rm -f x.txt")),
        (base, limiters, op, rest) => {
          const pipeline = [base, ...limiters].join(" | ");
          expect(classify(`${pipeline}${op}${rest}`)).toBe(classify(pipeline));
        },
      ),
      PBT,
    );
  });

  it("joining quoted tokens with whitespace and re-tokenizing reconstructs them without losing any", () => {
    const tokenArb = fc.stringMatching(/^[^'\s]{0,6}( [^'\s]{0,6})?$/);
    fc.assert(
      fc.property(
        fc.array(tokenArb, { minLength: 1, maxLength: 8 }),
        fc.constantFrom(" ", "  ", "\t"),
        (tokens, sep) => {
          const joined = tokens.map((t) => `'${t}'`).join(sep);
          expect(tokenizeSegment(joined)).toEqual(tokens);
        },
      ),
      PBT,
    );
  });
});

// ---------------------------------------------------------------------------
// (c) redactSecrets
// ---------------------------------------------------------------------------

const secretArb = fc.oneof(
  fc.stringMatching(/^gh[pousr]_[A-Za-z0-9_]{20,40}$/),
  fc.stringMatching(/^github_pat_[A-Za-z0-9_]{20,60}$/),
  fc.stringMatching(/^sk-[A-Za-z0-9_-]{16,48}$/),
  fc.stringMatching(/^eyJ[A-Za-z0-9_-]{10,40}\.[A-Za-z0-9_-]{10,40}\.[A-Za-z0-9_-]{10,40}$/),
);

const urlCredArb = fc.record({
  scheme: fc.constantFrom("https", "http", "postgres", "postgresql"),
  user: fc.stringMatching(/^[a-z][a-z0-9_]{0,11}$/),
  pass: fc.stringMatching(/^[A-Za-z0-9!$%*+=_-]{8,24}$/),
  host: fc.stringMatching(/^[a-z]{3,10}\.(com|io|co)$/),
});

const authHeaderArb = fc.record({
  name: fc.constantFrom("Authorization", "authorization", "AUTHORIZATION"),
  kind: fc.constantFrom("token", "Bearer", "Basic", "bearer"),
  value: fc.stringMatching(/^[A-Za-z0-9._~+/=-]{8,40}$/),
});

/** Surrounding text: whitespace-delimited so it can't glue onto the secret. */
const contextArb = fc.string({ maxLength: 20 });

/** Arbitrary text biased towards secret-like fragments, to stress idempotence. */
const noisyTextArb = fc
  .array(
    fc.oneof(
      fc.string({ maxLength: 12 }),
      fc.constantFrom("sk-", "eyJ", "ghp_", "github_pat_", "://", "Authorization: Bearer ", "@", ":", " ", "[REDACTED]"),
      secretArb,
    ),
    { maxLength: 8 },
  )
  .map((parts) => parts.join(""));

describe("PBT (c): redactSecrets", () => {
  it("is idempotent: redactSecrets(redactSecrets(s)) === redactSecrets(s)", () => {
    fc.assert(
      fc.property(noisyTextArb, (s) => {
        const once = redactSecrets(s);
        expect(redactSecrets(once)).toBe(once);
      }),
      PBT,
    );
  });

  it("never leaves a token/key (gh*, github_pat, sk-, JWT) exposed", () => {
    fc.assert(
      fc.property(contextArb, secretArb, contextArb, (pre, secret, post) => {
        const out = redactSecrets(`${pre} ${secret} ${post}`);
        expect(out).not.toContain(secret);
        expect(out).toContain("[REDACTED]");
      }),
      PBT,
    );
  });

  it("never leaves URL credentials or Authorization header values exposed", () => {
    fc.assert(
      fc.property(contextArb, urlCredArb, authHeaderArb, contextArb, (pre, url, auth, post) => {
        const text = `${pre} ${url.scheme}://${url.user}:${url.pass}@${url.host}/db ${auth.name}: ${auth.kind} ${auth.value} ${post}`;
        const out = redactSecrets(text);
        expect(out).not.toContain(`${url.user}:${url.pass}@`);
        expect(out).toContain(`${url.scheme}://[REDACTED]@${url.host}`);
        expect(out).not.toContain(`${auth.kind} ${auth.value}`);
        expect(out).toContain(`${auth.name}: ${auth.kind} [REDACTED]`);
      }),
      PBT,
    );
  });
});

// ---------------------------------------------------------------------------
// (d) detectGhPrCommands
// ---------------------------------------------------------------------------

const ghWordArb = fc.stringMatching(/^[a-z0-9]{1,8}$/);

/** Real `gh` PR invocations (in command position they MUST be detected). */
const ghPrCmdArb = fc.oneof(
  fc.tuple(fc.constantFrom("", "-R o/r "), ghWordArb).map(([repo, t]) => `gh ${repo}pr create --title ${t} --base main`),
  fc.tuple(fc.integer({ min: 1, max: 9999 }), fc.constantFrom("--squash", "--merge", "--rebase")).map(
    ([n, m]) => `gh pr merge ${n} ${m}`,
  ),
  fc.integer({ min: 1, max: 9999 }).map((n) => `gh api repos/o/r/pulls/${n}/merge -X PUT`),
);

/** Ways an agent mentions a gh command as text without running it. */
const quotedMentionArb = fc.constantFrom(
  (c: string) => `echo '${c}'`,
  (c: string) => `echo "${c}"`,
  (c: string) => `printf '%s\\n' '${c}'`,
  (c: string) => `git commit -m 'docs: run ${c} later'`,
  (c: string) => `grep -n "${c}" AGENTS.md`,
);

const benignCmdArb = fc.constantFrom("git status -s", "npm test", "ls", "git diff --stat");
const joinerArb = fc.constantFrom(" && ", " ; ", " || ", "\n");

describe("PBT (d): detectGhPrCommands", () => {
  it("control: a real invocation in command position is detected", () => {
    fc.assert(
      fc.property(ghPrCmdArb, benignCmdArb, joinerArb, (gh, other, j) => {
        expect(detectGhPrCommands(gh).length).toBeGreaterThan(0);
        expect(detectGhPrCommands(`${other}${j}${gh}`).length).toBeGreaterThan(0);
      }),
      PBT,
    );
  });

  it("mentions inside `echo '...'` or quoted text are never classified as real invocations", () => {
    fc.assert(
      fc.property(
        ghPrCmdArb,
        quotedMentionArb,
        fc.array(benignCmdArb, { maxLength: 2 }),
        joinerArb,
        (gh, mention, others, j) => {
          const cmd = [...others, mention(gh)].join(j);
          expect(detectGhPrCommands(cmd)).toEqual([]);
        },
      ),
      PBT,
    );
  });
});
