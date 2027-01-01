// Slice del store del alumno — partido de use-athlete-store.ts (GOZS-1128). API pública: "@/store/use-athlete-store".
import { diasDeSecuencia } from "@/lib/athlete-dias";
import { derivarEstadoSesionLocal, esEstadoSesionRetomable } from "@/lib/athlete/sesion-vigencia";
import { nuevoUuid } from "@/lib/athlete/uuid";
import { claveDia } from "@/lib/clases";
import { serieDeReferencia } from "@/lib/historial-ejercicio";
import { parseDefaultReps, parseTargetRpe, sortExercisesWithWarmupFirst } from "@/lib/routine-helpers";
import { isWarmup, normalizeSerieTipo } from "@/lib/serie-tipo";
import { ejercicioSinKilos } from "@/lib/ejercicio-sin-kilos";
import { calcular1RMHistorico, calcular1RMSerie, estimarPesoParaReps } from "@/lib/strength-metrics";
import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { supabase } from "@/lib/supabase/client";
import { getStorageUser } from "@/lib/user-storage";
import {
  bloqueValido,
  sincronizarAlumno,
  type BloqueChatSync,
  type BloqueConsentimientoSync,
  type BloqueDiasEntrenoSync,
  type BloqueDolorSync,
  type BloquePlanSync,
  type BloqueRachaSync,
  type BloqueSesionesSync,
  type BloqueSync,
} from "@/lib/athlete/sync-alumno";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { fetchPlanAlumno } from "@/services/plan-alumno-service";
import {
  elegirSesionEnCursoVigente,
  fetchSesionEnCursoAlumno,
  fetchSesionesRecientesAlumno,
  type SesionEnCursoRemota,
  type SesionFechaResumen,
} from "@/services/sesion-alumno-service";
import type { NivelVistaAlumno } from "@/types/database.types";
import { useChatStore } from "../use-chat-store";
import { useDiasEntrenoStore } from "../use-dias-entreno-store";
import { useOfflineQueueStore } from "../use-offline-queue";
import { actualizarPrimerAlumnoEnPlan, aplicarSeriesRemotasASesion, fusionarSesionesSemanaDesdeServidor, type PerfilConNombrePreferido, sincronizarUsaBarra } from "./helpers-sesion";
import { fusionarPendientesFueraDeSesion } from "./helpers-sync";
import { defaultSession } from "./sesion-default";
import { cancelarRefetchMiProgreso, reiniciarDedupUltimaVez } from "./slice-series-progreso";
import type { AthleteGet, AthleteSet, AthleteStoreState, LiveWorkoutExercise, LiveWorkoutSession, LiveWorkoutSet } from "./types";

let activeLoadPlanPromise: Promise<void> | null = null;
let lastPlanLoaded: { at: number; user: string | null } | null = null;

/**
 * GOZS-1421: true mientras corre `cargarPlanAlumno`. Esa carga decide la sesión efectiva (local o
 * EN_CURSO remota) y lee sus molestias al terminar, así que nadie más tiene que leerlas antes.
 */
export function hayCargaPlanEnCurso(): boolean {
  return activeLoadPlanPromise !== null;
}

/**
 * GOZS-1443: usuario con un cambio de plan avisado por Realtime que todavía no se aplicó (llegó con una
 * sesión en curso o sin red). Vive en memoria: si la app se cierra, la próxima apertura (T-12) lo trae.
 */
let cambioPlanPendientePara: string | null = null;

/** OPT-01: usuario para el que ya se usó la lectura vieja del chat porque faltó el bloque (1 vez por carga de la app). */
let respaldoChatPara: string | null = null;

/** Sesión abierta del alumno: el día está abierto o ya tiene series hechas (EN_CURSO). */
function haySesionEnCurso(get: AthleteGet, alumnoId: string): boolean {
  if (get().diaActivoId !== null) return true;
  return (
    derivarEstadoSesionLocal({
      session: get().currentSession,
      sessionStartedAt: get().sessionStartedAt,
      sesionesCompletadas: get().sesionesCompletadas,
      alumnoId,
      exigirUuid: true,
    }) === "EN_CURSO"
  );
}

export const crearSlicePlan = (set: AthleteSet, get: AthleteGet) =>
  ({
    atenderSenalPlan: () => {
      const usuario = getStorageUser();
      if (!usuario) return Promise.resolve();
      cambioPlanPendientePara = usuario;
      // Aplicar el plan nuevo sobre una sesión abierta la reiniciaría (día con otro id, descanso en
      // curso): se espera a que termine.
      if (haySesionEnCurso(get, usuario)) return Promise.resolve();
      return get().cargarPlanAlumno({ forzar: true });
    },

    cargarPlanAlumno: (opts) => {
      const cooldownMs = opts?.cooldownMs ?? 0;
      const usuarioActual = getStorageUser();
      const forzar =
        opts?.forzar === true ||
        (usuarioActual !== null &&
          cambioPlanPendientePara === usuarioActual &&
          !haySesionEnCurso(get, usuarioActual));
      if (forzar && activeLoadPlanPromise) {
        // La carga en curso pudo leer el plan antes del cambio: se repite al terminar.
        return activeLoadPlanPromise.then(() => get().cargarPlanAlumno({ forzar: true }));
      }
      if (
        !forzar &&
        cooldownMs > 0 &&
        get().planAlumno &&
        lastPlanLoaded &&
        lastPlanLoaded.user === getStorageUser() &&
        Date.now() - lastPlanLoaded.at < cooldownMs
      ) {
        return Promise.resolve();
      }
      if (activeLoadPlanPromise) return activeLoadPlanPromise;
      activeLoadPlanPromise = (async () => {
        const navegadorSinRed =
          typeof navigator !== "undefined" && navigator.onLine === false;
        if (navegadorSinRed) {
          if (get().planAlumno) {
            set({ cargandoPlan: false, errorPlan: false, errorPlanSinSenal: false });
            return;
          }
          set({ cargandoPlan: false, errorPlan: true, errorPlanSinSenal: true });
          return;
        }
        set({ cargandoPlan: true, errorPlan: false, errorPlanSinSenal: false });
        // GOZS-1403: molestias se leen 1 sola vez, para la sesión efectiva (local o EN_CURSO remota).
        let leerMolestiasAlFinal = false;
        // OPT-01 (GOZS-1652): bloque `dolor` del mismo pedido y la sesión para la que se pidió.
        let bloqueDolor: BloqueSync<BloqueDolorSync> | null = null;
        let dolorSesionPedida: string | null = null;
        let dolorPara: string | null = null;
        // Sesión EN_CURSO del servidor que quedó como actual (sus molestias pueden no venir en el bloque).
        let sesionRemotaAplicada: string | null = null;
        try {
          // GOZS-1255: la identidad la resuelve el llamador, sin red (usuario activo o sesión local).
          const alumnoId =
            getStorageUser() ?? (await supabase.auth.getSession()).data?.session?.user?.id ?? null;
          const onlineAlInicio = useOfflineQueueStore.getState().isOnline;
          const estadoPrevInicial = alumnoId
            ? derivarEstadoSesionLocal({
                session: get().currentSession,
                sessionStartedAt: get().sessionStartedAt,
                sesionesCompletadas: get().sesionesCompletadas,
                alumnoId,
                exigirUuid: true,
              })
            : "VACIA";

          // GOZS-1442: 1 viaje (`sync_alumno`) con la versión de cada bloque; vuelve solo lo que cambió.
          // Sin la RPC (PGRST202) o sin el bloque del plan, se usan las lecturas de siempre.
          // OPT-01 (escenario trampa): lo pendiente del teléfono (consentimiento, molestias) se envía
          // ANTES de leer; si no, el bloque llegaría sin esas filas. Con algo enviado no se reutiliza
          // una respuesta pedida antes del envío.
          let huboPendientes = false;
          if (alumnoId && onlineAlInicio) {
            const estado = get();
            huboPendientes =
              Boolean(estado.consentimientoDatosPendiente) ||
              estado.molestiasPendientesFueraDeSesion.some((m) => m.envio === "pendiente") ||
              (estado.currentSession.molestias ?? []).some((m) => m.envio === "pendiente");
            if (huboPendientes) {
              await Promise.all([
                estado.consentimientoDatosPendiente ? estado.sincronizarConsentimientoPendiente() : null,
                estado.flushMolestiasPendientes(),
              ]);
            }
          }
          dolorSesionPedida = get().currentSession.id;
          const sync =
            alumnoId && onlineAlInicio ? await sincronizarAlumno(alumnoId, { reusar: !forzar && !huboPendientes }) : null;
          const datosSync = sync?.ok ? sync.datos : null;

          // OPT-01: consentimiento y chat vienen en el mismo pedido. Sin el bloque (servidor sin la
          // migración, sin red o con error), la lectura de siempre, solo para ese bloque.
          const bloqueConsentimiento = bloqueValido<BloqueConsentimientoSync>(datosSync?.consentimiento, ["vigente"])
            ? datosSync!.consentimiento!
            : null;
          if (bloqueConsentimiento) get().aplicarBloqueConsentimiento(bloqueConsentimiento);
          else if (!get().consentimientoDatosCargado) void get().cargarConsentimientoDatos(alumnoId);
          if (alumnoId) {
            const bloqueChat = bloqueValido<BloqueChatSync>(datosSync?.chat, ["conversacion", "mensajes", "noLeidos"])
              ? datosSync!.chat!
              : null;
            if (bloqueChat) useChatStore.getState().aplicarBloqueChatAlumno(alumnoId, bloqueChat);
            else if (onlineAlInicio && respaldoChatPara !== alumnoId) {
              respaldoChatPara = alumnoId;
              void useChatStore.getState().syncWithSupabase(alumnoId);
            }
            // Días del alumno: vienen en el mismo pedido. Sin el bloque (servidor sin la migración,
            // sin red o con error) no hay lectura de respaldo: queda lo guardado en el teléfono.
            if (bloqueValido<BloqueDiasEntrenoSync>(datosSync?.diasEntreno, ["elegidos"])) {
              useDiasEntrenoStore.getState().aplicarBloque(alumnoId, datosSync!.diasEntreno!);
            }
          }
          bloqueDolor = bloqueValido<BloqueDolorSync>(datosSync?.dolor, ["sesionId", "filas"]) ? datosSync!.dolor! : null;
          dolorPara = alumnoId;
          const versionesPrevias = get().versionesSync;
          const versionesPropias = alumnoId && versionesPrevias?.usuario === alumnoId ? versionesPrevias : null;
          const bloquePlan = bloqueValido<BloquePlanSync>(datosSync?.plan, ["alumnos", "planes", "dias", "ejerciciosEnRutina", "ejercicios"])
            ? datosSync!.plan!
            : null;
          // `sinCambios` solo sirve si el plan guardado es el de esa versión y de este alumno.
          const planGuardado = get().planAlumno;
          const planDesdeSync: LiveSupabaseDataset | null = !bloquePlan
            ? null
            : bloquePlan.sinCambios
              ? versionesPropias?.plan === bloquePlan.version && planGuardado?.alumnos[0]?.id === alumnoId
                ? planGuardado
                : null
              : (({ version: _v, sinCambios: _s, ...dataset }) => dataset as LiveSupabaseDataset)(bloquePlan);
          const viaSync = planDesdeSync !== null;
          const bloqueSesiones =
            viaSync && bloqueValido<BloqueSesionesSync>(datosSync?.sesiones, ["recientes", "enCurso"]) ? datosSync!.sesiones! : null;
          const bloqueRacha = viaSync && bloqueValido<BloqueRachaSync>(datosSync?.racha, ["diamantes"]) ? datosSync!.racha! : null;

          // GOZS-1403: disparar en paralelo las lecturas independientes del árbol de plan.
          const planPromise = viaSync
            ? Promise.resolve(planDesdeSync)
            : alumnoId
              ? fetchPlanAlumno(alumnoId)
              : Promise.resolve(null);
          const sesionesRecientesPromise: Promise<SesionFechaResumen[] | null> | null = bloqueSesiones
            ? Promise.resolve(bloqueSesiones.sinCambios ? null : bloqueSesiones.recientes)
            : alumnoId && onlineAlInicio && typeof fetchSesionesRecientesAlumno === "function"
              ? Promise.resolve().then(() => fetchSesionesRecientesAlumno(alumnoId))
              : null;
          sesionesRecientesPromise?.catch(() => {});
          // La sesión en curso del servidor solo se aplica más abajo si la local no está EN_CURSO
          // (las series sin señal todavía en la cola mandan sobre el estado del servidor).
          const sesionEnCursoPromise: Promise<SesionEnCursoRemota | null> | null = bloqueSesiones
            ? Promise.resolve(bloqueSesiones.sinCambios ? null : elegirSesionEnCursoVigente(bloqueSesiones.enCurso))
            : alumnoId &&
                estadoPrevInicial !== "EN_CURSO" &&
                onlineAlInicio &&
                typeof fetchSesionEnCursoAlumno === "function"
              ? Promise.resolve().then(() => fetchSesionEnCursoAlumno(alumnoId))
              : null;
          sesionEnCursoPromise?.catch(() => {});
          let logrosDisparadosPara: string | null = null;
          if (bloqueRacha && alumnoId) {
            logrosDisparadosPara = alumnoId;
            if (!bloqueRacha.sinCambios) {
              const diamantes = Number(bloqueRacha.diamantes) || 0;
              set((state) => ({ diamantesRacha: Math.max(diamantes, state.ciclosLogroRegistrados.length) }));
            }
          } else if (alumnoId && onlineAlInicio && typeof get().cargarLogrosRacha === "function") {
            logrosDisparadosPara = alumnoId;
            void Promise.resolve(get().cargarLogrosRacha(alumnoId)).catch(() => {});
          }

          const plan = await planPromise;
          if (!plan) {
            if (!get().planAlumno) {
              const sinRed =
                !useOfflineQueueStore.getState().isOnline ||
                (typeof navigator !== "undefined" && navigator.onLine === false);
              set({ errorPlan: true, errorPlanSinSenal: sinRed });
            }
            return;
          }
          const pendiente = get().nombrePreferidoPendiente;
          const onboardingPendiente = get().onboardingCompletadoPendiente;
          const perfilAlumno = plan.alumnos[0] as PerfilConNombrePreferido | undefined;
          const planNormalizado = actualizarPrimerAlumnoEnPlan(plan, {
            ...(pendiente !== undefined ? { nombre_preferido: pendiente } : {}),
            ...(onboardingPendiente ? { onboarding_completado: true } : {}),
          });

          lastPlanLoaded = { at: Date.now(), user: getStorageUser() };
          if (forzar && cambioPlanPendientePara === alumnoId) cambioPlanPendientePara = null;
          const onboardingServidor = perfilAlumno?.onboarding_completado;
          const diasDelPlan = (planNormalizado ?? plan).dias;
          // GOZS-1711: un día que pasó a repetible ya no puede ser el elegido ni el sugerido de un cambio de día.
          const diaSugeridoActual = get().diaSugeridoId;
          const diaSugeridoObsoleto = Boolean(
            diaSugeridoActual && !diasDelPlan.some((d) => d.id === diaSugeridoActual && !d.repetible),
          );
          const diaElegidoActual = get().diaElegidoHoyId;
          const diaElegidoObsoleto = Boolean(
            diaElegidoActual && !diasDelPlan.some((d) => d.id === diaElegidoActual && !d.repetible),
          );
          set({
            planAlumno: planNormalizado,
            ...(pendiente === undefined
              ? { nombrePreferido: perfilAlumno?.nombre_preferido ?? null }
              : {}),
            ...(onboardingPendiente
              ? { onboardingCompletado: true }
              : typeof onboardingServidor === "boolean"
                ? { onboardingCompletado: onboardingServidor }
                : {}),
            ...(diaSugeridoObsoleto || diaElegidoObsoleto
              ? { diaSugeridoId: null, motivoCambioDia: null }
              : {}),
            ...(diaElegidoObsoleto ? { diaElegidoHoyId: null, diaElegidoFecha: null } : {}),
          });

          const studentId = plan.alumnos[0]?.id;
          // GH #808: cierre automático por inactividad (≥ 3 h) y, si el alumno está en el inicio
          // (o recargó), de la sesión EN_CURSO huérfana de un día que ya no figura en el plan.
          if (studentId) {
            get().cerrarSesionPendienteSiCorresponde(
              get().diaActivoId === null ? { planActivoDiaIds: diasDelPlan.map((d) => d.id) } : undefined,
            );
          }
          const prev = get().currentSession;
          const estadoPrev = studentId
            ? derivarEstadoSesionLocal({
                session: prev,
                sessionStartedAt: get().sessionStartedAt,
                sesionesCompletadas: get().sesionesCompletadas,
                alumnoId: studentId,
                exigirUuid: true,
              })
            : "VACIA";
          const sesionEnCursoActiva = esEstadoSesionRetomable(estadoPrev);
          const diaPerteneceAlPlan = diasDelPlan.some((d) => d.id === prev.dia_id);
          // GH #790: sesión EN_CURSO de un día que ya no está en el plan (cambio de plan): se preserva.
          if (estadoPrev === "EN_CURSO" && !diaPerteneceAlPlan) {
            if (plan.alumnos[0]) {
              const coachRecomendada =
                (plan.alumnos[0].nivel_vista_alumno as NivelVistaAlumno) || "SIMPLE";
              const eleccionAlumno = get().vistaElegidaPorAlumno;
              set({
                vistaRecomendadaCoach: coachRecomendada,
                nivelVistaAlumno: eleccionAlumno ?? coachRecomendada,
              });
            }
          } else {
            const diaEnCurso = sesionEnCursoActiva && diaPerteneceAlPlan ? prev.dia_id : undefined;
            const cargaOk = get().loadStudentSession(studentId, diaEnCurso);
            if (!cargaOk && plan.alumnos[0]) {
              const alumnoReal = plan.alumnos[0];
              const coachRecomendada =
                (alumnoReal.nivel_vista_alumno as NivelVistaAlumno) || "SIMPLE";
              const eleccionAlumno = get().vistaElegidaPorAlumno;
              set((state) => ({
                vistaRecomendadaCoach: coachRecomendada,
                nivelVistaAlumno: eleccionAlumno ?? coachRecomendada,
                ...(state.currentSession.studentId !== alumnoReal.id ||
                state.currentSession.id === defaultSession.id
                  ? {
                      currentSession: {
                        id: nuevoUuid(),
                        nombre_rutina: "",
                        fecha: claveDia(new Date()),
                        ejercicios: [],
                        studentName: alumnoReal.nombre_completo || "",
                        studentId: alumnoReal.id,
                        dia_id: "",
                        molestias: [],
                      },
                      diaActivoId: null,
                    }
                  : {}),
              }));
            }
          }
          leerMolestiasAlFinal = true;
          if (pendiente !== undefined) {
            void get().sincronizarNombrePreferidoPendiente();
          }
          if (onboardingPendiente) {
            void get().sincronizarOnboardingPendiente();
          }
          if (get().consentimientoDatosPendiente) {
            void get().sincronizarConsentimientoPendiente();
          }
          const puedeLeerRecientes =
            Boolean(studentId) &&
            useOfflineQueueStore.getState().isOnline &&
            typeof fetchSesionesRecientesAlumno === "function";
          const puedeLeerEnCurso =
            Boolean(studentId) &&
            estadoPrev !== "EN_CURSO" &&
            useOfflineQueueStore.getState().isOnline &&
            typeof fetchSesionEnCursoAlumno === "function";

          const [sesionesRemotas, sesionRemota] = await Promise.all([
            puedeLeerRecientes && studentId
              ? studentId === alumnoId && sesionesRecientesPromise
                ? sesionesRecientesPromise
                : fetchSesionesRecientesAlumno(studentId)
              : Promise.resolve(null),
            puedeLeerEnCurso && studentId
              ? studentId === alumnoId && sesionEnCursoPromise
                ? sesionEnCursoPromise
                : fetchSesionEnCursoAlumno(studentId)
              : Promise.resolve(null),
          ]);

          if (sesionesRemotas !== null) {
            set((state) => ({
              fechasSesionesServidor: sesionesRemotas.map((s) => s.fecha),
              sesionesCompletadas: fusionarSesionesSemanaDesdeServidor(
                state.sesionesCompletadas,
                sesionesRemotas,
              ),
            }));
          }

          if (
            puedeLeerEnCurso &&
            studentId &&
            sesionRemota &&
            sesionRemota.dia_id &&
            diasDelPlan.some((d) => d.id === sesionRemota.dia_id) &&
            !get().sesionesCompletadas.some((s) => s.id === sesionRemota.id) &&
            !get().currentSession.ejercicios.some((ej) => ej.series.some((s) => s.completada))
          ) {
            const cargaRemotaOk = get().loadStudentSession(
              studentId,
              sesionRemota.dia_id,
              sesionRemota.motivo_cambio_dia,
              sesionRemota.dia_sugerido_id,
            );
            if (cargaRemotaOk) {
              sesionRemotaAplicada = sesionRemota.id;
              const hidratada = aplicarSeriesRemotasASesion(get().currentSession, sesionRemota);
              set({
                currentSession: hidratada.session,
                sessionStartedAt: hidratada.sessionStartedAt,
              });
            }
          }
          if (
            studentId &&
            logrosDisparadosPara !== studentId &&
            useOfflineQueueStore.getState().isOnline
          ) {
            void get().cargarLogrosRacha(studentId);
          }
          // GOZS-1442: las versiones se guardan recién con los bloques aplicados (mismo usuario).
          if (viaSync && alumnoId && studentId === alumnoId && getStorageUser() === alumnoId) {
            const previas = versionesPropias ?? { usuario: alumnoId, plan: null, sesiones: null, racha: null };
            set({
              versionesSync: {
                usuario: alumnoId,
                plan: bloquePlan!.version,
                sesiones: bloqueSesiones ? bloqueSesiones.version : previas.sesiones,
                racha: bloqueRacha ? bloqueRacha.version : previas.racha,
                consentimiento: bloqueConsentimiento ? bloqueConsentimiento.version : (previas.consentimiento ?? null),
                dolor: previas.dolor ?? null,
              },
            });
          }
        } catch (err) {
          console.warn("No se pudo cargar el plan del alumno (se conserva el cacheado):", err);
          if (!get().planAlumno) {
            const sinRed =
              !useOfflineQueueStore.getState().isOnline ||
              (typeof navigator !== "undefined" && navigator.onLine === false) ||
              (err instanceof Error && /fetch|network|offline|internet/i.test(err.message));
            set({ errorPlan: true, errorPlanSinSenal: sinRed });
          }
        } finally {
          if (leerMolestiasAlFinal) {
            // OPT-01: el bloque `dolor` sirve solo si es de la sesión que quedó efectiva; si no (o si
            // faltó), la lectura de siempre. Las molestias locales pendientes mandan en los dos caminos.
            // Una sesión que esta carga recién creó en el teléfono (uuid nuevo, ni la pedida ni la remota)
            // no puede tener molestias en el servidor: no hace falta leerla.
            const sesionActual = get().currentSession.id;
            const sesionNuevaLocal =
              bloqueDolor !== null && sesionActual !== dolorSesionPedida && sesionActual !== sesionRemotaAplicada;
            const aplicado =
              sesionNuevaLocal ||
              (bloqueDolor !== null && dolorSesionPedida === sesionActual && get().aplicarBloqueDolor(bloqueDolor));
            const v = get().versionesSync;
            if (dolorPara && v?.usuario === dolorPara && getStorageUser() === dolorPara) {
              const dolor = aplicado && !sesionNuevaLocal ? bloqueDolor!.version : null;
              if ((v.dolor ?? null) !== dolor) set({ versionesSync: { ...v, dolor } });
            }
            if (!aplicado) void get().cargarMolestiasDeSesion(sesionActual);
          }
          set({ cargandoPlan: false });
        }
      })().finally(() => {
        activeLoadPlanPromise = null;
      });
      return activeLoadPlanPromise;
    },

    loadStudentSession: (_studentId, diaId, motivo = null, diaSugeridoId = null) => {
      const data = get().planAlumno;
      const student = data?.alumnos[0];
      const plan = data?.planes[0];
      if (!data || !student || !plan) return false;

      const dias = data.dias.filter((d) => d.plan_id === plan.id).sort((a, b) => a.orden - b.orden);
      if (dias.length === 0) return false;

      const selectedDia =
        (diaId ? dias.find((d) => d.id === diaId) : undefined) ?? diasDeSecuencia(dias)[0] ?? dias[0];
      if (!selectedDia) return false;

      const ejRutinaList = data.ejerciciosEnRutina.filter((er) => er.dia_id === selectedDia.id).sort(
        (a, b) => a.orden - b.orden,
      );

      if (ejRutinaList.length === 0) return false;

      const mappedExercises: LiveWorkoutExercise[] = ejRutinaList.map((er, idx) => {
        const ejMaestro = data.ejercicios.find((e) => e.id === er.ejercicio_id);
        const seriesCount = typeof er.series === "number" && er.series > 0 ? er.series : 3;
        const ultimaVezEjercicio = get().ultimaVez?.[er.ejercicio_id];
        const marcasEjercicio = get().marcas?.[er.ejercicio_id];
        const rmHistorico = calcular1RMHistorico({
          ultimaVez: ultimaVezEjercicio,
          marcas: marcasEjercicio,
        });
        const rpePrescripto =
          er.rpe_objetivo !== null &&
          er.rpe_objetivo !== undefined &&
          String(er.rpe_objetivo).trim() !== ""
            ? er.rpe_objetivo
            : null;

        const tipoMedicion = (er as any).tipo_medicion === "TIEMPO" ? "TIEMPO" : "REPS";
        const tiempoObjetivo = typeof (er as any).tiempo_objetivo_segundos === "number"
          ? (er as any).tiempo_objetivo_segundos
          : null;
        const esUnilateral = Boolean((er as any).es_unilateral);
        const planSetType = normalizeSerieTipo((er as any).tipo_serie);
        const sinKilos = ejercicioSinKilos(ejMaestro);

        const sets: LiveWorkoutSet[] = Array.from({ length: seriesCount }, (_, sIdx) => {
          const numeroSerie = sIdx + 1;
          const reps = tipoMedicion === "TIEMPO"
            ? (tiempoObjetivo ?? parseDefaultReps(er.repeticiones, numeroSerie))
            : parseDefaultReps(er.repeticiones, numeroSerie);
          const refSet = ultimaVezEjercicio ? serieDeReferencia(ultimaVezEjercicio, numeroSerie) : null;
          let defaultPeso = 0;
          if (isWarmup(planSetType) || sinKilos) {
            defaultPeso = 0;
          } else if (tipoMedicion === "TIEMPO") {
            defaultPeso = refSet?.peso_kg ?? 0;
          } else if (refSet && refSet.reps_hechas === reps) {
            defaultPeso = refSet.peso_kg;
          } else if (rmHistorico !== null) {
            const rpeSerie = parseTargetRpe(rpePrescripto, numeroSerie);
            defaultPeso = estimarPesoParaReps(rmHistorico, reps, { rpeObjetivo: rpeSerie });
          }
          return {
            numero_serie: numeroSerie,
            peso_kg: defaultPeso,
            reps_hechas: reps,
            rpe_real: null,
            completada: false,
            estimated1RM: calcular1RMSerie(defaultPeso, reps),
            set_type: planSetType,
          };
        });

        return {
          id: er.id || `ej-${idx + 1}`,
          ejercicio_id: er.ejercicio_id,
          codigo: ejMaestro?.codigo || null,
          nombre: ejMaestro?.nombre || `Ejercicio #${idx + 1}`,
          musculos_principales: ejMaestro?.musculos_principales || [],
          descanso_segundos: er.descanso_segundos || 60,
          descanso_max_segundos: er.descanso_max_segundos ?? null,
          rpe_objetivo: er.rpe_objetivo || 8,
          rpe_objetivo_prescripto: rpePrescripto,
          repeticiones_objetivo: er.repeticiones || "10-12",
          series: sets,
          url_video: ejMaestro?.url_video || null,
          url_video_2: ejMaestro?.url_video_2 || null,
          comentario: er.notas || ejMaestro?.comentario || null,
          notas: er.notas || ejMaestro?.comentario || null,
          tempo: er.tempo || undefined,
          tempo_activo: Boolean((er as any).tempo_activo),
          force_rpe_required: Boolean((er as any).force_rpe_required),
          es_superserie: Boolean(er.es_superserie),
          grupo_superserie: er.grupo_superserie ?? null,
          tipo_serie: (er as any).tipo_serie,
          tipo_medicion: tipoMedicion,
          tiempo_objetivo_segundos: tiempoObjetivo,
          es_unilateral: esUnilateral,
          usa_barra: Boolean(ejMaestro?.usa_barra),
          sin_kilos: sinKilos,
        };
      });

      const sortedExercises = sortExercisesWithWarmupFirst(mappedExercises);

      // GH #808: una sesión ≥ 3 h sin series se cierra con lo registrado antes de abrir el día limpio.
      get().cerrarSesionPendienteSiCorresponde();
      const prev = get().currentSession;
      const estadoPrev = derivarEstadoSesionLocal({
        session: prev,
        sessionStartedAt: get().sessionStartedAt,
        sesionesCompletadas: get().sesionesCompletadas,
        alumnoId: student.id,
        exigirUuid: true,
      });
      const esMismaSesionEnCurso =
        prev.dia_id === selectedDia.id && esEstadoSesionRetomable(estadoPrev);

      const hasCompletedSets = esMismaSesionEnCurso && estadoPrev === "EN_CURSO";

      const newSession: LiveWorkoutSession = {
        id: esMismaSesionEnCurso ? prev.id : nuevoUuid(),
        nombre_rutina: `${student.nombre_completo}: ${selectedDia.nombre}`,
        fecha: esMismaSesionEnCurso && prev.fecha ? prev.fecha : claveDia(new Date()),
        ejercicios: hasCompletedSets
          ? sincronizarUsaBarra(prev.ejercicios, sortedExercises)
          : sortedExercises,
        studentName: student.nombre_completo,
        studentId: student.id,
        dia_id: selectedDia.id,
        dia_sugerido_id:
          diaSugeridoId ?? (hasCompletedSets ? (prev.dia_sugerido_id ?? null) : null),
        motivo_cambio_dia:
          motivo ?? (hasCompletedSets ? (prev.motivo_cambio_dia ?? null) : null),
        // Al retomar la misma sesión en curso se conservan sus molestias (no se pierden de la vista).
        molestias: esMismaSesionEnCurso ? (prev.molestias ?? []) : [],
      };

      const coachRecomendada =
        (student.nivel_vista_alumno as NivelVistaAlumno) || "SIMPLE";
      const eleccionAlumno = get().vistaElegidaPorAlumno;
      const vistaEfectiva = eleccionAlumno ?? coachRecomendada;

      set((prev) => ({
        molestiasPendientesFueraDeSesion: esMismaSesionEnCurso
          ? prev.molestiasPendientesFueraDeSesion
          : fusionarPendientesFueraDeSesion(
              prev.molestiasPendientesFueraDeSesion,
              prev.currentSession.molestias,
            ),
        currentSession: newSession,
        diaActivoId: prev.diaActivoId ? selectedDia.id : null,
        // GH #775: el inicio solo se conserva si la sesión retomada ya tiene series hechas.
        sessionStartedAt: hasCompletedSets ? prev.sessionStartedAt : null,
        diaElegidoHoyId: null,
        diaElegidoFecha: null,
        ...(diaSugeridoId === null && motivo === null && !hasCompletedSets
          ? { diaSugeridoId: null, motivoCambioDia: null }
          : {}),
        vistaRecomendadaCoach: coachRecomendada,
        nivelVistaAlumno: vistaEfectiva,
        seriesRecordIds: esMismaSesionEnCurso ? prev.seriesRecordIds : [],
        sessionPRs: esMismaSesionEnCurso ? prev.sessionPRs : [],
        restTimer: {
          isActive: false,
          isPaused: false,
          secondsRemaining: 0,
          totalSeconds: 0,
          exerciseName: "",
          setNumber: 0,
        },
      }));

      return true;
    },

    resetSessionToDefaults: () => {
      cancelarRefetchMiProgreso();
      reiniciarDedupUltimaVez();
      olvidarIdentidadAlumno();
      const eleccionAlumno = get().vistaElegidaPorAlumno;
      set((prev) => ({
        molestiasPendientesFueraDeSesion: fusionarPendientesFueraDeSesion(
          prev.molestiasPendientesFueraDeSesion,
          prev.currentSession.molestias,
        ),
        currentSession: defaultSession,
        vistaRecomendadaCoach: "SIMPLE",
        nivelVistaAlumno: eleccionAlumno ?? "SIMPLE",
        stopProtocolActive: false,
        molestiaEnvioError: null,
        molestiasErrorRegistradoIds: [],
        diaActivoId: null,
        sessionStartedAt: null,
        ejercicioAbiertoId: null,
        diaElegidoHoyId: null,
        diaElegidoFecha: null,
        diaSugeridoId: null,
        motivoCambioDia: null,
        seriesRecordIds: [],
        sessionPRs: [],
        restTimer: {
          isActive: false,
          isPaused: false,
          secondsRemaining: 0,
          totalSeconds: 0,
          exerciseName: "",
          setNumber: 0,
        },
      }));
    },
  }) satisfies Partial<AthleteStoreState>;
