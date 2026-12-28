import type {
  ActividadAlumno,
  AlumnoActividad,
  Contratacion,
  Perfil,
  PlanEntrenamiento,
  PlanMembresia,
} from "@/types/database.types";

export type FiltroActividad = ActividadAlumno | "TODAS";
export type CodigoLabelActividad = "B" | "F" | "P";

export interface LabelActividadItem {
  codigo: CodigoLabelActividad;
  titulo: string;
}

export const ETIQUETAS_ACTIVIDAD: Record<ActividadAlumno, string> = {
  FUNCIONAL: "Funcional",
  BOXEO: "Boxeo",
  RUTINAS: "Rutina online",
};

export const ETIQUETAS_FILTRO_ACTIVIDAD: Record<FiltroActividad, string> = {
  TODAS: "Todas",
  FUNCIONAL: "Funcional",
  BOXEO: "Boxeo",
  RUTINAS: "Rutina online",
};

/**
 * Deriva la lista de actividades a las que pertenece un alumno.
 * Un alumno puede tener múltiples actividades (ej. Funcional y Boxeo por pase libre,
 * o registros separados en la tabla alumno_actividades).
 */
export function obtenerActividadesAlumno(params: {
  alumnoId: string;
  alumnoActividades?: AlumnoActividad[] | null;
  contrataciones?: Contratacion[] | null;
  planes?: PlanEntrenamiento[] | null;
  alumno?: Perfil | null;
}): ActividadAlumno[] {
  const { alumnoId, alumnoActividades, contrataciones, planes } = params;

  // 1. Si existen registros explícitos en alumno_actividades
  if (alumnoActividades && alumnoActividades.length > 0) {
    const directas = alumnoActividades
      .filter((aa) => aa.alumno_id === alumnoId)
      .map((aa) => aa.actividad);
    if (directas.length > 0) {
      return Array.from(new Set(directas));
    }
  }

  // 2. Derivación por contrataciones
  const actividades = new Set<ActividadAlumno>();

  if (contrataciones && contrataciones.length > 0) {
    const aluContrataciones = contrataciones.filter((c) => c.alumno_id === alumnoId);
    for (const c of aluContrataciones) {
      if (c.actividad === "FUNCIONAL") {
        actividades.add("FUNCIONAL");
      } else if (c.actividad === "BOXEO") {
        actividades.add("BOXEO");
      }

      // Pase libre (Funcional + Boxeo sin límite)
      const planId = (c.plan_membresia_id ?? "").toLowerCase();
      if (
        planId.includes("libre") ||
        planId === "demo-plan-pase-libre" ||
        (c.plan_membresia_id && !c.actividad && c.tipo_servicio === "PRESENCIAL")
      ) {
        actividades.add("FUNCIONAL");
        actividades.add("BOXEO");
      }

      if (c.tipo_servicio === "ASESORIA_ONLINE") {
        actividades.add("RUTINAS");
      }
    }
  }

  // 3. Derivación por planes de entrenamiento (rutinas activas)
  if (planes && planes.length > 0) {
    const tieneRutina = planes.some(
      (p) => p.alumno_id === alumnoId && p.estado === "ACTIVO",
    );
    if (tieneRutina) {
      actividades.add("RUTINAS");
    }
  }

  // Sin identificador de actividad, contratación ni rutina activa = inactivo (devuelve [])
  return Array.from(actividades);
}

/**
 * Determina si un alumno califica bajo un filtro de actividad dado.
 */
export function alumnoTieneActividad(params: {
  alumnoId: string;
  actividad: FiltroActividad;
  alumnoActividades?: AlumnoActividad[] | null;
  contrataciones?: Contratacion[] | null;
  planes?: PlanEntrenamiento[] | null;
  alumno?: Perfil | null;
}): boolean {
  if (params.actividad === "TODAS") return true;
  const actividades = obtenerActividadesAlumno(params);
  return actividades.includes(params.actividad);
}

/**
 * Deriva los labels monocromáticos neutros (B = Boxeo, F = Funcional, P = Plan/Rutina)
 * a partir de las actividades reales, contrataciones activas y planes de entrenamiento.
 */
export function derivarLabelsActividadAlumno(params: {
  alumnoId: string;
  alumnoActividades?: AlumnoActividad[] | null;
  contrataciones?: Contratacion[] | null;
  planes?: PlanEntrenamiento[] | null;
  planesMembresia?: Array<Pick<PlanMembresia, "id" | "nombre" | "cantidad_actividades"> & { actividad_tipo?: string }> | null;
}): LabelActividadItem[] {
  const { alumnoId, alumnoActividades, contrataciones, planes, planesMembresia } = params;
  let tieneBoxeo = false;
  let tieneFuncional = false;
  let tienePlan = false;

  if (alumnoActividades && alumnoActividades.length > 0) {
    for (const aa of alumnoActividades) {
      if (aa.alumno_id !== alumnoId) continue;
      if (aa.actividad === "BOXEO") tieneBoxeo = true;
      if (aa.actividad === "FUNCIONAL") tieneFuncional = true;
      if (aa.actividad === "RUTINAS") tienePlan = true;
    }
  }

  if (contrataciones && contrataciones.length > 0) {
    for (const c of contrataciones) {
      if (c.alumno_id !== alumnoId || c.estado === "VENCIDA") continue;
      if (c.actividad === "BOXEO") tieneBoxeo = true;
      if (c.actividad === "FUNCIONAL") tieneFuncional = true;
      if (c.actividad === "RUTINAS" || c.tipo_servicio === "ASESORIA_ONLINE") tienePlan = true;

      const planMem = c.plan_membresia_id
        ? planesMembresia?.find((pm) => pm.id === c.plan_membresia_id)
        : undefined;
      if (planMem) {
        const planNombre = planMem.nombre.toLowerCase();
        const actTipo = planMem.actividad_tipo;

        if (
          actTipo === "FUNCIONAL_BOXEO" ||
          planMem.cantidad_actividades === 2 ||
          planNombre.includes("libre")
        ) {
          tieneFuncional = true;
          tieneBoxeo = true;
        } else if (actTipo === "BOXEO" || planNombre.includes("boxeo")) {
          tieneBoxeo = true;
        } else if (actTipo === "FUNCIONAL" || planNombre.includes("funcional")) {
          tieneFuncional = true;
        } else if (actTipo === "RUTINAS" || planNombre.includes("rutina")) {
          tienePlan = true;
        }
      }
    }
  }

  if (planes && planes.length > 0) {
    if (planes.some((p) => p.alumno_id === alumnoId && p.estado === "ACTIVO")) {
      tienePlan = true;
    }
  }

  const labels: LabelActividadItem[] = [];
  if (tieneBoxeo) labels.push({ codigo: "B", titulo: "Boxeo" });
  if (tieneFuncional) labels.push({ codigo: "F", titulo: "Funcional" });
  if (tienePlan) labels.push({ codigo: "P", titulo: ETIQUETAS_ACTIVIDAD.RUTINAS });
  return labels;
}

/** GOZS-1494: sin días fijos, la frecuencia semanal es un cupo mensual fijo (2x = 8, 4x = 16). */
export function cupoMensualPorFrecuencia(vecesPorSemana: number): number {
  return vecesPorSemana * 4;
}

/**
 * Texto de la frecuencia de una actividad del alumno. Rutinas online es precio fijo mensual (sin días);
 * sin días fijos suma el cupo mensual. `semana` es el sufijo de la frecuencia (`x/semana`, `x/sem`…).
 */
export function detalleFrecuenciaActividad(
  a: { actividad: ActividadAlumno; veces_por_semana: number | null; pase_libre: boolean; sin_dias_fijos?: boolean },
  semana = "x por semana",
): string {
  if (a.actividad === "RUTINAS") return "Precio fijo mensual";
  if (a.pase_libre || a.veces_por_semana === null) return "Pase libre";
  const base = `${a.veces_por_semana}${semana}`;
  return a.sin_dias_fijos
    ? `${base} · ${cupoMensualPorFrecuencia(a.veces_por_semana)} clases por mes, sin días fijos`
    : base;
}

const CODIGO_DE: Record<ActividadAlumno, CodigoLabelActividad> = { BOXEO: "B", FUNCIONAL: "F", RUTINAS: "P" };

/** Actividades que conoce la vista del servidor y que los labels todavía no muestran. */
export function modalidadesSinLabel(labels: LabelActividadItem[], actividades: readonly ActividadAlumno[]): string[] {
  const vistos = new Set(labels.map((l) => l.codigo));
  return actividades.filter((a) => !vistos.has(CODIGO_DE[a])).map((a) => ETIQUETAS_ACTIVIDAD[a]);
}
