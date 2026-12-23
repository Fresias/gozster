import fs from "node:fs";
import { fuenteInicio } from "@/__tests__/helpers/fuente-inicio";
import path from "node:path";
import { describe, expect, it } from "vitest";

const view = fuenteInicio();

describe("GOZS-129: densidad fija en 48 px", () => {
  it("no hay selector de densidad", () => {
    expect(view).not.toContain("Compacto (34px)");
    expect(view).not.toContain("tableDensity");
  });

  it("la fila usa siempre la altura fija del diseño (56 px, ≥ 48 px táctiles)", () => {
    expect(view).toContain('const rowPaddingClass = "h-14 py-2";');
  });
});
