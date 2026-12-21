// Helpers del store del alumno — partido de use-athlete-store.ts (GOZS-1128). API pública: "@/store/use-athlete-store".
import { esFechaEnSemanaActual } from "@/lib/athlete-dias";
import { normalizarRpeReal } from "@/lib/athlete/registro-series-mapper";
import type { SubirPendientesOpciones, VideoPendiente } from "@/lib/athlete/video-subida";
import { claveDia } from "@/lib/clases";
import { normalizeSerieTipo } from "@/lib/serie-tipo";
import { calculateEpley1RM } from "@/lib/strength-metrics";
import { supabase } from "@/lib/supabase/client";
import { getStorageUser } from "@/lib/user-storage";
import type { LiveSupabaseDataset, SesionEnCursoRemota, SesionFechaResumen } from "@/services/alumnos-service";
import type { MotivoCambioDia, RegistroSerie } from "@/types/database.types";
import { programarFlushColaSiOnline, useOfflineQueueStore } from "../use-offline-queue";
import { PERMANENT_NOMBRE_RPC_CODES } from "./helpers-sync";
import { DEFAULT_ATHLETE_ID } from "./sesion-default";
import type { AthleteStoreState, LiveWorkoutExercise, LiveWorkoutSession, LiveWorkoutSet } from "./types";

export type PerfilConNombrePreferido = LiveSupabaseDataset["alumnos"][number] & {
  nombre_preferido?: string | null;
  onboarding_completado?: boolean;
};

export function actualizarPrimerAlumnoEnPlan(
  plan: LiveSupabaseDataset | null,
  patch: Partial<PerfilConNombrePreferido>,
): LiveSupabaseDataset | null {
  if (!plan || plan.alumnos.length === 0) return plan;
  const [primero, ...resto] = plan.alumnos;
  if (!primero) return plan;
  const actualizado: PerfilConNombrePreferido = { ...primero, ...patch };
  return { ...plan, alumnos: [actualizado, ...resto] };
}

export async function enviarOnboardingCompletadoRpc(
  set: (fn: (state: AthleteStoreState) => Partial<AthleteStoreState>) => void,
): Promise<{ ok: boolean; permanentError?: string }> {
  try {
    const { error } = await supabase.rpc("completar_onboarding_alumno");
    if (error) {
      if (error.code && PERMANENT_NOMBRE_RPC_CODES.has(error.code)) {
        set(() => ({ onboardingCompletadoPendiente: false }));
        return { ok: false, permanentError: error.message };
      }
      console.warn("Aviso guardando onboarding_completado en Supabase (queda pendiente):", error.message);
      return { ok: false };
    }

    set((state) => ({
      onboardingCompletado: true,
      onboardingCompletadoPendiente: false,
      planAlumno: actualizarPrimerAlumnoEnPlan(state.planAlumno, { onboarding_completado: true }),
    }));
    return { ok: true };
  } catch (err: unknown) {
    console.warn(
      "Excepción guardando onboarding_completado (queda pendiente offline):",
      err instanceof Error ? err.message : err,
    );
    return { ok: false };
  }
}

export async function enviarNombrePreferidoRpc(
  valor: string | null,
  set: (fn: (state: AthleteStoreState) => Partial<AthleteStoreState>) => void,
): Promise<{ ok: boolean; permanentError?: string }> {
  try {
    const client = supabase as unknown as {
      rpc: (
        fn: string,
        args: { p_nombre: string | null },
      ) => Promise<{ data: string | null; error: { message: string; code?: string } | null }>;
    };
    const { data, error } = await client.rpc("actualizar_nombre_preferido", { p_nombre: valor });
    if (error) {
      if (error.code && PERMANENT_NOMBRE_RPC_CODES.has(error.code)) {
        set((state) =>
          state.nombrePreferidoPendiente === valor
            ? { nombrePreferidoPendiente: undefined }
            : {},
        );
        return { ok: false, permanentError: error.message };
      }
      console.warn("Aviso guardando nombre_preferido en Supabase (queda pendiente):", error.message);
      return { ok: false };
    }

    const confirmado = data ?? null;
    set((state) => {
      if (state.nombrePreferidoPendiente !== valor) {
        return {};
      }
      return {
        nombrePreferido: confirmado,
        nombrePreferidoPendiente: undefined,
        planAlumno: actualizarPrimerAlumnoEnPlan(state.planAlumno, { nombre_preferido: confirmado }),
      };
    });
    return { ok: true };
  } catch (err: unknown) {
    console.warn(
      "Excepción guardando nombre_preferido (queda pendiente offline):",
      err instanceof Error ? err.message : err,
    );
    return { ok: false };
  }
}

export function cambioDiaDeSesion(
  session: Pick<LiveWorkoutSession, "dia_id" | "dia_sugerido_id" | "motivo_cambio_dia">,
): { diaSugeridoId?: string; motivoCambioDia?: MotivoCambioDia | null } {
  if (!session.dia_sugerido_id || session.dia_sugerido_id === session.dia_id) return {};
  return {
    diaSugeridoId: session.dia_sugerido_id,
    motivoCambioDia: session.motivo_cambio_dia ?? null,
  };
}

export function reencolarSerieCompletadaConVideo(
  ses: LiveWorkoutSession,
  ej: LiveWorkoutExercise,
  s: LiveWorkoutSet,
  videoUrl: string | null,
  fallbackAlumnoId?: string,
): void {
  useOfflineQueueStore.getState().enqueueEvent({
    id: `set-video-${ej.id}-${s.numero_serie}-${Date.now()}`,
    action: "WORKOUT_SET_COMPLETED",
    payload: {
      sessionId: ses.id,
      alumnoId: esAlumnoRealId(ses.studentId) ?? esAlumnoRealId(fallbackAlumnoId) ?? undefined,
      diaId: ses.dia_id,
      ...cambioDiaDeSesion(ses),
      ejercicioId: ej.ejercicio_id ?? ej.id,
      exerciseId: ej.id,
      exerciseName: ej.nombre,
      setNumber: s.numero_serie,
      pesoKg: s.peso_kg,
      reps: s.reps_hechas,
      rpe: normalizarRpeReal(s.rpe_real),
      setType: normalizeSerieTipo(s.set_type ?? ej.tipo_serie),
      painReported: s.pain_reported || false,
      painNotes: s.pain_notes || null,
      videoUrl,
      estimated1RM: s.estimated1RM ?? calculateEpley1RM(s.peso_kg, s.reps_hechas),
      completedAt: s.completedAt ?? new Date().toISOString(),
      atipica: Boolean(s.atipica),
    },
  });
  programarFlushColaSiOnline();
}

export const SIN_ALUMNO_ID_MSG =
  "No pudimos identificar tu perfil de alumno para guardar los datos. Volvé a iniciar sesión.";

export function esAlumnoRealId(id?: string | null): string | null {
  if (typeof id !== "string") return null;
  const trimmed = id.trim();
  return trimmed.length > 0 && trimmed !== DEFAULT_ATHLETE_ID ? trimmed : null;
}

export function resolverAlumnoIdParaEscritura(
  state: Pick<AthleteStoreState, "planAlumno" | "currentSession">,
  session?: Pick<LiveWorkoutSession, "studentId"> | null,
): string | null {
  return (
    esAlumnoRealId(session?.studentId) ??
    esAlumnoRealId(state.planAlumno?.alumnos[0]?.id) ??
    esAlumnoRealId(state.currentSession.studentId) ??
    esAlumnoRealId(getStorageUser()) ??
    null
  );
}

export function aplicarSeriesRemotasASesion(
  base: LiveWorkoutSession,
  remota: SesionEnCursoRemota,
): { session: LiveWorkoutSession; sessionStartedAt: number } {
  const porEjercicio = new Map<string, RegistroSerie[]>();
  let earliestMs = Infinity;

  for (const s of remota.series) {
    if (s.completada === false) continue;
    const lista = porEjercicio.get(s.ejercicio_id) ?? [];
    lista.push(s);
    porEjercicio.set(s.ejercicio_id, lista);
    const ts = Date.parse(s.created_at || s.updated_at || "");
    if (Number.isFinite(ts) && ts > 0 && ts < earliestMs) earliestMs = ts;
  }

  const ejercicios = base.ejercicios.map((ej) => {
    const key = ej.ejercicio_id ?? ej.id;
    const remotasEj = porEjercicio.get(key);
    if (!remotasEj || remotasEj.length === 0) return ej;

    const porNumero = new Map<number, RegistroSerie>();
    for (const r of remotasEj) porNumero.set(r.numero_serie, r);
    const usados = new Set<number>();

    const actualizadas: LiveWorkoutSet[] = ej.series.map((s) => {
      const r = porNumero.get(s.numero_serie);
      if (!r) return s;
      usados.add(s.numero_serie);
      return {
        ...s,
        peso_kg: r.peso_kg,
        reps_hechas: r.reps_hechas,
        rpe_real: normalizarRpeReal(r.rpe_real),
        completada: true,
        estimated1RM: calculateEpley1RM(r.peso_kg, r.reps_hechas),
        completedAt: r.updated_at || r.created_at || remota.fecha,
        set_type: normalizeSerieTipo(r.set_type ?? s.set_type ?? ej.tipo_serie),
        pain_reported: Boolean(r.pain_reported),
        ...(r.pain_notes ? { pain_notes: r.pain_notes } : {}),
        video_url: r.video_url ?? null,
      };
    });

    for (const r of remotasEj) {
      if (usados.has(r.numero_serie)) continue;
      actualizadas.push({
        numero_serie: r.numero_serie,
        peso_kg: r.peso_kg,
        reps_hechas: r.reps_hechas,
        rpe_real: normalizarRpeReal(r.rpe_real),
        completada: true,
        estimated1RM: calculateEpley1RM(r.peso_kg, r.reps_hechas),
        completedAt: r.updated_at || r.created_at || remota.fecha,
        set_type: normalizeSerieTipo(r.set_type ?? ej.tipo_serie),
        pain_reported: Boolean(r.pain_reported),
        ...(r.pain_notes ? { pain_notes: r.pain_notes } : {}),
        video_url: r.video_url ?? null,
      });
    }

    actualizadas.sort((a, b) => a.numero_serie - b.numero_serie);
    return { ...ej, series: actualizadas };
  });

  const fechaMs = Date.parse(remota.fecha);
  const fechaClave = Number.isFinite(fechaMs) ? claveDia(new Date(fechaMs)) : base.fecha;
  const sessionStartedAt = Number.isFinite(earliestMs)
    ? earliestMs
    : Number.isFinite(fechaMs)
      ? fechaMs
      : Date.now();

  return {
    session: {
      ...base,
      id: remota.id,
      fecha: fechaClave,
      dia_id: remota.dia_id ?? base.dia_id,
      dia_sugerido_id: remota.dia_sugerido_id ?? base.dia_sugerido_id ?? null,
      motivo_cambio_dia: remota.motivo_cambio_dia ?? base.motivo_cambio_dia ?? null,
      ejercicios,
    },
    sessionStartedAt,
  };
}

export function construirOpcionesSubidaVideo(
  setState: (fn: (prev: AthleteStoreState) => Partial<AthleteStoreState>) => void,
  getState: () => AthleteStoreState,
): SubirPendientesOpciones {
  return {
    estaOnline: () =>
      useOfflineQueueStore.getState().isOnline &&
      (typeof navigator === "undefined" ||
        typeof navigator.onLine !== "boolean" ||
        navigator.onLine),
    onEstadoSerie: (item, estado, videoUrl) => {
      if (getState().currentSession.id !== item.sesionId) return;
      setState((prev) => ({
        currentSession: {
          ...prev.currentSession,
          ejercicios: prev.currentSession.ejercicios.map((ej) => {
            const coincide =
              ej.id === (item.ejercicioEnRutinaId ?? item.ejercicioId) ||
              (ej.ejercicio_id ?? ej.id) === item.ejercicioId;
            if (!coincide) return ej;
            return {
              ...ej,
              series: ej.series.map((s) =>
                s.numero_serie === item.numeroSerie
                  ? {
                      ...s,
                      videoEstado: estado,
                      ...(videoUrl !== undefined ? { video_url: videoUrl } : {}),
                    }
                  : s,
              ),
            };
          }),
        },
      }));
    },
    onSubidaExitosa: (item: VideoPendiente, videoUrl: string) => {
      const actual = getState().currentSession;
      if (actual.id === item.sesionId) {
        const ejActual = actual.ejercicios.find(
          (ej) =>
            ej.id === (item.ejercicioEnRutinaId ?? item.ejercicioId) ||
            (ej.ejercicio_id ?? ej.id) === item.ejercicioId,
        );
        const serieActual = ejActual?.series.find((s) => s.numero_serie === item.numeroSerie);
        if (ejActual && serieActual && serieActual.completada) {
          reencolarSerieCompletadaConVideo(actual, ejActual, serieActual, videoUrl, item.alumnoId);
          return;
        }
      }
      if (item.setSnapshot) {
        useOfflineQueueStore.getState().enqueueEvent({
          id: `set-video-${item.ejercicioEnRutinaId ?? item.ejercicioId}-${item.numeroSerie}-${Date.now()}`,
          action: "WORKOUT_SET_COMPLETED",
          payload: {
            sessionId: item.sesionId,
            alumnoId: item.alumnoId,
            diaId: item.setSnapshot.diaId,
            ejercicioId: item.ejercicioId,
            exerciseId: item.setSnapshot.exerciseId ?? item.ejercicioEnRutinaId ?? item.ejercicioId,
            exerciseName: item.setSnapshot.exerciseName,
            setNumber: item.numeroSerie,
            pesoKg: item.setSnapshot.pesoKg,
            reps: item.setSnapshot.reps,
            rpe: item.setSnapshot.rpe,
            setType: item.setSnapshot.setType,
            painReported: item.setSnapshot.painReported,
            painNotes: item.setSnapshot.painNotes,
            videoUrl,
            estimated1RM: item.setSnapshot.estimated1RM,
            completedAt: item.setSnapshot.completedAt ?? new Date().toISOString(),
            atipica: Boolean(item.setSnapshot.atipica),
          },
        });
      }
    },
  };
}

export function fusionarSesionesSemanaDesdeServidor(
  locales: AthleteStoreState["sesionesCompletadas"],
  remotas: SesionFechaResumen[],
): AthleteStoreState["sesionesCompletadas"] {
  const resultado = [...locales];
  const idsPresentes = new Set(locales.map((s) => s.id));
  const diasSemanaPresentes = new Set(
    locales.filter((s) => esFechaEnSemanaActual(s.fecha)).map((s) => s.dia_id),
  );
  for (const r of remotas) {
    if (!r.dia_id || !esFechaEnSemanaActual(r.fecha)) continue;
    if (idsPresentes.has(r.id) || diasSemanaPresentes.has(r.dia_id)) continue;
    idsPresentes.add(r.id);
    diasSemanaPresentes.add(r.dia_id);
    resultado.push({
      id: r.id,
      dia_id: r.dia_id,
      fecha: r.fecha,
    });
  }
  return resultado;
}

// GOZS-878 / GOZS-1391: al retomar una sesión en curso (p. ej. desde caché offline) se conserva
// el progreso (series, pesos, reps, RPE, notas) y se refrescan los metadatos del catálogo vigente
// (usa_barra, nombre, url_video, url_video_2, codigo, musculos_principales).
export function sincronizarUsaBarra(
  enCurso: LiveWorkoutExercise[],
  frescos: LiveWorkoutExercise[],
): LiveWorkoutExercise[] {
  return enCurso.map((ej) => {
    const fresco =
      frescos.find((f) => f.id === ej.id) ??
      frescos.find((f) => f.ejercicio_id === ej.ejercicio_id);
    if (!fresco) return ej;
    return {
      ...ej,
      usa_barra: fresco.usa_barra,
      sin_kilos: fresco.sin_kilos,
      nombre: fresco.nombre || ej.nombre,
      codigo: fresco.codigo !== undefined ? fresco.codigo : ej.codigo,
      url_video: fresco.url_video !== undefined ? fresco.url_video : ej.url_video,
      url_video_2: fresco.url_video_2 !== undefined ? fresco.url_video_2 : ej.url_video_2,
      musculos_principales:
        fresco.musculos_principales && fresco.musculos_principales.length > 0
          ? fresco.musculos_principales
          : ej.musculos_principales,
    };
  });
}

/**
 * GOZS-1579: el RPE marcado por el coach (`force_rpe_required`) es obligatorio en las dos vistas.
 * Los ejercicios por tiempo no tienen celda "RPE reg", así que nunca bloquean.
 */
export function faltaRpeObligatorio(
  ej: Pick<LiveWorkoutExercise, "force_rpe_required" | "tipo_medicion">,
  serie: Pick<LiveWorkoutSet, "rpe_real">,
): boolean {
  if (!ej.force_rpe_required || ej.tipo_medicion === "TIEMPO") return false;
  const rpe = serie.rpe_real;
  return typeof rpe !== "number" || !Number.isFinite(rpe) || rpe < 6 || rpe > 10;
}

export function mensajeRpeObligatorio(nombre: string): string {
  return `Tu coach exige el RPE en "${nombre}". Tocá «RPE reg» y cargalo (6 a 10) para registrar.`;
}
