import * as React from "react";
import { fetchArbolRutinas } from "@/services/alumnos-service";
import { useCoachStudioStore, type ArbolDePlanEstado, type CoachStudioState } from "@/store/use-coach-studio";
import type { DiaRutina, EjercicioEnRutina } from "@/types/database.types";

// OPT-15 (GOZS-1667): árbol de rutinas por plan, con caché por `updated_at`. Vive fuera del store para no
// sumar al JS inicial de /studio (presupuesto ADR-007 T03): baja al abrir un plan o al guardar una rutina.

/** Tope de árboles por plan en memoria; al pasarlo se descarta el abierto hace más tiempo. */
export const MAX_ARBOLES_PLAN = 50;

/**
 * true si el árbol del plan está en el store y corresponde a la versión de la lista. Sin base en vivo (demo)
 * el árbol completo ya está en memoria. Sin plan (rutina nueva) no hay nada que esperar.
 */
export function arbolDePlanListo(
  state: Pick<CoachStudioState, "isLiveDatabase" | "planes" | "arbolesPlan">,
  planId: string | null | undefined,
): boolean {
  if (!planId || !state.isLiveDatabase) return true;
  const registro = state.arbolesPlan[planId];
  if (!registro || registro.estado !== "listo") return false;
  const plan = state.planes.find((p) => p.id === planId);
  return registro.version === (plan?.updated_at ?? null);
}

type ArbolRutinas = { dias: DiaRutina[]; ejerciciosEnRutina: EjercicioEnRutina[] };

/**
 * Registra como listos los árboles de `versiones` (plan → `updated_at`) sobre `base`, que ya los tiene en
 * `dias`/`ejerciciosEnRutina`, y saca de memoria los planes que quedan afuera por `MAX_ARBOLES_PLAN`.
 */
export function registrarArbolesListos(
  base: ArbolRutinas & Pick<CoachStudioState, "arbolesPlan">,
  versiones: Record<string, string | null>,
): ArbolRutinas & Pick<CoachStudioState, "arbolesPlan"> {
  const arbolesPlan: Record<string, ArbolDePlanEstado> = {};
  for (const [id, reg] of Object.entries(base.arbolesPlan)) if (!(id in versiones)) arbolesPlan[id] = reg;
  for (const [id, version] of Object.entries(versiones)) arbolesPlan[id] = { version, estado: "listo" };
  const listos = Object.keys(arbolesPlan).filter((id) => arbolesPlan[id]?.estado === "listo");
  const descartados = new Set(listos.slice(0, Math.max(0, listos.length - MAX_ARBOLES_PLAN)));
  for (const id of descartados) delete arbolesPlan[id];
  const diasFuera = new Set(base.dias.filter((d) => descartados.has(d.plan_id)).map((d) => d.id));
  return {
    dias: base.dias.filter((d) => !diasFuera.has(d.id)),
    ejerciciosEnRutina: base.ejerciciosEnRutina.filter((e) => !diasFuera.has(e.dia_id)),
    arbolesPlan,
  };
}

const enCurso = new Map<string, Promise<void>>();

/** Pide el árbol de un plan si no está cargado con la versión de la lista (`asegurarArbolDePlan`). */
export async function cargarArbolDePlan(planId: string): Promise<void> {
  const { getState: get, setState: set } = useCoachStudioStore;
  if (!get().isLiveDatabase || typeof planId !== "string" || planId.length === 0) return;
  // La versión sale de la lista: si las rutinas quedaron pendientes tras un sync, se piden primero.
  if (get().planesPendientes) await get().asegurarPlanesRutinas();
  if (arbolDePlanListo(get(), planId)) return;
  const usuario = get().currentUserId;
  const clave = `${usuario}:${planId}`;
  const existente = enCurso.get(clave);
  if (existente) return existente;

  const version = get().planes.find((p) => p.id === planId)?.updated_at ?? null;
  const marcar = (estado: ArbolDePlanEstado["estado"]) =>
    set((prev) => ({ arbolesPlan: { ...prev.arbolesPlan, [planId]: { version, estado } } }));
  const promesa = (async () => {
    marcar("cargando");
    const arbol = await fetchArbolRutinas([planId]);
    // R-01: si cambió la cuenta mientras tanto, el store ya se reinició y este árbol no es de ella.
    if (get().currentUserId !== usuario) return;
    if (!arbol) {
      marcar("error");
      return;
    }
    set((prev) => {
      const diasViejos = new Set(prev.dias.filter((d) => d.plan_id === planId).map((d) => d.id));
      return registrarArbolesListos(
        {
          dias: [...prev.dias.filter((d) => !diasViejos.has(d.id)), ...arbol.dias].sort((a, b) => a.orden - b.orden),
          ejerciciosEnRutina: [
            ...prev.ejerciciosEnRutina.filter((e) => !diasViejos.has(e.dia_id)),
            ...arbol.ejerciciosEnRutina,
          ].sort((a, b) => a.orden - b.orden),
          arbolesPlan: prev.arbolesPlan,
        },
        { [planId]: version },
      );
    });
  })().finally(() => {
    enCurso.delete(clave);
  });
  enCurso.set(clave, promesa);
  return promesa;
}

/**
 * Pide el árbol de un plan al montarse y avisa cuándo está. `listo` es true sin base en vivo o sin plan;
 * `error` se muestra con «Reintentar» (`reintentar`).
 */
export function useArbolDePlan(planId: string | null | undefined): {
  listo: boolean;
  error: boolean;
  reintentar: () => void;
} {
  const listo = useCoachStudioStore((s) => arbolDePlanListo(s, planId));
  const estado = useCoachStudioStore((s) => (planId ? s.arbolesPlan[planId]?.estado : undefined));
  const version = useCoachStudioStore((s) =>
    planId ? (s.planes.find((p) => p.id === planId)?.updated_at ?? null) : null,
  );
  const error = !listo && estado === "error";
  React.useEffect(() => {
    if (!planId || listo || error) return;
    void cargarArbolDePlan(planId);
  }, [planId, listo, error, version]);
  const reintentar = React.useCallback(() => {
    if (planId) void cargarArbolDePlan(planId);
  }, [planId]);
  return { listo, error, reintentar };
}
