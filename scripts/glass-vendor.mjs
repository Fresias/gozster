// Trae la librería Liquid Glass (MIT, github.com/bilalgursen/liquid-glass) a src/components/liquid-glass/.
//
//   node scripts/glass-vendor.mjs <ruta-a-un-checkout-de-liquid-glass>
//
// Copia cada archivo tal cual y le antepone UNA línea (`// @ts-nocheck`): la librería se escribe sin
// `noUncheckedIndexedAccess` y este repo lo exige. Fuera de `PARCHES`, nada más cambia: ORIGEN.json guarda el commit y el
// SHA-256 de cada archivo de origen, y src/__tests__/studio-glass-base.spec.ts falla si alguien los edita.
//
// La copia es PODADA: solo entran los archivos de `EN_USO` (las piezas que envuelve
// src/components/coach/glass/vidrio y lo que ellas importan). El resto de la librería queda nombrado en
// `podados` de ORIGEN.json. Para sumar una pieza: agregala acá con lo que importe y volvé a correr.
// No borra nada: si un archivo sale de `EN_USO`, se quita a mano y se vuelve a correr.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DESTINO = "src/components/liquid-glass";
export const CABECERA = "// @ts-nocheck — copia sin cambios de bilalgursen/liquid-glass; no editar (ver ORIGEN.json)\n";

/** Los archivos de la librería que Studio usa. La prueba comprueba que estén todos y que no sobre ninguno. */
export const EN_USO = [
  "dom-snapshot.ts",
  "engine.ts",
  "glass-accordion.tsx",
  "glass-button-group.tsx",
  "glass-button.tsx",
  "glass-card.tsx",
  "glass-dropdown-menu.tsx",
  "glass-gather.ts",
  "glass-input.tsx",
  "glass-layer.tsx",
  "glass-lens.tsx",
  "glass-menu.tsx",
  "glass-popup.tsx",
  "glass-search.tsx",
  "glass-select.tsx",
  "glass-tabs.tsx",
  "glass-toast.tsx",
];

/**
 * Lo único que Studio cambia de la librería, y por qué. Cada cambio reemplaza un texto que aparece una sola vez.
 * Se aplica al traerla; la prueba lo deshace y exige que lo que queda sea el archivo de origen, byte por byte.
 */
export const PARCHES = [
  {
    archivo: "glass-search.tsx",
    motivo: "El alto del buscador era fijo (48 px): en el encabezado va junto a controles de 36 px con mouse.",
    cambios: [
      [
        "// The field is 48 px tall and so are its droplets. The engine draws four droplets at most.\nconst HEIGHT = 48\n",
        "// The engine draws four droplets at most.\n",
      ],
      [
        "  /** Sizes the field: its width is yours (`w-96`, `w-full max-w-xl`). */\n  className?: string\n}",
        "  /** Sizes the field: its width is yours (`w-96`, `w-full max-w-xl`). */\n  className?: string\n  /** Studio: the field's height and its droplets', in px (default 48). */\n  height?: number\n}",
      ],
      ["  tempo,\n  className = '',\n}: GlassSearchProps) {", "  tempo,\n  className = '',\n  height: HEIGHT = 48,\n}: GlassSearchProps) {"],
    ],
  },
];

function reemplazar(texto, de, a, rel) {
  if (texto.split(de).length !== 2) throw new Error(`Parche de ${rel}: el texto tiene que aparecer una sola vez:\n${de}`);
  return texto.replace(de, () => a);
}

/** Aplica los parches de Studio al texto de origen de `rel`. */
export function aplicarParches(rel, texto) {
  return PARCHES.filter((p) => p.archivo === rel).flatMap((p) => p.cambios).reduce((t, [de, a]) => reemplazar(t, de, a, rel), texto);
}

/** Deshace los parches de Studio: devuelve el texto de origen de `rel`. */
export function quitarParches(rel, texto) {
  return PARCHES.filter((p) => p.archivo === rel).flatMap((p) => p.cambios).reduceRight((t, [de, a]) => reemplazar(t, a, de, rel), texto);
}

const sha256 = (b) => createHash("sha256").update(b).digest("hex");

function archivosDe(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) archivosDe(p, base, out);
    else if (/\.tsx?$/.test(e.name)) out.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return out.sort();
}

function traer(checkout) {
  const origen = path.join(checkout, "src/components/liquid-glass");
  if (!fs.existsSync(origen)) throw new Error(`No existe ${origen}`);
  const commit = execFileSync("git", ["-C", checkout, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const destino = path.join(raiz, DESTINO);
  const enOrigen = archivosDe(origen);
  const faltan = EN_USO.filter((rel) => !enOrigen.includes(rel));
  if (faltan.length > 0) throw new Error(`El checkout no trae: ${faltan.join(", ")}`);
  const archivos = {};
  for (const rel of EN_USO) {
    const bytes = fs.readFileSync(path.join(origen, rel));
    archivos[rel] = sha256(bytes);
    const salida = path.join(destino, rel);
    fs.mkdirSync(path.dirname(salida), { recursive: true });
    fs.writeFileSync(salida, CABECERA + aplicarParches(rel, bytes.toString("utf8")));
  }
  fs.copyFileSync(path.join(checkout, "LICENSE"), path.join(destino, "LICENSE"));
  const pkg = JSON.parse(fs.readFileSync(path.join(checkout, "package.json"), "utf8"));
  const manifiesto = {
    repo: "https://github.com/bilalgursen/liquid-glass",
    commit,
    licencia: "MIT",
    uiSdk: pkg.dependencies?.["@ui-sdk/react"] ?? null,
    archivos,
    podados: enOrigen.filter((rel) => !EN_USO.includes(rel)),
  };
  fs.writeFileSync(path.join(destino, "ORIGEN.json"), JSON.stringify(manifiesto, null, 2) + "\n");
  console.log(`liquid-glass@${commit.slice(0, 7)}: ${Object.keys(archivos).length} archivos en ${DESTINO} (${manifiesto.podados.length} podados)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const checkout = process.argv[2];
  if (!checkout) {
    console.error("Uso: node scripts/glass-vendor.mjs <ruta-a-un-checkout-de-liquid-glass>");
    process.exit(2);
  }
  traer(path.resolve(checkout));
}
