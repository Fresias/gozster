// Slice del store del alumno — partido de use-athlete-store.ts (GOZS-1128). API pública: "@/store/use-athlete-store".
import { normalizarRpeReal } from "@/lib/athlete/registro-series-mapper";
import { esUuid } from "@/lib/athlete/uuid";
import { type SerieHistorica, ultimaVezDeEjercicio } from "@/lib/historial-ejercicio";
import { agregarMiProgreso, type SesionHistorica } from "@/lib/mi-progreso";
import { agregarSerieAMarcas, marcasDeEjercicio } from "@/lib/record-ejercicio";
import { isDropset, isWarmup, normalizeSerieTipo } from "@/lib/serie-tipo";
import { calculateEpley1RM } from "@/lib/strength-metrics";
import { supabase } from "@/lib/supabase/client";
import type { RegistroSerie, RegistroSesion } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";
import { haySenal, programarFlushColaSiOnline, useOfflineQueueStore } from "../use-offline-queue";
import { cambioDiaDeSesion, esAlumnoRealId, resolverAlumnoIdParaEscritura } from "./helpers-sesion";
import { MSG_ERROR_HISTORIAL, MSG_ERROR_PROGRESO, sesionesProtegidas } from "./helpers-sync";
import { DEFAULT_ATHLETE_ID } from "./sesion-default";
import type { AthleteGet, AthleteSet, AthleteStoreState } from "./types";

// Una sola corrida de cargarMiProgreso a la vez (+ 1 refresco secuencial si se pidió forceRefresh).
let activeMiProgresoPromise: Promise<void> | null = null;
let miProgresoPendienteRefetch = false;

/** Descarta el refresco pendiente de `cargarMiProgreso` (lo usa `resetSessionToDefaults`). */
export function cancelarRefetchMiProgreso(): void {
  miProgresoPendienteRefetch = false;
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

      // Hevy control del coach: coach_force_rpe_enabled
      // Si el alumno está en modo técnica mantiene el bloqueo para retrocompatibilidad;
      // en modo estándar emite un recordatorio persistente en la app sin bloquear la ejecución.
      if (
        targetExercise.force_rpe_required &&
        (!targetSet.rpe_real || targetSet.rpe_real < 6.0 || targetSet.rpe_real > 10.0)
      ) {
        if (get().nivelVistaAlumno === "TECNICA") {
          set({
            rpeValidationError: `El Coach exige registrar un RPE válido (6.0 a 10.0) en "${targetExercise.nombre}" antes de completar la serie.`,
          });
          return;
        } else {
          set({
            rpeReminderNotification: `Recordatorio: Registrá el RPE en "${targetExercise.nombre}". Es obligatorio para tu coach, pero podés continuar entrenando sin bloqueo.`,
            rpeValidationError: null,
          });
        }
      } else {
        set({ rpeValidationError: null });
      }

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
      set({ cargandoUltimaVez: true });
      try {
        const filas = await Promise.all(
          ids.map(async (id) => {
            let q = supabase
              .from("registro_series")
              .select(
                "ejercicio_id, sesion_id, numero_serie, peso_kg, reps_hechas, rpe_real, completada, set_type, registro_sesiones!inner(fecha)",
              )
              .eq("ejercicio_id", id)
              .eq("completada", true)
              .gte("reps_hechas", 1)
              .or("set_type.is.null,set_type.neq.WARMUP");
            if (alumnoId) q = q.eq("registro_sesiones.alumno_id", alumnoId);
            const { data, error } = await q.order("registro_sesiones(fecha)", { ascending: false }).limit(50);
            if (error || !data) return null;
            const series: SerieHistorica[] = data
              .map(({ registro_sesiones, ...s }) => ({
                ...s,
                fecha: (registro_sesiones as unknown as { fecha: string }).fecha,
              }))
              .filter((s) => s.sesion_id !== session.id);
            return [id, ultimaVezDeEjercicio(series, id), marcasDeEjercicio(series, id)] as const;
          }),
        );
        const validas = filas.filter((f) => f !== null);
        const nuevas = Object.fromEntries(validas.map(([id, ultima]) => [id, ultima]));
        const nuevasMarcas = Object.fromEntries(validas.map(([id, , m]) => [id, m]));
        set((s) => ({
          ultimaVez: { ...s.ultimaVez, ...nuevas },
          marcas: { ...s.marcas, ...nuevasMarcas },
        }));
      } catch (e) {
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

        // 1. Intentar resolver usuario autenticado de la sesión Supabase
        try {
          const { data: authData } = await supabase.auth.getUser();
          if (authData?.user?.id && esUuid(authData.user.id)) {
            alumnoId = authData.user.id;
          }
        } catch (err) {
          console.warn("Aviso al obtener usuario autenticado para MiProgreso:", err);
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
          const [
            { data: filasSeries, error: seriesErr },
            { data: filasSesiones, error: sesionesErr },
          ] = await Promise.all([
            supabase
              .from("registro_series")
              .select(
                "ejercicio_id, sesion_id, numero_serie, peso_kg, reps_hechas, rpe_real, completada, set_type, registro_sesiones!inner(fecha, alumno_id)",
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
          // PostgREST no lanza ante HTTP 500/RLS: sin este chequeo pisaríamos la caché con vacío.
          if (seriesErr || sesionesErr) throw seriesErr ?? sesionesErr;

          const series: SerieHistorica[] = (filasSeries ?? []).map(({ registro_sesiones, ...s }) => ({
            ...s,
            fecha: (registro_sesiones as unknown as { fecha: string }).fecha,
          }));
          const sesiones: SesionHistorica[] = (filasSesiones ?? []) as unknown as SesionHistorica[];

          // Nombres del catálogo para los ejercicios presentes (ADR-005: sin datos reales en código).
          const ids = [...new Set(series.map((s) => s.ejercicio_id))];
          let nombres: Record<string, string> = {};
          if (ids.length > 0) {
            const { data: cat, error: catErr } = await supabase
              .from("ejercicios")
              .select("id, nombre")
              .in("id", ids);
            if (catErr) throw catErr;
            nombres = Object.fromEntries((cat ?? []).map((e) => [e.id as string, e.nombre as string]));
          }

          set({
            miProgreso: agregarMiProgreso(series, sesiones, nombres),
            miProgresoFecha: new Date().toISOString(),
            miProgresoError: null,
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

    cargarHistorialSesiones: async () => {
      if (!useOfflineQueueStore.getState().isOnline) return;
      const state = get();
      const session = state.currentSession;
      let studentId = resolverAlumnoIdParaEscritura(state, session);
      if (!studentId || !esUuid(studentId)) {
        try {
          const { data: authData } = await supabase.auth.getUser();
          const uid = esAlumnoRealId(authData?.user?.id);
          if (uid && esUuid(uid)) {
            studentId = uid;
          }
        } catch {
          // Sin sesión auth disponible: no consultamos con id dummy.
        }
      }
      if (!studentId || !esUuid(studentId)) return;

      set({ cargandoHistorial: true });
      try {
        const { data: sesionesData, error: sesErr } = await supabase
          .from("registro_sesiones")
          .select("*")
          .eq("alumno_id", studentId)
          .order("fecha", { ascending: false })
          .limit(100);

        // PostgREST no lanza ante HTTP 500/RLS: se conserva el historial cacheado.
        if (sesErr) throw sesErr;
        if (!sesionesData || sesionesData.length === 0) {
          set({ historialError: null });
          return;
        }

        const sesionIds = sesionesData.map((s) => s.id);
        const { data: seriesData, error: seriesErr } = await supabase
          .from("registro_series")
          .select("*, ejercicios(id, nombre)")
          .in("sesion_id", sesionIds)
          .order("numero_serie", { ascending: true });
        if (seriesErr) throw seriesErr;

        const seriesPorSesion: Record<string, (RegistroSerie & { ejercicioNombre: string })[]> = {};
        (seriesData || []).forEach((item: any) => {
          const ejNombre = item.ejercicios?.nombre || "Ejercicio";
          const row: RegistroSerie & { ejercicioNombre: string } = {
            id: item.id,
            sesion_id: item.sesion_id,
            ejercicio_id: item.ejercicio_id,
            ejercicioNombre: ejNombre,
            numero_serie: item.numero_serie,
            peso_kg: item.peso_kg,
            reps_hechas: item.reps_hechas,
            rpe_real: item.rpe_real,
            completada: item.completada,
            set_type: item.set_type,
            pain_reported: item.pain_reported,
            pain_notes: item.pain_notes,
            video_url: item.video_url,
            created_at: item.created_at,
            updated_at: item.updated_at,
          };
          if (!seriesPorSesion[item.sesion_id]) seriesPorSesion[item.sesion_id] = [];
          seriesPorSesion[item.sesion_id]!.push(row);
        });

        const remotas: HistoricalLoadEntry[] = sesionesData.map((ses) => ({
          sesion: ses as RegistroSesion,
          series: seriesPorSesion[ses.id] || [],
        }));

        set((state) => {
          const existentes = state.historialSesiones;
          // Una sesión que todavía sube (cola o en vuelo) conserva la versión local
          // completa: la lectura remota puede traerla a medias.
          const protegidas = sesionesProtegidas(state.syncingSessionId);
          const idsLocalesProtegidos = new Set(
            existentes.filter((e) => protegidas.has(e.sesion.id)).map((e) => e.sesion.id),
          );
          const remotasVigentes = remotas.filter((r) => !idsLocalesProtegidos.has(r.sesion.id));
          const idsRemotos = new Set(remotasVigentes.map((r) => r.sesion.id));
          const localesSinRemoto = existentes.filter((e) => !idsRemotos.has(e.sesion.id));
          return {
            historialSesiones: [...localesSinRemoto, ...remotasVigentes].sort(
              (a, b) => new Date(b.sesion.fecha).getTime() - new Date(a.sesion.fecha).getTime()
            ),
            historialError: null,
          };
        });
      } catch (e) {
        console.warn("No se pudo descargar el historial de sesiones:", e);
        set({ historialError: MSG_ERROR_HISTORIAL });
      } finally {
        set({ cargandoHistorial: false });
      }
    },
  }) satisfies Partial<AthleteStoreState>;
