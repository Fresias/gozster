import { formatRangoSegundos, leerRangoSegundos } from "@/lib/rango-segundos";
import type { Ejercicio, DiaRutina, EjercicioEnRutina } from "@/types/database.types";
import { DEFAULT_BUILDER_DAYS, type BuilderDay, type SaveMode } from "./constructor-tipos";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Solo los IDs persistidos (UUID) viajan a la RPC: los sintéticos locales ("builder-day-…", "be-…") se insertan como nuevos
const idPersistido = (id: string) => (UUID_RE.test(id) ? { id } : {});

const GENERIC_SAVE_ERROR = "No pudimos guardar la rutina. Intentá de nuevo.";
const OFFLINE_SAVE_ERROR = "Sin conexión: tus cambios siguen acá y se guardan cuando vuelva la red";

// Error de red (no de negocio): sin conexión o fetch caído
export function esErrorDeRed(err: any) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(String(err?.message ?? err));
}

export function buildGuardarRutinaPayload(input: {
  planId?: string;
  version?: string;
  comoNueva: boolean;
  /** Copia independiente en "Mis plantillas" (alumno_id NULL) sin tocar el plan origen. */
  comoPlantilla?: boolean;
  nombre: string;
  comentarios: string;
  alumnoId?: string;
  estado?: "BORRADOR" | "ACTIVO";
  tags?: string[];
  days: BuilderDay[];
}) {
  const comoPlantilla = Boolean(input.comoPlantilla);
  // Edición in-place: conservar dias_rutina.id / ejercicios_en_rutina.id para no romper el historial
  const enSitio = Boolean(input.planId) && !input.comoNueva && !comoPlantilla;
  return {
    ...(input.planId ? { plan_id: input.planId } : {}),
    ...(input.planId && input.version ? { version: input.version } : {}),
    ...(input.comoNueva && !comoPlantilla ? { como_nueva: true } : {}),
    ...(comoPlantilla ? { como_plantilla: true } : {}),
    nombre: input.nombre,
    comentarios: input.comentarios,
    ...(input.tags ? { tags: input.tags } : {}),
    ...(input.alumnoId && !comoPlantilla ? { alumno_id: input.alumnoId } : {}),
    ...(input.estado ? { estado: input.estado } : {}),
    dias: input.days.map((d) => ({
      ...(enSitio ? idPersistido(d.id) : {}),
      nombre: d.nombre,
      ...(d.repetible === undefined ? {} : { repetible: d.repetible }),
      ejercicios: d.ejercicios.map((e, idx, arr) => {
        const esSuperserie = e.grupo_superserie !== null;
        const esUltimoDeSuperserie =
          esSuperserie &&
          !arr
            .slice(idx + 1)
            .some((other) => other.grupo_superserie !== null && other.grupo_superserie === e.grupo_superserie);
        const esIntermedioSuperserie = esSuperserie && !esUltimoDeSuperserie;
        const sinDescanso = esIntermedioSuperserie || e.tipo_serie === "DROPSET";
        const descanso_segundos = sinDescanso ? 0 : e.descanso_segundos;
        const descanso_max_segundos = sinDescanso ? null : (e.descanso_max_segundos ?? null);
        // TIEMPO: "30/45" viaja normalizado en repeticiones y el mínimo en tiempo_objetivo_segundos (temporizador)
        const tiempo = e.tipo_medicion === "TIEMPO" ? leerRangoSegundos(e.repeticiones) : null;
        const tiempoMin = tiempo !== null && Number.isInteger(tiempo.min) ? tiempo.min! : null;

        return {
          ...(enSitio ? idPersistido(e.id) : {}),
          ejercicio_id: e.ejercicio_id,
          nombre: e.nombre,
          series: e.series,
          repeticiones: tiempoMin !== null ? formatRangoSegundos(tiempoMin, tiempo!.max) : e.repeticiones,
          descanso_segundos,
          descanso_max_segundos,
          rpe_objetivo: e.rpe_objetivo,
          notas: e.notas || null,
          es_superserie: e.es_superserie,
          grupo_superserie: e.grupo_superserie,
          tempo: e.tempo,
          tempo_activo: e.tempo_activo,
          tipo_serie: e.tipo_serie,
          force_rpe_required: e.force_rpe_required,
          tipo_medicion: e.tipo_medicion ?? "REPS",
          tiempo_objetivo_segundos: tiempoMin ?? e.tiempo_objetivo_segundos ?? null,
          es_unilateral: Boolean(e.es_unilateral),
        };
      }),
    })),
  };
}

// GZ010/GZ011 (conflicto de versión) = error de negocio con mensaje ya humano; cualquier otro se oculta tras el genérico
export function clasificarErrorGuardado(err: any, modo: SaveMode) {
  const esNegocio = err?.code === "GZ010" || err?.code === "GZ011";
  const sinRed = !esNegocio && esErrorDeRed(err);
  const mensaje = esNegocio ? String(err.message) : sinRed ? OFFLINE_SAVE_ERROR : GENERIC_SAVE_ERROR;
  return {
    mensaje,
    needsNewVersion: esNegocio && modo === "guardar" && /sesiones registradas/i.test(mensaje),
    detalle: [err?.code, err?.message, err?.details].filter(Boolean).join(" | ") || String(err),
  };
}

// Resumen para errores_app: nunca el payload completo
export function resumenPayload(p: ReturnType<typeof buildGuardarRutinaPayload>) {
  return {
    nombre: p.nombre,
    dias: p.dias.length,
    ejercicios: p.dias.reduce((n, d) => n + d.ejercicios.length, 0),
  };
}

/** Nombre provisorio de un ejercicio mientras no llegó el catálogo. */
export const NOMBRE_SIN_CATALOGO = "Ejercicio";

export function mapPlanToBuilderDays(
  planId: string,
  dias: DiaRutina[],
  ejerciciosEnRutina: EjercicioEnRutina[],
  catalogo: Ejercicio[],
): BuilderDay[] {
  const planDias = dias
    .filter((d) => d.plan_id === planId)
    .sort((a, b) => a.orden - b.orden);

  if (planDias.length === 0) return DEFAULT_BUILDER_DAYS;

  return planDias.map((d) => {
    const dEjercicios = ejerciciosEnRutina
      .filter((er) => er.dia_id === d.id)
      .sort((a, b) => a.orden - b.orden)
      .map((er) => {
        const ej = catalogo.find((e) => e.id === er.ejercicio_id);
        const grupoNum =
          typeof er.grupo_superserie === "number"
            ? er.grupo_superserie
            : typeof er.grupo_superserie === "string"
            ? parseInt((er.grupo_superserie as string).replace(/\D/g, ""), 10) || null
            : null;
        return {
          id: er.id,
          ejercicio_id: er.ejercicio_id ?? "",
          nombre: (er as any).nombre_ejercicio_custom || ej?.nombre || NOMBRE_SIN_CATALOGO,
          series: er.series,
          repeticiones: er.repeticiones,
          descanso_segundos: er.descanso_segundos,
          descanso_max_segundos: er.descanso_max_segundos ?? null,
          rpe_objetivo: er.rpe_objetivo ?? null,
          tempo: er.tempo ?? "2-0-1-0",
          tempo_activo: Boolean((er as any).tempo_activo),
          force_rpe_required: Boolean((er as any).force_rpe_required),
          notas: er.notas ?? "",
          es_superserie: Boolean(er.es_superserie),
          grupo_superserie: grupoNum,
          tipo_serie: er.tipo_serie ?? "NORMAL",
          url_video: ej?.url_video ?? null,
          tipo_medicion: (er as any).tipo_medicion ?? "REPS",
          tiempo_objetivo_segundos:
            typeof (er as any).tiempo_objetivo_segundos === "number"
              ? (er as any).tiempo_objetivo_segundos
              : null,
          es_unilateral: Boolean((er as any).es_unilateral),
        };
      });

    return {
      id: d.id,
      nombre: d.nombre,
      orden: d.orden,
      ...(d.repetible === undefined ? {} : { repetible: d.repetible }),
      ejercicios: dEjercicios,
    };
  });
}
