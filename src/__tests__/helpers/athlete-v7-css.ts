import fs from "node:fs";
import path from "node:path";

const ENTRADA = path.resolve(__dirname, "../../app/(athlete)/athlete/athlete-v7.css");

/** Rutas de las partes de athlete-v7.css en el orden de cascada de sus `@import` (GOZS-1128). */
export function partesCssAthleteV7(): string[] {
  const entrada = fs.readFileSync(ENTRADA, "utf8");
  return [...entrada.matchAll(/^@import "(\.\/v7\/[^"]+\.css)";$/gm)].map((m) =>
    path.resolve(path.dirname(ENTRADA), m[1]!),
  );
}

/** CSS completo de Athlete v7: concatenación de las partes, idéntica al archivo único previo. */
export function leerCssAthleteV7(): string {
  return partesCssAthleteV7()
    .map((p) => fs.readFileSync(p, "utf8"))
    .join("");
}
