import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AMBITO, partesCssStudioV3, reglasCss, tokensStudioV3, leerCssStudioV3 } from "./helpers/studio-v3-css";

/**
 * Studio v3 · contrato de movimiento sobre las hojas.
 *
 * 1. Los tiempos viven en `01-tokens-base.css` y en ningún otro lado, y siguen al perfil de
 *    velocidad (`data-motion`: fast / base, y reducido por preferencia del sistema) con el mismo
 *    mecanismo que athlete. El código no escribe milisegundos: lee el token.
 * 2. Con «reducir movimiento», presionar no cambia ni la forma ni el tamaño de nada:
 *    cada regla `:active` que mueve o deforma tiene su par en `09-movimiento-reducido.css`.
 */

const partes = partesCssStudioV3();
const nombre = (p: string) => path.basename(p);
const leer = (p: string) => fs.readFileSync(p, "utf8");
const sinComentarios = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** Resuelve los `var()` de un valor, salvo `--s-t`, que es la marca de «escala con el perfil». */
const resolverUnNivel = (valor: string, tokens: Record<string, string>): string => {
  let v = valor;
  for (let n = 0; n < 6; n += 1) {
    const sig = v.replace(/var\((--s-(?!t\))[\w-]+)\)/g, (todo, t: string) => tokens[t] ?? todo);
    if (sig === v) break;
    v = sig;
  }
  return v;
};

/** Propiedades con las que un `:active` mueve o deforma. */
const DEFORMA = /(^|[;{\s])(transform|scale|translate|rotate|border-radius|width|height)\s*:/;

describe("Studio v3 · movimiento (hojas)", () => {
  describe("los tiempos son tokens", () => {
    const hojas = partes.filter((p) => !nombre(p).startsWith("01-"));

    it("fuera de 01-tokens-base.css ninguna transición ni animación escribe un tiempo literal", () => {
      const literales: string[] = [];
      for (const p of hojas) {
        const css = sinComentarios(leer(p));
        for (const m of css.matchAll(/(transition|animation)(-[a-z]+)?\s*:\s*([^;}]+)/g)) {
          const valor = m[3]!.replace(/var\([^)]*\)/g, "").replace(/cubic-bezier\([^)]*\)/g, "");
          const tiempos = [...valor.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)].filter((t) => Number(t[1]) !== 0);
          if (tiempos.length > 0) literales.push(`${nombre(p)}: ${m[0].trim()}`);
        }
      }
      expect(literales).toEqual([]);
    });

    it("los tokens de tiempo existen y son tiempos: fijos o escalados con --s-t", () => {
      const tokens = tokensStudioV3(leerCssStudioV3(), "dia");
      const deTiempo = Object.entries(tokens).filter(([k]) => /^--s-(d|ret)-/.test(k) || k.startsWith("--s-mo-cascada"));
      expect(deTiempo.length).toBeGreaterThanOrEqual(15);
      for (const [k, v] of deTiempo) expect(v, k).toMatch(/^(\d+ms|calc\(\d+ \* var\(--s-t\)\))$/);
    });

    it("todo token de tiempo que usan las hojas está definido", () => {
      const tokens = tokensStudioV3(leerCssStudioV3(), "dia");
      const usados = new Set<string>();
      for (const p of hojas) {
        for (const m of sinComentarios(leer(p)).matchAll(/var\((--s-(?:d|ret|mo|ease)-[\w-]+)\)/g)) usados.add(m[1]!);
      }
      expect(usados.size).toBeGreaterThan(10);
      expect([...usados].filter((t) => !(t in tokens))).toEqual([]);
    });
  });

  describe("perfiles de velocidad (mismo mecanismo que athlete)", () => {
    const fuente01 = sinComentarios(leer(partes.find((p) => nombre(p).startsWith("01-"))!));
    const fuente09 = sinComentarios(leer(partes.find((p) => nombre(p).startsWith("09-"))!));
    const tokens = tokensStudioV3(leerCssStudioV3(), "dia");
    const athlete12 = fs.readFileSync(
      path.join(process.cwd(), "src/app/(athlete)/athlete/v7/12-v72-controles-movimiento.css"),
      "utf8",
    );

    it("fast = escala 1; base = la misma escala que athlete; reducido = escala 0", () => {
      expect(tokens["--s-mo-escala"]).toBe("1");
      expect(tokens["--s-t"]).toBe("calc(1ms * var(--s-mo-escala))");
      const baseStudio = /\[data-motion="base"\]\s*\{\s*--s-mo-escala:\s*([\d.]+);/.exec(fuente01)?.[1];
      const baseAthlete = /\[data-motion="base"\]\s*\{\s*--a-mo-escala:\s*([\d.]+);/.exec(athlete12)?.[1];
      expect(baseStudio).toBeDefined();
      expect(baseStudio).toBe(baseAthlete);
      expect(fuente09).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^{}]*\{\s*--s-mo-escala:\s*0;/);
    });

    it("el layout de Studio declara el mismo perfil que el de athlete", () => {
      const perfil = (ruta: string) =>
        /data-motion="(\w+)"/.exec(fs.readFileSync(path.join(process.cwd(), ruta), "utf8"))?.[1];
      expect(perfil("src/app/(coach)/studio/layout.tsx")).toBeDefined();
      expect(perfil("src/app/(coach)/studio/layout.tsx")).toBe(perfil("src/app/(athlete)/athlete/layout.tsx"));
    });

    it("escala lo que entra, sale y se encadena; no escala la respuesta inmediata ni los indicadores", () => {
      const escala = (t: string) => /var\(--s-t\)/.test(resolverUnNivel(tokens[t] ?? "", tokens));
      for (const t of [
        "--s-mo-espacial-rapido", "--s-mo-espacial", "--s-mo-espacial-lento", "--s-mo-efecto", "--s-mo-efecto-lento",
        "--s-mo-entra", "--s-mo-sale", "--s-mo-menu-sale", "--s-mo-pagina", "--s-mo-cascada",
        "--s-d-sale", "--s-d-ventana-sale", "--s-d-velo-sale", "--s-d-menu-sale", "--s-d-sacude", "--s-d-traza",
      ]) {
        expect(escala(t), `${t} tiene que escalar`).toBe(true);
      }
      const FIJOS = ["--s-mo-efecto-rapido", "--s-d-capa", "--s-d-presion", "--s-d-destaca", "--s-d-gira", "--s-d-brillo", "--s-ret-tip"];
      for (const t of FIJOS) expect(escala(t), `${t} no escala`).toBe(false);
      // Ningún otro token de tiempo queda fijo sin estar en la lista de excepciones.
      const fijosDeHecho = Object.entries(tokens)
        .filter(([k, v]) => /^--s-(mo|d|ret)-/.test(k) && /(?<![\w.-])\d*\.?\d+ms\b/.test(v) && !/var\(/.test(v))
        .map(([k]) => k);
      expect(fijosDeHecho.sort()).toEqual([...FIJOS].sort());
    });
  });

  describe("el código no escribe milisegundos: lee el token de salida", () => {
    const tokens = tokensStudioV3(leerCssStudioV3(), "dia");
    /** Milisegundos del token en el perfil de referencia (escala 1). */
    const ms = (token: string) => {
      const m = /^calc\((\d+) \* var\(--s-t\)\)/.exec(resolverUnNivel(tokens[token] ?? "", tokens));
      if (!m) throw new Error(`${token} no es un tiempo escalado`);
      return Number(m[1]);
    };
    const fuente = (archivo: string) => fs.readFileSync(path.join(process.cwd(), "src/components/ui", archivo), "utf8");
    const tokenDe = (archivo: string) => {
      const src = fuente(archivo);
      const m = /const SALIDA = "(--s-[\w-]+)";/.exec(src) ?? /usePresencia\([^)]*,\s*"(--s-[\w-]+)"\)/.exec(src);
      if (!m) throw new Error(`${archivo}: no se encontró el token de salida`);
      return m[1]!;
    };

    it("ninguna ventana le pasa un número a usePresencia", () => {
      for (const f of ["dialog.tsx", "sheet.tsx", "dropdown-menu.tsx", "popover.tsx"]) {
        expect(fuente(f), f).not.toMatch(/usePresencia\([^)]*,\s*\d/);
        expect(fuente(f), f).not.toMatch(/SALIDA_MS/);
      }
      const hook = fuente("use-presencia.ts");
      expect(hook).toContain("transitionDuration");
      expect(hook).toContain(AMBITO);
      expect(hook).not.toContain("@/components/athlete");
    });

    // Si el componente se desmonta antes, la animación de salida se corta; si espera de más, queda
    // una ventana invisible tapando la pantalla.
    it("Dialog y Sheet esperan el tiempo más largo de su salida (velo, ventana, panel y hoja)", () => {
      const masLargo = Math.max(ms("--s-d-velo-sale"), ms("--s-d-ventana-sale"), ms("--s-d-sale"));
      expect(ms(tokenDe("dialog.tsx"))).toBe(masLargo);
      expect(ms(tokenDe("sheet.tsx"))).toBe(masLargo);
    });

    it("DropdownMenu y Popover esperan lo que dura la salida del menú", () => {
      expect(tokenDe("dropdown-menu.tsx")).toBe("--s-d-menu-sale");
      expect(tokenDe("popover.tsx")).toBe("--s-d-menu-sale");
      expect(tokens["--s-mo-menu-sale"]).toMatch(/^var\(--s-d-menu-sale\) /);
    });

    it("los respaldos del hook coinciden con el perfil de referencia", () => {
      const hook = fuente("use-presencia.ts");
      for (const m of hook.matchAll(/"(--s-d-[\w-]+)":\s*(\d+)/g)) expect(Number(m[2]), m[1]).toBe(ms(m[1]!));
    });
  });

  describe("reducir movimiento, estado por estado", () => {
    const hoja09 = partes.find((p) => nombre(p).startsWith("09-"))!;
    const reducidas = reglasCss(leer(hoja09));
    const selectoresReducidos = new Set(reducidas.flatMap((r) => r.selectores).filter((s) => s.includes(":active")));

    it("cada :active que mueve o deforma tiene su regla en la hoja de movimiento reducido", () => {
      const sinPar: string[] = [];
      let revisados = 0;
      for (const p of partes.filter((x) => x !== hoja09)) {
        for (const regla of reglasCss(leer(p))) {
          if (!DEFORMA.test(` ${regla.cuerpo}`)) continue;
          for (const sel of regla.selectores) {
            if (!sel.includes(":active")) continue;
            revisados += 1;
            // Tiene que ser el mismo selector, letra por letra: uno más corto pierde por especificidad
            // contra la regla que quiere anular, y el control se deforma igual.
            if (!selectoresReducidos.has(sel)) sinPar.push(`${nombre(p)}: ${sel}`);
          }
        }
      }
      expect(revisados).toBeGreaterThanOrEqual(7);
      expect(sinPar).toEqual([]);
    });

    it("esas reglas dejan el elemento como en reposo (sin escala ni corrimiento)", () => {
      const presionadas = reducidas.filter((r) => r.selectores.some((s) => s.includes(":active")));
      expect(presionadas.length).toBeGreaterThanOrEqual(4);
      for (const r of presionadas) {
        expect(r.cuerpo, r.selectores.join(", ")).not.toMatch(/scale\(/);
      }
      const botones = presionadas.find((r) =>
        r.selectores.includes(`${AMBITO} .s-btn:active:not([disabled]):not(.s-btn--enlace)`),
      );
      expect(botones?.cuerpo).toMatch(/transform:\s*none/);
    });

    it("lo que sale con animación se oculta en el acto", () => {
      const oculta = reducidas.find((r) => r.selectores.includes(`${AMBITO} .s-velo[data-saliendo]`));
      expect(oculta?.cuerpo).toMatch(/display:\s*none/);
      expect(oculta?.selectores).toEqual(
        expect.arrayContaining([`${AMBITO} .s-menu[data-saliendo]`, `${AMBITO} .s-toast[data-saliendo]`]),
      );
    });

    it("lo que giraba o brillaba queda fijo, con un estado final legible", () => {
      const cuerpoDe = (sel: string) => reducidas.find((r) => r.selectores.includes(`${AMBITO} ${sel}`))?.cuerpo ?? "";
      expect(cuerpoDe('.s-btn[aria-busy="true"]::before')).toMatch(/border-right-color:\s*transparent/);
      expect(cuerpoDe(".s-esq")).toMatch(/background:\s*var\(--s-surface-2\)/);
    });
  });
});
