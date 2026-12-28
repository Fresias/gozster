import fs from "node:fs";
import path from "node:path";

const COACH = path.resolve(__dirname, "../../components/coach");

/** Fuente de la Agenda: la pantalla y todas las piezas de `agenda/` (las nuevas entran solas). */
export const fuenteAgenda = (): string =>
  [
    path.join(COACH, "class-agenda.tsx"),
    ...fs
      .readdirSync(path.join(COACH, "agenda"))
      .filter((f) => /\.tsx?$/.test(f))
      .sort()
      .map((f) => path.join(COACH, "agenda", f)),
  ]
    .map((archivo) => fs.readFileSync(archivo, "utf-8"))
    .join("\n");
