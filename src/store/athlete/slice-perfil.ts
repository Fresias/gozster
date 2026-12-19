// Slice del store del alumno — partido de use-athlete-store.ts (GOZS-1128). API pública: "@/store/use-athlete-store".
import { type MolestiaSesion, nivelMolestia } from "@/lib/athlete/molestias";
import { normalizarRpeReal } from "@/lib/athlete/registro-series-mapper";
import { esUuid, nuevoUuid } from "@/lib/athlete/uuid";
import { CONSENT_VERSION, type ConsentimientoDatosPendiente, esEscrituraDatosSaludBloqueada } from "@/lib/legal/consentimiento-datos";
import { filaCuestionarioInicial } from "@/lib/cuestionario-inicial";
import { calculateEpley1RM } from "@/lib/strength-metrics";
import { supabase } from "@/lib/supabase/client";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import { getStorageUser } from "@/lib/user-storage";
import type { AlumnoCuestionarioInicial } from "@/types/database.types";
import { useOfflineQueueStore } from "../use-offline-queue";
import { actualizarPrimerAlumnoEnPlan, enviarOnboardingCompletadoRpc, resolverAlumnoIdParaEscritura, SIN_ALUMNO_ID_MSG } from "./helpers-sesion";
import { enviarConsentimientoDatosInsert } from "./helpers-sync";
import type { AthleteGet, AthleteSet, AthleteStoreState, LiveWorkoutSet } from "./types";

let activeSyncOnboardingPromise: Promise<boolean> | null = null;
let activeSyncConsentimientoPromise: Promise<boolean> | null = null;
let activeLoadConsentimientoPromise: Promise<void> | null = null;

export const crearSlicePerfil = (set: AthleteSet, get: AthleteGet) =>
  ({
      setStopProtocolActive: (active) => set({ stopProtocolActive: active }),
      setNivelVistaAlumno: (nivel) =>
        set({
          vistaElegidaPorAlumno: nivel,
          nivelVistaAlumno: nivel,
        }),
      usarVistaRecomendada: () =>
        set((state) => ({
          vistaElegidaPorAlumno: null,
          nivelVistaAlumno: state.vistaRecomendadaCoach || "SIMPLE",
        })),
      setOnboardingCompletado: (completado) =>
        set({ onboardingCompletado: completado }),
      completarOnboarding: async () => {
        set((state) => ({
          onboardingCompletado: true,
          onboardingCompletadoPendiente: true,
          planAlumno: actualizarPrimerAlumnoEnPlan(state.planAlumno, { onboarding_completado: true }),
        }));

        if (!useOfflineQueueStore.getState().isOnline) {
          return { success: true, offline: true };
        }

        const res = await enviarOnboardingCompletadoRpc(set);
        if (res.permanentError) {
          return { success: false, error: res.permanentError };
        }
        return res.ok ? { success: true } : { success: true, offline: true };
      },
      sincronizarOnboardingPendiente: async () => {
        if (activeSyncOnboardingPromise) return activeSyncOnboardingPromise;
        if (!get().onboardingCompletadoPendiente || !useOfflineQueueStore.getState().isOnline) {
          return false;
        }

        activeSyncOnboardingPromise = (async () => {
          if (!get().onboardingCompletadoPendiente || !useOfflineQueueStore.getState().isOnline) {
            return false;
          }
          const res = await enviarOnboardingCompletadoRpc(set);
          return res.ok;
        })().finally(() => {
          activeSyncOnboardingPromise = null;
        });

        return activeSyncOnboardingPromise;
      },
      setConsentimientoModalAbierto: (abierto) =>
        set({ consentimientoModalAbierto: abierto }),
      cargarConsentimientoDatos: async (userIdOverride) => {
        if (activeLoadConsentimientoPromise) return activeLoadConsentimientoPromise;

        activeLoadConsentimientoPromise = (async () => {
          const online =
            useOfflineQueueStore.getState().isOnline &&
            (typeof navigator === "undefined" || navigator.onLine !== false);
          if (!online) {
            set({ consentimientoDatosCargado: true });
            return;
          }

          if (get().consentimientoDatosPendiente) {
            await get().sincronizarConsentimientoPendiente();
            if (get().consentimientoDatosPendiente) {
              set({ consentimientoDatosCargado: true });
              return;
            }
          }

          let uid = userIdOverride ?? getStorageUser();
          if (!uid && typeof supabase?.auth?.getUser === "function") {
            uid = (await obtenerIdentidadAlumno(supabase)).userId;
          }

          if (!uid || !esUuid(uid)) {
            set({ consentimientoDatosCargado: true });
            return;
          }

          try {
            const { data, error } = await supabase
              .from("consentimientos_datos")
              .select("version, acepta_tratamiento, acepta_datos_salud, aceptado_at, revocado_at")
              .eq("user_id", uid)
              .eq("version", CONSENT_VERSION)
              .is("revocado_at", null)
              .order("aceptado_at", { ascending: false })
              .limit(1)
              .maybeSingle();

            if (error) {
              console.warn("Aviso consultando consentimientos_datos:", error.message);
              set({ consentimientoDatosCargado: true });
              return;
            }

            // Si mientras consultábamos se aceptó offline/online en esta sesión, no pisarlo.
            if (get().consentimientoDatosPendiente) {
              set({ consentimientoDatosCargado: true });
              return;
            }

            set({
              consentimientoDatos: data
                ? {
                    version: data.version,
                    acepta_tratamiento: data.acepta_tratamiento,
                    acepta_datos_salud: data.acepta_datos_salud,
                    aceptado_at: data.aceptado_at,
                    revocado_at: data.revocado_at,
                  }
                : null,
              consentimientoDatosCargado: true,
            });
          } catch (err: unknown) {
            console.warn(
              "Excepción consultando consentimientos_datos:",
              err instanceof Error ? err.message : err,
            );
            set({ consentimientoDatosCargado: true });
          }
        })().finally(() => {
          activeLoadConsentimientoPromise = null;
        });

        return activeLoadConsentimientoPromise;
      },
      aplicarBloqueConsentimiento: (bloque) => {
        // Un consentimiento aceptado en el teléfono y todavía sin enviar manda sobre el servidor:
        // si no, `vigente: null` volvería a abrir la puerta de consentimiento (escenario trampa OPT-01).
        if (bloque.sinCambios || get().consentimientoDatosPendiente) {
          set({ consentimientoDatosCargado: true });
          return;
        }
        const vigente = bloque.vigente;
        set({
          consentimientoDatos: vigente
            ? {
                version: vigente.version,
                acepta_tratamiento: vigente.acepta_tratamiento,
                acepta_datos_salud: vigente.acepta_datos_salud,
                aceptado_at: vigente.aceptado_at,
                revocado_at: vigente.revocado_at,
              }
            : null,
          consentimientoDatosCargado: true,
        });
      },
      aceptarConsentimientoDatos: async ({
        aceptaTratamiento,
        aceptaDatosSalud,
        version = CONSENT_VERSION,
        aceptadoAt,
      }) => {
        if (!aceptaTratamiento) {
          return {
            success: false,
            error: "Debés aceptar el tratamiento de datos personales para continuar.",
          };
        }

        const pendiente: ConsentimientoDatosPendiente = {
          version,
          acepta_tratamiento: true,
          acepta_datos_salud: Boolean(aceptaDatosSalud),
          aceptado_at: aceptadoAt ?? new Date().toISOString(),
          user_agent: typeof navigator !== "undefined" ? navigator.userAgent : null,
        };

        set({
          consentimientoDatos: {
            version: pendiente.version,
            acepta_tratamiento: true,
            acepta_datos_salud: pendiente.acepta_datos_salud,
            aceptado_at: pendiente.aceptado_at,
            revocado_at: null,
          },
          consentimientoDatosCargado: true,
          consentimientoDatosPendiente: pendiente,
          consentimientoModalAbierto: false,
        });

        const online =
          useOfflineQueueStore.getState().isOnline &&
          (typeof navigator === "undefined" || navigator.onLine !== false);
        if (!online) {
          return { success: true, offline: true };
        }

        const res = await enviarConsentimientoDatosInsert(pendiente, set);
        if (res.permanentError) {
          return { success: false, error: res.permanentError };
        }
        return res.ok ? { success: true } : { success: true, offline: true };
      },
      sincronizarConsentimientoPendiente: async () => {
        if (activeSyncConsentimientoPromise) return activeSyncConsentimientoPromise;
        const pendiente = get().consentimientoDatosPendiente;
        const online =
          useOfflineQueueStore.getState().isOnline &&
          (typeof navigator === "undefined" || navigator.onLine !== false);
        if (!pendiente || !online) {
          return false;
        }

        activeSyncConsentimientoPromise = (async () => {
          const actual = get().consentimientoDatosPendiente;
          const onlineAhora =
            useOfflineQueueStore.getState().isOnline &&
            (typeof navigator === "undefined" || navigator.onLine !== false);
          if (!actual || !onlineAhora) {
            return false;
          }
          const res = await enviarConsentimientoDatosInsert(actual, set);
          return res.ok;
        })().finally(() => {
          activeSyncConsentimientoPromise = null;
        });

        return activeSyncConsentimientoPromise;
      },
      setMostrarTimerDescanso: (mostrar) =>
        set({ mostrarTimerDescanso: mostrar }),
      setCuestionarioInicial: (data) => set({ cuestionarioInicial: data }),
      saveCuestionarioInicial: async (data) => {
        const state = get();
        const studentId = resolverAlumnoIdParaEscritura(state);
        if (!studentId) {
          useOfflineQueueStore.getState().setSyncError(SIN_ALUMNO_ID_MSG);
          set({ toastSesion: { mensaje: SIN_ALUMNO_ID_MSG, tipo: "neutral" } });
          return { success: false, error: SIN_ALUMNO_ID_MSG };
        }
        const prev = get().cuestionarioInicial;
        // GOZS-1495: se envía una sola vez y no se edita; un segundo envío local no reescribe nada.
        if (prev?.completado_at && prev.alumno_id === studentId) {
          return { success: true };
        }
        const nowIso = new Date().toISOString();
        const fullRecord: AlumnoCuestionarioInicial = {
          id: `cuest-${Date.now()}`,
          alumno_id: studentId,
          objetivo_principal: data.objetivo_principal ?? null,
          objetivo_detalle: data.objetivo_detalle ?? null,
          experiencia_previa: data.experiencia_previa ?? null,
          experiencia_nivel: data.experiencia_nivel ?? null,
          entrena_fuerza_actualmente: data.entrena_fuerza_actualmente ?? null,
          experiencia_disciplina: data.experiencia_disciplina ?? null,
          dias_disponibles_semana: data.dias_disponibles_semana ?? null,
          minutos_por_sesion: data.minutos_por_sesion ?? null,
          tiene_lesiones: data.tiene_lesiones ?? null,
          zonas_lesion: data.zonas_lesion ?? [],
          molestias_o_lesiones_previas: data.molestias_o_lesiones_previas ?? null,
          equipamiento_disponible: data.equipamiento_disponible ?? null,
          lugar_entrenamiento: data.lugar_entrenamiento ?? null,
          lugar_detalle: data.lugar_detalle ?? null,
          respuestas_extra: data.respuestas_extra ?? {},
          completado_at: nowIso,
          updated_at: nowIso,
        };

        set({ cuestionarioInicial: fullRecord });

        const cuestEventId = `cuest-${Date.now()}`;
        useOfflineQueueStore.getState().enqueueEvent({
          id: cuestEventId,
          action: "UPSERT_CUESTIONARIO_INICIAL",
          payload: fullRecord,
        });

        try {
          // Sin señal no se llama a la red: el evento queda en cola para flushQueue().
          if (supabase && useOfflineQueueStore.getState().isOnline) {
            const { error } = await supabase
              .from("alumno_cuestionario_inicial")
              .upsert(filaCuestionarioInicial(fullRecord), { onConflict: "alumno_id", ignoreDuplicates: true });
            if (error) {
              console.warn("Aviso guardando cuestionario inicial en Supabase:", error.message);
            } else {
              // Confirmado por el servidor: no se reenvía en el próximo flushQueue().
              useOfflineQueueStore.getState().removeEvent(cuestEventId);
            }
          }
        } catch (err: any) {
          console.warn("Excepción guardando cuestionario inicial (guardado local offline):", err?.message || err);
        }

        return { success: true };
      },
      clearRpeValidationError: () => set({ rpeValidationError: null, rpeValidationExId: null }),
      clearRpeReminderNotification: () => set({ rpeReminderNotification: null }),

      updateSetField: (exerciseId, setNumber, field, value) => {
        set((state) => {
          const updatedExercises = state.currentSession.ejercicios.map((ej) => {
            if (ej.id !== exerciseId) return ej;
            const updatedSeries = ej.series.map((s) => {
              if (s.numero_serie !== setNumber) return s;
              const nextValue =
                field === "rpe_real"
                  ? normalizarRpeReal(value)
                  : typeof value === "number"
                    ? value
                    : s[field];
              const updatedSet: LiveWorkoutSet = { ...s, [field]: nextValue };
              // Recalcula 1RM en vivo cuando cambia peso o reps
              updatedSet.estimated1RM = calculateEpley1RM(
                field === "peso_kg" && typeof nextValue === "number" ? nextValue : updatedSet.peso_kg,
                field === "reps_hechas" && typeof nextValue === "number" ? nextValue : updatedSet.reps_hechas,
              );
              return updatedSet;
            });
            return { ...ej, series: updatedSeries };
          });

          return {
            currentSession: {
              ...state.currentSession,
              ejercicios: updatedExercises,
            },
          };
        });
      },

      updateSetType: (exerciseId, setNumber, type) => {
        set((state) => ({
          currentSession: {
            ...state.currentSession,
            ejercicios: state.currentSession.ejercicios.map((ej) => {
              if (ej.id !== exerciseId) return ej;
              return {
                ...ej,
                series: ej.series.map((s) =>
                  s.numero_serie === setNumber ? { ...s, set_type: type } : s
                ),
              };
            }),
          },
        }));
      },

      updateExerciseTipoSerie: (exerciseId, tipo_serie) => {
        set((state) => ({
          currentSession: {
            ...state.currentSession,
            ejercicios: state.currentSession.ejercicios.map((ej) => {
              if (ej.id !== exerciseId) return ej;
              return {
                ...ej,
                tipo_serie,
                series: ej.series.map((s) => ({
                  ...s,
                  set_type:
                    tipo_serie === "DROPSET"
                      ? "DROPSET"
                      : tipo_serie === "WARMUP"
                      ? "WARMUP"
                      : "NORMAL",
                })),
              };
            }),
          },
        }));
      },

      reportPainForSet: (exerciseId, setNumber, notes) => {
        set((state) => ({
          currentSession: {
            ...state.currentSession,
            ejercicios: state.currentSession.ejercicios.map((ej) => {
              if (ej.id !== exerciseId) return ej;
              return {
                ...ej,
                series: ej.series.map((s) =>
                  s.numero_serie === setNumber
                    ? { ...s, pain_reported: true, pain_notes: notes }
                    : s
                ),
              };
            }),
          },
        }));
      },

      reportarMolestia: async (datos) => {
        const state = get();
        const sintomas = Array.isArray(datos.sintomas) ? datos.sintomas : [];
        const nivel = nivelMolestia(datos.eva, sintomas);
        const notasLimpias = datos.notas?.trim() ? datos.notas.trim() : null;
        const numeroSerie =
          typeof datos.numeroSerie === "number" && datos.numeroSerie >= 1
            ? datos.numeroSerie
            : null;

        // Ley 25.326 (GOZS-1118): sin consentimiento de datos de salud, no escribir en molestias_sesion.
        if (esEscrituraDatosSaludBloqueada(state)) {
          return {
            id: nuevoUuid(),
            sesionId: state.currentSession.id,
            ejercicioEnRutinaId: datos.ejercicioEnRutinaId,
            ejercicioId: datos.ejercicioId,
            numeroSerie,
            zona: datos.zona,
            eva: datos.eva,
            sintomas,
            momento: datos.momento ?? null,
            notas: notasLimpias,
            nivel,
            reportadaAt: new Date().toISOString(),
            envio: "error",
          };
        }

        const molestia: MolestiaSesion = {
          id: nuevoUuid(),
          sesionId: state.currentSession.id,
          ejercicioEnRutinaId: datos.ejercicioEnRutinaId,
          ejercicioId: datos.ejercicioId,
          numeroSerie,
          zona: datos.zona,
          eva: datos.eva,
          sintomas,
          momento: datos.momento ?? null,
          notas: notasLimpias,
          nivel,
          reportadaAt: new Date().toISOString(),
          envio: "pendiente",
        };

        const severidadTexto =
          nivel === "alarma" || nivel === "alta"
            ? "AGUDO"
            : nivel === "moderada"
              ? "MODERADO"
              : "LEVE";
        const notesText = `[Dolor: ${severidadTexto}] ${molestia.zona}${
          sintomas.length > 0 ? ` (Síntomas: ${sintomas.join(", ")})` : ""
        }${notasLimpias ? ` - ${notasLimpias}` : ""}`;

        set((prev) => {
          const prevMolestias = prev.currentSession.molestias ?? [];
          const sinAnterior = prevMolestias.filter(
            (m) => m.ejercicioEnRutinaId !== molestia.ejercicioEnRutinaId,
          );

          return {
            ...(nivel === "alarma" ? { stopProtocolActive: true } : {}),
            currentSession: {
              ...prev.currentSession,
              molestias: [...sinAnterior, molestia],
              ejercicios:
                numeroSerie !== null
                  ? prev.currentSession.ejercicios.map((ej) => {
                      if (ej.id !== molestia.ejercicioEnRutinaId) return ej;
                      return {
                        ...ej,
                        series: ej.series.map((s) =>
                          s.numero_serie === numeroSerie
                            ? { ...s, pain_reported: true, pain_notes: notesText }
                            : s,
                        ),
                      };
                    })
                  : prev.currentSession.ejercicios,
            },
          };
        });

        await get().flushMolestiasPendientes();

        return (
          (get().currentSession.molestias ?? []).find((m) => m.id === molestia.id) ??
          molestia
        );
      },
  }) satisfies Partial<AthleteStoreState>;
