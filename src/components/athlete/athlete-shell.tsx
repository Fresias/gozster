"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  DEFAULT_ATHLETE_ID,
  esDescansoVisible,
  PLAN_REVALIDATE_COOLDOWN_MS,
  repararSesionesNoUuid,
  useAthleteStore,
} from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import {
  activarUsuarioStorage,
  leerUsuarioIdDesdeCookieSupabase,
  resetStores,
  resolverUsuarioSesionLocal,
} from "@/lib/session-scope";
import { getStorageUser, setStorageUser } from "@/lib/user-storage";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import { createClient } from "@/lib/supabase/browser";
import { AthleteThemeButton } from "@/components/athlete/athlete-theme-button";
import { AthleteBottomNav } from "@/components/athlete/athlete-bottom-nav";
import { useChatStore } from "@/store/use-chat-store";
import { useDiasEntrenoStore } from "@/store/use-dias-entreno-store";
import { DiasEntrenoSheet } from "@/components/athlete/dias-entreno-sheet";
import { cn } from "@/lib/utils";
import { Check, ClipboardList, LogOut, MessageSquare, PlaneAndroid, PlaneIos, Settings, Trophy } from "@/components/athlete/icons";
import { ConfiguracionAlumnoSheet } from "@/components/athlete/configuracion-alumno-sheet";
import { ConfirmarCerrarSesionSheet } from "@/components/athlete/confirmar-cerrar-sesion";
import { AvisoVersionNueva } from "@/components/athlete/athlete-sw-shell";
import { detectPhoneOS, type PhoneOS } from "@/components/athlete/instalar-app-card";
import { esConsentimientoVigente } from "@/lib/legal/consentimiento-datos";
import { usePresencia } from "@/components/athlete/use-presencia";
import { useCuestionarioPendiente } from "@/components/athlete/cuestionario-inicial-gate";
import { usarCanalAlumno } from "@/lib/athlete/canales-realtime";
import { protegerRaizDelHistorial } from "@/lib/athlete/historial-pestanas";
import { useFabCede } from "@/components/athlete/use-fab-cede";

const SERIES_SET_ACTIONS = new Set(["WORKOUT_SET_COMPLETED", "WORKOUT_SET_UPDATED"]);

/**
 * Decide si ocultar navegación inferior y FAB de chat (rutina, ejercicio, cierre, onboarding, cuestionario).
 */
export function debeOcultarNavegacion(params: {
  pathname: string;
  onboardingCompletado: boolean;
  consentimientoVigente?: boolean;
  diaActivoId: string | null;
  ejercicioAbiertoId: string | null;
  cierreAbierto: boolean;
  cuestionarioAbierto: boolean;
  /** GOZS-1495: cuestionario pedido por el coach y sin enviar (bloquea la app). */
  cuestionarioPendiente?: boolean;
}): boolean {
  if (params.consentimientoVigente === false) return true;
  if (params.cuestionarioPendiente) return true;
  if (!params.onboardingCompletado && params.pathname === "/athlete") return true;
  if (params.cierreAbierto) return true;
  if (params.cuestionarioAbierto || params.pathname.startsWith("/athlete/cuestionario")) {
    return true;
  }
  if (
    params.pathname === "/athlete" &&
    (params.diaActivoId !== null || params.ejercicioAbiertoId !== null)
  ) {
    return true;
  }
  return false;
}

export interface EstadoChipRed {
  texto: string;
  ariaLabel: string;
  esOff: boolean;
}

/**
 * Calcula texto, etiqueta accesible y estilo del chip de red v7 (4 estados).
 */
export function estadoChipRed(
  isOnline: boolean,
  pendingSeriesCount: number,
  syncingSeriesCount: number,
): EstadoChipRed {
  if (syncingSeriesCount > 0) {
    const palabra = syncingSeriesCount === 1 ? "serie" : "series";
    const texto = `Enviando ${syncingSeriesCount} ${palabra}…`;
    return { texto, ariaLabel: texto, esOff: true };
  }
  if (!isOnline) {
    if (pendingSeriesCount > 0) {
      const palabra = pendingSeriesCount === 1 ? "serie" : "series";
      const texto = `Sin señal · ${pendingSeriesCount} ${palabra}`;
      const guardadas = pendingSeriesCount === 1 ? "serie guardada" : "series guardadas";
      return {
        texto,
        ariaLabel: `Sin señal, ${pendingSeriesCount} ${guardadas} en el teléfono`,
        esOff: true,
      };
    }
    return {
      texto: "Sin señal · se guarda igual",
      ariaLabel: "Sin señal · se guarda igual",
      esOff: true,
    };
  }
  return { texto: "Online", ariaLabel: "Online", esOff: false };
}

export interface IndicadorEstadoRedProps {
  isOnline: boolean;
  pendingSeriesCount: number;
  syncingSeriesCount: number;
  phoneOsOverride?: PhoneOS;
  initialPopoverOpen?: boolean;
}

/**
 * Indicador mínimo Online / Modo avión (1 ícono 18×18 px en botón 44×44 px) + popover explicativo.
 */
export function IndicadorEstadoRed({
  isOnline,
  pendingSeriesCount,
  syncingSeriesCount,
  phoneOsOverride,
  initialPopoverOpen = false,
}: IndicadorEstadoRedProps) {
  const chip = estadoChipRed(isOnline, pendingSeriesCount, syncingSeriesCount);
  const [phoneOS, setPhoneOS] = React.useState<PhoneOS>(() => phoneOsOverride ?? detectPhoneOS());
  const [popoverOpen, setPopoverOpen] = React.useState(initialPopoverOpen);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    setPhoneOS(phoneOsOverride ?? detectPhoneOS());
  }, [phoneOsOverride]);

  React.useEffect(() => {
    if (!popoverOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (wrapRef.current && event.target instanceof Node && !wrapRef.current.contains(event.target)) {
        setPopoverOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPopoverOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [popoverOpen]);

  const activeOs = phoneOsOverride ?? phoneOS;
  const PlaneIcon = activeOs === "android" ? PlaneAndroid : PlaneIos;

  return (
    <div ref={wrapRef} className="a-net-wrap">
      <button
        ref={buttonRef}
        type="button"
        data-testid="chip-red"
        aria-label={chip.ariaLabel}
        aria-expanded={popoverOpen}
        aria-haspopup="dialog"
        onClick={() => setPopoverOpen((prev) => !prev)}
        className={cn("a-net-btn", chip.esOff && "a-off", !isOnline && "a-sin")}
      >
        {isOnline ? (
          <span className="a-net-dot" aria-hidden="true" data-testid="online-dot-icon" />
        ) : (
          <PlaneIcon
            width={18}
            height={18}
            className="a-i"
            data-testid={activeOs === "android" ? "plane-icon-android" : "plane-icon-ios"}
          />
        )}
        {!isOnline && (
          <span className="a-net-txt" aria-hidden="true" data-testid="chip-red-texto">
            Sin señal
          </span>
        )}
      </button>

      {popoverOpen && (
        <div
          role="dialog"
          aria-label="Estado de conexión"
          className="a-net-popover"
          data-testid="network-status-popover"
        >
          <div className="a-net-pop-row">
            <span className="a-net-pop-ic" aria-hidden="true">
              <span className="a-net-pop-dot" />
            </span>
            <div>
              <b className="a-t-bs block">En línea</b>
              <small className="a-t-sec a-muted">
                Tus series se guardan y sincronizan al instante.
              </small>
            </div>
          </div>

          <div className="a-net-pop-row">
            <span className="a-net-pop-ic" aria-hidden="true">
              <PlaneIcon width={15} height={15} className="a-i" />
            </span>
            <div>
              <b className="a-t-bs block">Modo avión</b>
              <small className="a-t-sec a-muted">
                Entrenás igual: se guarda en el teléfono y se envía al volver.
              </small>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ControlesSesion({
  isOnline,
  pendingSeriesCount,
  syncingSeriesCount,
  puedeIrAStudio = false,
  mostrarConfiguracion = false,
}: {
  isOnline: boolean;
  pendingSeriesCount: number;
  syncingSeriesCount: number;
  /** GOZS-1530: entrenador/admin con «También entrena» vuelve a Studio desde su app de alumno. */
  puedeIrAStudio?: boolean;
  /** GOZS-1593: Configuración en el encabezado de toda vista, salvo durante un entrenamiento. */
  mostrarConfiguracion?: boolean;
}) {
  const [configAbierta, setConfigAbierta] = React.useState(false);
  const [confirmarLogoutAbierto, setConfirmarLogoutAbierto] = React.useState(false);
  const configBtnRef = React.useRef<HTMLButtonElement>(null);
  const logoutBtnRef = React.useRef<HTMLButtonElement>(null);
  const [logoutDesdeConfig, setLogoutDesdeConfig] = React.useState(false);

  return (
    <>
      <IndicadorEstadoRed
        isOnline={isOnline}
        pendingSeriesCount={pendingSeriesCount}
        syncingSeriesCount={syncingSeriesCount}
      />
      {puedeIrAStudio && (
        <Link href="/studio" className="a-icon-btn" aria-label="Ir a Studio" data-testid="athlete-ir-a-studio">
          <ClipboardList width={18} height={18} className="a-i" />
          <span className="sr-only">Ir a Studio</span>
        </Link>
      )}
      <AthleteThemeButton />
      {mostrarConfiguracion && (
        <button
          ref={configBtnRef}
          type="button"
          onClick={() => setConfigAbierta(true)}
          className="a-icon-btn"
          aria-label="Configuración"
          data-testid="athlete-config-btn"
        >
          <Settings width={18} height={18} className="a-i" />
        </button>
      )}
      <button
        ref={logoutBtnRef}
        type="button"
        onClick={() => {
          setLogoutDesdeConfig(false);
          setConfirmarLogoutAbierto(true);
        }}
        className="a-icon-btn"
        aria-label="Cerrar sesión"
        data-testid="athlete-cerrar-sesion-btn"
      >
        <LogOut width={18} height={18} className="a-i" />
        <span className="sr-only">Cerrar Sesión</span>
      </button>
      <ConfiguracionAlumnoSheet
        isOpen={configAbierta && mostrarConfiguracion}
        onClose={() => {
          setConfigAbierta(false);
          configBtnRef.current?.focus();
        }}
        onCerrarSesion={() => {
          setConfigAbierta(false);
          setLogoutDesdeConfig(true);
          setConfirmarLogoutAbierto(true);
        }}
        onAbrirDiasEntreno={() => {
          // Primero se cierra Configuración y el foco vuelve a su botón: la hoja de días lo devuelve ahí.
          setConfigAbierta(false);
          configBtnRef.current?.focus();
          useDiasEntrenoStore.getState().abrirHoja();
        }}
      />
      <DiasEntrenoSheet />
      <ConfirmarCerrarSesionSheet
        isOpen={confirmarLogoutAbierto}
        onClose={() => {
          setConfirmarLogoutAbierto(false);
          (logoutDesdeConfig ? configBtnRef : logoutBtnRef).current?.focus();
        }}
      />
    </>
  );
}

function esErrorRedAuth(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: string; status?: number; message?: string };
  if (err.name === "AuthRetryableFetchError") return true;
  if (err.status === 0) return true;
  if (typeof err.message === "string" && /fetch|network|offline|internet/i.test(err.message)) {
    return true;
  }
  return false;
}

export async function activarYSincronizarAlAbrir(alActivar?: () => void): Promise<void> {
  let avisado = false;
  const avisarActivacion = () => {
    if (avisado) return;
    avisado = true;
    alActivar?.();
  };
  try {
    const client = createClient();
    const estaOnline = typeof navigator === "undefined" || navigator.onLine !== false;
    let userId: string | null = null;
    let falloDeRed = !estaOnline;

    if (estaOnline) {
      // Única validación en vivo de la carga (GOZS-1254): el resto reutiliza esta identidad.
      const validacion = obtenerIdentidadAlumno(client, { revalidar: true });
      // T-09: mientras `GET /auth/v1/user` viaja, lo guardado en el teléfono se muestra con la
      // identidad de la cookie local (sin red). La validación decide después si se queda.
      const idLocal = leerUsuarioIdDesdeCookieSupabase();
      if (idLocal) {
        await activarUsuarioStorage(idLocal);
        avisarActivacion();
      }
      const res = await validacion;
      userId = res.userId;
      if (!userId && (res.excepcion || esErrorRedAuth(res.error))) {
        falloDeRed = true;
      }
      if (idLocal && !userId && !falloDeRed) {
        // Sesión revocada o vencida con la cookie todavía presente: lo mostrado sale de pantalla.
        // Lo guardado no se borra (es del alumno); `cerrarSesion()` es quien purga.
        setStorageUser(null);
        resetStores();
        // DEC-2: la sesión no vale → el alumno va a /login y vuelve a /athlete al entrar.
        if (typeof window !== "undefined" && window.location) {
          window.location.replace("/login?redirectTo=/athlete");
        }
        return;
      }
    }

    if (!userId && falloDeRed) {
      userId = await resolverUsuarioSesionLocal(client);
    }

    if (userId) {
      await activarUsuarioStorage(userId);
    }
    avisarActivacion();
    if (typeof navigator === "undefined" || navigator.onLine !== false) {
      // OPT-01 (GOZS-1652): el arranque lee en 1 pedido (`sync_alumno` con los bloques consentimiento,
      // dolor y chat). Acá solo salen las escrituras pendientes; `cargarPlanAlumno` las espera antes
      // de leer. El plan se pide desde acá para que cualquier ruta de /athlete reciba esos bloques.
      void useAthleteStore.getState().cargarPlanAlumno({ cooldownMs: PLAN_REVALIDATE_COOLDOWN_MS });
      const tareas: Promise<unknown>[] = [
        useAthleteStore.getState().sincronizarNombrePreferidoPendiente(),
        useAthleteStore.getState().sincronizarOnboardingPendiente(),
        useAthleteStore.getState().sincronizarConsentimientoPendiente(),
      ];
      if (useOfflineQueueStore.getState().pendingEvents.length > 0) {
        tareas.push(useOfflineQueueStore.getState().flushQueue());
      }
      if (userId) {
        tareas.push(
          // Las molestias de la sesión efectiva las aplica `cargarPlanAlumno` al final (bloque `dolor`).
          useAthleteStore.getState().flushMolestiasPendientes(),
          useAthleteStore.getState().sincronizarVideosPendientes(userId),
        );
      }
      await Promise.all(tareas);
    } else {
      await useAthleteStore.getState().cargarConsentimientoDatos(userId);
    }
  } catch {
    // Silencioso en modo offline o sin sesión
    avisarActivacion();
    await useAthleteStore.getState().cargarConsentimientoDatos();
  }
}

export async function manejarReconexionOnline(flushQueue: () => Promise<void>): Promise<void> {
  let userId = getStorageUser();
  if (!userId) {
    try {
      const { userId: authId } = await obtenerIdentidadAlumno(createClient());
      if (authId) {
        userId = authId;
        // Solo activar/rehidratar storage si el store en memoria todavía está sin inicializar
        // (p. ej. tras un F5 offline donde activarYSincronizarAlAbrir no pudo correr).
        const { planAlumno, currentSession, consentimientoDatosPendiente } =
          useAthleteStore.getState();
        if (!planAlumno && (!currentSession.studentId || currentSession.studentId === DEFAULT_ATHLETE_ID)) {
          await activarUsuarioStorage(userId);
          repararSesionesNoUuid();
          if (consentimientoDatosPendiente && !useAthleteStore.getState().consentimientoDatosPendiente) {
            useAthleteStore.setState({
              consentimientoDatosPendiente,
              consentimientoDatos: {
                version: consentimientoDatosPendiente.version,
                acepta_tratamiento: consentimientoDatosPendiente.acepta_tratamiento,
                acepta_datos_salud: consentimientoDatosPendiente.acepta_datos_salud,
                aceptado_at: consentimientoDatosPendiente.aceptado_at,
                revocado_at: null,
              },
              consentimientoDatosCargado: true,
            });
          }
        }
      }
    } catch {
      // Silencioso si no hay sesión activa
    }
  }
  const flushPromise = flushQueue();
  void useAthleteStore.getState().sincronizarNombrePreferidoPendiente();
  void useAthleteStore.getState().sincronizarOnboardingPendiente();
  const consentimientoPromise = useAthleteStore.getState().sincronizarConsentimientoPendiente();
  if (userId) {
    await useAthleteStore.getState().sincronizarVideosPendientes(userId);
  }
  await Promise.all([flushPromise, consentimientoPromise]);
}

export function AthleteShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/athlete";
  const { isOnline, pendingEvents, setOnlineStatus, flushQueue } = useOfflineQueueStore();
  const restTimerActive = useAthleteStore(
    (s) => s.mostrarTimerDescanso !== false && esDescansoVisible(s.restTimer),
  );
  const onboardingCompletado = useAthleteStore((s) => s.onboardingCompletado);
  const puedeIrAStudio = useAthleteStore((s) => {
    const perfil = s.planAlumno?.alumnos[0];
    return Boolean(perfil && perfil.rol !== "ALUMNO" && perfil.tambien_entrena === true);
  });
  const consentimientoDatos = useAthleteStore((s) => s.consentimientoDatos);
  const consentimientoDatosCargado = useAthleteStore((s) => s.consentimientoDatosCargado);
  const consentimientoModalAbierto = useAthleteStore((s) => s.consentimientoModalAbierto);
  const diaActivoId = useAthleteStore((s) => s.diaActivoId);
  const ejercicioAbiertoId = useAthleteStore((s) => s.ejercicioAbiertoId);
  const cierreAbierto = useAthleteStore((s) => s.cierreAbierto);
  const cuestionarioAbierto = useAthleteStore((s) => s.cuestionarioAbierto);
  const cuestionarioPendiente = useCuestionarioPendiente();
  const toastSesion = useAthleteStore((s) => s.toastSesion);
  const { item: toastVisible, saliendo: toastSaliendo } = usePresencia(toastSesion, "--a-mo-sale-corta-dur");
  const setToastSesion = useAthleteStore((s) => s.setToastSesion);
  const planAlumnoId = useAthleteStore((s) => s.planAlumno?.alumnos[0]?.id);
  const sessionStudentId = useAthleteStore((s) =>
    s.currentSession.studentId && s.currentSession.studentId !== DEFAULT_ATHLETE_ID
      ? s.currentSession.studentId
      : undefined,
  );
  const [authUserId, setAuthUserId] = React.useState<string | null>(() => getStorageUser());
  const resolvedAlumnoId = authUserId || planAlumnoId || sessionStudentId || undefined;
  const { getUnreadStaffCount, isAthleteChatOpen, setAthleteChatOpen } = useChatStore();
  const unreadChatCount = getUnreadStaffCount(resolvedAlumnoId);
  const reparadoRef = React.useRef(false);
  const queueSyncingCount = useOfflineQueueStore((s) => s.syncingSeriesCount);
  const isSyncingSession = useAthleteStore((s) => s.syncingSessionId !== null);

  const consentimientoVigente = consentimientoModalAbierto
    ? false
    : !consentimientoDatosCargado || esConsentimientoVigente(consentimientoDatos);

  const ocultarNav = debeOcultarNavegacion({
    pathname,
    onboardingCompletado,
    consentimientoVigente,
    diaActivoId,
    ejercicioAbiertoId,
    cierreAbierto,
    cuestionarioAbierto,
    cuestionarioPendiente,
  });

  // GOZS-1701: Atrás desde la primera pantalla no sale de la app.
  React.useEffect(() => protegerRaizDelHistorial(), []);

  // GOZS-1888: el botón de chat no tapa «Empezar Día» (ni otra acción con data-fab-cede).
  const muestraFab = !ocultarNav && pathname === "/athlete";
  const fabRef = React.useRef<HTMLButtonElement>(null);
  const fabCede = useFabCede(fabRef, muestraFab) && !isAthleteChatOpen;

  const pendingSeriesCount = React.useMemo(
    () => pendingEvents.filter((ev) => SERIES_SET_ACTIONS.has(ev.action)).length,
    [pendingEvents],
  );
  const syncingSeriesCount = queueSyncingCount || (isSyncingSession ? pendingSeriesCount : 0);

  // Aísla la persistencia local por usuario: se rehidrata solo con los datos del alumno autenticado.
  React.useEffect(() => {
    let active = true;
    const repararUnaVez = () => {
      if (reparadoRef.current) return;
      reparadoRef.current = true;
      repararSesionesNoUuid();
    };
    void activarYSincronizarAlAbrir(repararUnaVez).then(() => {
      const storedUser = getStorageUser();
      if (active && storedUser) {
        setAuthUserId(storedUser);
        return;
      }
      void obtenerIdentidadAlumno(createClient()).then(({ userId }) => {
        if (active && userId) {
          setAuthUserId(userId);
        }
      });
    });
    return () => {
      active = false;
    };
  }, []);

  // OPT-01 (GOZS-1652): en el arranque el chat llega en el bloque `chat` de `sync_alumno`; se relee
  // entero solo cuando vuelve la señal (no en el primer montaje): se escucha la transición de la cola.
  React.useEffect(() => {
    if (!resolvedAlumnoId) return;
    return useOfflineQueueStore.subscribe((estado, previo) => {
      if (estado.isOnline && !previo.isOnline) void useChatStore.getState().syncWithSupabase(resolvedAlumnoId);
    });
  }, [resolvedAlumnoId]);

  // OPT-18: la suscripción a Realtime (public.mensajes) depende solo del alumno; perder y recuperar la
  // conexión no cierra el canal (realtime-js reconecta solo). Al reabrirse tras la pestaña oculta,
  // resincroniza el chat.
  React.useEffect(() => {
    if (!resolvedAlumnoId) return;
    return usarCanalAlumno(resolvedAlumnoId, "chat", (reapertura) => {
      if (reapertura) void useChatStore.getState().syncWithSupabase(resolvedAlumnoId);
      return useChatStore.getState().subscribeToRealtime(resolvedAlumnoId);
    });
  }, [resolvedAlumnoId]);

  React.useEffect(() => {
    if (!toastSesion) return;
    const timer = window.setTimeout(() => {
      setToastSesion(null);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [toastSesion, setToastSesion]);

  React.useEffect(() => {
    setOnlineStatus(navigator.onLine);
    // GOZS-1403: el flush y la lectura inicial de molestias corren una única vez en activarYSincronizarAlAbrir.
    const handleOnline = () => {
      setOnlineStatus(true);
      void manejarReconexionOnline(flushQueue);
      void useAthleteStore.getState().flushMolestiasPendientes();
      if (!useAthleteStore.getState().planAlumno) {
        void useAthleteStore.getState().cargarPlanAlumno();
      }
    };
    const handleOffline = () => setOnlineStatus(false);
    const flushAlSalir = () => {
      if (navigator.onLine !== false && useOfflineQueueStore.getState().pendingEvents.length > 0) {
        void flushQueue();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushAlSalir();
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("pagehide", flushAlSalir);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("pagehide", flushAlSalir);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [setOnlineStatus, flushQueue]);

  return (
    <div
      className={cn(
        "theme-athlete a-app bg-background text-foreground",
        restTimerActive && "a-has-rest",
        ocultarNav && "a-no-nav",
      )}
    >
      <div className="a-scroll">
        <header className="a-ahead">
          <Link
            href="/athlete"
            aria-label="GOZS Athlete, ir al inicio"
            className="inline-flex min-h-11 items-center"
          >
            <img src="/brand/gozs-logo-negro.png" alt="" className="a-logo dark:hidden" />
            <img src="/brand/gozs-logo-blanco.png" alt="" className="a-logo hidden dark:block" />
          </Link>
          <ControlesSesion
            isOnline={isOnline}
            pendingSeriesCount={pendingSeriesCount}
            syncingSeriesCount={syncingSeriesCount}
            puedeIrAStudio={puedeIrAStudio}
            mostrarConfiguracion={!ocultarNav}
          />
        </header>
        <AvisoVersionNueva />

        <main key={pathname} className="a-route mt-3 space-y-4" inert={cuestionarioPendiente || undefined}>
          {children}
        </main>
      </div>

      {!ocultarNav && <AthleteBottomNav />}
      {muestraFab && (
        <button
          ref={fabRef}
          type="button"
          onClick={() => setAthleteChatOpen(!isAthleteChatOpen)}
          aria-expanded={isAthleteChatOpen}
          aria-controls="athlete-chat-drawer"
          aria-label={
            unreadChatCount === 0
              ? "Chat con el coach"
              : unreadChatCount === 1
                ? "Chat con el coach, 1 mensaje nuevo"
                : `Chat con el coach, ${unreadChatCount} mensajes nuevos`
          }
          className="a-fab"
          data-cede={fabCede ? "" : undefined}
          data-testid="athlete-chat-fab"
        >
          <MessageSquare width={24} height={24} className="a-i" />
          {unreadChatCount > 0 && (
            <b
              data-testid="unread-chat-badge"
              aria-label={`${unreadChatCount} mensajes no leídos del equipo GOZS`}
            >
              {unreadChatCount}
            </b>
          )}
        </button>
      )}
      {toastVisible && (
        <div
          role="status"
          aria-live="polite"
          data-testid="toast-sesion"
          data-saliendo={toastSaliendo ? "" : undefined}
          className={cn(
            "a-toast a-t-sec a-show",
            toastVisible.tipo === "ok" && "a-ok",
            toastVisible.tipo === "rec" && "a-rec",
          )}
        >
          {toastVisible.tipo === "ok" && (
            <span className="a-tic">
              <Check width={16} height={16} className="a-i" />
            </span>
          )}
          {toastVisible.tipo === "rec" && (
            <span className="a-tic">
              <Trophy width={16} height={16} className="a-i" />
            </span>
          )}
          <span>{toastVisible.mensaje}</span>
        </div>
      )}
    </div>
  );
}
