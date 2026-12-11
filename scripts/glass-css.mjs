// Genera la hoja de utilidades del vidrio de Studio (Liquid Glass) con Tailwind v4.
//
//   npm run glass:css          regenera src/components/coach/glass/vidrio/hoja.ts
//   node scripts/glass-css.mjs --check   falla si la hoja guardada no es la que se generaría
//
// El repo compila con Tailwind v3; la librería pide v4. En vez de migrar todo, se compila una hoja
// aparte que solo lee la librería y los envoltorios (ver vidrio.entrada.css) y después se ACOTA:
// cada regla lleva `:where(.s-vidrio, .s-vidrio *)`, así una utilidad de v4 nunca toca un elemento
// de Studio que no sea vidrio (v3 y v4 comparten nombres de clase con valores distintos).
// `:where()` no suma especificidad: dentro del vidrio la cascada es la de la librería.
//
// La hoja se guarda como un módulo de TypeScript (un texto), no como un .css: así viaja dentro del
// trozo diferido del vidrio y sale en el HTML del servidor como <style> (igual que la hoja propia de
// la librería). Con el vidrio apagado no se descarga; prendido, está antes de la primera pintura. Y no
// pasa por el PostCSS del repo, que es de Tailwind v3.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ENTRADA = "src/components/coach/glass/vidrio.entrada.css";
export const SALIDA = "src/components/coach/glass/vidrio/hoja.ts";
/** Clase que abre el ámbito del vidrio: la ponen los envoltorios y la capa de flotantes. */
export const AMBITO_VIDRIO = ".s-vidrio";
const DENTRO = `:where(${AMBITO_VIDRIO}, ${AMBITO_VIDRIO} *)`;

const CABECERA = `// GENERADO por scripts/glass-css.mjs desde ../vidrio.entrada.css (Tailwind v4). No editar a mano:
// \`npm run glass:css\` lo regenera y src/__tests__/studio-glass-base.spec.ts falla si queda viejo.
`;

/** Índice del primer `::` fuera de paréntesis (donde empieza el pseudo-elemento), o -1. */
function inicioPseudoElemento(selector) {
  let nivel = 0;
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === "\\") i++;
    else if (c === "(") nivel++;
    else if (c === ")") nivel--;
    else if (c === ":" && selector[i + 1] === ":" && nivel === 0) return i;
  }
  return -1;
}

/** `S` pasa a `:is(S):where(.s-vidrio, .s-vidrio *)`; el pseudo-elemento, si hay, queda al final. */
export function acotarSelector(selector) {
  const s = selector.trim();
  const corte = inicioPseudoElemento(s);
  const cuerpo = corte === -1 ? s : s.slice(0, corte);
  const pseudo = corte === -1 ? "" : s.slice(corte);
  return `${cuerpo ? `:is(${cuerpo})` : ""}${DENTRO}${pseudo}`;
}

/** Acota el CSS que emite Tailwind v4. Las `@property`, `@keyframes` y la capa `properties` no se tocan. */
export function acotar(css) {
  const raiz = postcss.parse(css);
  raiz.walkComments((c) => {
    c.remove();
  });
  raiz.walkRules((regla) => {
    for (let p = regla.parent; p && p.type === "atrule"; p = p.parent) {
      if (/keyframes$/.test(p.name) || (p.name === "layer" && p.params === "properties")) return;
    }
    // Variables del tema de v4: en el ámbito, no en :root (no pisan nada global).
    if (regla.selectors.every((s) => s === ":root" || s === ":host")) {
      regla.selector = `:where(${AMBITO_VIDRIO})`;
      return;
    }
    regla.selectors = regla.selectors.map(acotarSelector);
  });
  return raiz.toString().replace(/\r\n/g, "\n").trimEnd() + "\n";
}

/** El CSS acotado, como módulo: `export const HOJA_VIDRIO = String.raw\`…\``. */
export function modulo(css) {
  // String.raw deja las barras del CSS como están; lo único que no admite es lo que cierra la plantilla.
  if (css.includes("`") || css.includes("${")) throw new Error("La hoja del vidrio trae ` o ${: no entra en String.raw");
  return `${CABECERA}export const HOJA_VIDRIO = String.raw\`\n${css}\`;\n`;
}

export function generar() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "glass-css-"));
  const crudo = path.join(tmp, "crudo.css");
  try {
    execFileSync(
      process.execPath,
      [path.join(RAIZ, "node_modules/@tailwindcss/cli/dist/index.mjs"), "-i", ENTRADA, "-o", crudo],
      { cwd: RAIZ, stdio: ["ignore", "ignore", "pipe"] },
    );
    return modulo(acotar(fs.readFileSync(crudo, "utf8")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const salida = path.join(RAIZ, SALIDA);
  const css = generar();
  if (process.argv.includes("--check")) {
    const actual = fs.existsSync(salida) ? fs.readFileSync(salida, "utf8").replace(/\r\n/g, "\n") : "";
    if (actual !== css) {
      console.error(`${SALIDA} está viejo: corré \`npm run glass:css\` y guardá el resultado.`);
      process.exit(1);
    }
    console.log(`${SALIDA} al día.`);
  } else {
    fs.writeFileSync(salida, css);
    console.log(`${SALIDA}: ${(css.length / 1024).toFixed(1)} KB`);
  }
}
