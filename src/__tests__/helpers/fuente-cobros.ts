import fs from "node:fs";
import path from "node:path";

const DIR = path.resolve(__dirname, "../../components/coach");

/** Fuente de Cobros: el panel y todas sus partes de `cobros/` (las nuevas entran solas). */
export const fuenteCobros = (): string =>
  ["cobros-panel.tsx", ...fs.readdirSync(path.join(DIR, "cobros")).sort().map((archivo) => `cobros/${archivo}`)]
    .map((archivo) => fs.readFileSync(path.join(DIR, archivo), "utf-8"))
    .join("\n");
