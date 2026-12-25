// Aparte de `critical-alerts-store`: es lo único de ese módulo que Inicio usa al arrancar.
import { create } from "zustand";
import type { AlertaEstado } from "@/components/coach/critical-alerts-data";

interface DemoAlertEstadosState {
  estados: Record<string, AlertaEstado>;
  setEstado: (alertId: string, estado: AlertaEstado) => void;
}

/** Estado de las alertas demo, compartido entre la bandeja y la ficha del alumno. */
export const useDemoAlertEstados = create<DemoAlertEstadosState>((set) => ({
  estados: {},
  setEstado: (alertId, estado) => set((s) => ({ estados: { ...s.estados, [alertId]: estado } })),
}));
