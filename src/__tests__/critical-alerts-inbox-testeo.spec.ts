import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_CRITICAL_ALERTS } from "@/__tests__/fixtures/coach-demo-dataset";
import { applyDemoEstados, useDemoAlertEstados } from "@/components/coach/critical-alerts-store";

const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, rel), "utf-8");

describe("GOZS-133: las alertas de dolor de «Para revisar hoy»", () => {
  const bandeja = read("../components/coach/para-revisar-hoy.tsx");
  const pain = read("../components/coach/student-pain-alerts.tsx");

  beforeEach(() => useDemoAlertEstados.setState({ estados: {} }));

  it("la bandeja lista solo las alertas de dolor PENDIENTES", () => {
    expect(bandeja).toContain('a.type === "DOLOR" && (demoEstados[a.id] || a.estado || "PENDIENTE") === "PENDIENTE"');
  });

  it("bandeja y ficha comparten el store: Atendido en la ficha saca la alerta de pendientes", () => {
    expect(bandeja).toContain("useDemoAlertEstados");
    expect(pain).toContain("setEstado(alertId, nuevoEstado)");
    const demo = DEMO_CRITICAL_ALERTS;
    const target = demo[0]!;
    useDemoAlertEstados.getState().setEstado(target.id, "ATENDIDO");
    const view = applyDemoEstados(demo, useDemoAlertEstados.getState().estados);
    const pendientes = view.filter((a) => (a.estado || "PENDIENTE") === "PENDIENTE");
    expect(pendientes.find((a) => a.id === target.id)).toBeUndefined();
    expect(pendientes.length).toBe(demo.length - 1);
  });
});
