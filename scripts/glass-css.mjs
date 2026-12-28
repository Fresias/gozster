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
// Y se NEUTRALIZA: los colores fijos de la librería (foco azul, paleta neutra, rojos) pasan a los tokens
// de Studio, que ya cambian con el tema (ver `tokenDe`).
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
/** Clases que las pantallas de Studio le pasan a un envoltorio `Studio*` (ver `clasesDePantallas`). */
export const CLASES_PANTALLAS = "src/components/coach/glass/vidrio/clases-pantallas.ts";
const PANTALLAS = ["src/components/coach", "src/app/(coach)/studio"];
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

/** Un color fijo de la librería: una variable de su paleta o un hexadecimal. */
const PALETA = /var\(--color-(?:black|white|(?:neutral|red|blue|sky)-\d+)\)|#[0-9a-fA-F]{3,8}\b/g;

/** Tailwind repite el valor de la variable como respaldo para navegadores sin `color-mix` en oklab. */
const LITERALES = { "#fff": "white", "#fafafa": "white", "#000": "black", "#09090b": "neutral-900" };

/**
 * El token de Studio que reemplaza a un color fijo de la librería, según qué pinta y en qué tema.
 *
 * La librería escribe cada color dos veces: negro o gris oscuro de día y su par `dark:` de noche. Los
 * tokens de Studio ya cambian con el tema, así que los dos van al mismo (tinta, superficie, línea).
 * Devuelve null si el color se queda como está.
 */
export function tokenDe(selector, propiedad, color) {
  // Texto que sigue el tono de lo que hay DEBAJO del vidrio, no el tema: sus colores son fijos a propósito
  // y se declaran en vidrio.entrada.css con los valores de Studio.
  if (/glass-tone/.test(selector)) return null;
  const noche = selector.includes(":where(.dark, .dark *)");
  const nombre = (/^var\(--color-(.+)\)$/.exec(color)?.[1] ?? color).toLowerCase();
  const c = LITERALES[nombre] ?? nombre;
  if (c === "#3291ff") return "var(--s-fg)"; // foco
  if (["#ce2c3c1f", "#ff5c6c29"].includes(c)) return "var(--s-error-bg)";
  if (["#a12d39", "#ffa3ac"].includes(c) || c.startsWith("red-")) return "var(--s-error-fg)";
  const blanco = c === "white";
  const negro = c === "black";
  if (propiedad === "color") {
    if (blanco) return "var(--s-fg)";
    if (c === "neutral-900" || negro) return "var(--s-fg)";
    return c === "neutral-600" || c === "neutral-300" ? "var(--s-fg-2)" : "var(--s-fg-3)";
  }
  if (propiedad === "background-color") {
    if (c === "neutral-700") return "var(--s-lens)";
    if (c === "#282828" || c.startsWith("neutral-")) return "var(--s-surface)";
    // De día el blanco es la superficie; de noche, un velo claro. El negro, al revés.
    if (blanco) return noche ? "var(--s-fg)" : "var(--s-surface)";
    if (negro) return noche ? "var(--s-surface)" : "var(--s-fg)";
  }
  // Bordes y anillos: negro de día, blanco de noche.
  if (blanco || negro) return "var(--s-fg)";
  return null;
}

/** Pasa los colores fijos de la librería a los tokens de Studio (`tokenDe`). La copia no se edita: se traduce su hoja. */
export function neutralizar(raiz) {
  raiz.walkRules((regla) => {
    if (!regla.selector.includes(AMBITO_VIDRIO) || regla.selector === `:where(${AMBITO_VIDRIO})`) return;
    regla.walkDecls((decl) => {
      if (!/^(?:color|background-color|border(?:-\w+)?-color|outline-color|--tw-ring-color)$/.test(decl.prop)) return;
      decl.value = decl.value.replace(PALETA, (color) => tokenDe(regla.selector, decl.prop, color) ?? color);
    });
  });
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
  neutralizar(raiz);
  return raiz.toString().replace(/\r\n/g, "\n").trimEnd() + "\n";
}

/** El CSS acotado, como módulo: `export const HOJA_VIDRIO = String.raw\`…\``. */
export function modulo(css) {
  // String.raw deja las barras del CSS como están; lo único que no admite es lo que cierra la plantilla.
  if (css.includes("`") || css.includes("${")) throw new Error("La hoja del vidrio trae ` o ${: no entra en String.raw");
  return `${CABECERA}export const HOJA_VIDRIO = String.raw\`\n${css}\`;\n`;
}

/** Los `.tsx` de las pantallas de Studio, sin la carpeta del vidrio. */
function archivosDePantallas(dir = null, salida = []) {
  const carpetas = dir ? [dir] : PANTALLAS.map((p) => path.join(RAIZ, p));
  for (const carpeta of carpetas) {
    for (const e of fs.readdirSync(carpeta, { withFileTypes: true })) {
      const ruta = path.join(carpeta, e.name);
      if (e.isDirectory()) {
        if (path.relative(RAIZ, ruta).split(path.sep).join("/") !== "src/components/coach/glass") archivosDePantallas(ruta, salida);
      } else if (e.name.endsWith(".tsx")) salida.push(ruta);
    }
  }
  return salida;
}

/** Fin de una etiqueta JSX que empieza en `desde` (el `>` que la cierra), saltando llaves y comillas. */
function finDeEtiqueta(src, desde) {
  let nivel = 0;
  let comilla = null;
  for (let i = desde; i < src.length; i++) {
    const c = src[i];
    if (comilla) {
      if (c === comilla) comilla = null;
    } else if (c === '"' || c === "'" || c === "`") comilla = c;
    else if (c === "{") nivel++;
    else if (c === "}") nivel--;
    else if (c === ">" && nivel === 0 && src[i - 1] !== "=") return i;
  }
  return src.length;
}

/**
 * Las clases que las pantallas le pasan por `className` a un envoltorio `Studio*`, ordenadas.
 *
 * Hacen falta en la hoja de v4: una clase de la pantalla (`md:hidden`, `md:w-72`) y una de la pieza de
 * vidrio (`inline-flex`, `w-full`) pesan lo mismo, y como la hoja del vidrio se carga después, ganaba
 * la de la pieza. Con las dos en la misma hoja el orden lo pone Tailwind, como en cualquier componente.
 */
export function clasesDePantallas() {
  const clases = new Set();
  for (const archivo of archivosDePantallas()) {
    const src = fs.readFileSync(archivo, "utf8");
    for (const m of src.matchAll(/<Studio[A-Z]\w*/g)) {
      const etiqueta = src.slice(m.index, finDeEtiqueta(src, m.index + m[0].length));
      // `plano`: ese control nunca es de vidrio, así que sus clases no van en la hoja del vidrio.
      if (/\splano(?=[\s/]|$)/.test(etiqueta)) continue;
      for (const c of etiqueta.matchAll(/\bclassName=/g)) {
        const ini = c.index + c[0].length;
        let valor = "";
        if (etiqueta[ini] === '"') valor = etiqueta.slice(ini, etiqueta.indexOf('"', ini + 1) + 1);
        else if (etiqueta[ini] === "{") {
          let nivel = 0;
          let fin = ini;
          for (; fin < etiqueta.length; fin++) {
            if (etiqueta[fin] === "{") nivel++;
            else if (etiqueta[fin] === "}" && --nivel === 0) break;
          }
          valor = etiqueta.slice(ini, fin + 1);
        }
        for (const texto of valor.matchAll(/"([^"]*)"|'([^']*)'|`([^`$]*)`/g)) {
          for (const clase of (texto[1] ?? texto[2] ?? texto[3] ?? "").split(/\s+/)) {
            // Las clases `s-*` son de las hojas de Studio, no de Tailwind.
            if (clase && !clase.startsWith("s-") && /^[\w\-:.\/\[\]()%!&>*#,=@]+$/.test(clase)) clases.add(clase);
          }
        }
      }
    }
  }
  return [...clases].sort();
}

/** El módulo que guarda esas clases: Tailwind v4 lo lee como una fuente más (`@source "./"`). */
export function moduloClases() {
  const lineas = clasesDePantallas().map((c) => `  ${JSON.stringify(c)},`);
  return `// GENERADO por scripts/glass-css.mjs (\`npm run glass:css\`). No editar a mano.
// Clases que las pantallas de Studio le pasan por \`className\` a un envoltorio \`Studio*\`. Están acá
// para que la hoja del vidrio (Tailwind v4) las incluya y el orden entre ellas y las de la pieza sea
// el de Tailwind. Nadie importa este módulo.
export const CLASES_DE_PANTALLAS = [
${lineas.join("\n")}
] as const;
`;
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
  const rutaClases = path.join(RAIZ, CLASES_PANTALLAS);
  const clases = moduloClases();
  const leer = (ruta) => (fs.existsSync(ruta) ? fs.readFileSync(ruta, "utf8").replace(/\r\n/g, "\n") : "");
  // La lista de clases va primero: la hoja se compila leyéndola.
  if (!process.argv.includes("--check")) fs.writeFileSync(rutaClases, clases);
  const css = generar();
  if (process.argv.includes("--check")) {
    const actual = leer(salida);
    if (leer(rutaClases) !== clases || actual !== css) {
      console.error(`${SALIDA} está viejo: corré \`npm run glass:css\` y guardá el resultado.`);
      process.exit(1);
    }
    console.log(`${SALIDA} al día.`);
  } else {
    fs.writeFileSync(salida, css);
    console.log(`${SALIDA}: ${(css.length / 1024).toFixed(1)} KB`);
  }
}
