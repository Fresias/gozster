// Slice del store del alumno — partido de use-athlete-store.ts (GOZS-1128). API pública: "@/store/use-athlete-store".
import { type RegistroSerieRow, toRegistroSerieRow } from "@/lib/athlete/registro-series-mapper";
import {
  clasificarRespuestaLote,
  RPC_REGISTRAR_ENTRENAMIENTO_LOTE,
  type LoteEntrenamiento,
} from "@/lib/athlete/registrar-entrenamiento-lote";
import { acotarDuracionParaPersistir, calcularDuracionMinutos } from "@/lib/athlete/sesion-vigencia";
import { esUuid } from "@/lib/athlete/uuid";
import { leerCantidadDiamantes, registrarLogroRachaIdempotente } from "@/lib/racha-logros";
import { reportarErrorApp } from "@/lib/reportar-error-app";
import { normalizeSerieTipo } from "@/lib/serie-tipo";
import { playRestTimerAlert, triggerHapticVibration } from "@/lib/sound";
import { supabase } from "@/lib/supabase/client";
import { cancelarFlushProgramado, enviarEdicionSerieHistorial, haySenal, SERIE_RECHAZADA_MSG, SESSION_COMPLETED_ACTION, SET_ACTIONS, useOfflineQueueStore } from "../use-offline-queue";
import { resolverAlumnoIdParaEscritura, SIN_ALUMNO_ID_MSG } from "./helpers-sesion";
import { esperarConAbort, SNAPSHOT_SESION_ACTIONS, SYNC_SESION_TIMEOUT_MS, SYNC_SIN_CONEXION_MSG, SYNC_TIMEOUT_MSG } from "./helpers-sync";
import { DEFAULT_ATHLETE_ID } from "./sesion-default";
import type { AthleteGet, AthleteSet, AthleteStoreState } from "./types";

let activeSyncSessionPromise: Promise<{ success: boolean; error?: string }> | null = null;

export const crearSliceSyncTimer = (set: AthleteSet, get: AthleteGet) =>
  ({
    actualizarSerieHistorial: async (sesionId, serieId, pesoKg, repsHechas, atipica) => {
      const pesoValido = Math.max(0, Number(pesoKg) || 0);
      const repsValidas = Math.max(1, Math.round(Number(repsHechas) || 1));

      // 1. Guardado optimista inmediato en Zustand
      set((state) => {
        const nuevasEntradas = state.historialSesiones.map((entry) => {
          if (entry.sesion.id !== sesionId) return entry;
          const seriesActualizadas = entry.series.map((s) => {
            if (s.id !== serieId) return s;
            return {
              ...s,
              peso_kg: pesoValido,
              reps_hechas: repsValidas,
              ...(atipica !== undefined ? { atipica } : {}),
              updated_at: new Date().toISOString(),
            };
          });
          const nuevoVolumen = seriesActualizadas.reduce((acc, s) => {
            if (s.completada === false) return acc;
            return acc + (Number(s.peso_kg) || 0) * (Number(s.reps_hechas) || 0);
          }, 0);
          return {
            ...entry,
            sesion: {
              ...entry.sesion,
              volumen_total_kg: nuevoVolumen,
              updated_at: new Date().toISOString(),
            },
            series: seriesActualizadas,
          };
        });
        return { historialSesiones: nuevasEntradas };
      });

      // 2. Acumular evento en cola offline silenciosa
      const editEventId = "edit-serie-" + serieId + "-" + Date.now();
      const payload = {
        sesionId,
        serieId,
        pesoKg: pesoValido,
        repsHechas: repsValidas,
        updatedAt: new Date().toISOString(),
        ...(atipica !== undefined ? { atipica } : {}),
      };
      useOfflineQueueStore.getState().enqueueEvent({
        id: editEventId,
        action: "HISTORIAL_SERIE_UPDATED",
        payload,
      });

      // 3. Sincronizar en Supabase si estamos online (UUID o id sintético `ser-...`)
      if (useOfflineQueueStore.getState().isOnline) {
        try {
          if ((await enviarEdicionSerieHistorial(payload)) === "ok") {
            useOfflineQueueStore.getState().removeEvent(editEventId);
          }
        } catch (err) {
          console.warn("Aviso al sincronizar edición de serie con Supabase:", err);
        }
      }
    },

    syncSessionToSupabase: async () => {
      cancelarFlushProgramado();
      if (activeSyncSessionPromise) {
        return activeSyncSessionPromise;
      }

      // Guardas síncronas fuera de la promesa compartida: así un rechazo temprano no
      // queda cacheado en activeSyncSessionPromise para las llamadas siguientes.
      const state = get();
      const session = state.currentSession;
      const studentId = resolverAlumnoIdParaEscritura(state, session);
      if (!studentId) {
        useOfflineQueueStore.getState().setSyncError(SIN_ALUMNO_ID_MSG);
        set({ toastSesion: { mensaje: SIN_ALUMNO_ID_MSG, tipo: "neutral" } });
        return { success: false, error: SIN_ALUMNO_ID_MSG };
      }

      // Sin señal no se gasta red: la sesión queda en el dispositivo y la cola intacta.
      if (!haySenal()) {
        return { success: false, error: SYNC_SIN_CONEXION_MSG };
      }

      activeSyncSessionPromise = (async () => {

        // Snapshot pre-flight por id exacto de evento (nunca por fecha): solo se podan los
        // eventos de esta sesión que existían antes de enviar; los que entren en vuelo
        // (p. ej. un video) se conservan.
        const eventosSesion = useOfflineQueueStore
          .getState()
          .pendingEvents.filter(
            (ev) =>
              SNAPSHOT_SESION_ACTIONS.includes(ev.action) &&
              (ev.payload as { sessionId?: string } | undefined)?.sessionId === session.id,
          );
        const snapshotSetEventIds = eventosSesion.map((ev) => ev.id);
        const finalizadaAt =
          (eventosSesion.find((ev) => ev.action === SESSION_COMPLETED_ACTION)?.payload
            .finalizadaAt as string | undefined) ?? new Date().toISOString();
        set({ syncingSessionId: session.id });

        const duracionPrevia =
          state.historialSesiones.find((h) => h.sesion.id === session.id)?.sesion.duracion_minutos ??
          null;
        // GOZS-1065: acota también duraciones históricas/encoladas (CHECK DB [0, 480] → 23514).
        const duracionMinutos = acotarDuracionParaPersistir(
          state.sessionStartedAt === null && duracionPrevia !== null
            ? duracionPrevia
            : (calcularDuracionMinutos(state.sessionStartedAt, session) ?? duracionPrevia),
        );

        // Aplanar todas las series respetando el tipo_serie del plan si la serie no lo trae
        const allSets = session.ejercicios.flatMap((e) =>
          e.series.map((s) => ({
            ...s,
            set_type: normalizeSerieTipo(s.set_type ?? e.tipo_serie),
            exerciseId: e.ejercicio_id ?? e.id,
          }))
        );

        // Timeout compartido para toda la escritura: una red colgada no bloquea el final.
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const vencido = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error(SYNC_TIMEOUT_MSG));
          }, SYNC_SESION_TIMEOUT_MS);
        });
        vencido.catch(() => undefined);

        try {
          const filaSesion = {
            id: session.id,
            alumno_id: studentId,
            dia_id: session.dia_id as string | null,
            dia_sugerido_id: session.dia_sugerido_id || null,
            motivo_cambio_dia: session.motivo_cambio_dia || null,
            duracion_minutos: duracionMinutos,
            estado: "COMPLETADA" as const,
            finalizada_at: finalizadaAt,
            // volumen_total_kg / effective_volume_kg los calcula la base desde registro_series (GOZS-701).
          };

          // Todas las series completadas, deduplicadas por clave.
          const seriesPorClave = new Map<string, RegistroSerieRow>();
          let seriesSinEjercicioValido = 0;
          for (const s of allSets) {
            if (!s.completada) continue;
            // GH #808 Parte 4: sin ejercicio_id UUID la serie no se puede atribuir; se descarta
            // (como la cola offline) en vez de guardarla bajo un ejercicio real del catálogo.
            if (!esUuid(s.exerciseId)) {
              seriesSinEjercicioValido += 1;
              continue;
            }
            const resolvedEjId = s.exerciseId;
            const clave = `${session.id}:${resolvedEjId}:${s.numero_serie}`;
            seriesPorClave.set(
              clave,
              toRegistroSerieRow({
                sesionId: session.id,
                ejercicioId: resolvedEjId,
                numeroSerie: s.numero_serie,
                pesoKg: s.peso_kg,
                reps: s.reps_hechas,
                rpe: s.rpe_real,
                setType: s.set_type,
                painReported: s.pain_reported,
                painNotes: s.pain_notes,
                videoUrl: s.video_url,
              }),
            );
          }

          if (seriesSinEjercicioValido > 0) {
            void reportarErrorApp({
              contexto: "sync_sesion_serie_invalida",
              mensajeHumano: "No pudimos guardar una serie. Avisá a tu coach.",
              error: "ejercicio_id no es un UUID válido",
              payloadResumen: {
                sesion_id: session.id,
                series_descartadas: seriesSinEjercicioValido,
                motivo: "invalid_ejercicio_id",
              },
            });
          }

          const seriesRows = Array.from(seriesPorClave.values());

          // GOZS-1651 (OPT-06): 1 escritura con la cabecera COMPLETADA y solo las series cuyo evento
          // sigue en la cola (las demás ya las confirmó el servidor). Sin la función, el camino de abajo.
          let guardadoPorLote = false;
          if (typeof supabase.rpc === "function") {
            const pendientes = new Set(
              eventosSesion
                .filter((ev) => SET_ACTIONS.includes(ev.action))
                .map((ev) => {
                  const p = ev.payload as { ejercicioId?: unknown; setNumber?: unknown };
                  return `${String(p.ejercicioId)}:${String(p.setNumber)}`;
                }),
            );
            const lote: LoteEntrenamiento = {
              sesion: filaSesion,
              series: seriesRows.filter((f) => pendientes.has(`${f.ejercicio_id}:${f.numero_serie}`)),
              series_parciales: [],
            };
            const r = clasificarRespuestaLote(
              await esperarConAbort(
                supabase.rpc(RPC_REGISTRAR_ENTRENAMIENTO_LOTE, { p_lote: lote as any }),
                controller,
                vencido,
              ),
            );
            if (r.tipo === "error") {
              const mensaje = r.error.message ?? "Error al sincronizar con Supabase";
              console.warn("Aviso guardando sesion en Supabase:", mensaje);
              return { success: false, error: mensaje };
            }
            if (r.tipo === "ok") {
              guardadoPorLote = true;
              if (r.respuesta.rechazadas.length > 0) {
                useOfflineQueueStore.getState().setSyncError(SERIE_RECHAZADA_MSG);
                void reportarErrorApp({
                  contexto: "sync_sesion_serie_invalida",
                  mensajeHumano: SERIE_RECHAZADA_MSG,
                  error: `[${r.respuesta.rechazadas[0]!.codigo}] serie rechazada por la base`,
                  payloadResumen: {
                    sesion_id: session.id,
                    series_descartadas: r.respuesta.rechazadas.length,
                    motivo: "supabase_rejected",
                  },
                });
              }
            }
          }

          if (!guardadoPorLote) {
            let { error: sesErr } = await esperarConAbort(
              supabase.from("registro_sesiones").upsert(filaSesion, { onConflict: "id" }),
              controller,
              vencido,
            );
            // El coach borró el día en una edición in-place (FK 23503): misma regla que la base
            // (ON DELETE SET NULL) y que la cola offline, para no perder la sesión.
            if (sesErr?.code === "23503" && (filaSesion.dia_id || filaSesion.dia_sugerido_id)) {
              filaSesion.dia_id = null;
              filaSesion.dia_sugerido_id = null;
              ({ error: sesErr } = await esperarConAbort(
                supabase.from("registro_sesiones").upsert(filaSesion, { onConflict: "id" }),
                controller,
                vencido,
              ));
            }

            if (sesErr) {
              console.warn("Aviso guardando sesion en Supabase:", sesErr.message);
              return { success: false, error: sesErr.message };
            }

            if (seriesRows.length > 0) {
              const { error: serErr } = await esperarConAbort(
                supabase
                  .from("registro_series")
                  .upsert(seriesRows, { onConflict: "sesion_id,ejercicio_id,numero_serie" }),
                controller,
                vencido,
              );
              if (serErr) {
                console.warn("Aviso guardando series en Supabase:", serErr.message);
                return { success: false, error: serErr.message };
              }
            }
          }

          // Confirmado por el servidor: se podan solo los eventos del snapshot (1 set()).
          useOfflineQueueStore.getState().removeEvents(snapshotSetEventIds);
          // El resto de la cola (chat, eventos en vuelo) se envía en segundo plano.
          if (useOfflineQueueStore.getState().pendingEvents.length > 0 && haySenal()) {
            void useOfflineQueueStore.getState().flushQueue();
          }

          // GOZS-1651 (OPT-06 + regla de OPT-13): sin recarga forzada de Mi progreso. La pantalla de
          // progreso lo pide al entrar, así que el dato nuevo llega cuando el alumno lo va a ver.

          return { success: true };
        } catch (e: any) {
          console.error("Error sincronizando sesion con Supabase:", e);
          return { success: false, error: e?.message || "Error al sincronizar con Supabase" };
        } finally {
          clearTimeout(timer);
          activeSyncSessionPromise = null;
          set({ syncingSessionId: null });
        }
      })();

      return activeSyncSessionPromise;
    },

    uncompleteSet: (exerciseId, setNumber) => {
      set((prevState) => {
        const ejercicios = prevState.currentSession.ejercicios.map((ej) => {
          if (ej.id !== exerciseId) return ej;
          return {
            ...ej,
            series: ej.series.map((s) => {
              if (s.numero_serie !== setNumber) return s;
              return {
                ...s,
                completada: false,
                completedAt: undefined,
              };
            }),
          };
        });
        // GH #775: sin series completadas el cronómetro vuelve a cero; la duración se
        // cuenta desde la próxima primera serie, no desde una serie desmarcada.
        const quedanCompletadas = ejercicios.some((ej) => ej.series.some((s) => s.completada));
        return {
          currentSession: { ...prevState.currentSession, ejercicios },
          ...(quedanCompletadas ? {} : { sessionStartedAt: null }),
        };
      });
      // Anti-zombi: una serie desmarcada no debe subirse luego desde la cola.
      const ses = get().currentSession;
      const catalogEjercicioId =
        ses.ejercicios.find((e) => e.id === exerciseId)?.ejercicio_id ?? exerciseId;
      const cola = useOfflineQueueStore.getState();
      cola.removeEvents(
        cola.pendingEvents
          .filter((ev) => {
            if (!SET_ACTIONS.includes(ev.action)) return false;
            const p = ev.payload as {
              sessionId?: string;
              setNumber?: number;
              exerciseId?: string;
              ejercicioId?: string;
            };
            if (p.sessionId !== ses.id || p.setNumber !== setNumber) return false;
            if (p.exerciseId != null) return p.exerciseId === exerciseId;
            return p.ejercicioId === catalogEjercicioId || p.ejercicioId === exerciseId;
          })
          .map((ev) => ev.id),
      );
    },

    startRestTimer: (seconds, exerciseName, setNumber) => {
      const safeSeconds = Math.max(0, seconds);
      set({
        restTimer: {
          isActive: true,
          isPaused: false,
          secondsRemaining: safeSeconds,
          totalSeconds: safeSeconds,
          exerciseName,
          setNumber,
          endsAt: Date.now() + safeSeconds * 1000,
        },
      });
    },

    tickTimer: () => {
      const { restTimer } = get();
      if (!restTimer.isActive || restTimer.isPaused) return;

      // Ancla al reloj: recupera el tiempo perdido si la pestaña estuvo suspendida.
      const clockRemaining =
        restTimer.endsAt != null
          ? Math.max(0, Math.ceil((restTimer.endsAt - Date.now()) / 1000))
          : restTimer.secondsRemaining - 1;
      const nextRemaining = Math.min(restTimer.secondsRemaining - 1, clockRemaining);

      if (nextRemaining <= 0) {
        // Timer terminado: reproducir sonido, vibrar y avisar con toast v7
        playRestTimerAlert();
        triggerHapticVibration([300, 150, 300]);
        set({
          restTimer: {
            ...restTimer,
            isActive: false,
            secondsRemaining: 0,
            endsAt: null,
          },
          toastSesion: {
            mensaje: "Terminó el descanso. A la serie.",
            tipo: "ok",
          },
        });
      } else {
        set({
          restTimer: {
            ...restTimer,
            secondsRemaining: nextRemaining,
          },
        });
      }
    },

    pauseTimer: () => {
      set((state) => {
        const { restTimer } = state;
        const synced =
          restTimer.isActive && !restTimer.isPaused && restTimer.endsAt != null
            ? Math.min(
                restTimer.secondsRemaining,
                Math.max(0, Math.ceil((restTimer.endsAt - Date.now()) / 1000)),
              )
            : restTimer.secondsRemaining;
        return {
          restTimer: { ...restTimer, isPaused: true, secondsRemaining: synced, endsAt: null },
        };
      });
    },

    resumeTimer: () => {
      set((state) => ({
        restTimer: {
          ...state.restTimer,
          isPaused: false,
          endsAt: Date.now() + state.restTimer.secondsRemaining * 1000,
        },
      }));
    },

    stopTimer: () => {
      set({
        restTimer: {
          isActive: false,
          isPaused: false,
          secondsRemaining: 0,
          totalSeconds: 0,
          exerciseName: "",
          setNumber: 0,
          endsAt: null,
        },
      });
    },

    addTimerSeconds: (seconds) => {
      set((state) => {
        const { restTimer } = state;
        const nextRemaining = Math.max(0, restTimer.secondsRemaining + seconds);
        const nextTotal = Math.max(nextRemaining, Math.max(0, restTimer.totalSeconds + seconds));
        return {
          restTimer: {
            ...restTimer,
            secondsRemaining: nextRemaining,
            totalSeconds: nextTotal,
            ...(restTimer.isActive && !restTimer.isPaused
              ? { endsAt: Date.now() + nextRemaining * 1000 }
              : {}),
          },
        };
      });
    },

    setSession: (session) => {
      set({ currentSession: session });
    },

    cargarLogrosRacha: async (alumnoIdParam) => {
      const alumnoId =
        alumnoIdParam ||
        get().planAlumno?.alumnos[0]?.id ||
        (get().currentSession.studentId !== DEFAULT_ATHLETE_ID
          ? get().currentSession.studentId
          : undefined);
      if (!alumnoId || !esUuid(alumnoId)) return;
      const count = await leerCantidadDiamantes(alumnoId);
      set((state) => ({
        diamantesRacha: Math.max(count, state.ciclosLogroRegistrados.length),
      }));
    },

    verificarYRegistrarLogroDiamante: async (semanas, alumnoIdParam) => {
      if (!Number.isFinite(semanas) || semanas < 52) return;
      const ciclosCompletados = Math.floor(semanas / 52);
      const alumnoId =
        alumnoIdParam ||
        get().planAlumno?.alumnos[0]?.id ||
        (get().currentSession.studentId !== DEFAULT_ATHLETE_ID
          ? get().currentSession.studentId
          : undefined);

      const registrados = get().ciclosLogroRegistrados;
      const pendientes: number[] = [];
      for (let ciclo = 1; ciclo <= ciclosCompletados; ciclo++) {
        if (!registrados.includes(ciclo)) {
          pendientes.push(ciclo);
        }
      }
      if (pendientes.length === 0) {
        if (get().diamantesRacha < ciclosCompletados) {
          set({ diamantesRacha: ciclosCompletados });
        }
        return;
      }

      set((state) => ({
        diamantesRacha: Math.max(state.diamantesRacha, ciclosCompletados),
        ciclosLogroRegistrados: Array.from(
          new Set([...state.ciclosLogroRegistrados, ...pendientes]),
        ).sort((a, b) => a - b),
      }));

      if (!alumnoId || !esUuid(alumnoId)) return;

      const isOnline = useOfflineQueueStore.getState().isOnline;
      for (const numeroCiclo of pendientes) {
        if (isOnline) {
          const res = await registrarLogroRachaIdempotente({
            alumnoId,
            numeroCiclo,
            tipo: "diamante",
          });
          if (res.ok) continue;
        }
        const eventId = `logro-racha-diamante-${alumnoId}-${numeroCiclo}`;
        const yaEncolado = useOfflineQueueStore
          .getState()
          .pendingEvents.some((ev) => ev.id === eventId);
        if (!yaEncolado) {
          useOfflineQueueStore.getState().enqueueEvent({
            id: eventId,
            action: "REGISTRAR_LOGRO_RACHA",
            payload: { alumnoId, numeroCiclo, tipo: "diamante" },
          });
        }
      }
    },
  }) satisfies Partial<AthleteStoreState>;
