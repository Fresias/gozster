import fc from "fast-check";
import { describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { inspectLine, isTargetTestFile } from "../core/scripts/harness-claim-check.mjs";

/**
 * Property-based specs for harness-claim-check.mjs (L-003 / GOZS-989):
 * deterministic (fixed seed) and bounded (numRuns <= 200).
 */
const PBT = { seed: 20261130, numRuns: 200 } as const;

// Build forbidden tokens dynamically so this spec itself never triggers claim-check.
const indentArb = fc.constantFrom("", "  ", "    ", "\t");
const testTitleArb = fc.stringMatching(/^[a-zA-Z0-9 _-]{1,24}$/);
const msArb = fc.integer({ min: 10, max: 5000 });
const retriesArb = fc.integer({ min: 1, max: 5 });

const testSkipLineArb = fc
  .tuple(indentArb, testTitleArb)
  .map(([indent, title]) => `${indent}${["test", "skip"].join(".")}("${title}", () => {});`);

const modifierLineArb = fc
  .tuple(
    indentArb,
    fc.constantFrom("it", "test", "describe", "suite"),
    fc.constantFrom("", ".describe"),
    fc.constantFrom("skip", "only", "todo", "fixme", "skipIf", "runIf"),
    testTitleArb,
  )
  .map(([indent, root, sub, mod, title]) => `${indent}${root}${sub}.${mod}("${title}", () => {});`);

const xPrefixLineArb = fc
  .tuple(indentArb, fc.constantFrom("it", "describe", "test"), testTitleArb)
  .map(([indent, kind, title]) => `${indent}x${kind}("${title}", () => {});`);

const sleepLineArb = fc.oneof(
  fc.tuple(indentArb, msArb).map(([indent, ms]) => `${indent}await page.${["waitFor", "Timeout"].join("")}(${ms});`),
  fc
    .tuple(indentArb, msArb)
    .map(([indent, ms]) => `${indent}await ${["new", "Promise"].join(" ")}((r) => ${["set", "Timeout"].join("")}(r, ${ms}));`),
);

const retriesLineArb = fc.oneof(
  fc
    .tuple(indentArb, retriesArb)
    .map(([indent, n]) => `${indent}test.${["describe", "configure"].join(".")}({ ${"retries"}: ${n} });`),
  fc.tuple(indentArb, retriesArb).map(([indent, n]) => `${indent}const cfg = { ${"retries"}: ${n} };`),
);

const anyForbiddenLineArb = fc.oneof(testSkipLineArb, modifierLineArb, xPrefixLineArb, sleepLineArb, retriesLineArb);

/** Valid auditable reason (>= 10 non-whitespace chars, single-line). */
const validReasonArb = fc
  .tuple(
    fc.stringMatching(/^[a-zA-Z0-9][a-zA-Z0-9 _.,:-]{8,38}[a-zA-Z0-9]$/),
    fc.constantFrom("", " ", "  "),
  )
  .map(([core, pad]) => `${pad}${core}${pad}`);

/** Invalid short reason (< 10 trimmed chars). */
const shortReasonArb = fc.oneof(
  fc.stringMatching(/^[a-zA-Z0-9_-]{1,9}$/),
  fc.constantFrom(" ", "   ", "          "),
);

describe("PBT (GOZS-989): harness-claim-check", () => {
  it("toda línea con test+skip generada sin harness-allow falla siempre", () => {
    fc.assert(
      fc.property(testSkipLineArb, fc.integer({ min: 1, max: 500 }), (line, lineNum) => {
        const res = inspectLine("src/__tests__/generated.spec.ts", lineNum, line);
        expect(res.violations.length).toBeGreaterThanOrEqual(1);
        expect(res.violations[0].line).toBe(lineNum);
        expect(res.exceptions).toEqual([]);
      }),
      PBT,
    );
  });

  it("toda línea prohibida generada falla sin excepción y pasa con // harness-allow: <motivo valido >= 10 chars>", () => {
    fc.assert(
      fc.property(anyForbiddenLineArb, validReasonArb, fc.integer({ min: 1, max: 500 }), (line, reason, lineNum) => {
        const withoutAllow = inspectLine("tests/generated.spec.ts", lineNum, line);
        expect(withoutAllow.violations.length).toBeGreaterThanOrEqual(1);
        expect(withoutAllow.exceptions).toEqual([]);

        const withAllow = inspectLine("tests/generated.spec.ts", lineNum, `${line} // harness-allow: ${reason}`);
        expect(withAllow.violations).toEqual([]);
        expect(withAllow.exceptions.length).toBeGreaterThanOrEqual(1);
        expect(withAllow.exceptions[0].reason).toBe(reason.trim());
      }),
      PBT,
    );
  });

  it("toda línea prohibida con // harness-allow demasiado corto (< 10 chars tras trim) sigue fallando", () => {
    fc.assert(
      fc.property(anyForbiddenLineArb, shortReasonArb, (line, shortReason) => {
        const res = inspectLine("tests/generated.spec.ts", 7, `${line} // harness-allow: ${shortReason}`);
        expect(res.violations.length).toBeGreaterThanOrEqual(1);
        expect(res.violations[0].reason_too_short).toBe(true);
        expect(res.exceptions).toEqual([]);
      }),
      PBT,
    );
  });

  it("cualquier ruta bajo harness-kit/tests/fixtures/** queda siempre excluida", () => {
    const segArb = fc.stringMatching(/^[a-z0-9_-]{1,12}$/);
    const fixturePathArb = fc
      .array(segArb, { minLength: 1, maxLength: 4 })
      .chain((parts) =>
        fc.constantFrom(".spec.ts", ".test.tsx", ".e2e.ts", ".mjs").map((ext) => `harness-kit/tests/fixtures/${parts.join("/")}${ext}`),
      );

    fc.assert(
      fc.property(fixturePathArb, (p) => {
        expect(isTargetTestFile(p)).toBe(false);
        expect(isTargetTestFile(p.replace(/\//g, "\\"))).toBe(false);
      }),
      PBT,
    );
  });
});
