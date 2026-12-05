import fs from "node:fs";
import path from "node:path";

const ATHLETE = path.resolve(__dirname, "../../components/athlete");

// Orden del código original (GOZS-1128): helpers → hook → bloques JSX en el orden en que se renderizan.
const ORDEN = [
  "ejercicio-activo.tsx",
  "ejercicio-activo/helpers.ts",
  "ejercicio-activo/use-ejercicio-activo.ts",
  "ejercicio-activo/cabecera-entreno.tsx",
  "ejercicio-activo/cabecera-ejercicio.tsx",
  "ejercicio-activo/seccion-aproximacion.tsx",
  "ejercicio-activo/ciclo-superserie.tsx",
  "ejercicio-activo/lista-superserie.tsx",
  "ejercicio-activo/tarjeta-serie.tsx",
  "ejercicio-activo/controles-carga-serie.tsx",
  "ejercicio-activo/vista-tecnica.tsx",
  "ejercicio-activo/series-registradas.tsx",
  "ejercicio-activo/hoja-ejercicio.tsx",
];

/**
 * Fuente completa de Ejercicio activo: `ejercicio-activo.tsx` y sus partes en `ejercicio-activo/`, en el
 * orden del archivo único previo, para specs que inspeccionan el código como texto. Si aparece una parte
 * nueva fuera de ORDEN se agrega al final para que ningún spec deje de verla.
 */
export function leerFuenteEjercicioActivo(): string {
  const dir = path.join(ATHLETE, "ejercicio-activo");
  const extra = fs
    .readdirSync(dir)
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => `ejercicio-activo/${f}`)
    .filter((f) => !ORDEN.includes(f))
    .sort();
  return [...ORDEN, ...extra].map((rel) => fs.readFileSync(path.join(ATHLETE, rel), "utf8")).join("\n");
}
