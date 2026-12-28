import fs from "node:fs";
import path from "node:path";

const DIR = path.resolve(__dirname, "../../components/coach");

/** Pantallas de Studio partidas por responsabilidad: el archivo principal y la carpeta con sus partes. */
const PARTES = {
  "coach-studio-view.tsx": "inicio",
  "ejercicios-library-tab.tsx": "biblioteca-ejercicios",
  "invite-student-modal.tsx": "alta-alumno",
  "ranking-funcional.tsx": "ranking",
  "rutinas-library.tsx": "biblioteca-rutinas",
  "studio-shell.tsx": "armazon",
} as const;

export type PantallaPartida = keyof typeof PARTES;

export const esPantallaPartida = (archivo: string): archivo is PantallaPartida => archivo in PARTES;

/** Rutas absolutas de la pantalla y de todas sus partes (las nuevas entran solas). */
export const rutasPantalla = (archivo: PantallaPartida): string[] => [
  path.join(DIR, archivo),
  ...fs
    .readdirSync(path.join(DIR, PARTES[archivo]))
    .filter((f) => /\.tsx?$/.test(f))
    .sort()
    .map((f) => path.join(DIR, PARTES[archivo], f)),
];

/** Fuente completa de la pantalla, para specs que inspeccionan el código como texto. */
export const fuentePantalla = (archivo: PantallaPartida): string =>
  rutasPantalla(archivo)
    .map((ruta) => fs.readFileSync(ruta, "utf-8"))
    .join("\n");
