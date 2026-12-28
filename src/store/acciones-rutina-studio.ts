// Acciones del store de Studio que hoy no llama ninguna pantalla (solo sus pruebas). Aparte de
// `use-coach-studio` para que no viajen en el JS inicial de /studio.
import { useCoachStudioStore, errorDeMutacion, restaurarItem, sinConexion } from "@/store/use-coach-studio";
import type { ResultadoMutacionAlumno } from "@/store/use-coach-studio";
import { esUuid } from "@/lib/athlete/uuid";
import { actualizarSnapshotStudioLocal } from "@/lib/studio-snapshot-cache";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import { fetchPlanesYArbolAfectado } from "@/services/alumnos-service";
import { fetchHistorialCargasAlumno } from "@/services/historial-cargas-service";
import type { EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";

export async function editarSerieEnRutina(
  ejercicioEnRutinaId: string,
  cambios: Partial<
    Pick<
      EjercicioEnRutina,
      "series" | "repeticiones" | "rpe_objetivo" | "descanso_segundos" | "tempo" | "notas"
    >
  >,
): Promise<ResultadoMutacionAlumno> {
  if (sinConexion()) return { ok: false, error: "offline" };
  const prevEjercicios = useCoachStudioStore.getState().ejerciciosEnRutina;
  const existe = prevEjercicios.some((e) => e.id === ejercicioEnRutinaId);
  if (existe) {
    useCoachStudioStore.setState({
      ejerciciosEnRutina: prevEjercicios.map((e) =>
        e.id === ejercicioEnRutinaId ? { ...e, ...cambios } : e,
      ),
    });
  }

  const revertir = (res: ResultadoMutacionAlumno) => {
    useCoachStudioStore.setState({
      ejerciciosEnRutina: restaurarItem(
        useCoachStudioStore.getState().ejerciciosEnRutina,
        prevEjercicios.find((e) => e.id === ejercicioEnRutinaId),
        ejercicioEnRutinaId,
      ),
      toast: {
        id: `toast-${Date.now()}`,
        type: "warning",
        title: "No pudimos actualizar la serie",
        message:
          !res.ok && res.error === "permiso"
            ? "No tenés permiso para editar esta serie. Se revirtió el cambio."
            : "Revisá tu conexión. Se revirtió el cambio.",
      },
    });
    return res;
  };

  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (esUuid(ejercicioEnRutinaId) && typeof supabase?.from === "function") {
    try {
      const { data, error } = await supabase
        .from("ejercicios_en_rutina")
        .update(cambios)
        .eq("id", ejercicioEnRutinaId)
        .select("*");
      const fila = Array.isArray(data) ? data[0] : null;
      if (error || !fila) {
        return revertir(error ? errorDeMutacion(error) : { ok: false, error: "permiso" });
      }
      useCoachStudioStore.setState({
        ejerciciosEnRutina: useCoachStudioStore.getState().ejerciciosEnRutina.map((e) =>
          e.id === ejercicioEnRutinaId ? { ...e, ...(fila as EjercicioEnRutina) } : e,
        ),
      });
    } catch (err: unknown) {
      return revertir(errorDeMutacion(err));
    }
  }

  useCoachStudioStore.setState({
    toast: {
      id: `toast-${Date.now()}`,
      type: "success",
      title: "Serie actualizada",
      message: "Los cambios quedaron guardados en la rutina.",
    },
  });
  const userId = useCoachStudioStore.getState().currentUserId;
  if (userId) {
    void actualizarSnapshotStudioLocal(userId, (actual) => actual);
  }
  return { ok: true };
}

export async function editarPlanOptimista(
  planId: string,
  cambios: Partial<Pick<PlanEntrenamiento, "nombre" | "comentarios" | "estado">>,
): Promise<ResultadoMutacionAlumno> {
  if (sinConexion()) return { ok: false, error: "offline" };
  const prevPlanes = useCoachStudioStore.getState().planes;
  const target = prevPlanes.find((p) => p.id === planId);
  if (target) {
    useCoachStudioStore.setState({
      planes: prevPlanes.map((p) => (p.id === planId ? { ...p, ...cambios } : p)),
    });
  }

  const revertir = (res: ResultadoMutacionAlumno) => {
    useCoachStudioStore.setState({
      planes: restaurarItem(useCoachStudioStore.getState().planes, target, planId),
      toast: {
        id: `toast-${Date.now()}`,
        type: "warning",
        title: "No pudimos actualizar la rutina",
        message:
          !res.ok && res.error === "permiso"
            ? "No tenés permiso para editar esta rutina. Se revirtió el cambio."
            : "Revisá tu conexión. Se revirtió el cambio.",
      },
    });
    return res;
  };

  let filaFinal: PlanEntrenamiento | null = null;
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (esUuid(planId) && typeof supabase?.from === "function") {
    try {
      const { data, error } = await supabase
        .from("planes_entrenamiento")
        .update(cambios)
        .eq("id", planId)
        .select("*");
      const fila = Array.isArray(data) ? (data[0] as PlanEntrenamiento | undefined) : undefined;
      if (error || !fila) {
        return revertir(error ? errorDeMutacion(error) : { ok: false, error: "permiso" });
      }
      filaFinal = fila;
      useCoachStudioStore.setState({
        planes: useCoachStudioStore.getState().planes.map((p) => (p.id === planId ? { ...p, ...fila } : p)),
      });
    } catch (err: unknown) {
      return revertir(errorDeMutacion(err));
    }
  }

  const planActualizado = filaFinal ?? (target ? { ...target, ...cambios } : null);
  useCoachStudioStore.setState({
    toast: {
      id: `toast-${Date.now()}`,
      type: "success",
      title: "Rutina actualizada",
      message: "Los cambios ya se ven en Studio.",
    },
  });
  const userId = useCoachStudioStore.getState().currentUserId;
  if (userId && planActualizado?.alumno_id && planActualizado.estado === "ACTIVO") {
    void actualizarSnapshotStudioLocal(userId, (actual) => ({
      ...actual,
      directorio_p1: {
        ...actual.directorio_p1,
        filas: actual.directorio_p1.filas.map((f) => {
          const fila = f as Record<string, unknown>;
          return fila.id === planActualizado.alumno_id
            ? { ...fila, plan_activo: { id: planActualizado.id, nombre: planActualizado.nombre } }
            : f;
        }),
      },
    }));
  }
  return { ok: true };
}

export async function recargarRutinasAfectadas(planIdsAfectados: string[] = []): Promise<PlanEntrenamiento[] | null> {
  const res = await fetchPlanesYArbolAfectado({
    planIdsAfectados,
  });
  if (!res || res.planesError) {
    if (res?.planesError) useCoachStudioStore.setState({ planesError: res.planesError });
    return null;
  }
  const { registrarArbolesListos } = await import("@/lib/arbol-de-plan");

  useCoachStudioStore.setState((prev) => {
    const planesIdsVigentes = new Set(res.planes.map((p) => p.id));
    const afectadosSet = new Set(res.planIdsAfectados);
    let nextDias = prev.dias.filter(
      (d) => planesIdsVigentes.has(d.plan_id) && (!res.arbolAfectado || !afectadosSet.has(d.plan_id)),
    );
    if (res.arbolAfectado) {
      nextDias = [...nextDias, ...res.arbolAfectado.dias].sort((a, b) => a.orden - b.orden);
    }
    const diasVigentesIds = new Set(nextDias.map((d) => d.id));
    const diasAfectadosIds = new Set(
      res.arbolAfectado ? res.arbolAfectado.dias.map((d) => d.id) : [],
    );
    let nextEer = prev.ejerciciosEnRutina.filter(
      (e) =>
        diasVigentesIds.has(e.dia_id) &&
        (!res.arbolAfectado || !diasAfectadosIds.has(e.dia_id)),
    );
    if (res.arbolAfectado) {
      nextEer = [...nextEer, ...res.arbolAfectado.ejerciciosEnRutina].sort(
        (a, b) => a.orden - b.orden,
      );
    }
    // OPT-15: el árbol releído de los planes afectados queda como versión cargada.
    const versiones: Record<string, string | null> = {};
    if (res.arbolAfectado) {
      for (const id of res.planIdsAfectados) {
        const plan = res.planes.find((p) => p.id === id);
        if (plan) versiones[id] = plan.updated_at ?? null;
      }
    }
    return {
      planes: res.planes,
      ...registrarArbolesListos(
        { dias: nextDias, ejerciciosEnRutina: nextEer, arbolesPlan: prev.arbolesPlan },
        versiones,
      ),
      planesError: null,
    };
  });
  return res.planes;
}

export async function loadHistorialCargasAlumno(alumnoId: string): Promise<void> {
  if (!useCoachStudioStore.getState().isLiveDatabase || !esUuid(alumnoId)) return;
  const historial = await fetchHistorialCargasAlumno(alumnoId);
  if (!historial) return;
  useCoachStudioStore.setState((state) => ({ historialCargas: { ...state.historialCargas, [alumnoId]: historial } }));
}
