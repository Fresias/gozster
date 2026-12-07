import fs from "node:fs";
import path from "node:path";

const ENTRADA = path.resolve(__dirname, "../../app/(coach)/studio/studio-v3.css");
export const DIR_V3 = path.resolve(path.dirname(ENTRADA), "v3");

/** Ámbito de Studio v3: fuera de este selector no puede haber ninguna regla. */
export const AMBITO = ".theme-studio[data-v3]";

/** Rutas de las partes de studio-v3.css en el orden de cascada de sus `@import`. */
export function partesCssStudioV3(): string[] {
  const entrada = fs.readFileSync(ENTRADA, "utf8");
  return [...entrada.matchAll(/^@import "(\.\/v3\/[^"]+\.css)";$/gm)].map((m) =>
    path.resolve(path.dirname(ENTRADA), m[1]!),
  );
}

/** CSS completo de Studio v3: concatenación de las partes en orden de cascada. */
export function leerCssStudioV3(): string {
  return partesCssStudioV3()
    .map((p) => fs.readFileSync(p, "utf8"))
    .join("\n");
}

export type ReglaCss = {
  /** Selectores de la regla, ya separados por coma. */
  selectores: string[];
  /** Declaraciones, sin las llaves. */
  cuerpo: string;
  /** At-rules que la envuelven, de afuera hacia adentro (`@media (…)`, `@container …`). */
  contexto: string[];
};

function sinComentarios(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Parte una lista de selectores por comas de primer nivel (respeta `:is(a, b)`). */
export function partirSelectores(lista: string): string[] {
  const out: string[] = [];
  let nivel = 0;
  let actual = "";
  for (const ch of lista) {
    if (ch === "(" || ch === "[") nivel += 1;
    if (ch === ")" || ch === "]") nivel -= 1;
    if (ch === "," && nivel === 0) {
      out.push(actual.trim());
      actual = "";
    } else {
      actual += ch;
    }
  }
  if (actual.trim()) out.push(actual.trim());
  return out;
}

/**
 * Lector mínimo de CSS (sin dependencias): devuelve las reglas de estilo con su contexto.
 * Entra en `@media`, `@container` y `@supports`; saltea `@keyframes` y `@font-face`.
 */
export function reglasCss(cssCrudo: string, contexto: string[] = []): ReglaCss[] {
  const css = sinComentarios(cssCrudo);
  const reglas: ReglaCss[] = [];
  let i = 0;
  while (i < css.length) {
    const abre = css.indexOf("{", i);
    if (abre === -1) break;
    const preludio = css.slice(i, abre).trim();
    let nivel = 1;
    let j = abre + 1;
    while (j < css.length && nivel > 0) {
      if (css[j] === "{") nivel += 1;
      else if (css[j] === "}") nivel -= 1;
      j += 1;
    }
    const cuerpo = css.slice(abre + 1, j - 1);
    if (/^@(media|container|supports)\b/.test(preludio)) {
      reglas.push(...reglasCss(cuerpo, [...contexto, preludio]));
    } else if (!preludio.startsWith("@")) {
      reglas.push({ selectores: partirSelectores(preludio), cuerpo, contexto });
    }
    i = j;
  }
  return reglas;
}

/** Nombres de `@keyframes` declarados. */
export function keyframesDe(css: string): string[] {
  return [...sinComentarios(css).matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]!);
}

/** Propiedades personalizadas declaradas en las reglas de primer nivel con ese selector exacto. */
export function tokensDe(css: string, selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of reglasCss(css)) {
    if (r.contexto.length > 0 || !r.selectores.includes(selector)) continue;
    for (const m of r.cuerpo.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      out[m[1]!] = m[2]!.trim().replace(/\s+/g, " ");
    }
  }
  return out;
}

/** Tokens efectivos de Studio v3 por tema (la noche hereda del día lo que no redefine). */
export function tokensStudioV3(css: string, tema: "dia" | "noche"): Record<string, string> {
  const dia = tokensDe(css, AMBITO);
  return tema === "dia" ? dia : { ...dia, ...tokensDe(css, `.dark ${AMBITO}`) };
}

/** Resuelve `var(--x)` contra el mismo mapa, hasta 8 niveles. */
export function resolver(valor: string, tokens: Record<string, string>): string {
  let v = valor;
  for (let n = 0; n < 8 && v.includes("var("); n += 1) {
    v = v.replace(/var\((--[\w-]+)(?:\s*,\s*([^()]+))?\)/g, (_, nombre: string, alt?: string) =>
      tokens[nombre] ?? alt ?? `var(${nombre})`,
    );
  }
  return v.trim();
}

/** `"240 10% 3.9%"` (formato de shadcn) → `#09090B`. */
export function hexDeHsl(hsl: string): string {
  const [h, s, l] = hsl
    .replace(/%/g, "")
    .trim()
    .split(/\s+/)
    .map(Number) as [number, number, number];
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const canal = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${canal(0)}${canal(8)}${canal(4)}`.toUpperCase();
}

function rgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

/** Distancia máxima por canal entre dos colores hexadecimales (0–255). */
export function distanciaHex(a: string, b: string): number {
  const [x, y] = [rgb(a), rgb(b)];
  return Math.max(...x.map((c, i) => Math.abs(c - y[i]!)));
}

function luminancia(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Razón de contraste WCAG 2.1 entre dos colores hexadecimales opacos. */
export function contraste(a: string, b: string): number {
  const [la, lb] = [luminancia(a), luminancia(b)].sort((x, y) => y - x) as [number, number];
  return (la + 0.05) / (lb + 0.05);
}
