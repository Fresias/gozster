import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { partesCssAthleteV7 } from "./helpers/athlete-v7-css";

// GOZS-1128: athlete-v7.css es solo un punto de entrada con @import ordenados.
describe("athlete-v7.css partido por pantalla", () => {
  const entrada = fs.readFileSync(
    path.resolve(__dirname, "../app/(athlete)/athlete/athlete-v7.css"),
    "utf8",
  );

  it("la entrada solo contiene comentario de cabecera e @import de ./v7/", () => {
    const sinComentarios = entrada.replace(/\/\*[\s\S]*?\*\//g, "").trim();
    for (const linea of sinComentarios.split("\n")) {
      expect(linea).toMatch(/^@import "\.\/v7\/[^"]+\.css";$/);
    }
  });

  it("cada parte existe y tiene como máximo 600 líneas", () => {
    const partes = partesCssAthleteV7();
    expect(partes.length).toBeGreaterThan(1);
    for (const p of partes) {
      const lineas = fs.readFileSync(p, "utf8").split("\n").length - 1;
      expect(lineas, path.basename(p)).toBeLessThanOrEqual(600);
    }
  });
});
