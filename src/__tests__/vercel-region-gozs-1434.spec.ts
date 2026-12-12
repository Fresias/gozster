import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// GOZS-1434 (T-01, ADR-006): las funciones de Vercel corren en la misma región
// que Supabase (sa-east-1, São Paulo). Sin vercel.json, Vercel usa la región por
// defecto del proyecto y una función lejos de la base suma un RTT por consulta.
const VERCEL_JSON = path.resolve(process.cwd(), "vercel.json");

describe("vercel.json: región de funciones junto a la base (GOZS-1434)", () => {
  it("fija las funciones en gru1, la región de Vercel de São Paulo", () => {
    expect(existsSync(VERCEL_JSON)).toBe(true);
    const config = JSON.parse(readFileSync(VERCEL_JSON, "utf8")) as { regions?: unknown };
    expect(config.regions).toEqual(["gru1"]);
  });
});
