import { fuentePantalla } from "@/__tests__/helpers/fuente-pantallas";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { getDemoCriticalAlerts } from "@/components/coach/critical-alerts-data";
import { applyDemoEstados, useDemoAlertEstados } from "@/components/coach/critical-alerts-store";

const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, rel), "utf-8");

describe("GOZS-134: ancho de página y alertas atendidas", () => {
  const shell = fuentePantalla("studio-shell.tsx");

  beforeEach(() => useDemoAlertEstados.setState({ estados: {} }));

  it("main ancho", () => {
    expect(shell).toContain("max-w-[1280px]");
    expect(shell).not.toContain("max-w-7xl");
  });

  it("atendidas todas las alertas, no queda ninguna pendiente", () => {
    const demo = getDemoCriticalAlerts();
    for (const a of demo) useDemoAlertEstados.getState().setEstado(a.id, "ATENDIDO");
    const pendientes = applyDemoEstados(demo, useDemoAlertEstados.getState().estados).filter(
      (a) => a.type === "DOLOR" && (a.estado || "PENDIENTE") === "PENDIENTE"
    );
    expect(pendientes.length).toBe(0);
  });
});
