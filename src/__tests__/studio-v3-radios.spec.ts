import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HOJA_VIDRIO } from "@/components/coach/glass/vidrio/hoja";
import {
  LOTES_RADIOS_LISTOS,
  RADIO_FUERA_DE_ESCALA,
  RUTA_BASE_RADIOS,
  loteDe,
  medirRadios,
} from "./helpers/studio-v3-deuda";
import { leerCssStudioV3, tokensStudioV3 } from "./helpers/studio-v3-css";

/**
 * Studio v3 · Escala única de radios (docs/DESIGN_SYSTEM.md, «Radios de Studio»).
 *
 * La base guarda cuántos radios fuera de escala tiene hoy cada pantalla: ningún archivo puede sumar y los
 * nuevos arrancan en 0. Al bajar, regenerarla:
 *   STUDIO_V3_RADIOS_ACTUALIZAR=1 npx vitest run src/__tests__/studio-v3-radios.spec.ts
 */
const ruta = path.resolve(process.cwd(), RUTA_BASE_RADIOS);
const hoy = medirRadios();

if (process.env.STUDIO_V3_RADIOS_ACTUALIZAR === "1") {
  const previa = fs.existsSync(ruta) ? (JSON.parse(fs.readFileSync(ruta, "utf8")) as Record<string, number>) : null;
  // Al regenerar tampoco se permite subir.
  const nueva = Object.fromEntries(
    Object.entries(hoy)
      .map(([a, n]) => [a, previa ? Math.min(n, previa[a] ?? 0) : n] as const)
      .filter(([, n]) => n > 0),
  );
  fs.writeFileSync(ruta, `${JSON.stringify(nueva, null, 2)}\n`);
}

const base = JSON.parse(fs.readFileSync(ruta, "utf8")) as Record<string, number>;

describe("Studio v3 · escala de radios", () => {
  it("la medida cuenta lo que está fuera de la escala y nada más", () => {
    const contar = (s: string) => s.match(RADIO_FUERA_DE_ESCALA)?.length ?? 0;
    expect(contar('"rounded rounded-sm rounded-lg rounded-2xl rounded-t-3xl rounded-[38px]"')).toBe(6);
    expect(contar('"rounded-md rounded-xl rounded-full rounded-none md:rounded-xl"')).toBe(0);
  });

  it("ningún archivo suma radios fuera de la escala", () => {
    expect(Object.entries(hoy).filter(([a, n]) => n > (base[a] ?? 0)).map(([a, n]) => `${a}: ${n} > ${base[a] ?? 0}`)).toEqual([]);
  });

  it("los lotes que ya la respetan están en cero", () => {
    expect(Object.keys(hoy).filter((a) => LOTES_RADIOS_LISTOS.has(loteDe(a) ?? ""))).toEqual([]);
  });

  it("los tokens son los de la tabla y el vidrio usa los mismos", () => {
    const t = tokensStudioV3(leerCssStudioV3(), "dia");
    expect([t["--s-r-xs"], t["--s-r-sm"], t["--s-r-md"], t["--s-r-lg"]]).toEqual(["6px", "10px", "16px", "24px"]);
    // `rounded-md` y `rounded-xl` de las pantallas: --radius (12) − 2 y + 4.
    expect(t["--radius"]).toBe("0.75rem");
    const radios = [...HOJA_VIDRIO.matchAll(/^\s*--radius-[\w]+: ([^;]+);/gm)].map((m) => m[1]!);
    expect(radios.length).toBeGreaterThan(0);
    expect(radios.filter((v) => !/^var\(--s-r-(?:xs|sm|md|lg)\)$/.test(v))).toEqual([]);
  });
});
