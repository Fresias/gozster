import fs from "node:fs";
import path from "node:path";

const DIR = path.resolve(__dirname, "../../components/coach");

/** Fuente de Inicio: la pantalla y su directorio, que vive en `directorio/` (compartido con Alumnos). */
export const fuenteInicio = (): string =>
  ["coach-studio-view.tsx", "directorio/columnas-alumnos.tsx", "directorio/tabla-alumnos.tsx"]
    .map((archivo) => fs.readFileSync(path.join(DIR, archivo), "utf-8"))
    .join("\n");
