import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { leerCssAthleteV7 } from "./helpers/athlete-v7-css";
import {
  AMBITO,
  DIR_V3,
  contraste,
  distanciaHex,
  hexDeHsl,
  leerCssStudioV3,
  partesCssStudioV3,
  reglasCss,
  resolver,
  tokensDe,
  tokensStudioV3,
} from "./helpers/studio-v3-css";
import { PARES_CONTRASTE } from "./helpers/studio-v3-pares-contraste";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.resolve(ROOT, rel), "utf8");

describe("Studio v3 · Fase 0 · Base (ámbito, tokens, fuentes, movimiento reducido)", () => {
  const css = leerCssStudioV3();
  const partes = partesCssStudioV3();
  const layoutSrc = read("src/app/(coach)/studio/layout.tsx");

  describe("partición", () => {
    it("studio-v3.css solo importa hojas de ./v3, en orden numérico (09 aparte, al final)", () => {
      const nombres = partes.map((p) => path.basename(p));
      expect(nombres.length).toBeGreaterThanOrEqual(3);
      const sinReducido = nombres.filter((n) => !n.startsWith("09-"));
      expect(sinReducido).toEqual([...sinReducido].sort());
      expect(nombres[0]).toBe("01-tokens-base.css");
      const entrada = read("src/app/(coach)/studio/studio-v3.css").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(entrada.trim().split("\n").every((l) => /^@import "\.\/v3\/\d\d-[\w-]+\.css";$/.test(l))).toBe(true);
    });

    it("la hoja de movimiento reducido es la última de la cascada", () => {
      expect(path.basename(partes.at(-1)!)).toBe("09-movimiento-reducido.css");
    });

    it("no queda ninguna hoja en ./v3 sin importar", () => {
      const enDisco = fs.readdirSync(DIR_V3).filter((f) => f.endsWith(".css")).sort();
      expect(partes.map((p) => path.basename(p)).sort()).toEqual(enDisco);
    });
  });

  describe("ámbito", () => {
    it("todo selector vive dentro de .theme-studio[data-v3] (fuera de Studio no hay reglas)", () => {
      const fuera = reglasCss(css)
        .flatMap((r) => r.selectores)
        .filter((s) => !s.includes(AMBITO))
        // Pseudo-elementos de transición de vista: cuelgan de <html>, no de .theme-studio. Solo se admiten los
        // que nombran una clase propia `s-vt-*` (13-transiciones-vista.css), que solo React pone desde Studio.
        .filter((s) => !/^::view-transition-(group|old|new)\(\.?s-vt-[\w-]+\)$/.test(s))
        // GOZS-1581: reglas de la raíz con la marca que StudioShell pone en <html> mientras está montado (antes,
        // `:root:has(.theme-studio[data-v3])`, que Chrome volvía a evaluar con cada nodo insertado).
        .filter((s) => !/^:root(\.dark)?\[data-studio-v3\]/.test(s));
      expect(fuera).toEqual([]);
    });

    it("no redefine :root ni .dark: los tokens globales quedan intactos", () => {
      const globales = reglasCss(css)
        .flatMap((r) => r.selectores)
        .filter((s) => /^(:root|html|\.dark|body)\s*$/.test(s));
      expect(globales).toEqual([]);
    });

    it("el layout de Studio abre el ámbito e importa la hoja de entrada", () => {
      expect(layoutSrc).toContain('import "./studio-v3.css"');
      expect(layoutSrc).toMatch(/className=\{`theme-studio /);
      expect(layoutSrc).toContain('data-v3=""');
    });
  });

  describe("fuentes", () => {
    it("carga las mismas tres fuentes locales que athlete, sin duplicar archivos", () => {
      for (const f of ["archivo-latin.woff2", "geist-latin.woff2", "geist-mono-latin.woff2"]) {
        expect(layoutSrc).toContain(`../../(athlete)/athlete/fonts/${f}`);
        expect(() => fs.statSync(path.resolve(ROOT, "src/app/(athlete)/athlete/fonts", f))).not.toThrow();
      }
      expect(fs.existsSync(path.resolve(ROOT, "src/app/(coach)/studio/fonts"))).toBe(false);
    });

    it("expone --s-f-sans, --s-f-mono y --s-f-display, y las hojas las usan", () => {
      for (const v of ["--s-f-sans", "--s-f-mono", "--s-f-display"]) {
        expect(layoutSrc).toContain(`variable: "${v}"`);
        expect(css).toContain(`var(${v})`);
      }
    });

    it("las utilidades font-sans y font-mono de Tailwind toman las fuentes del ámbito", () => {
      const sel = reglasCss(css).flatMap((r) => r.selectores);
      expect(sel).toContain(`${AMBITO} .font-sans`);
      expect(sel).toContain(`${AMBITO} .font-mono`);
    });
  });

  describe("paridad con athlete", () => {
    const cssAthlete = leerCssAthleteV7();
    const athleteDia = {
      ...tokensDe(cssAthlete, ".theme-athlete[data-v7]"),
    };
    const athleteNoche = { ...athleteDia, ...tokensDe(cssAthlete, ".dark .theme-athlete[data-v7]") };
    const fuente = fs.readFileSync(partes[0]!, "utf8");
    const corte = fuente.indexOf(`.dark ${AMBITO}`);
    const declarados = (bloque: string) =>
      [
        ...bloque.matchAll(/^\s*(--s-[\w-]+):\s*([^;]+);\s*\/\*\s*=\s*(?:athlete\s+)?(--(?:a|md-sys)-[\w-]+)( \(solo de día\))?/gm),
      ].map((m) => ({ studio: m[1]!, valor: m[2]!.trim(), athlete: m[3]!, soloDia: Boolean(m[4]) }));
    const norm = (v: string) => v.replace(/\s+/g, " ").trim().toLowerCase();

    it("cada token marcado «= athlete» en la hoja tiene el mismo valor que su par (día)", () => {
      const pares = declarados(fuente.slice(0, corte));
      expect(pares.length).toBeGreaterThanOrEqual(20);
      const distintos = pares.filter(
        (p) =>
          norm(resolver(p.valor, tokensStudioV3(css, "dia"))) !==
          norm(resolver(athleteDia[p.athlete] ?? "(no existe)", athleteDia)),
      );
      expect(distintos).toEqual([]);
    });

    it("ídem de noche: los mismos pares, con el valor que cada tema resuelve", () => {
      const pares = [...declarados(fuente.slice(0, corte)), ...declarados(fuente.slice(corte))];
      const noche = tokensStudioV3(css, "noche");
      const distintos = pares
        .filter((p) => !p.soloDia)
        .map((p) => ({
          studio: p.studio,
          athlete: p.athlete,
          s: norm(resolver(noche[p.studio]!, noche)),
          a: norm(resolver(athleteNoche[p.athlete] ?? "(no existe)", athleteNoche)),
        }))
        .filter((p) => p.s !== p.a);
      expect(distintos).toEqual([]);
    });
  });

  describe("puente con los tokens de shadcn", () => {
    // Las utilidades de Tailwind existentes (bg-card, text-muted-foreground…) leen estos tokens.
    const PUENTE: ReadonlyArray<readonly [string, string]> = [
      ["--background", "--s-bg"],
      ["--foreground", "--s-fg"],
      ["--card", "--s-surface"],
      ["--popover", "--s-surface-menu"],
      ["--primary", "--s-primary"],
      ["--primary-foreground", "--s-on-primary"],
      ["--muted", "--s-surface-2"],
      ["--muted-foreground", "--s-fg-2"],
      ["--border", "--s-line-soft"],
      ["--input", "--s-line-control"],
      ["--ring", "--s-fg"],
      ["--success", "--s-ok"],
      ["--warning", "--s-aviso"],
      ["--destructive", "--s-error"],
      ["--success-foreground", "--s-ok-on"],
      ["--warning-foreground", "--s-aviso-on"],
    ];
    for (const tema of ["dia", "noche"] as const) {
      it(`cada token de shadcn vale lo mismo que su token --s-* (${tema})`, () => {
        const t = tokensStudioV3(css, tema);
        const lejos = PUENTE.map(([shadcn, s]) => ({
          shadcn,
          s,
          d: distanciaHex(hexDeHsl(t[shadcn]!), resolver(t[s]!, t)),
        })).filter((x) => x.d > 2); // hsl con un decimal: tolera 2/255 por canal
        expect(lejos).toEqual([]);
      });
    }
  });

  describe("contraste", () => {
    for (const tema of ["dia", "noche"] as const) {
      it(`los ${PARES_CONTRASTE.length} pares garantizados pasan (${tema})`, () => {
        const t = tokensStudioV3(css, tema);
        const fallan = PARES_CONTRASTE.map(([adelante, fondo, minimo, uso]) => ({
          uso,
          razon: Number(contraste(resolver(t[adelante]!, t), resolver(t[fondo]!, t)).toFixed(2)),
          minimo,
        })).filter((p) => p.razon < p.minimo);
        expect(fallan).toEqual([]);
      });
    }
  });

  describe("movimiento reducido", () => {
    it("con «reducir movimiento» se anulan todas las animaciones y transiciones del ámbito", () => {
      const reglas = reglasCss(fs.readFileSync(partes.at(-1)!, "utf8"));
      expect(reglas.length).toBeGreaterThan(0);
      expect(reglas.every((r) => r.contexto.some((c) => c.includes("prefers-reduced-motion: reduce")))).toBe(true);
      const universal = reglas.find((r) => r.selectores.includes(`${AMBITO} *`));
      expect(universal?.cuerpo).toMatch(/animation:\s*none\s*!important/);
      expect(universal?.cuerpo).toMatch(/transition:\s*none\s*!important/);
      expect(universal?.selectores).toEqual(
        expect.arrayContaining([AMBITO, `${AMBITO} *::before`, `${AMBITO} *::after`]),
      );
    });
  });
});
