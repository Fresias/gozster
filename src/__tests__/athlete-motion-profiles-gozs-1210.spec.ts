import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "src/app/(athlete)/athlete/v7");
const archivos = readdirSync(DIR).filter((f) => f.endsWith(".css"));
const leer = (f: string) => readFileSync(join(DIR, f), "utf8");
const CSS12 = leer("12-v72-controles-movimiento.css");

describe("Perfiles de velocidad de movimiento (GOZS-1210)", () => {
  it("fast = escala 1; base = ×1.3; reduced = escala 0", () => {
    expect(CSS12).toMatch(/--a-mo-escala: 1;/);
    expect(CSS12).toMatch(/\[data-motion="base"\]\s*\{\s*--a-mo-escala: 1\.3;/);
    expect(CSS12).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.theme-athlete\[data-v7\]\s*\{\s*--a-mo-escala: 0;/,
    );
  });

  it("el perfil por defecto del layout es base", () => {
    const layout = readFileSync(join(process.cwd(), "src/app/(athlete)/athlete/layout.tsx"), "utf8");
    expect(layout).toContain('data-motion="base"');
  });

  it("los tokens de pantalla, entrada, salida y hoja escalan; el feedback de estado no", () => {
    expect(CSS12).toMatch(/--md-sys-motion-duration-long2: calc\(500 \* var\(--a-t\)\)/);
    expect(CSS12).toMatch(/--md-sys-motion-duration-medium1: calc\(250 \* var\(--a-t\)\)/);
    expect(CSS12).toMatch(/--md-sys-motion-spatial-default: calc\(500 \* var\(--a-t\)\)/);
    expect(CSS12).toMatch(/--md-sys-motion-effects-fast: 150ms cubic-bezier/);
    expect(CSS12).toMatch(/--a-mo-press: 120ms;/);
  });

  it("nadie vuelve a meter ms sueltos: solo excepciones funcionales documentadas", () => {
    const sueltos: string[] = [];
    for (const f of archivos) {
      leer(f)
        .split("\n")
        .forEach((l, i) => {
          if (/^\s*(\/?\*|--)/.test(l) || !/(transition|animation)/.test(l)) return;
          if (!/(?<![\w.-])\d*\.?\d+m?s\b/.test(l)) return;
          if (/excepción funcional|a-racha|var\(--(d|wd|sd|sdelay),/.test(l)) return;
          sueltos.push(`${f}:${i + 1}: ${l.trim()}`);
        });
    }
    expect(sueltos).toEqual([]);
  });

  it("usePresencia lee el token del perfil, no un ms fijo", () => {
    const hook = readFileSync(join(process.cwd(), "src/components/athlete/use-presencia.ts"), "utf8");
    expect(hook).toContain("--a-mo-sale-dur");
    expect(hook).toContain("transitionDuration");
  });
});
