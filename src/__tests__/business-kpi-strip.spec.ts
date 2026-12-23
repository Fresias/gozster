import fs from "node:fs";
import { fuenteInicio } from "@/__tests__/helpers/fuente-inicio";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { esSinEntrenar7d } from "@/lib/sin-entrenar";
import { DEMO_GIMNASIO, DEMO_KPIS_NEGOCIO } from "@/__tests__/fixtures/coach-demo-dataset";

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, p), "utf-8");
const view = fuenteInicio();
const strip = read("../components/coach/business-kpi-strip.tsx");

describe("GOZS-136: franja de 4 KPIs de negocio", () => {
  it("visibilidad: siempre se muestra la franja (ENTRENADOR o ADMIN, GOZS-139), sin banner de retención", () => {
    expect(view).toContain("<BusinessKpiStrip");
    expect(view).not.toContain("showKpiStrip");
    expect(view).not.toContain("RetentionKpiCards");
  });

  it("el click aplica el filtro en la tabla (siempre abierta)", () => {
    expect(view).toMatch(/onSinEntrenarClick=\{\(\) => \{\s*setSinEntrenarFilter\(true\);\s*setCurrentPage\(1\);/);
    expect(view).toContain("!sinEntrenarFilter || (kpis?.sin_entrenar_7d_ids ?? []).includes(a.id)");
    expect(view).toContain("sin_entrenar_7d_ids");
    expect(view).toContain("Sin entrenar +7 días");
  });

  it("sin entrenar: membresía activa y >7 días o nulo; ids del demo salen de los alumnos", () => {
    const ahora = Date.parse("2026-01-20T12:00:00Z");
    const dias = (d: number) => new Date(ahora - d * 86_400_000).toISOString();
    expect(esSinEntrenar7d({ estado_membresia: "ACTIVA", ultimo_entreno_at: dias(8) }, ahora)).toBe(true);
    expect(esSinEntrenar7d({ estado_membresia: "ACTIVA", ultimo_entreno_at: null }, ahora)).toBe(true);
    expect(esSinEntrenar7d({ estado_membresia: "ACTIVA", ultimo_entreno_at: dias(6) }, ahora)).toBe(false);
    expect(esSinEntrenar7d({ estado_membresia: "INACTIVA", ultimo_entreno_at: dias(30) }, ahora)).toBe(false);
    // GOZS-1570: los días se cuentan desde max(última sesión, alta).
    expect(esSinEntrenar7d({ estado_membresia: "ACTIVA", ultimo_entreno_at: null, created_at: dias(2) }, ahora)).toBe(false);
    expect(esSinEntrenar7d({ estado_membresia: "ACTIVA", ultimo_entreno_at: null, created_at: dias(10) }, ahora)).toBe(true);
    expect(esSinEntrenar7d({ estado_membresia: "ACTIVA", ultimo_entreno_at: dias(3), created_at: dias(30) }, ahora)).toBe(false);
    expect(esSinEntrenar7d({ estado_membresia: "ACTIVA", ultimo_entreno_at: dias(10), created_at: dias(30) }, ahora)).toBe(true);
    const ids = new Set(DEMO_GIMNASIO.alumnos.map((a) => a.id));
    expect(DEMO_KPIS_NEGOCIO.sin_entrenar_7d_ids.length).toBeGreaterThan(0);
    for (const id of DEMO_KPIS_NEGOCIO.sin_entrenar_7d_ids) expect(ids.has(id)).toBe(true);
  });

  it("grilla 08 §3, formato es-AR, card plana sin sombra ni íconos ni colores semánticos duros", () => {
    // Studio v3 (L02-P03, GOZS-1222): grilla `s-grilla-kpi` (2×2 bajo 1024, 4 en fila desde 1024),
    // tarjeta `s-kpi` (K5) y cifra `s-t-metric`.
    expect(strip).toContain('"s-grilla-kpi grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4"');
    // La tarjeta es la única de Studio (`StudioKpi`, que sin vidrio es `KpiCard`).
    expect(strip.match(/<StudioKpi\b/g)).toHaveLength(4);
    const tarjeta = read("../components/ui/kpi-card.tsx");
    expect(tarjeta).toContain("rounded-xl border border-border bg-card text-card-foreground shadow-none");
    expect(tarjeta).toContain('"s-kpi"');
    expect(tarjeta).toMatch(/font-semibold[^"]*tabular-nums s-t-metric"/);
    expect(tarjeta).not.toMatch(/(emerald|green|lime|teal|red|rose|amber)-\d/);
    expect(strip).toMatch(/import \{[^}]*formatearDinero[^}]*\} from "@\/lib\/formato"/);
    expect(strip).not.toMatch(/(emerald|green|lime|teal|red|rose|amber)-\d/);
  });
});
