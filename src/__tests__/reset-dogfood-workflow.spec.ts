import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const WF_PATH = path.resolve(process.cwd(), ".github/workflows/reset-dogfood-dev.yml");

describe("reset-dogfood-dev.yml (reset seguro dogfood-* en gozster-dev)", () => {
  it("existe y solo se dispara manualmente por workflow_dispatch con execute=false por defecto", () => {
    expect(existsSync(WF_PATH)).toBe(true);
    const yml = readFileSync(WF_PATH, "utf8");
    expect(yml).toMatch(/on:\s*[\r\n]+\s*workflow_dispatch:/);
    expect(yml).not.toMatch(/\bpush:/);
    expect(yml).not.toMatch(/\bschedule:/);
    expect(yml).toMatch(/execute:[\s\S]*?type:\s*boolean[\s\S]*?default:\s*false/);
  });

  it("usa environment develop, permissions contents: read y cancel-in-progress: false", () => {
    expect(existsSync(WF_PATH)).toBe(true);
    const yml = readFileSync(WF_PATH, "utf8");
    expect(yml).toMatch(/environment:\s*develop/);
    expect(yml).toMatch(/permissions:\s*[\r\n]+\s*contents:\s*read/);
    expect(yml).toMatch(/cancel-in-progress:\s*false/);
  });

  it("invoca scripts/reset-dogfood-dev.mjs solo con --execute cuando el input es true y sin secretos embebidos", () => {
    expect(existsSync(WF_PATH)).toBe(true);
    const yml = readFileSync(WF_PATH, "utf8");
    expect(yml).toContain("node scripts/reset-dogfood-dev.mjs");
    expect(yml).toContain("--execute");
    expect(yml).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}|sbp_[A-Za-z0-9]{10,}|infyzltyhhzawjwgezed|ccchaswmjffcrgorqlpv/);
  });
});
