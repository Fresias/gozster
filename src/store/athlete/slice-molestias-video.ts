// Slice del store del alumno — partido de use-athlete-store.ts (GOZS-1128). API pública: "@/store/use-athlete-store".
import { type MolestiaSesion, type MomentoMolestia, nivelMolestia, type ZonaArticular } from "@/lib/athlete/molestias";
import { normalizarRpeReal } from "@/lib/athlete/registro-series-mapper";
import { esUuid } from "@/lib/athlete/uuid";
import { extensionDeArchivoVideo, normalizarEnlaceVideo, validarArchivoVideo } from "@/lib/athlete/video-serie";
import { eliminarVideoPendiente, encolarVideo, reintentarVideoPendiente, type SetVideoSnapshot, subirPendientes } from "@/lib/athlete/video-subida";
import { esEscrituraDatosSaludBloqueada } from "@/lib/legal/consentimiento-datos";
import { isWarmup, isWorkingSet, normalizeSerieTipo } from "@/lib/serie-tipo";
import { calculateEpley1RM } from "@/lib/strength-metrics";
import { supabase } from "@/lib/supabase/client";
import { getStorageUser } from "@/lib/user-storage";
import { haySenal, programarFlushColaSiOnline, useOfflineQueueStore } from "../use-offline-queue";
import { cambioDiaDeSesion, construirOpcionesSubidaVideo, esAlumnoRealId, reencolarSerieCompletadaConVideo, resolverAlumnoIdParaEscritura, SIN_ALUMNO_ID_MSG } from "./helpers-sesion";
import { backoffMolestias, enviarMolestiaRpc, MOLESTIA_ENVIO_ERROR_MSG } from "./helpers-sync";
import type { AthleteGet, AthleteSet, AthleteStoreState, LiveWorkoutSet } from "./types";

let activeFlushMolestiasPromise: Promise<void> | null = null;
const cargasMolestiasEnCurso = new Map<string, Promise<void>>();

/**
 * Fusiona las molestias del servidor de una sesión con las locales: una local que no llegó al
 * servidor o sigue pendiente manda (no se apaga el protocolo de alarma). La usan la lectura suelta
 * y el bloque `dolor` de `sync_alumno` (OPT-01).
 */
function fusionarMolestiasRemotas(
  prev: AthleteStoreState,
  targetSesionId: string,
  data: any[],
): AthleteStoreState | Partial<AthleteStoreState> {
  if (prev.currentSession.id !== targetSesionId) return prev;
  const remotas: MolestiaSesion[] = data.map((row: any) => {
    const eva = typeof row.eva === "number" ? row.eva : 5;
    const sintomas = Array.isArray(row.sintomas_alarma) ? row.sintomas_alarma : [];
    return {
      id: row.id,
      sesionId: row.sesion_id ?? targetSesionId,
      ejercicioEnRutinaId: row.ejercicio_en_rutina_id ?? row.ejercicio_id,
      ejercicioId: row.ejercicio_id,
      numeroSerie: typeof row.numero_serie === "number" ? row.numero_serie : null,
      zona: row.zona_articular as ZonaArticular,
      eva,
      sintomas,
      momento: (row.momento_aparicion as MomentoMolestia | null) ?? null,
      notas: row.notas_alumno ?? null,
      nivel: nivelMolestia(eva, sintomas),
      reportadaAt: row.created_at ?? new Date().toISOString(),
      envio: "enviada",
    };
  });
  const merged = new Map<string, MolestiaSesion>();
  for (const r of remotas) {
    merged.set(r.id, r);
  }
  for (const local of prev.currentSession.molestias ?? []) {
    const existente = merged.get(local.id);
    if (!existente || local.envio === "pendiente") {
      merged.set(local.id, local);
    }
  }
  const lista = Array.from(merged.values());
  const hayAlarma = lista.some((m) => m.nivel === "alarma");
  return {
    ...(hayAlarma ? { stopProtocolActive: true } : {}),
    currentSession: {
      ...prev.currentSession,
      molestias: lista,
    },
  };
}

export const crearSliceMolestiasVideo = (set: AthleteSet, get: AthleteGet) =>
  ({
    flushMolestiasPendientes: async () => {
      if (activeFlushMolestiasPromise) {
        await activeFlushMolestiasPromise;
      }

      const haySenal =
        useOfflineQueueStore.getState().isOnline &&
        (typeof navigator === "undefined" || navigator.onLine !== false);
      if (!haySenal || !supabase) {
        backoffMolestias.reset();
        return;
      }
      if (esEscrituraDatosSaludBloqueada(get())) {
        backoffMolestias.reset();
        return;
      }

      const run = async () => {
        const snapshot = get();
        const pendientesFuera = snapshot.molestiasPendientesFueraDeSesion.filter(
          (m) => m.envio === "pendiente",
        );
        const pendientesEnSesion = (snapshot.currentSession.molestias ?? []).filter(
          (m) => m.envio === "pendiente",
        );
        const cola = [...pendientesFuera, ...pendientesEnSesion];
        if (cola.length === 0) {
          backoffMolestias.reset();
          return;
        }

        let quedoPendiente = false;
        for (const m of cola) {
          const actual = get();
          const diaId =
            m.sesionId === actual.currentSession.id
              ? (actual.currentSession.dia_id ?? null)
              : (actual.sesionesCompletadas.find((s) => s.id === m.sesionId)?.dia_id ??
                null);
          const yaRegistrado = actual.molestiasErrorRegistradoIds.includes(m.id);

          const res = await enviarMolestiaRpc(
            m,
            diaId,
            actual.currentSession.studentId ?? null,
            yaRegistrado,
          );

          if (res.estado === "pendiente") {
            if (res.missingSchema || res.registrarError) {
              set((prev) => ({
                ...(res.missingSchema
                  ? { molestiaEnvioError: MOLESTIA_ENVIO_ERROR_MSG }
                  : {}),
                ...(res.registrarError &&
                !prev.molestiasErrorRegistradoIds.includes(m.id)
                  ? {
                      molestiasErrorRegistradoIds: [
                        ...prev.molestiasErrorRegistradoIds,
                        m.id,
                      ],
                    }
                  : {}),
              }));
            }
            quedoPendiente = true;
            break;
          }

          const envio = res.estado;
          set((prev) => {
            const nuevasFuera = prev.molestiasPendientesFueraDeSesion.filter(
              (item) => item.id !== m.id,
            );
            const nuevasEnSesion = (prev.currentSession.molestias ?? []).map((item) =>
              item.id === m.id ? { ...item, envio } : item,
            );
            const quedanPendientes =
              nuevasFuera.some((item) => item.envio === "pendiente") ||
              nuevasEnSesion.some((item) => item.envio === "pendiente");
            const tieneErrorPermanente = nuevasEnSesion.some(
              (item) => item.envio === "error",
            );

            return {
              molestiasPendientesFueraDeSesion: nuevasFuera,
              molestiaEnvioError:
                envio === "error"
                  ? MOLESTIA_ENVIO_ERROR_MSG
                  : !quedanPendientes && !tieneErrorPermanente
                    ? null
                    : prev.molestiaEnvioError,
              molestiasErrorRegistradoIds:
                envio === "enviada"
                  ? prev.molestiasErrorRegistradoIds.filter((id) => id !== m.id)
                  : res.registrarError &&
                      !prev.molestiasErrorRegistradoIds.includes(m.id)
                    ? [...prev.molestiasErrorRegistradoIds, m.id]
                    : prev.molestiasErrorRegistradoIds,
              currentSession: {
                ...prev.currentSession,
                molestias: nuevasEnSesion,
              },
            };
          });
        }
        if (quedoPendiente) backoffMolestias.programar();
        else backoffMolestias.reset();
      };

      activeFlushMolestiasPromise = run().finally(() => {
        activeFlushMolestiasPromise = null;
      });
      await activeFlushMolestiasPromise;
    },

    cargarMolestiasDeSesion: async (sesionId) => {
      const targetSesionId = sesionId ?? get().currentSession.id;
      if (!esUuid(targetSesionId) || !supabase) return;

      const haySenal =
        useOfflineQueueStore.getState().isOnline &&
        (typeof navigator === "undefined" || navigator.onLine !== false);
      if (!haySenal) return;

      const enCurso = cargasMolestiasEnCurso.get(targetSesionId);
      if (enCurso) return enCurso;

      const promesa = (async () => {
        try {
          const { data, error } = await (supabase as any)
            .from("alumno_historial_dolor")
            .select(
              "id, sesion_id, ejercicio_en_rutina_id, ejercicio_id, numero_serie, zona_articular, eva, sintomas_alarma, momento_aparicion, notas_alumno, created_at",
            )
            .eq("sesion_id", targetSesionId);

          if (error || !Array.isArray(data)) return;
          if (get().currentSession.id !== targetSesionId) return;

          set((prev) => fusionarMolestiasRemotas(prev, targetSesionId, data));
        } catch {
          // Silencioso en modo offline
        }
      })().finally(() => {
        if (cargasMolestiasEnCurso.get(targetSesionId) === promesa) {
          cargasMolestiasEnCurso.delete(targetSesionId);
        }
      });
      cargasMolestiasEnCurso.set(targetSesionId, promesa);
      return promesa;
    },

    aplicarBloqueDolor: (bloque) => {
      const sesionId = get().currentSession.id;
      if (bloque.sinCambios) return true;
      if (bloque.sesionId !== sesionId || !Array.isArray(bloque.filas)) return false;
      set((prev) => fusionarMolestiasRemotas(prev, sesionId, bloque.filas));
      return true;
    },

    adjuntarVideoASerie: async (ejercicioEnRutinaId, numeroSerie, origen) => {
      const state = get();
      const session = state.currentSession;
      const targetExercise = session.ejercicios.find((e) => e.id === ejercicioEnRutinaId);
      const targetSet = targetExercise?.series.find((s) => s.numero_serie === numeroSerie);
      if (!targetExercise || !targetSet) return "invalido";

      const alumnoId = resolverAlumnoIdParaEscritura(state, session);
      if (!alumnoId) {
        useOfflineQueueStore.getState().setSyncError(SIN_ALUMNO_ID_MSG);
        set({ toastSesion: { mensaje: SIN_ALUMNO_ID_MSG, tipo: "neutral" } });
        return "invalido";
      }
      const ejercicioId = targetExercise.ejercicio_id ?? targetExercise.id;

      if (origen.tipo === "enlace") {
        const urlNormalizada = normalizarEnlaceVideo(origen.url);
        if (!urlNormalizada) return "invalido";
        set((prev) => ({
          currentSession: {
            ...prev.currentSession,
            ejercicios: prev.currentSession.ejercicios.map((ej) => {
              if (ej.id !== ejercicioEnRutinaId) return ej;
              return {
                ...ej,
                series: ej.series.map((s) =>
                  s.numero_serie === numeroSerie
                    ? { ...s, video_url: urlNormalizada, videoEstado: "listo" }
                    : s,
                ),
              };
            }),
          },
        }));
        if (targetSet.completada) {
          reencolarSerieCompletadaConVideo(
            session,
            targetExercise,
            targetSet,
            urlNormalizada,
            alumnoId,
          );
        }
        await eliminarVideoPendiente({
          alumnoId,
          sesionId: session.id,
          ejercicioId,
          numeroSerie,
        });
        return "ok";
      }

      const validacion = await validarArchivoVideo(origen.file);
      if (validacion !== "ok") return validacion;

      const ext = extensionDeArchivoVideo(origen.file);
      const setSnapshot: SetVideoSnapshot | undefined = targetSet.completada
        ? {
            diaId: session.dia_id,
            exerciseId: targetExercise.id,
            exerciseName: targetExercise.nombre,
            pesoKg: targetSet.peso_kg,
            reps: targetSet.reps_hechas,
            rpe: normalizarRpeReal(targetSet.rpe_real),
            setType: normalizeSerieTipo(targetSet.set_type ?? targetExercise.tipo_serie),
            painReported: targetSet.pain_reported || false,
            painNotes: targetSet.pain_notes || null,
            estimated1RM:
              targetSet.estimated1RM ?? calculateEpley1RM(targetSet.peso_kg, targetSet.reps_hechas),
            completedAt: targetSet.completedAt ?? new Date().toISOString(),
            atipica: Boolean(targetSet.atipica),
          }
        : undefined;

      await encolarVideo(
        {
          alumnoId,
          sesionId: session.id,
          ejercicioId,
          ejercicioEnRutinaId,
          numeroSerie,
          blob: origen.file,
          ext,
          setSnapshot,
        },
        construirOpcionesSubidaVideo(set, get),
      );

      return "ok";
    },

    quitarVideoDeSerie: (ejercicioEnRutinaId, numeroSerie) => {
      const state = get();
      const session = state.currentSession;
      const targetExercise = session.ejercicios.find((e) => e.id === ejercicioEnRutinaId);
      const targetSet = targetExercise?.series.find((s) => s.numero_serie === numeroSerie);
      if (!targetExercise || !targetSet) return;

      const alumnoId = resolverAlumnoIdParaEscritura(state, session);
      if (!alumnoId) {
        useOfflineQueueStore.getState().setSyncError(SIN_ALUMNO_ID_MSG);
        set({ toastSesion: { mensaje: SIN_ALUMNO_ID_MSG, tipo: "neutral" } });
        return;
      }
      const ejercicioId = targetExercise.ejercicio_id ?? targetExercise.id;

      set((prev) => ({
        currentSession: {
          ...prev.currentSession,
          ejercicios: prev.currentSession.ejercicios.map((ej) => {
            if (ej.id !== ejercicioEnRutinaId) return ej;
            return {
              ...ej,
              series: ej.series.map((s) =>
                s.numero_serie === numeroSerie
                  ? { ...s, video_url: null, videoEstado: "ninguno" }
                  : s,
              ),
            };
          }),
        },
      }));

      void eliminarVideoPendiente({
        alumnoId,
        sesionId: session.id,
        ejercicioId,
        numeroSerie,
      });

      if (targetSet.completada) {
        reencolarSerieCompletadaConVideo(session, targetExercise, targetSet, null, alumnoId);
      }
    },

    reintentarVideoDeSerie: async (ejercicioEnRutinaId, numeroSerie) => {
      const state = get();
      const session = state.currentSession;
      const targetExercise = session.ejercicios.find((e) => e.id === ejercicioEnRutinaId);
      const targetSet = targetExercise?.series.find((s) => s.numero_serie === numeroSerie);
      if (!targetExercise || !targetSet) return;

      const alumnoId = resolverAlumnoIdParaEscritura(state, session);
      if (!alumnoId) {
        useOfflineQueueStore.getState().setSyncError(SIN_ALUMNO_ID_MSG);
        set({ toastSesion: { mensaje: SIN_ALUMNO_ID_MSG, tipo: "neutral" } });
        return;
      }
      const ejercicioId = targetExercise.ejercicio_id ?? targetExercise.id;

      await reintentarVideoPendiente(
        { alumnoId, sesionId: session.id, ejercicioId, numeroSerie },
        construirOpcionesSubidaVideo(set, get),
      );
    },

    sincronizarVideosPendientes: async (alumnoIdArg) => {
      const alumnoId =
        esAlumnoRealId(alumnoIdArg) ??
        esAlumnoRealId(getStorageUser()) ??
        resolverAlumnoIdParaEscritura(get(), get().currentSession);
      if (!alumnoId) return;
      await subirPendientes(alumnoId, construirOpcionesSubidaVideo(set, get));
    },

    attachVideoForSet: (exerciseId, setNumber, videoUrl) => {
      void get().adjuntarVideoASerie(exerciseId, setNumber, {
        tipo: "enlace",
        url: videoUrl,
      });
    },

    applyWarmupSetsToExercise: (exerciseId, warmupSets) => {
      set((state) => ({
        currentSession: {
          ...state.currentSession,
          ejercicios: state.currentSession.ejercicios.map((ej) => {
            if (ej.id !== exerciseId) return ej;
            // Conservar calentamientos ya completados si los hubiera, descartar calentamientos pendientes previos para evitar duplicación
            const completedWarmups = ej.series.filter(
              (s) => isWarmup(s.set_type) && s.completada
            );
            const effectiveSets = ej.series.filter(
              (s) => isWorkingSet(s.set_type)
            );

            // Crear series de calentamiento con set_type = 'W'
            const wSets: LiveWorkoutSet[] = warmupSets.map((w, idx) => ({
              numero_serie: completedWarmups.length + idx + 1,
              peso_kg: w.peso_kg,
              reps_hechas: w.reps,
              rpe_real: null,
              completada: false,
              estimated1RM: calculateEpley1RM(w.peso_kg, w.reps),
              set_type: "W",
            }));

            const allWarmups = [...completedWarmups, ...wSets];
            // Re-numerar las series efectivas
            const existingSets = effectiveSets.map((s, idx) => ({
              ...s,
              numero_serie: allWarmups.length + idx + 1,
            }));

            return {
              ...ej,
              series: [...allWarmups, ...existingSets],
            };
          }),
        },
      }));
    },

    registerWarmupSet: (exerciseId, warmup) => {
      const state = get();
      const targetExercise = state.currentSession.ejercicios.find(
        (e) => e.id === exerciseId
      );
      if (!targetExercise) return;

      const completedAt = new Date().toISOString();
      const rpeReal = normalizarRpeReal(warmup.rpe_real);
      const estimated1RM = calculateEpley1RM(warmup.peso_kg, warmup.reps);

      const existingWarmups = targetExercise.series.filter(
        (s) => isWarmup(s.set_type)
      );
      const effectiveSets = targetExercise.series.filter(
        (s) => isWorkingSet(s.set_type)
      );

      const newWarmupSet: LiveWorkoutSet = {
        numero_serie: existingWarmups.length + 1,
        peso_kg: warmup.peso_kg,
        reps_hechas: warmup.reps,
        rpe_real: rpeReal,
        completada: true,
        completedAt,
        estimated1RM,
        set_type: "W",
      };

      const allWarmups = [...existingWarmups, newWarmupSet].map((s, idx) => ({
        ...s,
        numero_serie: idx + 1,
      }));

      const renumberedEffective = effectiveSets.map((s, idx) => ({
        ...s,
        numero_serie: allWarmups.length + idx + 1,
      }));

      const updatedSeries = [...allWarmups, ...renumberedEffective];

      set((prevState) => ({
        sessionStartedAt: prevState.sessionStartedAt ?? Date.now(),
        currentSession: {
          ...prevState.currentSession,
          ejercicios: prevState.currentSession.ejercicios.map((ej) =>
            ej.id === exerciseId ? { ...ej, series: updatedSeries } : ej
          ),
        },
      }));

      useOfflineQueueStore.getState().enqueueEvent({
        id: `set-warmup-${exerciseId}-${newWarmupSet.numero_serie}-${Date.now()}`,
        action: "WORKOUT_SET_COMPLETED",
        payload: {
          sessionId: state.currentSession.id,
          alumnoId: resolverAlumnoIdParaEscritura(state, state.currentSession) ?? undefined,
          diaId: state.currentSession.dia_id,
          ...cambioDiaDeSesion(state.currentSession),
          ejercicioId: targetExercise.ejercicio_id ?? exerciseId,
          exerciseId,
          exerciseName: targetExercise.nombre,
          setNumber: newWarmupSet.numero_serie,
          pesoKg: warmup.peso_kg,
          reps: warmup.reps,
          rpe: rpeReal,
          setType: "W",
          painReported: false,
          painNotes: null,
          videoUrl: null,
          estimated1RM,
          completedAt,
        },
      });
      programarFlushColaSiOnline();
    },
  }) satisfies Partial<AthleteStoreState>;
