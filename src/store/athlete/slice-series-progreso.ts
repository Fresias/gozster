// Slice del store del alumno — partido de use-athlete-store.ts (GOZS-1128). API pública: "@/store/use-athlete-store".
import { normalizarRpeReal } from "@/lib/athlete/registro-series-mapper";
import { esUuid } from "@/lib/athlete/uuid";
import { type SerieHistorica, ultimaVezDeEjercicio } from "@/lib/historial-ejercicio";
import { CODIGOS_NO_DESPLEGADA } from "@/lib/athlete/sync-alumno";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import { agregarMiProgreso, type MiProgresoData, type SesionHistorica } from "@/lib/mi-progreso";
import { agregarSerieAMarcas, marcasDeEjercicio } from "@/lib/record-ejercicio";
import { isDropset, isWarmup, normalizeSerieTipo } from "@/lib/serie-tipo";
import { calculateEpley1RM } from "@/lib/strength-metrics";
import { supabase } from "@/lib/supabase/client";
import { getStorageUser } from "@/lib/user-storage";
import type { RegistroSerie, RegistroSesion } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";
import { haySenal, programarFlushColaSiOnline, useOfflineQueueStore } from "../use-offline-queue";
import {
  cambioDiaDeSesion,
  esAlumnoRealId,
  faltaRpeObligatorio,
  mensajeRpeObligatorio,
  resolverAlumnoIdParaEscritura,
} from "./helpers-sesion";
import { MSG_ERROR_HISTORIAL, MSG_ERROR_PROGRESO, sesionesProtegidas } from "./helpers-sync";
import { DEFAULT_ATHLETE_ID } from "./sesion-default";
import type { AthleteGet, AthleteSet, AthleteStoreState } from "./types";

// Una sola corrida de cargarMiProgreso a la vez (+ 1 refresco secuencial si se pidió forceRefresh).
let activeMiProgresoPromise: Promise<void> | null = null;
let miProgresoPendienteRefetch = false;

// OPT-20 (GOZS-1643): clave (usuario, sesión, ejercicios) de la última descarga de «la última vez» que salió bien
// o está en curso. Solo en memoria: cubre los montajes repetidos de useLiveWorkout y las reconexiones.
let ultimaVezClave: string | null = null;

/** Olvida la clave de deduplicación de `cargarUltimaVez` (tests y cambios de usuario). */
export function reiniciarDedupUltimaVez(): void {
  ultimaVezClave = null;
}

/** Descarta el refresco pendiente de `cargarMiProgreso` (lo usa `resetSessionToDefaults`). */
export function cancelarRefetchMiProgreso(): void {
  miProgresoPendienteRefetch = false;
}

type RespuestaMiProgreso = { version: string; sinCambios?: boolean } & Partial<MiProgresoData>;

/** Servidor sin la migración de OPT-13 (mismo criterio que `CODIGOS_NO_DESPLEGADA` de sync_alumno). */
function esRpcNoDesplegada(error: { code?: string } | null): boolean {
  return typeof error?.code === "string" && CODIGOS_NO_DESPLEGADA.has(error.code);
}

/** Respaldo de OPT-13 por una versión: las lecturas de antes, agregadas en el teléfono. */
async function descargarMiProgresoLegacy(alumnoId: string): Promise<MiProgresoData> {
  const [
    { data: filasSeries, error: seriesErr },
    { data: filasSesiones, error: sesionesErr },
  ] = await Promise.all([
    supabase
      .from("registro_series")
      .select(
        "ejercicio_id, sesion_id, numero_serie, peso_kg, reps_hechas, rpe_real, completada, set_type, registro_sesiones!inner(fecha, alumno_id), ejercicios(nombre)",
      )
      .eq("completada", true)
      .gte("reps_hechas", 1)
      .or("set_type.is.null,set_type.neq.WARMUP")
      .eq("registro_sesiones.alumno_id", alumnoId)
      .order("registro_sesiones(fecha)", { ascending: false })
      .limit(1000),
    supabase
      .from("registro_sesiones")
      .select("id, fecha, effective_volume_kg")
      .eq("alumno_id", alumnoId)
      .order("fecha", { ascending: false })
      .limit(400),
  ]);
  if (seriesErr || sesionesErr) throw seriesErr ?? sesionesErr;

  const nombres: Record<string, string> = {};
  const series: SerieHistorica[] = (filasSeries ?? []).map((fila: any) => {
    const { registro_sesiones, ejercicios, ...s } = fila;
    const ejJoin = Array.isArray(ejercicios) ? ejercicios[0] : ejercicios;
    if (ejJoin?.nombre && typeof s.ejercicio_id === "string") {
      nombres[s.ejercicio_id] = ejJoin.nombre as string;
    }
    return {
      ...s,
      fecha: (registro_sesiones as unknown as { fecha: string }).fecha,
    };
  });
  const sesiones: SesionHistorica[] = (filasSesiones ?? []) as unknown as SesionHistorica[];

  // Nombres del catálogo solo si algún ejercicio no vino unido en el select (ADR-005).
  const idsFaltantes = [...new Set(series.map((s) => s.ejercicio_id))].filter((id) => !nombres[id]);
  if (idsFaltantes.length > 0) {
    const { data: cat, error: catErr } = await supabase
      .from("ejercicios")
      .select("id, nombre")
      .in("id", idsFaltantes);
    if (catErr) throw catErr;
    for (const e of cat ?? []) {
      nombres[e.id as string] = e.nombre as string;
    }
  }
  return agregarMiProgreso(series, sesiones, nombres);
}

type SerieHistorialRpc = Omit<RegistroSerie, "alumno_id" | "notas"> & { ejercicio_nombre: string | null };
type SesionHistorialRpc = Partial<RegistroSesion> & { id: string; fecha: string; records?: number; series?: SerieHistorialRpc[] };
type PaginaHistorialRpc = { sesiones?: SesionHistorialRpc[]; siguiente?: { fecha: string; id: string } | null };

/** Página de `historial_sesiones_alumno` a la forma que ya consume el historial (antes `ejercicios(id, nombre)`). */
function entradasDePagina(sesiones: SesionHistorialRpc[]): HistoricalLoadEntry[] {
  return sesiones.map(({ series, records, ...sesion }) => ({
    sesion: sesion as RegistroSesion,
    records: typeof records === "number" ? records : 0,
    series: [...(series ?? [])]
      .sort((a, b) => (a.numero_serie ?? 0) - (b.numero_serie ?? 0))
      .map(({ ejercicio_nombre, ...serie }) => ({
        ...(serie as RegistroSerie),
        ejercicioNombre: ejercicio_nombre || "Ejercicio",
      })),
  }));
}

/** Orden del historial: fecha DESC, id DESC (el mismo del cursor del servidor). */
function ordenHistorial(a: HistoricalLoadEntry, b: HistoricalLoadEntry): number {
  const d = new Date(b.sesion.fecha).getTime() - new Date(a.sesion.fecha).getTime();
  if (d !== 0) return d;
  return a.sesion.id < b.sesion.id ? 1 : a.sesion.id > b.sesion.id ? -1 : 0;
}

/**
 * Mezcla sesiones remotas con las que ya hay. Una sesión que todavía sube (cola o en vuelo) conserva
 * la versión local completa: la lectura remota puede traerla a medias.
 */
function mezclarHistorial(
  existentes: HistoricalLoadEntry[],
  remotas: HistoricalLoadEntry[],
  syncingSessionId: string | null,
): HistoricalLoadEntry[] {
  const protegidas = sesionesProtegidas(syncingSessionId);
  const idsLocalesProtegidos = new Set(
    existentes.filter((e) => protegidas.has(e.sesion.id)).map((e) => e.sesion.id),
  );
  const remotasVigentes = remotas.filter((r) => !idsLocalesProtegidos.has(r.sesion.id));
  const idsRemotos = new Set(remotasVigentes.map((r) => r.sesion.id));
  const localesSinRemoto = existentes.filter((e) => !idsRemotos.has(e.sesion.id));
  return [...localesSinRemoto, ...remotasVigentes].sort(ordenHistorial);
}

/** Alumno del historial: el de la sesión o el plan, el del almacenamiento o el autenticado. */
async function resolverAlumnoHistorial(get: AthleteGet): Promise<string | null> {
  const state = get();
  let studentId = resolverAlumnoIdParaEscritura(state, state.currentSession);
  if (!studentId || !esUuid(studentId)) {
    const storageUid = esAlumnoRealId(getStorageUser());
    if (storageUid && esUuid(storageUid)) {
      studentId = storageUid;
    }
  }
  if (!studentId || !esUuid(studentId)) {
    try {
      const { userId } = await obtenerIdentidadAlumno(supabase);
      const uid = esAlumnoRealId(userId);
      if (uid && esUuid(uid)) {
        studentId = uid;
      }
    } catch {
      // Sin sesión auth disponible: no consultamos con id dummy.
    }
  }
  return studentId && esUuid(studentId) ? studentId : null;
}

/** Versión del bloque `sesiones` de sync_alumno guardada para este alumno (null si no se conoce). */
function versionSesionesConocida(state: AthleteStoreState, alumnoId: string): string | null {
  const v = state.versionesSync;
  return v && v.usuario === alumnoId ? v.sesiones : null;
}

/** Respaldo de OPT-13 por una versión: la lectura anidada de antes (100 sesiones). */
async function descargarHistorialLegacy(studentId: string): Promise<HistoricalLoadEntry[]> {
  const { data: sesionesData, error: sesErr } = await supabase
    .from("registro_sesiones")
    .select("*, registro_series(*, ejercicios(id, nombre))")
    .eq("alumno_id", studentId)
    .order("fecha", { ascending: false })
    .limit(100);
  if (sesErr) throw sesErr;
  return (sesionesData ?? []).map((ses: any) => {
    const { registro_series: anidadas, ...sesionLimpia } = ses;
    return {
      sesion: sesionLimpia as RegistroSesion,
      series: [...((anidadas as any[]) ?? [])]
        .sort((a, b) => (a.numero_serie ?? 0) - (b.numero_serie ?? 0))
        .map((item: any) => {
          const ejJoin = Array.isArray(item.ejercicios) ? item.ejercicios[0] : item.ejercicios;
          const { ejercicios: _ej, ...serie } = item;
          return { ...serie, sesion_id: item.sesion_id ?? ses.id, ejercicioNombre: ejJoin?.nombre || "Ejercicio" };
        }),
    };
  });
}

export const crearSliceSeriesProgreso = (set: AthleteSet, get: AthleteGet) =>
  ({
    completeSet: (exerciseId, setNumber, atipica) => {
      const state = get();
      const targetExercise = state.currentSession.ejercicios.find(
        (e) => e.id === exerciseId,
      );
      const targetSet = targetExercise?.series.find(
        (s) => s.numero_serie === setNumber,
      );

      if (!targetExercise || !targetSet) return;

      // GOZS-1579: el RPE que exige el coach bloquea el registro en las dos vistas (sin excepción por nivelVistaAlumno).
      if (faltaRpeObligatorio(targetExercise, targetSet)) {
        set({ rpeValidationError: mensajeRpeObligatorio(targetExercise.nombre), rpeValidationExId: targetExercise.id });
        return;
      }
      set({ rpeValidationError: null, rpeValidationExId: null });

      const completedAt = new Date().toISOString();
      const estimated1RM = calculateEpley1RM(
        targetSet.peso_kg,
        targetSet.reps_hechas,
      );

      // 1. Marcar serie como completada
      set((prevState) => ({
        sessionStartedAt: prevState.sessionStartedAt ?? Date.now(),
        currentSession: {
          ...prevState.currentSession,
          ejercicios: prevState.currentSession.ejercicios.map((ej) => {
            if (ej.id !== exerciseId) return ej;
            return {
              ...ej,
              series: ej.series.map((s) => {
                if (s.numero_serie === setNumber) {
                  return {
                    ...s,
                    completada: true,
                    atipica: Boolean(atipica),
                    estimated1RM,
                    completedAt,
                  };
                }
                if (s.numero_serie === setNumber + 1 && !s.completada) {
                  if (isWarmup(s.set_type) && s.peso_kg > 0) {
                    return s;
                  }
                  return {
                    ...s,
                    peso_kg: targetSet.peso_kg,
                    reps_hechas: targetSet.reps_hechas,
                    estimated1RM,
                  };
                }
                return s;
              }),
            };
          }),
        },
      }));

      // 2. Acumular evento en cola offline de Zustand
      useOfflineQueueStore.getState().enqueueEvent({
        id: `set-${exerciseId}-${setNumber}-${Date.now()}`,
        action: "WORKOUT_SET_COMPLETED",
        payload: {
          sessionId: state.currentSession.id,
          alumnoId: resolverAlumnoIdParaEscritura(state, state.currentSession) ?? undefined,
          diaId: state.currentSession.dia_id,
          ...cambioDiaDeSesion(state.currentSession),
          ejercicioId: targetExercise.ejercicio_id ?? exerciseId,
          exerciseId,
          exerciseName: targetExercise.nombre,
          setNumber,
          pesoKg: targetSet.peso_kg,
          reps: targetSet.reps_hechas,
          rpe: normalizarRpeReal(targetSet.rpe_real),
          setType:
            targetSet.set_type === "W"
              ? "W"
              : normalizeSerieTipo(targetSet.set_type ?? targetExercise.tipo_serie),
          painReported: targetSet.pain_reported || false,
          painNotes: targetSet.pain_notes || null,
          videoUrl: targetSet.video_url || null,
          estimated1RM,
          completedAt,
          atipica: Boolean(atipica),
        },
      });

      // 3. Iniciar temporizador de descanso según el tipo de ejercicio y flujo de circuito
      const hasRemainingIncompleteSets = get().currentSession.ejercicios.some((ej) =>
        ej.series.some((s) => !s.completada)
      );

      if (hasRemainingIncompleteSets) {
        programarFlushColaSiOnline();
      }
      if (hasRemainingIncompleteSets && state.mostrarTimerDescanso !== false) {
        const isDropsetExercise =
          isDropset(targetExercise.tipo_serie) ||
          Boolean((targetExercise as any).es_dropset) ||
          isDropset(targetSet.set_type);

        if (isDropsetExercise) {
          // Dropset Quirúrgico: El atleta ejecuta todas las bajadas seguidas.
          // Al sentarse a registrar, al registrar la primera serie se activa de inmediato el temporizador de descanso
          // para que descanse mientras termina de anotar las series restantes del dropset.
          // Las series posteriores mantienen el temporizador en curso sin reiniciarlo.
          if (!state.restTimer.isActive) {
            const restDuration = targetExercise.descanso_segundos > 0 ? targetExercise.descanso_segundos : 90;
            get().startRestTimer(restDuration, targetExercise.nombre, setNumber);
          }
        } else if (targetExercise.es_superserie) {
          // Superserie / Circuito Round-Robin:
          // La navegación avanza en ronda: Ejercicio 1 (Serie 1) -> Ejercicio 2 (Serie 1) -> descanso.
          // El descanso se dispara únicamente al registrar el último ejercicio del circuito de esa ronda.
          const grupo = targetExercise.grupo_superserie ?? 1;
          const groupExercises = get().currentSession.ejercicios.filter(
            (e) => e.es_superserie && (e.grupo_superserie ?? 1) === grupo
          );
          // Verificar si en esta ronda (setNumber) todavía quedan ejercicios con esa serie pendiente
          const hasRemainingInRound = groupExercises.some((e) =>
            e.series.some((s) => s.numero_serie === setNumber && !s.completada)
          );

          if (!hasRemainingInRound) {
            // Todos los ejercicios de la ronda completaron la serie setNumber: se activa descanso del circuito
            const restDuration = targetExercise.descanso_segundos > 0 ? targetExercise.descanso_segundos : 90;
            get().startRestTimer(restDuration, targetExercise.nombre, setNumber);
          } else {
            // Si aún quedan ejercicios de la misma ronda en el circuito: cero descanso intermedio
            get().stopTimer();
          }
        } else {
          // Ejercicio individual estándar
          const restDuration = targetExercise.descanso_segundos > 0 ? targetExercise.descanso_segundos : 90;
          get().startRestTimer(restDuration, targetExercise.nombre, setNumber);
        }
      } else if (!hasRemainingIncompleteSets) {
        get().stopTimer();
        // Auto-finalización y sincronización automática al completar la última serie de la sesión
        const currentStore = get();
        if (currentStore.diaActivoId) {
          currentStore.marcarDiaCompletado(currentStore.diaActivoId, {
            omitirRecargaProgreso: haySenal(),
          });
        }
        void get().syncSessionToSupabase();
      }
    },

    editCompletedSet: (
      exerciseId: string,
      setNumber: number,
      pesoKg: number,
      reps: number,
      atipica?: boolean,
    ) => {
      const state = get();
      const targetExercise = state.currentSession.ejercicios.find(
        (e) => e.id === exerciseId,
      );
      const targetSet = targetExercise?.series.find(
        (s) => s.numero_serie === setNumber,
      );

      if (!targetExercise || !targetSet) return;

      const estimated1RM = calculateEpley1RM(pesoKg, reps);
      const updatedAt = new Date().toISOString();

      set((prevState) => ({
        currentSession: {
          ...prevState.currentSession,
          ejercicios: prevState.currentSession.ejercicios.map((ej) => {
            if (ej.id !== exerciseId) return ej;
            return {
              ...ej,
              series: ej.series.map((s) => {
                if (s.numero_serie !== setNumber) return s;
                return {
                  ...s,
                  peso_kg: pesoKg,
                  reps_hechas: reps,
                  estimated1RM,
                  ...(atipica !== undefined ? { atipica } : {}),
                };
              }),
            };
          }),
        },
      }));

      useOfflineQueueStore.getState().enqueueEvent({
        id: `set-edit-${exerciseId}-${setNumber}-${Date.now()}`,
        action: "WORKOUT_SET_UPDATED",
        payload: {
          sessionId: state.currentSession.id,
          alumnoId: resolverAlumnoIdParaEscritura(state, state.currentSession) ?? undefined,
          diaId: state.currentSession.dia_id,
          ejercicioId: targetExercise.ejercicio_id ?? exerciseId,
          exerciseId,
          exerciseName: targetExercise.nombre,
          setNumber,
          pesoKg,
          reps,
          estimated1RM,
          updatedAt,
          ...(atipica !== undefined ? { atipica } : {}),
        },
      });
      programarFlushColaSiOnline();
    },

    // Descarga "la última vez" y marcas históricas de los ejercicios del día al abrir la sesión.
    // Incluye sesiones previas del mismo día excluyendo solo la sesión actual (evita PRs fantasma
    // al entrenar más de una vez en el mismo día). Sin red no consulta: queda lo persistido.
    cargarUltimaVez: async () => {
      const session = get().currentSession;
      const ids = [...new Set(session.ejercicios.map((e) => e.ejercicio_id ?? e.id))].filter((id) => esUuid(id));
      if (ids.length === 0 || !useOfflineQueueStore.getState().isOnline) return;

      const resolvedAlumnoId = resolverAlumnoIdParaEscritura(get(), session);
      const alumnoId = resolvedAlumnoId && esUuid(resolvedAlumnoId) ? resolvedAlumnoId : null;
      // La clave incluye al usuario de la sesión de auth guardada y al alumno pedido: si cambia la persona en el
      // mismo dispositivo con la misma sesión por defecto, se vuelve a pedir y no se muestra la marca de otro.
      const clave = JSON.stringify([getStorageUser(), alumnoId, session.id, [...ids].sort()]);
      if (clave === ultimaVezClave) return;
      ultimaVezClave = clave;
      set({ cargandoUltimaVez: true });
      try {
        // GOZS-1255: 1 sola lectura para todo el día (las 50 series más recientes de cada ejercicio).
        const { data, error } = await supabase.rpc("series_recientes_por_ejercicio", {
          p_ejercicio_ids: ids,
          ...(alumnoId ? { p_alumno_id: alumnoId } : {}),
          p_limite: 50,
        });
        if (error || !data) throw error ?? new Error("series_recientes_por_ejercicio sin datos");
        const series = (data as SerieHistorica[]).filter((s) => s.sesion_id !== session.id);
        const nuevas = Object.fromEntries(ids.map((id) => [id, ultimaVezDeEjercicio(series, id)]));
        const nuevasMarcas = Object.fromEntries(ids.map((id) => [id, marcasDeEjercicio(series, id)]));
        set((s) => ({
          ultimaVez: { ...s.ultimaVez, ...nuevas },
          marcas: { ...s.marcas, ...nuevasMarcas },
        }));
      } catch (e) {
        // Si falló, la próxima llamada vuelve a pedir.
        if (ultimaVezClave === clave) ultimaVezClave = null;
        console.warn("No se pudo descargar «la última vez»:", e);
      } finally {
        set({ cargandoUltimaVez: false });
      }
    },

    // §0.3 y §4.3: descarga el historial del alumno y lo agrega con las funciones puras
    // (mismo patrón que cargarUltimaVez). Sin red no consulta: queda lo persistido.
    cargarMiProgreso: (opts) => {
      const cargarMiProgresoUnaVez = async () => {
        if (!useOfflineQueueStore.getState().isOnline) return;

        let alumnoId: string | null = null;

        // 1. Reutilizar identidad ya resuelta (storage o identidad publicada por el shell, sin GET /auth/v1/user duplicado)
        const storageUid = getStorageUser();
        if (storageUid && esUuid(storageUid)) {
          alumnoId = storageUid;
        }
        if (!alumnoId) {
          try {
            const { userId } = await obtenerIdentidadAlumno(supabase);
            if (userId && esUuid(userId)) {
              alumnoId = userId;
            }
          } catch (err) {
            console.warn("Aviso al obtener usuario autenticado para MiProgreso:", err);
          }
        }

        // 2. Si no hay auth, resolver desde el perfil de plan persistido
        if (!alumnoId) {
          const planStudentId = get().planAlumno?.alumnos?.[0]?.id;
          if (planStudentId && esUuid(planStudentId)) {
            alumnoId = planStudentId;
          }
        }

        // 3. Si no, resolver desde la sesión actual o cerrada si tiene studentId válido
        if (!alumnoId) {
          const session = get().currentSession;
          if (session?.studentId && esUuid(session.studentId)) {
            alumnoId = session.studentId;
          }
        }

        // 4. Fallback al atleta por defecto para entornos demo y testing
        if (!alumnoId && DEFAULT_ATHLETE_ID && esUuid(DEFAULT_ATHLETE_ID)) {
          alumnoId = DEFAULT_ATHLETE_ID;
        }

        if (!alumnoId) return;

        set({ cargandoMiProgreso: true });
        try {
          // OPT-13: una sola lectura agregada en el servidor. Con la versión guardada, si nada cambió
          // responde {version, sinCambios} y se conserva lo persistido.
          const previo = get();
          const version = previo.miProgreso ? previo.miProgresoVersion : null;
          const { data, error } = await supabase.rpc(
            "mi_progreso_alumno",
            version ? { p_version: version } : {},
          );
          if (error && esRpcNoDesplegada(error)) {
            // Respaldo por una versión: servidor sin la migración de OPT-13.
            set({
              miProgreso: await descargarMiProgresoLegacy(alumnoId),
              miProgresoVersion: null,
              miProgresoFecha: new Date().toISOString(),
              miProgresoError: null,
              miProgresoDesactualizado: false,
            });
            return;
          }
          // PostgREST no lanza ante HTTP 500/RLS: sin este chequeo pisaríamos la caché con vacío.
          if (error) throw error;
          const respuesta = data as RespuestaMiProgreso | null;
          if (!respuesta || typeof respuesta.version !== "string") {
            throw new Error("mi_progreso_alumno sin datos");
          }
          if (respuesta.sinCambios === true) {
            set({
              miProgresoFecha: new Date().toISOString(),
              miProgresoError: null,
              miProgresoDesactualizado: false,
            });
            return;
          }
          if (!Array.isArray(respuesta.ejercicios)) throw new Error("mi_progreso_alumno sin ejercicios");
          set({
            miProgreso: {
              sesiones_mes: Number(respuesta.sesiones_mes ?? 0),
              sesiones_mes_anterior: Number(respuesta.sesiones_mes_anterior ?? 0),
              volumen_mes_kg: Number(respuesta.volumen_mes_kg ?? 0),
              ejercicios: respuesta.ejercicios,
            },
            miProgresoVersion: respuesta.version,
            miProgresoFecha: new Date().toISOString(),
            miProgresoError: null,
            miProgresoDesactualizado: false,
          });
        } catch (e) {
          console.warn("No se pudo descargar «Mi progreso»:", e);
          // Se conserva el miProgreso cacheado; el aviso no expone detalles internos.
          set({ miProgresoError: MSG_ERROR_PROGRESO });
        } finally {
          set({ cargandoMiProgreso: false });
        }
      };
      // Una sola corrida a la vez; un forceRefresh en vuelo agenda 1 refresco secuencial.
      if (activeMiProgresoPromise) {
        if (opts?.forceRefresh) miProgresoPendienteRefetch = true;
        return activeMiProgresoPromise;
      }
      activeMiProgresoPromise = (async () => {
        try {
          do {
            miProgresoPendienteRefetch = false;
            await cargarMiProgresoUnaVez();
          } while (miProgresoPendienteRefetch);
        } finally {
          activeMiProgresoPromise = null;
        }
      })();
      return activeMiProgresoPromise;
    },

    // §3.3: tras registrar una serie, se suma a la frontera en memoria (fecha de la sesión de hoy).
    registrarSerieEnMarcas: (ejercicioId, serie) => {
      set((s) => ({
        marcas: {
          ...s.marcas,
          [ejercicioId]: agregarSerieAMarcas(s.marcas[ejercicioId] ?? null, ejercicioId, {
            ...serie,
            fecha: `${s.currentSession.fecha}T00:00:00-03:00`,
          }),
        },
      }));
    },

    cargarHistorialSesiones: async (opts) => {
      if (!useOfflineQueueStore.getState().isOnline) return;
      const studentId = await resolverAlumnoHistorial(get);
      if (!studentId) return;

      // OPT-13: se muestra lo persistido y se pide la primera página solo si no hay nada guardado, si hubo
      // una escritura propia desde la última carga o si cambió la versión de sesiones de sync_alumno.
      const previo = get();
      const versionSesiones = versionSesionesConocida(previo, studentId);
      if (
        !opts?.forzar &&
        previo.historialSesiones.length > 0 &&
        !previo.historialDesactualizado &&
        versionSesiones !== null &&
        previo.historialVersion === versionSesiones
      ) {
        return;
      }

      set({ cargandoHistorial: true });
      try {
        const { data, error } = await supabase.rpc("historial_sesiones_alumno", {});
        if (error && esRpcNoDesplegada(error)) {
          const remotas = await descargarHistorialLegacy(studentId);
          set((state) => ({
            historialSesiones:
              remotas.length > 0
                ? mezclarHistorial(state.historialSesiones, remotas, state.syncingSessionId)
                : state.historialSesiones,
            historialHayMas: false,
            historialVersion: versionSesiones,
            historialDesactualizado: false,
            historialError: null,
          }));
          return;
        }
        // PostgREST no lanza ante HTTP 500/RLS: se conserva el historial cacheado.
        if (error) throw error;
        const pagina = data as PaginaHistorialRpc | null;
        if (!pagina || !Array.isArray(pagina.sesiones)) throw new Error("historial_sesiones_alumno sin datos");
        const remotas = entradasDePagina(pagina.sesiones);
        set((state) => ({
          historialSesiones: mezclarHistorial(state.historialSesiones, remotas, state.syncingSessionId),
          historialHayMas: Boolean(pagina.siguiente),
          historialVersion: versionSesiones,
          historialDesactualizado: false,
          historialError: null,
        }));
      } catch (e) {
        console.warn("No se pudo descargar el historial de sesiones:", e);
        set({ historialError: MSG_ERROR_HISTORIAL });
      } finally {
        set({ cargandoHistorial: false });
      }
    },

    // OPT-13: "ver más" pide la página siguiente desde la sesión más vieja cargada (cursor fecha, id).
    cargarMasHistorial: async () => {
      if (!useOfflineQueueStore.getState().isOnline) return;
      const previo = get();
      if (previo.cargandoHistorial || !previo.historialHayMas) return;
      const ultima = [...previo.historialSesiones].reverse().find((h) => esUuid(h.sesion.id));
      if (!ultima) return;

      set({ cargandoHistorial: true });
      try {
        const { data, error } = await supabase.rpc("historial_sesiones_alumno", {
          p_antes_fecha: ultima.sesion.fecha,
          p_antes_id: ultima.sesion.id,
        });
        if (error) throw error;
        const pagina = data as PaginaHistorialRpc | null;
        if (!pagina || !Array.isArray(pagina.sesiones)) throw new Error("historial_sesiones_alumno sin datos");
        const remotas = entradasDePagina(pagina.sesiones);
        set((state) => ({
          historialSesiones: mezclarHistorial(state.historialSesiones, remotas, state.syncingSessionId),
          historialHayMas: Boolean(pagina.siguiente),
          historialError: null,
        }));
      } catch (e) {
        console.warn("No se pudo descargar más historial:", e);
        set({ historialError: MSG_ERROR_HISTORIAL });
      } finally {
        set({ cargandoHistorial: false });
      }
    },
  }) satisfies Partial<AthleteStoreState>;
