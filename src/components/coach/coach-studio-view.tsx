"use client";

import * as React from "react";
import { ViewTransition } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { abrirFichaEnUrl, PARAM_ALUMNO, scrollListaGuardado, volverDeFicha } from "@/lib/ficha-en-url";
import { useCoachStudioStore, type CoachStudioTab } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { BusinessKpiStrip } from "@/components/coach/business-kpi-strip";
import { Segmented } from "@/components/ui/segmented";
import {
  calcularPeriodoMesEnCurso,
  mapearRpcAKpis,
  obtenerKpisNegocio,
  puedeVerMontos,
  crearKpisNegocioVacios,
  type TipoRangoPeriodo,
  type KpisNegocio,
} from "@/lib/kpis-negocio";
import { clienteNavegadorSiCargado, obtenerClienteNavegador, type ClienteSupabase } from "@/lib/supabase/perezoso";
import { cerrarPorSesionVencida, esSesionVencida } from "@/lib/sesion-vencida";
import { precargarFichaAlumno, StudentDetailDiferida } from "@/components/coach/student-detail-diferida";
import { adelantarFichaAlumno } from "@/lib/intencion-studio";
import { ParaRevisarHoy } from "@/components/coach/para-revisar-hoy";
import {
  type DolorActivo,
  type EstadoDolor,
  molestiasActivasCache,
  seleccionarDolorActivoAlumno,
} from "@/lib/dolor";
import { esAlumnoNuevo } from "@/lib/alumno-nuevo";
import { planActivoDirectorio } from "@/lib/plan-activo-directorio";
import { fechaLarga } from "@/lib/fechas-ar";
import { useDemoAlertEstados } from "@/components/coach/critical-alerts-store";
import { type CriticalAlert } from "@/components/coach/critical-alerts-data";
import { Plus, MoreHorizontal, CloudOff, Eye, WhatsApp } from "@/components/ui/icons-iniciales";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Chip, ChipButton } from "@/components/ui/chip";
import { PageHeader } from "@/components/ui/page-header";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { esAlumno } from "@/lib/es-alumno";
import { StudioButton, StudioInput } from "@/components/coach/glass";
import { contarCuotasVencidasDataset, useCobrosStore } from "@/store/use-cobros-store";
import { useInicioStudioSync } from "@/store/use-inicio-studio-sync";
import {
  claveKpisNegocio,
  periodoKpis,
  faltaParaVencerKpis,
  useKpisNegocioCache,
  vigilarCambiosDeKpis,
} from "@/store/use-kpis-negocio-cache";
import { datasetYaHidratado, hidratarStudioUnaVez } from "@/lib/studio-hidratacion";
import { puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import { estaDeBaja } from "@/lib/baja-alumno";

import type { LiveSupabaseDataset, AlumnoEstancado } from "@/services/alumnos-service";
import { FILTRO_INICIAL_DIRECTORIO, type FiltroDirectorio, type SemillaDirectorio } from "@/services/vista-alumnos-service";
import { claveConteoAlumnos, claveVistaAlumnos, semillaConsumida, useVistaAlumnos } from "@/store/use-vista-alumnos";
import { mapaEstadoCobros, resolverEstadoCuotaDirectorio, type EstadoCobroAlumno } from "@/lib/estado-cuota-directorio";
import type { Perfil } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";
import { claveDia, } from "@/lib/hora-gimnasio";
import { elegirConversacionChat } from "@/store/chat-store-registro";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";
import { idUsuarioValidado } from "@/lib/identidad-alumno";
import { CUOTA } from "@/lib/estado-cuota";
import { cuotaDeServidor, type ContextoColumnasAlumnos } from "@/components/coach/directorio/columnas-alumnos";
import { TablaAlumnos } from "@/components/coach/directorio/tabla-alumnos";
import { cuentaPorVencer, filasPorVencer, queryFiltroGestion, type PagoGestion } from "@/lib/gestion-alumnos";
import { pedirCobroDeAlumno } from "@/lib/pedir-cobro";
import type { CuotaPendiente } from "@/lib/pendientes-hoy";

// GOZS-1403: modales, drawers y ChatFab diferidos con next/dynamic fuera del chunk inicial de Inicio.
// GOZS-1444: cada modal diferido lleva su propio límite (`loading: () => null`). Sin él, mientras baja su
// chunk el modal suspende hasta el límite de carga de la sección (`ConDatos`) y la página entera vuelve al
// esqueleto (y pierde el foco) al abrirlo en la primera carga.
const AssignPlanModal = dynamic(() =>
  import("@/components/coach/assign-plan-modal").then((m) => m.AssignPlanModal),
  { loading: () => null },
);
// ADR-007 T07 (GOZS-1545): las rutinas asignables (genéricas + mías + de otros alumnos) se arman
// dentro del chunk del modal: ni el armado ni el catálogo de genéricas viajan en el JS inicial.
const AssignRoutinePreviewModal = dynamic(
  () =>
    Promise.all([
      import("@/components/coach/assign-routine-preview-modal"),
      import("@/lib/rutinas-asignables"),
    ]).then(([modal, asignables]) => {
      type PropsModal = React.ComponentProps<typeof modal.AssignRoutinePreviewModal>;
      function AsignarRutinaConAsignables({
        datosRutinas,
        ...props
      }: Omit<PropsModal, "rutinas"> & {
        datosRutinas: Parameters<typeof asignables.construirRutinasAsignables>[0];
      }) {
        const alumnoId = props.alumno?.id;
        const rutinas = React.useMemo(
          () => (alumnoId ? asignables.construirRutinasAsignables(datosRutinas, alumnoId) : []),
          [datosRutinas, alumnoId],
        );
        return <modal.AssignRoutinePreviewModal {...props} rutinas={rutinas} />;
      }
      return AsignarRutinaConAsignables;
    }),
  { loading: () => null },
);
const AthletePreviewModal = dynamic(() =>
  import("@/components/coach/athlete-preview-modal").then((m) => m.AthletePreviewModal),
  { loading: () => null },
);
const InviteStudentModal = dynamic(() =>
  import("@/components/coach/invite-student-modal").then((m) => m.InviteStudentModal),
  { loading: () => null },
);
const HistoricalLoadsDrawer = dynamic(() =>
  import("@/components/coach/historical-loads-drawer").then((m) => m.HistoricalLoadsDrawer),
  { loading: () => null },
);
const ChatFab = dynamic(() =>
  import("@/components/coach/chat-fab").then((m) => m.ChatFab),
);
const RoutineBuilderModal = dynamic(() =>
  import("@/components/coach/routine-builder/routine-builder-modal").then((m) => m.RoutineBuilderModal),
  { loading: () => null },
);
const QuickSwapModal = dynamic(() =>
  import("@/components/coach/quick-swap-modal").then((m) => m.QuickSwapModal),
  { loading: () => null },
);
const WhatsAppTemplateModal = dynamic(() =>
  import("@/components/coach/whatsapp-template-modal").then((m) => m.WhatsAppTemplateModal),
  { loading: () => null },
);
/** GOZS-1560: bloques de `sync_studio` (KPIs, molestias) ya volcados a las cachés de la sesión. */
const bloquesSyncGuardados = new WeakSet<object>();
// ADR-007 T07 (GOZS-1545): «Clases de hoy» trae el store de clases (~35 KB, compartido con Agenda y
// Athlete); sale del JS inicial y baja en paralelo a la hidratación. El hueco conserva el alto.
const ClasesHoyAtajosChat = dynamic(
  () => import("@/components/coach/clases-hoy-atajos-chat").then((m) => m.ClasesHoyAtajosChat),
  {
    // GOZS-1560: con el bloque `clases_hoy` del snapshot el dato ya está; mientras baja el chunk queda
    // el hueco sin esqueleto (`data-carga-diferida`: la pintura previa espera a que se reemplace).
    loading: () =>
      useInicioStudioSync.getState().clasesHoy ? (
        <div className="h-full min-h-48" aria-hidden="true" data-carga-diferida="" />
      ) : (
        <Skeleton className="h-full min-h-48" />
      ),
  },
);

/** "Jueves 3 de diciembre" en hora del gimnasio: el SSR y el navegador escriben lo mismo (GOZS-1095, A2). */
export function formatearFechaSaludo(now: Date): string {
  return fechaLarga(now, "Hoy");
}

const SIN_ESTANCADOS: AlumnoEstancado[] = [];

interface PropsCoachStudioView {
  coachName?: string | null;
  initialDataset?: LiveSupabaseDataset | null;
  estancados?: AlumnoEstancado[];
  userRole?: string | null;
  userId?: string | null;
  initialEstado?: string | null;
  openMenuAlumnoIdProp?: string | null;
  /** GOZS-1445: primera página del directorio y contadores leídos en el servidor. */
  semillaDirectorio?: SemillaDirectorio | null;
}

/**
 * GOZS-1572 (ADR-007 T10e): `useSearchParams` cambia de objeto en cada navegación, aunque la consulta
 * sea la misma (Inicio → Cobros también la cambia). Leído acá arriba, solo este envoltorio se vuelve a
 * renderizar: el Inicio (directorio, KPIs, ficha) recibe los dos parámetros que usa como texto y, si no
 * cambiaron, no se vuelve a renderizar. Antes, cada cambio de pestaña re-renderizaba el Inicio entero
 * (visible u oculto en `<Activity>`) después del pintado: la tarea larga de 87–249 ms de T08c.
 */
export function CoachStudioView(props: PropsCoachStudioView = {}) {
  const searchParams = useSearchParams();
  // `useRouter()` también: en Next 16.5 lee el contexto del segmento, que cambia en cada navegación.
  // `push` es la función de la instancia del router, la misma en cada render.
  const { push } = useRouter();
  return (
    <CoachStudioViewMemo
      {...props}
      estadoUrl={searchParams.get("estado")}
      idAlumnoUrl={searchParams.get(PARAM_ALUMNO)}
      navegar={push}
    />
  );
}

const CoachStudioViewMemo = React.memo(CoachStudioViewContenido);

/** Filtro de cuota del directorio. «Por vencer» (`PENDIENTE`) y «Vencida» van por separado, como en Alumnos. */
type FiltroCuotaInicio = "ALL" | "ACTIVA" | "PENDIENTE" | "VENCIDA" | "NUEVOS";

/** Filtro equivalente en Alumnos («Ver todos los alumnos»). «Nuevos» no tiene uno. */
const PAGO_GESTION: Partial<Record<FiltroCuotaInicio, PagoGestion>> = {
  ACTIVA: "al_dia",
  PENDIENTE: "pendiente",
  VENCIDA: "debe",
};

function CoachStudioViewContenido({
  coachName,
  initialDataset,
  estancados = SIN_ESTANCADOS,
  userRole = null,
  userId = null,
  initialEstado = null,
  openMenuAlumnoIdProp = null,
  semillaDirectorio = null,
  estadoUrl,
  idAlumnoUrl,
  navegar,
}: PropsCoachStudioView & { estadoUrl: string | null; idAlumnoUrl: string | null; navegar: (url: string, opciones?: { scroll: boolean }) => void }) {
  const store = useCoachStudioStore();
  const demoAlertEstados = useDemoAlertEstados((s) => s.estados);
  const coachFirstName = (coachName ?? "").trim().split(" ")[0];

  const fechaSaludo = React.useMemo(() => formatearFechaSaludo(new Date()), []);

  // Coherencia relacional: el estado proviene siempre del servidor o del store real (sin datasets sintéticos).
  const hasInitialData = Boolean(initialDataset);
  const isLiveInicio = store.isLiveDatabase || hasInitialData;
  // GOZS-1299: si el layout ya volcó este dataset a los stores, se lee el store desde el primer render.
  const [hydratedDataset, setHydratedDataset] = React.useState<LiveSupabaseDataset | undefined>(() =>
    datasetYaHidratado(initialDataset) ? initialDataset ?? undefined : undefined,
  );
  const useHydratedStore = hasInitialData && hydratedDataset === initialDataset && store.isLiveDatabase;

  const alumnos = hasInitialData
    ? (useHydratedStore ? store.alumnos : initialDataset!.alumnos)
    : store.alumnos;

  // Fallo real de carga (perfiles o conexión): distingue error de base vacía, sin datos demo (G5/G12).
  const datasetError = hasInitialData
    ? (useHydratedStore ? store.datasetError : initialDataset!.datasetError ?? null)
    : store.datasetError;

  // Mapa de alumnos estancados (+30 días sin PR) (GOZS-351)
  const estancadosMap = React.useMemo(() => {
    const map = new Map<string, AlumnoEstancado>();
    for (const e of estancados) {
      map.set(e.alumnoId, e);
    }
    return map;
  }, [estancados]);

  const planes = hasInitialData
    ? (useHydratedStore ? store.planes : initialDataset!.planes)
    : store.planes;

  const dias = hasInitialData
    ? (useHydratedStore ? store.dias : initialDataset!.dias)
    : store.dias;

  // GOZS-1561: el store no tiene todos los planes; sin uno ACTIVO de él, manda la fila del directorio.
  const planActivoDe = (alumno: Perfil) =>
    planActivoDirectorio(alumno as Perfil & { plan_activo?: { id: string; nombre: string } | null }, planes);

  const ejerciciosEnRutina = hasInitialData
    ? (useHydratedStore
        ? store.ejerciciosEnRutina
        : initialDataset!.ejerciciosEnRutina)
    : store.ejerciciosEnRutina;

  const ejercicios = hasInitialData
    ? (useHydratedStore
        ? store.ejercicios
        : initialDataset!.ejercicios)
    : store.ejercicios;

  const {
    chatAlumnoId,
    isHistoricalLoadsOpen,
    isChatOpen,
    isWhatsAppEnabled,
    isRoutineBuilderOpen,
    currentPage,
    itemsPerPage,
    openChatForAlumno,
    setWhatsAppEnabled,
    setHistoricalLoadsOpen,
    setChatOpen,
    setChatAlumnoId,
    setRoutineBuilderOpen,
    setCurrentPage,
    clonarUltimaRutina,
    asignarPlanUrgente,
    asignarPlanDesdePlantilla,
    isLoading,
    sincronizarStudio,
    getPlanesAlumnoCronologico,
    getRutinaActivaAlumno,
    getContratacionAlumno,
    registrarRenovacionManual,
    extenderContratacionExcepcional,
    actualizarNivelVistaAlumno,
  } = store;

  const getHistorialCargas = (alumnoId: string): HistoricalLoadEntry[] => {
    return store.historialCargas[alumnoId] ?? [];
  };

  React.useEffect(() => {
    if (hasInitialData && initialDataset) {
      // GOZS-1403: hidratar directo en efecto (sin setTimeout(0) que demoraba el arranque inicial).
      // GOZS-1299: una sola vez por dataset; volver a Inicio no pisa el store con la foto del layout.
      hidratarStudioUnaVez(initialDataset);
      setHydratedDataset(initialDataset);
    } else {
      void sincronizarStudio();
    }
  }, [hasInitialData, initialDataset, sincronizarStudio]);

  // GOZS-1449: la ficha va diferida; en Inicio se adelanta con el navegador ocioso para que el primer
  // clic en una fila no espere el chunk.
  React.useEffect(() => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(precargarFichaAlumno, { timeout: 3_000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(precargarFichaAlumno, 1_500);
    return () => window.clearTimeout(id);
  }, []);

  const { isOnline, pendingEvents } = useOfflineQueueStore();
  // P16: «Más herramientas del directorio» (K11, controlado para cerrar con Escape y devolver el foco).
  const [herramientasOpen, setHerramientasOpen] = React.useState(false);
  React.useEffect(() => {
    const handleExpandAndScroll = () => {
      setTimeout(() => {
        const el = document.getElementById("alumnos-directory");
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }, 50);
    };

    if (typeof window !== "undefined") {
      if (window.location.hash === "#alumnos-directory") {
        handleExpandAndScroll();
      }
      window.addEventListener("gozster:expand-alumnos-directory", handleExpandAndScroll);
      return () => window.removeEventListener("gozster:expand-alumnos-directory", handleExpandAndScroll);
    }
  }, []);
  const [filterQuery, setFilterQuery] = React.useState("");

  // Sincronización bidireccional del filtro activo con la URL mediante querystring ?estado=... (GOZS-394)
  const getFilterFromEstadoParam = React.useCallback(
    (param: string | null | undefined): FiltroCuotaInicio => {
      if (!param) return "ALL";
      const p = param.toLowerCase().trim();
      if (p === "pago_pendiente" || p === "pendiente" || p === "por_vencer") {
        return "PENDIENTE";
      }
      if (p === "vencida") {
        return "VENCIDA";
      }
      if (p === "al_dia" || p === "activa") {
        return "ACTIVA";
      }
      if (p === "nuevos" || p === "nuevo") {
        return "NUEVOS";
      }
      return "ALL";
    },
    [],
  );

  // GOZS-1297: la URL se lee con useSearchParams (Next la sincroniza con pushState, replaceState y «Atrás»);
  // GOZS-1572: la lee `CoachStudioView` y llega como `estadoUrl` / `idAlumnoUrl`.
  const [paymentFilter, setPaymentFilter] = React.useState<
    FiltroCuotaInicio
  >(() => getFilterFromEstadoParam(initialEstado ?? estadoUrl));
  // Si `?estado=` cambia después (Atrás/Adelante del navegador), el filtro lo sigue.
  const [estadoUrlVisto, setEstadoUrlVisto] = React.useState(estadoUrl);
  if (estadoUrlVisto !== estadoUrl) {
    setEstadoUrlVisto(estadoUrl);
    setPaymentFilter(getFilterFromEstadoParam(estadoUrl));
  }

  const handlePaymentFilterChange = (filter: FiltroCuotaInicio) => {
    setPaymentFilter(filter);
    setCurrentPage(1);

    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (filter === "PENDIENTE") {
        url.searchParams.set("estado", "pago_pendiente");
      } else if (filter === "VENCIDA") {
        url.searchParams.set("estado", "vencida");
      } else if (filter === "ACTIVA") {
        url.searchParams.set("estado", "al_dia");
      } else if (filter === "NUEVOS") {
        url.searchParams.set("estado", "nuevos");
      } else {
        url.searchParams.delete("estado");
      }
      window.history.replaceState(null, "", url.pathname + (url.search ? url.search : ""));
    }
  };

  // Fuente única de estado comercial (GOZS-694 + GOZS-1102 B-N2):
  // combina v_estado_alumno con los cobros reales visibles (SSR o store hidratado).
  // Un cobro PENDIENTE o VENCIDO nunca permite mostrar "Al día", y SIN_CONTRATACION ("Sin plan")
  // o EN_PAUSA nunca entran en el filtro "Pago pendiente".
  const hoyIsoAr = React.useMemo(() => claveDia(new Date()), []);
  const cobrosInicio = useCobrosStore((s) => s.cobros);
  const planesCobros = useCobrosStore((s) => s.planes);

  const cobroEstadoPorAlumnoId = React.useMemo((): Map<string, EstadoCobroAlumno> | null => {
    if (hasInitialData && !useHydratedStore) {
      return mapaEstadoCobros(
        (initialDataset!.cobros ?? []).map((c) => ({ alumnoId: c.alumno_id, estado: c.estado, fechaVencimiento: c.fecha_vencimiento })),
        hoyIsoAr,
      );
    }
    if (useHydratedStore || isLiveInicio) return mapaEstadoCobros(cobrosInicio, hoyIsoAr);
    return null;
  }, [hasInitialData, useHydratedStore, initialDataset, isLiveInicio, cobrosInicio, hoyIsoAr]);

  // GOZS-1423: «cuotas en mora» de Inicio sale de las mismas cuotas que el directorio: el dataset del
  // layout hasta que el store lo hidrata, y el store (con las mutaciones de la sesión) desde ahí.
  const cuotasEnMoraInicio = React.useMemo(() => {
    if (hasInitialData && !useHydratedStore && Array.isArray(initialDataset!.cobros)) {
      return contarCuotasVencidasDataset(initialDataset!.cobros, hoyIsoAr);
    }
    // Con las cuotas en el store, la tarjeta las cuenta ella.
    return undefined;
  }, [hasInitialData, useHydratedStore, initialDataset, hoyIsoAr]);

  const estadosAlumnoLive = hasInitialData
    ? (useHydratedStore ? store.estadosAlumno : initialDataset!.estadosAlumno)
    : isLiveInicio
    ? store.estadosAlumno
    : undefined;
  const estadoAlumnoPorId = React.useMemo(
    () => (estadosAlumnoLive ? new Map(estadosAlumnoLive.map((e) => [e.alumno_id, e])) : null),
    [estadosAlumnoLive],
  );

  // GOZS-1445 / ADR-007 T05b + GOZS-1693: con `cuota` proyectada en servidor (`vista_alumnos` /
  // `sync_studio`) Inicio muestra solo esa: el lote lazy de v_estado_alumno (hover) y los cobros de
  // Cobros no la pisan. Un pago la refresca releyendo el directorio. Sin `cuota` (demo / legado), el resolver.
  const resolverEstadoCuota = React.useCallback(
    (alumno: Perfil) =>
      cuotaDeServidor(alumno) ?? resolverEstadoCuotaDirectorio(alumno, cobroEstadoPorAlumnoId, estadoAlumnoPorId),
    [cobroEstadoPorAlumnoId, estadoAlumnoPorId],
  );

  const esCuotaAlDia = React.useCallback((alumno: Perfil): boolean => {
    return resolverEstadoCuota(alumno) === "AL_DIA";
  }, [resolverEstadoCuota]);

  const esCuotaPorVencer = React.useCallback(
    (alumno: Perfil): boolean => resolverEstadoCuota(alumno) === "PENDIENTE",
    [resolverEstadoCuota],
  );
  const esCuotaVencida = React.useCallback(
    (alumno: Perfil): boolean => resolverEstadoCuota(alumno) === "VENCIDA",
    [resolverEstadoCuota],
  );
  // GOZS-1297: la ficha abierta sale de `?alumno=` (no del store), para que <ViewTransition> anime la entrada.
  // Scroll en el mismo commit que el cambio (antes de la captura nueva): arriba al abrir la ficha,
  // donde estaba la lista al volver. Un avatar fuera de pantalla no viaja. Al abrir otra ficha,
  // la pestaña y el panel de cargas vuelven al estado inicial (lo que antes hacía selectAlumno).
  // GOZS-1376: la pestaña de la ficha es estado de React (no del store): un set de Zustand no entra en la
  // Transition y la pestaña cambiaría sin animar. El cambio lo envuelve <Segmented> en startTransition.
  const [activeTab, setActiveTab] = React.useState<CoachStudioTab>("rutina_actual");
  const idAlumnoPrevioRef = React.useRef(idAlumnoUrl);
  React.useLayoutEffect(() => {
    if (idAlumnoPrevioRef.current === idAlumnoUrl) return;
    idAlumnoPrevioRef.current = idAlumnoUrl;
    window.scrollTo(0, idAlumnoUrl ? 0 : scrollListaGuardado());
    setActiveTab("rutina_actual");
    if (useCoachStudioStore.getState().isHistoricalLoadsOpen) setHistoricalLoadsOpen(false);
  }, [idAlumnoUrl, setHistoricalLoadsOpen]);
  const [sinEntrenarFilter, setSinEntrenarFilter] = React.useState(false);
  const [isAssignModalOpen, setIsAssignModalOpen] = React.useState(false);
  const [assignRoutineTarget, setAssignRoutineTarget] = React.useState<Perfil | null>(null);
  // GOZS-1497: además de las genéricas, mis plantillas y las rutinas de mis otros alumnos (RLS ya acota `planes`).
  const datosRutinasAsignables = React.useMemo(
    () => ({ planes, dias, ejerciciosEnRutina, ejercicios, alumnos }),
    [planes, dias, ejerciciosEnRutina, ejercicios, alumnos],
  );
  const isInviteModalOpen = store.isInviteModalOpen;
  const setIsInviteModalOpen = store.setInviteModalOpen;
  // GOZS-1379 (fila 19, M11): la fila del alumno recién dado de alta entra con `[data-nuevo]` al cerrar el diálogo
  // (antes quedaría tapada por el velo). Con varias altas seguidas, se marca la última.
  const altaPendienteRef = React.useRef<string | null>(null);
  const [alumnoNuevoId, setAlumnoNuevoId] = React.useState<string | null>(null);
  const [localIsBuilderOpen, setLocalIsBuilderOpen] = React.useState(false);
  // GOZS-1497: «Crear rutina nueva» desde «Asignar rutina»: el constructor abre vacío para ese alumno.
  const [nuevaRutinaPara, setNuevaRutinaPara] = React.useState<Perfil | null>(null);

  // GOZS-1496: Inicio muestra solo el mes en curso; el selector de período vive en Cobros.
  const tipoPeriodo: TipoRangoPeriodo = "mes";
  const [activeRole, setActiveRole] = React.useState<string>(userRole ?? "ENTRENADOR");
  const [activeUserId, setActiveUserId] = React.useState<string | null>(userId ?? null);

  React.useEffect(() => {
    if (userRole) {
      setActiveRole(userRole);
    }
    if (userId !== undefined && userId !== null) {
      setActiveUserId(userId);
    }
    if (userRole && userId) {
      return;
    }
    let active = true;
    async function detectRole() {
      try {
        const supabase = clienteNavegadorSiCargado() ?? (await obtenerClienteNavegador());
        // OPT-11 (c): identidad ya validada en esta carga (la publica el layout de Studio).
        const uid = await idUsuarioValidado(supabase);
        const user = uid ? { id: uid } : null;
        if (!active || !user) return;
        if (!userId) {
          setActiveUserId(user.id);
        }
        if (userRole) return;
        const { data: perfil } = await supabase
          .from("perfiles")
          .select("rol")
          .eq("id", user.id)
          .maybeSingle();
        if (active && perfil?.rol) {
          setActiveRole(perfil.rol);
        }
      } catch {
        // Sin perfil: queda ENTRENADOR (sin privilegios de admin)
      }
    }
    detectRole();
    return () => {
      active = false;
    };
  }, [userRole, userId]);

  // GOZS-1412: el permiso financiero es del perfil del usuario (lo decide la base en el dataset).
  const accesoFinanciero = initialDataset?.accesoFinanciero ?? null;
  const viewerPermisos = React.useMemo(
    () => ({ userId: activeUserId, rol: activeRole, accesoFinanciero }),
    [activeUserId, activeRole, accesoFinanciero],
  );
  const veFinanzas = puedeVerFinanzas(viewerPermisos);
  const puedeVerFinanzasDe = React.useCallback((_alumno: Perfil) => veFinanzas, [veFinanzas]);

  // GOZS-1389: en modo real los KPIs salen del último valor conocido de la sesión (o null mientras no
  // hay dato): nunca un 0 inicial que se confunda con el cero real. Sin modo real, estructura vacía.
  // El mes en curso entero (decisión de Gabriel, 2026-12-24), igual que Dashboard, Ingresos y Cobros.
  // La clave lleva las fechas reales del pedido: las cuatro pantallas comparten la entrada.
  const periodoMes = calcularPeriodoMesEnCurso();
  const claveKpis = claveKpisNegocio(activeUserId, activeRole, periodoKpis(periodoMes.p_desde, periodoMes.p_hasta));
  const kpisCache = useKpisNegocioCache((s) => s.porClave[claveKpis] ?? null);
  const guardarKpis = useKpisNegocioCache((s) => s.guardar);
  // GOZS-1560 (OPT-02): los KPIs del mes viajan en `sync_studio` y quedan en el snapshot: se pintan
  // en el primer cuadro (sin esqueleto) si el bloque es del mismo rango y de esta cuenta.
  const bloquesInicio = useInicioStudioSync();
  const deEstaCuenta = !!activeUserId && bloquesInicio.userId === activeUserId;
  const kpisMesSync = deEstaCuenta ? bloquesInicio.kpisMes : null;
  const kpisDesdeSync = React.useMemo(() => {
    if (!kpisMesSync?.fila) return null;
    if (kpisMesSync.desde !== periodoMes.p_desde || kpisMesSync.hasta !== periodoMes.p_hasta) return null;
    return mapearRpcAKpis(kpisMesSync.fila, periodoMes.mesAnteriorLabel, activeRole);
  }, [kpisMesSync, periodoMes.p_desde, periodoMes.p_hasta, periodoMes.mesAnteriorLabel, activeRole]);
  // Cada bloque nuevo de `sync_studio` entra a la caché de la sesión UNA vez (cuenta como lectura en
  // ese momento): volver a Inicio no lo da por recién leído ni corre la revalidación por frescura.
  React.useEffect(() => {
    if (!kpisMesSync || !kpisDesdeSync || bloquesSyncGuardados.has(kpisMesSync)) return;
    bloquesSyncGuardados.add(kpisMesSync);
    guardarKpis(claveKpis, kpisDesdeSync);
  }, [kpisMesSync, kpisDesdeSync, claveKpis, guardarKpis]);
  const kpisVivos = kpisCache ?? kpisDesdeSync;
  const kpisSinModoReal = React.useMemo(() => crearKpisNegocioVacios(activeRole), [activeRole]);
  const kpis: KpisNegocio | null = isLiveInicio ? kpisVivos : kpisSinModoReal;
  const [kpisError, setKpisError] = React.useState(false);
  // Al volver a Inicio se parte de la última lectura de esta pestaña; en una recarga, del bloque
  // `dolor_activo` del snapshot (GOZS-1560); vacío solo si no hay ninguno de los dos.
  const dolorSync = (deEstaCuenta ? bloquesInicio.dolorActivo : null) as DolorActivo[] | null;
  const [molestiasActivas, setMolestiasActivas] = React.useState<DolorActivo[]>(
    () => molestiasActivasCache.leer(activeUserId) ?? dolorSync ?? [],
  );
  // Cada `sync_studio` con molestias nuevas reemplaza la lista y cuenta como lectura en ese momento
  // (una vez por bloque: volver a Inicio no lo da por recién leído).
  React.useEffect(() => {
    if (!dolorSync || bloquesSyncGuardados.has(dolorSync)) return;
    bloquesSyncGuardados.add(dolorSync);
    molestiasActivasCache.guardar(activeUserId, dolorSync);
    setMolestiasActivas(dolorSync);
  }, [dolorSync, activeUserId]);
  // null = todavía no se sabe (bloque diferido cargando o primera lectura en curso): el saludo muestra «—».
  const [conteoClasesHoy, setConteoClasesHoy] = React.useState<number | null>(null);
  const [totalParaRevisar, setTotalParaRevisar] = React.useState<number | null>(null);

  // GOZS-1403: la lectura de las clases de hoy la dispara el propio bloque «Clases de hoy» (diferido).

  // Consulta en vivo de dolores activos desde v_dolor_activo (GOZS-409, FIX-08, GOZS-1244)
  // GOZS-1256: dependen de isLiveInicio (no de store.isLiveDatabase): al hidratar el store con el
  // dataset SSR, isLiveDatabase pasa a true y relanzaba la misma petición (v_dolor_activo y KPIs ×2).
  const cargarMolestias = React.useCallback(async () => {
    if (!isLiveInicio) return;
    try {
      const supabase = clienteNavegadorSiCargado() ?? (await obtenerClienteNavegador());
      const { data, error } = await supabase
        .from("v_dolor_activo")
        .select("*")
        .order("eva", { ascending: false });
      if (data && !error) {
        const lista = data as unknown as DolorActivo[];
        molestiasActivasCache.guardar(activeUserId, lista);
        setMolestiasActivas(lista);
      }
    } catch {
      // Error silencioso en modo live sin inventar datos demo
    }
  }, [isLiveInicio, activeUserId]);

  // Al montar: si la última lectura es reciente no se repite ahora, sino cuando se le acaba la
  // frescura (lo que se ve nunca tiene más de MOLESTIAS_FRESCURA_MS). Sin lectura previa, se pide ya.
  React.useEffect(() => {
    if (!isLiveInicio) return;
    const espera = molestiasActivasCache.faltaParaVencer(activeUserId);
    if (espera <= 0) {
      // ADR-007 T07: en el arranque espera a `sync_studio` (un solo viaje); después corre en el acto.
      // GOZS-1560: si ese viaje trajo `dolor_activo`, ya quedó como lectura fresca y no hay lectura aparte.
      return despuesDelArranqueStudio(() => {
        if (molestiasActivasCache.faltaParaVencer(activeUserId) <= 0) void cargarMolestias();
      });
    }
    const timer = setTimeout(() => void cargarMolestias(), espera);
    return () => clearTimeout(timer);
  }, [isLiveInicio, activeUserId, cargarMolestias]);

  const handleDolorEstadoChange = React.useCallback(
    async (reporteId: string, nuevoEstado: EstadoDolor) => {
      setMolestiasActivas((prev) =>
        prev.map((m) => (m.id === reporteId ? { ...m, estado: nuevoEstado } : m)),
      );
      await cargarMolestias();
    },
    [cargarMolestias],
  );

  const actualizarKpis = React.useCallback(async () => {
    setKpisError(false);
    if (!isLiveInicio) return;
    const rango = calcularPeriodoMesEnCurso();
    let supabase: ClienteSupabase | null = null;
    try {
      supabase = clienteNavegadorSiCargado() ?? (await obtenerClienteNavegador());
      const nuevosKpis = await obtenerKpisNegocio(supabase, {
        desde: rango.p_desde,
        hasta: rango.p_hasta,
        rol: activeRole,
      });
      // Se guarda bajo la clave del pedido; `guardar` no re-renderiza si el valor no cambió.
      if (nuevosKpis) guardarKpis(claveKpis, nuevosKpis);
    } catch (err) {
      // GOZS-1576: sesión vencida o revocada → «Tu sesión expiró» en /login, no «No pudimos cargar».
      if (supabase && (await esSesionVencida(err, supabase))) {
        void cerrarPorSesionVencida();
        return;
      }
      // FIX-08: En modo live NUNCA hacer fallback a datos sintéticos
      setKpisError(true);
    }
  }, [activeRole, isLiveInicio, claveKpis, guardarKpis]);

  // Igual que las molestias: con KPIs recién leídos para esta clave no se piden al montar, sino al
  // vencer la frescura. Un cobro o un alta/baja en los stores los da por viejos antes.
  React.useEffect(() => {
    vigilarCambiosDeKpis();
    const espera = isLiveInicio ? faltaParaVencerKpis(claveKpis) : 0;
    if (espera <= 0) {
      // ADR-007 T07: en el arranque espera a `sync_studio` (un solo viaje); después corre en el acto.
      // GOZS-1560: si ese viaje trajo `kpis_mes` del mismo rango, ya quedó como lectura fresca en la
      // caché (efecto de arriba) y no hay lectura aparte; vencida la frescura, se pide como siempre.
      return despuesDelArranqueStudio(() => {
        if (faltaParaVencerKpis(claveKpis) > 0) return;
        void actualizarKpis();
      });
    }
    const timer = setTimeout(() => void actualizarKpis(), espera);
    return () => clearTimeout(timer);
  }, [actualizarKpis, isLiveInicio, claveKpis]);

  // Estados para Modales de Quick Swap y WhatsApp
  const [quickSwapData, setQuickSwapData] = React.useState<{
    isOpen: boolean;
    alumnoNombre: string;
    alumnoId: string;
    ejercicioActual: string;
    ejercicioActualId?: string;
    ejercicioEnRutinaId?: string;
    planId?: string;
    alertaId?: string;
    reporteDolorId?: string;
    dolorDetalle?: string;
    zona?: string;
  }>({
    isOpen: false,
    alumnoNombre: "",
    alumnoId: "",
    ejercicioActual: "",
  });

  const [whatsappData, setWhatsappData] = React.useState<{
    isOpen: boolean;
    alumnoNombre: string;
    phone?: string | null;
    exerciseName?: string;
  }>({
    isOpen: false,
    alumnoNombre: "",
  });

  const [previewAlumno, setPreviewAlumno] = React.useState<Perfil | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const previewParam = params.get("preview") || params.get("previewAlumno") || params.get("impersonate");
    if (previewParam) {
      const q = previewParam.toLowerCase();
      const found = alumnos.find((a) => a.id === previewParam || a.nombre_completo.toLowerCase().includes(q));
      if (found) {
        setPreviewAlumno(found);
      }
    }
  }, [alumnos]);

  // «(copia N)» al guardar como rutina nueva o como plantilla, igual que en Rutinas
  const nombresPlanes = React.useMemo(() => planes.map((p) => p.nombre), [planes]);
  const isBuilderModalVisible = isRoutineBuilderOpen || localIsBuilderOpen || nuevaRutinaPara !== null;
  const handleCloseBuilderModal = () => {
    setLocalIsBuilderOpen(false);
    setNuevaRutinaPara(null);
    setRoutineBuilderOpen(false);
  };


  const alumnosActivosFiltrados = alumnos.filter((a) => {
    if (estaDeBaja(a)) return false;
    const planActivo =
      planes.find((p) => p.alumno_id === a.id && p.estado === "ACTIVO") ??
      getRutinaActivaAlumno(a.id);
    const nombrePlan = (planActivo as { nombre?: string; nombre_rutina?: string } | null)?.nombre ??
      (planActivo as { nombre?: string; nombre_rutina?: string } | null)?.nombre_rutina;
    const matchQuery =
      !filterQuery ||
      a.nombre_completo.toLowerCase().includes(filterQuery.toLowerCase()) ||
      (a.email?.toLowerCase().includes(filterQuery.toLowerCase()) ?? false) ||
      (nombrePlan?.toLowerCase().includes(filterQuery.toLowerCase()) ?? false) ||
      (filterQuery.toLowerCase().trim() === "gabi" && a.nombre_completo.toLowerCase().includes("gabriel"));

    let matchPayment = true;
    if (paymentFilter === "ACTIVA") {
      matchPayment = puedeVerFinanzasDe(a) && esCuotaAlDia(a);
    } else if (paymentFilter === "PENDIENTE") {
      matchPayment = puedeVerFinanzasDe(a) && esCuotaPorVencer(a);
    } else if (paymentFilter === "VENCIDA") {
      matchPayment = puedeVerFinanzasDe(a) && esCuotaVencida(a);
    } else if (paymentFilter === "NUEVOS") {
      matchPayment = esAlumnoNuevo(a.created_at);
    }

    const matchSinEntrenar = !sinEntrenarFilter || (kpis?.sin_entrenar_7d_ids ?? []).includes(a.id);

    return matchQuery && matchPayment && matchSinEntrenar;
  });

  // Las bajas se ven en Alumnos: Inicio muestra solo a los activos.
  // GOZS-1445 (T-21a): en modo real, lista, chips y pestañas salen de la base (`vista_alumnos` y
  // `contar_alumnos`) y el cliente no filtra lo cargado. La primera página llega del servidor
  // (semilla); las siguientes, al hacer scroll. Cada filtro tiene su propia entrada en el store.
  const [busquedaDirectorio, setBusquedaDirectorio] = React.useState(filterQuery);
  React.useEffect(() => {
    // Se espera a que el usuario deje de tipear: un pedido por búsqueda, no por tecla.
    const t = setTimeout(() => setBusquedaDirectorio(filterQuery), 250);
    return () => clearTimeout(t);
  }, [filterQuery]);
  const filtroDirectorio = React.useMemo<FiltroDirectorio>(
    () => ({
      pestana: "activos",
      q: busquedaDirectorio,
      cuota:
        paymentFilter === "ACTIVA" ? "al_dia" : paymentFilter === "PENDIENTE" ? "pendiente" : paymentFilter === "VENCIDA" ? "debe" : paymentFilter === "NUEVOS" ? "nuevos" : null,
      sin_entrenar: sinEntrenarFilter,
    }),
    [busquedaDirectorio, paymentFilter, sinEntrenarFilter],
  );
  const usuarioDirectorio = userId ?? activeUserId;
  const directorioEnBase = isLiveInicio && Boolean(usuarioDirectorio);
  const claveDirectorio = claveVistaAlumnos(usuarioDirectorio, filtroDirectorio);
  const listaGuardada = useVistaAlumnos((s) => (claveDirectorio ? s.porClave[claveDirectorio] : undefined));
  const conteoGuardado = useVistaAlumnos((s) => s.conteos[claveConteoAlumnos(usuarioDirectorio, filtroDirectorio)]);
  const versionDirectorio = useVistaAlumnos((s) => s.version);
  // Solo para el primer pintado, antes de que el efecto la siembre; ya consumida, manda el store.
  const semillaVigente =
    semillaDirectorio && !semillaConsumida(semillaDirectorio) && semillaDirectorio.userId === usuarioDirectorio &&
    claveVistaAlumnos(semillaDirectorio.userId, semillaDirectorio.filtro) === claveDirectorio
      ? semillaDirectorio
      : null;
  // La semilla entra al store antes de los efectos: la primera lectura del navegador la encuentra fresca.
  // El store la consume una sola vez por carga del documento y no pisa una entrada existente (R-06).
  React.useLayoutEffect(() => {
    if (semillaDirectorio) useVistaAlumnos.getState().sembrar(semillaDirectorio);
  }, [semillaDirectorio]);
  React.useEffect(() => {
    if (!directorioEnBase) return;
    void obtenerClienteNavegador().then((cliente) =>
      useVistaAlumnos.getState().cargar(cliente, usuarioDirectorio, filtroDirectorio),
    );
    // La clave resume el filtro; `version` sube con altas, bajas, ediciones y cobros.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directorioEnBase, claveDirectorio, versionDirectorio]);
  const reintentarDirectorio = () => {
    void obtenerClienteNavegador().then((cliente) =>
      useVistaAlumnos.getState().cargar(cliente, usuarioDirectorio, filtroDirectorio),
    );
  };
  const cargarMasDirectorio = React.useCallback(() => {
    if (!directorioEnBase) return;
    void obtenerClienteNavegador().then((cliente) =>
      useVistaAlumnos.getState().cargarMas(cliente, usuarioDirectorio, filtroDirectorio),
    );
  }, [directorioEnBase, usuarioDirectorio, filtroDirectorio]);

  const listaDirectorio = listaGuardada ?? (semillaVigente
    ? { filas: semillaVigente.pagina.filas, siguiente: semillaVigente.pagina.siguiente, cargando: false, cargandoMas: false, error: null }
    : null);
  // Lo que el entrenador cambió en esta sesión (store) se ve en la fila aunque la página sea anterior.
  const alumnoPorId = React.useMemo(() => new Map(alumnos.map((a) => [a.id, a])), [alumnos]);
  const filasBase = listaDirectorio?.filas ?? [];
  const filteredAlumnos: Perfil[] = directorioEnBase
    ? (paymentFilter === "PENDIENTE" ? filasPorVencer(filasBase) : filasBase).map((f) => alumnoPorId.get(f.id) ?? (f as Perfil))
    : alumnosActivosFiltrados;
  // Inicio cuenta a todos los alumnos, no a los 50 de la primera página: los totales salen de los contadores
  // y los ids que ya trae `sync_studio`; las listas se completan cuando el coach lo pide (ADR-007).
  const claveInicial = claveVistaAlumnos(usuarioDirectorio, FILTRO_INICIAL_DIRECTORIO);
  const listaInicialGuardada = useVistaAlumnos((s) => (claveInicial ? s.porClave[claveInicial] : undefined));
  const conteoInicialGuardado = useVistaAlumnos((s) => s.conteos[claveConteoAlumnos(usuarioDirectorio, FILTRO_INICIAL_DIRECTORIO)]);
  const listaInicial = directorioEnBase ? listaInicialGuardada ?? semillaVigente?.pagina : undefined;
  const conteoInicial = conteoInicialGuardado ?? semillaVigente?.conteo;
  const faltanAlumnos = Boolean(listaInicial?.siguiente);
  const personas = React.useMemo<Perfil[]>(
    () => [...alumnos, ...(listaInicial?.filas ?? []).filter((f) => !alumnoPorId.has(f.id))],
    [alumnos, alumnoPorId, listaInicial?.filas],
  );
  const [revisandoTodos, setRevisandoTodos] = React.useState(false);
  const revisarTodos = async () => {
    setRevisandoTodos(true);
    try {
      const cliente = await obtenerClienteNavegador();
      const leer = useVistaAlumnos.getState;
      // Corta al llegar al final o si una página no avanza (error u otro pedido en curso).
      for (let previo: unknown; ; ) {
        const siguiente = leer().porClave[claveInicial!]?.siguiente;
        if (!siguiente || siguiente === previo) break;
        previo = siguiente;
        await leer().cargarMas(cliente, usuarioDirectorio, FILTRO_INICIAL_DIRECTORIO);
      }
    } finally {
      setRevisandoTodos(false);
    }
  };
  const alumnosSinPlan = personas.filter((a) => esAlumno(a) && a.estado_membresia === "ACTIVA" && !planActivoDe(a));
  const sinEntrenarInicio = personas.filter((a) => kpis?.sin_entrenar_7d_ids?.includes(a.id));
  const conteoDirectorio = directorioEnBase ? conteoGuardado ?? semillaVigente?.conteo ?? null : null;
  // GOZS-1665: al señalar una fila se piden juntas las filas cargadas (1 pedido por tabla, no por alumno).
  const adelantarFila = (id: string) => adelantarFichaAlumno(id, Date.now(), filteredAlumnos.map((a) => a.id));
  // El recién dado de alta va primero: en orden alfabético podría quedar fuera de las filas a la vista.
  const filasInicio = alumnoNuevoId
    ? [...filteredAlumnos.filter((a) => a.id === alumnoNuevoId), ...filteredAlumnos.filter((a) => a.id !== alumnoNuevoId)]
    : filteredAlumnos;
  // «Por vencer» se separa acá de las vencidas: si la página no alcanza para llenar la tabla, se pide la siguiente.
  const faltanFilas =
    directorioEnBase && paymentFilter === "PENDIENTE" && filteredAlumnos.length < FILAS_INICIO &&
    Boolean(listaDirectorio?.siguiente) && !listaDirectorio?.cargandoMas && !listaDirectorio?.error;
  React.useEffect(() => {
    if (faltanFilas) cargarMasDirectorio();
  }, [faltanFilas, cargarMasDirectorio]);
  const conteosChips: Record<FiltroCuotaInicio, number | undefined> = directorioEnBase
    ? {
        ALL: conteoDirectorio?.todos,
        ACTIVA: conteoDirectorio?.al_dia,
        PENDIENTE: cuentaPorVencer(conteoDirectorio),
        VENCIDA: conteoDirectorio?.debe,
        NUEVOS: conteoDirectorio?.nuevos,
      }
    : {
        ALL: alumnos.filter((a) => !estaDeBaja(a)).length,
        // Con v_estado_alumno o cobros reales, mismo predicado que KPI, Cuota y filtro (GOZS-694 + GOZS-1102).
        ACTIVA: alumnos.filter((a) => puedeVerFinanzasDe(a) && esCuotaAlDia(a)).length,
        PENDIENTE: alumnos.filter((a) => puedeVerFinanzasDe(a) && esCuotaPorVencer(a)).length,
        VENCIDA: alumnos.filter((a) => puedeVerFinanzasDe(a) && esCuotaVencida(a)).length,
        NUEVOS: alumnos.filter((a) => esAlumnoNuevo(a.created_at)).length,
      };
  const totalDirectorio = directorioEnBase ? conteosChips[paymentFilter] : filteredAlumnos.length;
  // En Alumnos se sigue con el mismo filtro; «Sin entrenar» entra en Inactivos.
  const rutaTodosLosAlumnos = `/studio/alumnos${queryFiltroGestion({
    estado: sinEntrenarFilter ? "inactivos" : "activos",
    pago: PAGO_GESTION[paymentFilter] ?? null,
    modalidad: null,
    q: filterQuery,
  })}`;
  const hayFiltros = paymentFilter !== "ALL" || sinEntrenarFilter || Boolean(filterQuery.trim());

  const selectedAlumno = idAlumnoUrl
    ? personas.find((a) => a.id === idAlumnoUrl) ??
      store.alumnos.find((a) => a.id === idAlumnoUrl) ??
      (listaDirectorio?.filas.find((a) => a.id === idAlumnoUrl) as Perfil | undefined) ??
      null
    : null;
  const dolorActivoAlumno = React.useMemo(
    () =>
      selectedAlumno
        ? seleccionarDolorActivoAlumno(molestiasActivas, selectedAlumno.id)
        : null,
    [molestiasActivas, selectedAlumno],
  );
  const chatAlumno = React.useMemo(() => {
    if (chatAlumnoId) {
      return personas.find((a) => a.id === chatAlumnoId) ?? null;
    }
    return null;
  }, [chatAlumnoId, personas]);
  const activePlan = React.useMemo(() => {
    if (!selectedAlumno) return null;
    return (
      planes.find((p) => p.alumno_id === selectedAlumno.id && p.estado === "ACTIVO") ??
      planes.find((p) => p.alumno_id === selectedAlumno.id) ??
      getRutinaActivaAlumno(selectedAlumno.id)
    );
  }, [selectedAlumno, planes, getRutinaActivaAlumno]);
  const historialPlanes = React.useMemo(() => {
    if (!selectedAlumno) return [];
    const planesAlumno = planes
      .filter((p) => p.alumno_id === selectedAlumno.id)
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
    return planesAlumno.length > 0 ? planesAlumno : getPlanesAlumnoCronologico(selectedAlumno.id);
  }, [selectedAlumno, planes, getPlanesAlumnoCronologico]);
  const historialCargas = selectedAlumno ? getHistorialCargas(selectedAlumno.id) : [];
  // GOZS-1095 (B1): la ficha lee sesiones/series reales del alumno al abrirse.
  // GOZS-1403: el árbol días/ejercicios es lazy — se pide recién al abrir ficha, constructor o vista previa.
  const idAlumnoFichaLive = store.isLiveDatabase ? selectedAlumno?.id ?? null : null;
  const cargarFichaAlumno = store.cargarFichaAlumno;
  const cargarFichaAlumnoLazy = store.cargarFichaAlumnoLazy;
  // OPT-03: la ficha ya no baja el árbol global de rutinas: `ficha_alumno` trae los días del alumno.
  // OPT-15 (GOZS-1667): el constructor, la vista previa y la asignación piden la lista; cada uno pide el
  // árbol del plan que abre (`useArbolDePlan`).
  const necesitaPlanesRutinas = Boolean(isBuilderModalVisible || previewAlumno || assignRoutineTarget);
  // GOZS-1595: un `sync_studio` con cambios deja las rutinas pendientes (se siguen viendo las ya leídas);
  // con la ficha o el constructor abiertos, se vuelven a pedir en el acto.
  const planesPendientesStore = store.planesPendientes;
  const fichaAbierta = Boolean(selectedAlumno);
  React.useEffect(() => {
    if (necesitaPlanesRutinas || fichaAbierta) {
      void useCoachStudioStore.getState().asegurarPlanesRutinas();
    }
  }, [necesitaPlanesRutinas, fichaAbierta, planesPendientesStore]);
  React.useEffect(() => {
    if (idAlumnoFichaLive) {
      void cargarFichaAlumno(idAlumnoFichaLive);
      void cargarFichaAlumnoLazy(idAlumnoFichaLive);
    }
  }, [idAlumnoFichaLive, cargarFichaAlumno, cargarFichaAlumnoLazy]);
  // GOZS-1595: si un sync con cambios vuelve a dejar pendientes las rutinas con la ficha abierta, la ficha
  // (días de sus rutinas y sesiones) se relee una vez. La primera apertura no cuenta: ya la pidió el efecto de arriba.
  const planesPendientesPrevio = React.useRef(planesPendientesStore);
  React.useEffect(() => {
    const antes = planesPendientesPrevio.current;
    planesPendientesPrevio.current = planesPendientesStore;
    if (idAlumnoFichaLive && planesPendientesStore && !antes) {
      void useCoachStudioStore.getState().cargarFichaAlumno(idAlumnoFichaLive);
    }
  }, [planesPendientesStore, idAlumnoFichaLive]);
  // GOZS-1095 (B2): en vivo solo se inyecta una contratación real; la derivada del
  // perfil haría que un alumno "Sin plan" figure "Al día · Pagado" en la ficha.
  // Se lee de lo que este render ya tiene (dataset del servidor o estado suscripto), no con `get()`:
  // al hidratar, `get()` ya ve el store lleno y el servidor no, y el texto de la ficha no coincide.
  const contratacionesFicha = hasInitialData
    ? (useHydratedStore ? store.contrataciones : initialDataset!.contrataciones ?? [])
    : store.contrataciones;
  const contratacionAlumno = selectedAlumno
    ? isLiveInicio
      ? contratacionesFicha.find((c) => c.alumno_id === selectedAlumno.id && c.estado !== "VENCIDA") ?? null
      : getContratacionAlumno(selectedAlumno)
    : null;

  const handleAssignPlan = async (alumnoId: string) => {
    await asignarPlanUrgente(alumnoId);
  };

  // Handlers para abrir Quick Swap y WhatsApp
  const handleOpenQuickSwapFromAlert = (alert: CriticalAlert) => {
    const planActivo =
      planes.find((p) => p.alumno_id === alert.alumnoId && p.estado === "ACTIVO") ||
      planes.find((p) => p.alumno_id === alert.alumnoId);
    setQuickSwapData({
      isOpen: true,
      alumnoNombre: alert.alumnoNombre,
      alumnoId: alert.alumnoId,
      ejercicioActual: alert.ejercicioNombre,
      ejercicioActualId: alert.ejercicioId,
      ejercicioEnRutinaId: alert.ejercicioEnRutinaId,
      planId: planActivo?.id,
      alertaId: alert.id,
      reporteDolorId: alert.reporteDolorId,
      dolorDetalle: alert.detalle,
      zona: alert.zona,
    });
  };

  const handleOpenWhatsAppModal = (
    alumno: Perfil,
    exerciseName?: string,
  ) => {
    setWhatsappData({
      isOpen: true,
      alumnoNombre: alumno.nombre_completo,
      phone: alumno.telefono,
      exerciseName: exerciseName || "Press de Banca Plano",
    });
  };

  const handleSwapSuccess = (originalExercise: string, newExercise: string, motivo?: string) => {
    const store = useCoachStudioStore.getState();
    const planActivo =
      planes.find((p) => p.alumno_id === quickSwapData.alumnoId && p.estado === "ACTIVO") ||
      planes.find((p) => p.alumno_id === quickSwapData.alumnoId) ||
      store.planes.find((p) => p.alumno_id === quickSwapData.alumnoId && p.estado === "ACTIVO") ||
      store.planes.find((p) => p.alumno_id === quickSwapData.alumnoId);
    const planId = quickSwapData.planId || planActivo?.id || "demo-plan-1";

    const ejOriginal = store.ejercicios.find(
      (e) => e.nombre.toLowerCase() === originalExercise.toLowerCase(),
    );
    const ejNuevo = store.ejercicios.find(
      (e) => e.nombre.toLowerCase() === newExercise.toLowerCase(),
    );

    store.registrarSustitucion({
      planId,
      ejercicioEnRutinaId: quickSwapData.ejercicioEnRutinaId,
      ejercicioOriginalId:
        quickSwapData.ejercicioActualId || ejOriginal?.id || "ej-orig-default",
      ejercicioSustitutoId: ejNuevo?.id || "ej-sust-default",
      originalNombre: originalExercise,
      nuevoNombre: newExercise,
      motivo: motivo || "Sustitución biomecánica por molestia informada",
      alertaId: quickSwapData.alertaId,
    });
    void cargarMolestias();
  };

  // GOZS-1561: el store no tiene todos los planes; `planActivoDe` ya resuelve con la fila del directorio.
  const actividadesEnStore = store.isLiveDatabase && store.alumnoActividades.length > 0;
  const contratacionesEnStore = store.isLiveDatabase && store.contrataciones.length > 0;
  const contextoTabla: ContextoColumnasAlumnos = {
    alumnoActividades: hasInitialData && !actividadesEnStore ? initialDataset?.alumnoActividades ?? [] : store.alumnoActividades,
    contrataciones: hasInitialData && !contratacionesEnStore ? initialDataset?.contrataciones ?? [] : store.contrataciones,
    planes,
    planesMembresia: planesCobros,
    molestias: molestiasActivas,
    estancados: estancadosMap,
    viewerPermisos,
    esModoReal: isLiveInicio,
    puedeVerCuota: puedeVerFinanzasDe,
    resolverEstadoCuota,
    cobroEstadoPorAlumnoId,
    estadoAlumnoPorId,
    contratacionesDe: (id) =>
      store.getContratacionesAlumno
        ? store.getContratacionesAlumno(id)
        : (store.contrataciones?.filter((c) => c.alumno_id === id && c.estado !== "VENCIDA") ?? []),
    planActivoDe,
    historialDe: getHistorialCargas,
    viajaALaFicha: true,
    abrirFicha: (alumno) => abrirFichaEnUrl(alumno.id),
    adelantarFicha: adelantarFila,
    abrirChat: openChatForAlumno,
    enviarWhatsApp: isWhatsAppEnabled ? (alumno) => handleOpenWhatsAppModal(alumno) : undefined,
    asignarRutina: setAssignRoutineTarget,
    menuAbiertoId: openMenuAlumnoIdProp,
  };

  const alumnosVencidos = personas.filter((a) => !estaDeBaja(a) && puedeVerFinanzasDe(a) && esCuotaVencida(a));
  const cuotasParaRevisar: CuotaPendiente[] = alumnosVencidos.map((a) => {
    // El monto y la fecha exacta están solo si las cuotas ya se leyeron (Cobros); si no, la fecha del perfil.
    const cuota = cobrosInicio.find((c) => c.alumnoId === a.id && c.estado === "VENCIDO");
    return {
      alumnoId: a.id,
      alumnoNombre: a.nombre_completo,
      monto: cuota?.monto,
      fechaVencimiento: cuota?.fechaVencimiento ?? a.fecha_vencimiento_cuota,
    };
  });

  return (
    <div className="relative w-full max-w-full overflow-x-hidden pb-28 sm:pb-32 lg:pb-12">
      {/* Offline Status Warning Bar */}
      {!isOnline && (
        <div
          role="alert"
          className="s-aviso s-aviso--aviso mb-4 flex items-center justify-between rounded-2xl border border-warning-soft-border bg-warning-soft p-3 text-sm text-warning-soft-foreground"
        >
          <div className="flex items-center gap-2">
            <CloudOff className="s-ic s-ic-16 shrink-0" aria-hidden="true" />
            <span>
              <strong>Sin conexión.</strong> Los cambios se guardan en este dispositivo y se envían al reconectar ({pendingEvents.length} pendientes).
            </span>
          </div>
        </div>
      )}

      {datasetError && alumnos.length === 0 && !isLoading && (
        <ErrorSeccion
          className="mb-4"
          titulo={datasetError}
          onReintentar={() => void sincronizarStudio({ forzar: true })}
          data-testid="studio-dataset-load-error"
          testIdReintentar="btn-reintentar-carga-studio"
        />
      )}

      {/* Main view switcher · GOZS-1297: un <ViewTransition> por rama, en el punto de montaje (con un
          <div> por encima no dispara). Lista ↔ ficha por el eje X (`s-vt-detalle`, --s-vt-eje). */}
      {!selectedAlumno ? (
        <ViewTransition key="lista" enter="s-vt-detalle" exit="s-vt-detalle" default="none">
        <div className="w-full max-w-[1280px] mx-auto space-y-6">
          {/* Header de Coach Studio (08 §4.1, 09 P02): Saludo H1 + Segmented + Alta de Alumno */}
          <PageHeader
            title={coachFirstName ? `Hola, ${coachFirstName}` : "Hola"}
            description={
              <span className="tabular-nums">
                <span className="sm:hidden">{fechaSaludo.replace(/ de (\p{L}{3})\p{L}*$/u, " $1")}</span>
                <span className="hidden sm:inline">{fechaSaludo}</span>
                {` · ${conteoClasesHoy ?? "—"} ${conteoClasesHoy === 1 ? "clase" : "clases"} hoy · ${totalParaRevisar ?? "—"}${faltanAlumnos && totalParaRevisar !== null ? "+" : ""} ${
                  totalParaRevisar === 1 ? "pendiente" : "pendientes"
                }`}
                <span className="hidden sm:inline"> para revisar</span>
              </span>
            }
            actions={
              <>
                {isLoading ? <Chip>Sincronizando…</Chip> : null}
                {/* Alta de alumno (P02). El período pasó a Cobros (GOZS-1496). */}
                <StudioButton
                  variant="default"
                  onClick={() => setIsInviteModalOpen(true)}
                  data-testid="open-invite-student-btn"
                  title="Dar de alta a un nuevo alumno al instante"
                >
                  <Plus className="s-ic s-ic-16" aria-hidden="true" />
                  <span>Alta de alumno</span>
                </StudioButton>
              </>
            }
          />

          {/* Fila superior de 4 KPIs consumiendo la fuente única de verdad KpisNegocio (GOZS-379, FIX-06, FIX-08) */}
          <div>
            <BusinessKpiStrip
              kpis={kpis ?? undefined}
              cargando={isLiveInicio && kpis === null}
              error={kpisError}
              onRetry={actualizarKpis}
              puedeVer={puedeVerMontos(activeRole, accesoFinanciero)}
              veCuotas={veFinanzas}
              rol={activeRole}
              periodo={tipoPeriodo}
              totalAlumnos={(faltanAlumnos && conteoInicial?.todos) || personas.length}
              alumnosAlDia={
                isLiveInicio
                  ? (faltanAlumnos ? conteoInicial?.al_dia : undefined) ?? (veFinanzas ? personas.filter(esCuotaAlDia).length : 0)
                  : undefined
              }
              sinEntrenarNombres={sinEntrenarInicio.map((a) => a.nombre_completo)}
              sinEntrenarAlDia={veFinanzas && !faltanAlumnos ? sinEntrenarInicio.filter(esCuotaAlDia).length : undefined}
              sinRutina={(faltanAlumnos ? conteoInicial?.sin_rutina : undefined) ?? alumnosSinPlan.length}
              sinRutinaParcial={faltanAlumnos && conteoInicial?.sin_rutina === undefined}
              cuotasEnMora={cuotasEnMoraInicio}
              onAsignarClick={() => setIsAssignModalOpen(true)}
              onIngresosClick={() => {
                navegar("/studio/ingresos");
              }}
              onSinEntrenarClick={() => {
                setSinEntrenarFilter(true);
                setCurrentPage(1);
              }}
            />
          </div>

          {/* Bloque central: 'Para revisar hoy' + 'Clases de hoy y atajos de chat' (L02-P01: 2fr/1fr >=1024, 1 col debajo) */}
          <div className="grid grid-cols-1 gap-3 md:gap-4 lg:items-start lg:grid-cols-[minmax(0,1.82fr)_minmax(0,1fr)]">
            <div className="min-w-0">
              <ParaRevisarHoy
                molestias={isLiveInicio ? molestiasActivas : undefined}
                cuotasVencidas={cuotasParaRevisar}
                sinRutina={alumnosSinPlan.map((a) => ({ alumnoId: a.id, alumnoNombre: a.nombre_completo }))}
                sinEntrenar={
                  isLiveInicio && kpis === null
                    ? null
                    : sinEntrenarInicio.map((a) => ({
                        alumnoId: a.id,
                        alumnoNombre: a.nombre_completo || "Alumno",
                        ultimoEntreno: a.ultimo_entreno_at,
                      }))
                }
                parcial={
                  faltanAlumnos
                    ? {
                        revisados: listaInicial!.filas.length,
                        total: conteoInicial?.todos,
                        totales: {
                          ...(veFinanzas && conteoInicial?.debe !== undefined && { cuota: conteoInicial.debe }),
                          ...(conteoInicial?.sin_rutina !== undefined && { sin_rutina: conteoInicial.sin_rutina }),
                          ...(kpis && { sin_entrenar: kpis.sin_entrenar_7d_ids.length }),
                        },
                        cargando: revisandoTodos,
                        onRevisarTodos: revisarTodos,
                      }
                    : null
                }
                veCuotas={veFinanzas}
                isLiveMode={isLiveInicio}
                onSelectAlumno={(id) => abrirFichaEnUrl(id)}
                onGestionarCobro={(id) => {
                  pedirCobroDeAlumno(id);
                  navegar("/studio/cobros");
                }}
                onAsignarRutina={(id) => setAssignRoutineTarget(personas.find((a) => a.id === id) ?? null)}
                onEscribirle={openChatForAlumno}
                onTotalChange={setTotalParaRevisar}
              />
            </div>
            <div className="min-w-0">
              <ClasesHoyAtajosChat
                isLiveMode={isLiveInicio}
                onConteoHoy={setConteoClasesHoy}
              />
            </div>
          </div>

          {/* Directorio de Atletas */}
          <div className="w-full">
          <Card
            id="alumnos-directory"
            role="region"
            aria-labelledby="dir-t"
            className="min-w-0"
            data-testid="alumnos-directory"
          >
            {/* Barra del directorio: título y cuenta · buscador · filtros con cuenta · herramientas */}
            <div className="s-dir-barra flex flex-wrap items-center gap-3 border-b border-border">
              <div className="flex items-baseline gap-3">
                <h2 id="dir-t" className="s-t-bs m-0 text-base font-semibold text-foreground">
                  Alumnos
                </h2>
                {conteosChips.ALL !== undefined && (
                  <span className="s-t-sec text-xs text-subtle-foreground tabular-nums">
                    {conteosChips.ALL} {conteosChips.ALL === 1 ? "activo" : "activos"}
                  </span>
                )}
              </div>
              <div className="s-dir-barra__buscar">
                <StudioInput
                  busqueda
                  size="sm"
                  value={filterQuery}
                  onValueChange={(v) => {
                    setFilterQuery(v);
                    setCurrentPage(1);
                  }}
                  placeholder="Buscar alumno"
                  aria-label="Buscar alumno"
                  className="w-full"
                />
              </div>
                  <div role="group" aria-label="Filtrar por estado" className="s-barra__filtros">
                    {(
                      [
                        { id: "ALL", testId: "chip-filtro-todos", label: "Todos" },
                        { id: "ACTIVA", testId: "chip-filtro-al-dia", label: CUOTA.AL_DIA.rotulo },
                        { id: "PENDIENTE", testId: "chip-filtro-pago-pendiente", label: CUOTA.POR_VENCER.rotulo },
                        { id: "VENCIDA", testId: "chip-filtro-vencida", label: CUOTA.VENCIDA.rotulo },
                        { id: "NUEVOS", testId: "chip-filtro-nuevos", label: "Nuevos" },
                      ] as const
                    )
                      // Sin permiso de montos la base no informa la cuota: esos filtros darían siempre vacío.
                      .filter((chip) => veFinanzas || chip.id === "ALL" || chip.id === "NUEVOS")
                      .map((chip) => {
                      const activo = paymentFilter === chip.id;
                      return (
                        <ChipButton
                          key={chip.id}
                          onClick={() => handlePaymentFilterChange(chip.id)}
                          data-testid={chip.testId}
                          pressed={activo}
                          data-selected={activo}
                          count={conteosChips[chip.id]}
                        >
                          {chip.label}
                        </ChipButton>
                      );
                    })}

                    {sinEntrenarFilter && (
                      <ChipButton
                        onClick={() => {
                          setSinEntrenarFilter(false);
                          setCurrentPage(1);
                        }}
                        data-testid="chip-sin-entrenar"
                        pressed
                        removable
                        aria-label="Sin entrenar +7 días. Quitar filtro"
                      >
                        Sin entrenar +7 días
                      </ChipButton>
                    )}
                  </div>

                  <div className="ml-auto flex items-center">
                    {/* Herramientas secundarias del directorio, fuera de la vista principal */}
                    <div
                      data-testid="directorio-herramientas"
                      onKeyDown={(e) => {
                        // K11: Escape cierra y el foco vuelve al disparador.
                        if (e.key === "Escape" && herramientasOpen) {
                          e.stopPropagation();
                          setHerramientasOpen(false);
                          e.currentTarget.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.focus();
                        }
                      }}
                    >
                      <Popover open={herramientasOpen} onOpenChange={setHerramientasOpen}>
                        <PopoverTrigger
                          className="s-icon-btn s-icon-btn--contorno"
                          aria-label="Más herramientas del directorio"
                          aria-haspopup="dialog"
                          aria-expanded={herramientasOpen}
                        >
                          <MoreHorizontal className="s-ic s-ic-16" aria-hidden="true" />
                        </PopoverTrigger>
                        {/* K0 d: montado con la ventana cerrada (las pruebas leen el botón del constructor en servidor). */}
                        <PopoverContent
                          forceMount
                          align="end"
                          role="dialog"
                          aria-label="Más herramientas del directorio"
                          style={{ top: "100%", bottom: "auto", marginTop: 4, marginBottom: 0 }}
                        >
                          <div className="flex flex-col gap-2">
                          <StudioButton
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setHerramientasOpen(false);
                              setLocalIsBuilderOpen(true);
                            }}
                            data-testid="open-routine-builder-btn"
                            aria-label="Nueva rutina en el constructor"
                          >
                            <Plus className="s-ic s-ic-16" aria-hidden="true" />
                            Nueva rutina en el constructor
                          </StudioButton>
                          <div className="flex items-center gap-2" data-testid="preview-athlete-control">
                            <Select
                              size="sm"
                              value={previewAlumno?.id || ""}
                              onChange={(e) => {
                                const id = e.target.value;
                                if (!id) {
                                  setPreviewAlumno(null);
                                  return;
                                }
                                const found = alumnos.find((a) => a.id === id);
                                if (found) setPreviewAlumno(found);
                              }}
                              className="min-w-0 flex-1"
                              data-testid="preview-athlete-select"
                              aria-label="Alumno para «Ver como alumno»"
                            >
                              <option value="">Ver como alumno…</option>
                              {alumnos.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.nombre_completo}
                                </option>
                              ))}
                            </Select>
                            <StudioButton
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                const target = previewAlumno || selectedAlumno || alumnos[0] || null;
                                setPreviewAlumno(target);
                              }}
                              data-testid="preview-athlete-btn"
                              aria-label="Ver como alumno"
                            >
                              <Eye className="s-ic s-ic-16" aria-hidden="true" />
                              Ver
                            </StudioButton>
                          </div>
                          <Checkbox
                            id="toggle-whatsapp-config"
                            checked={isWhatsAppEnabled}
                            onChange={(e) => setWhatsAppEnabled(e.target.checked)}
                            data-testid="toggle-whatsapp-config"
                            label="WhatsApp en acciones"
                          />
                          </div>
                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>
            </div>

            <div
              id="directorio-alumnos-body"
              className="w-full min-w-0 max-w-full overflow-x-auto touch-pan-x overscroll-x-contain"
              style={{ WebkitOverflowScrolling: "touch" }}
            >
              <TablaAlumnos
                filas={filasInicio}
                contexto={contextoTabla}
                tramo={FILAS_INICIO}
                total={totalDirectorio}
                cargando={directorioEnBase && (!listaDirectorio || listaDirectorio.cargando)}
                rowNuevo={(alumno) => alumno.id === alumnoNuevoId}
                emptyTitle={hayFiltros ? "Sin alumnos encontrados" : "No tenés alumnos activos"}
                emptyDescription={
                  hayFiltros
                    ? "No hay alumnos con los filtros seleccionados."
                    : "Los alumnos que diste de baja están en Alumnos, pestaña «Bajas»."
                }
                error={
                  directorioEnBase && listaDirectorio?.error && filteredAlumnos.length === 0 ? (
                    <ErrorSeccion
                      className="m-4"
                      titulo="No pudimos cargar los alumnos."
                      onReintentar={reintentarDirectorio}
                      data-testid="directorio-error"
                      testIdReintentar="btn-reintentar-directorio"
                    />
                  ) : undefined
                }
                accion={
                  <StudioButton
                    variant="outline"
                    size="sm"
                    onClick={() => navegar(rutaTodosLosAlumnos)}
                    data-testid="directorio-ver-todos"
                  >
                    Ver todos los alumnos
                  </StudioButton>
                }
              />
            </div>
          </Card>
          </div>
        </div>
        </ViewTransition>
      ) : (
        /* Ficha del Alumno View */
        <ViewTransition key="ficha" enter="s-vt-detalle" exit="s-vt-detalle" default="none">
        <div>
        <StudentDetailDiferida
          alumno={selectedAlumno}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onBack={() => {
            // GOZS-1490: a la pantalla de origen (Cobros, Rutinas…) o, sin origen, a la lista de Inicio.
            volverDeFicha(navegar);
            void cargarMolestias();
          }}
          rutinaActiva={activePlan}
          historialPlanes={historialPlanes}
          historialCargas={historialCargas}
          dias={dias}
          ejerciciosEnRutina={ejerciciosEnRutina}
          ejerciciosCatalogo={ejercicios}
          onOpenHistoricalLoads={() => setHistoricalLoadsOpen(true)}
          onClonarUltimaRutina={clonarUltimaRutina}
          isOffline={!isOnline}
          contratacion={contratacionAlumno}
          onRegistrarRenovacion={registrarRenovacionManual}
          onExtenderExcepcional={extenderContratacionExcepcional}
          onOpenChat={() => setChatOpen(true)}
          onActualizarNivelVista={actualizarNivelVistaAlumno}
          onPreviewAthlete={(a) => setPreviewAlumno(a)}
          onAssignRoutine={(a) => setAssignRoutineTarget(a)}
          currentUserId={activeUserId}
          currentUserRole={activeRole}
          currentUserAccesoFinanciero={accesoFinanciero}
          dolorActivo={dolorActivoAlumno}
          onDolorEstadoChange={handleDolorEstadoChange}
          onQuickSwap={handleOpenQuickSwapFromAlert}
        />
        </div>
        </ViewTransition>
      )}

      {/* Modal de Sustitución Rápida ante Dolor (Quick Swap) */}
      {quickSwapData.isOpen && (
        <QuickSwapModal
          isOpen={quickSwapData.isOpen}
          onClose={() => setQuickSwapData((prev) => ({ ...prev, isOpen: false }))}
          alumnoNombre={quickSwapData.alumnoNombre}
          alumnoId={quickSwapData.alumnoId}
          ejercicioActual={quickSwapData.ejercicioActual}
          ejercicioActualId={quickSwapData.ejercicioActualId}
          ejercicioEnRutinaId={quickSwapData.ejercicioEnRutinaId}
          planId={quickSwapData.planId}
          alertaId={quickSwapData.alertaId}
          reporteDolorId={quickSwapData.reporteDolorId}
          dolorDetalle={quickSwapData.dolorDetalle}
          zona={quickSwapData.zona}
          catalogoEjercicios={ejercicios}
          onSwapSuccess={handleSwapSuccess}
        />
      )}

      {/* Modal de Templates WhatsApp en Tono Argentino (Fat-Finger Friendly) */}
      {whatsappData.isOpen && (
        <WhatsAppTemplateModal
          isOpen={whatsappData.isOpen}
          onClose={() => setWhatsappData((prev) => ({ ...prev, isOpen: false }))}
          alumnoNombre={whatsappData.alumnoNombre}
          phone={whatsappData.phone}
          exerciseName={whatsappData.exerciseName}
        />
      )}

      {/* Modal de Asignación Urgente de Rutinas */}
      {isAssignModalOpen && (
        <AssignPlanModal
          isOpen={isAssignModalOpen}
          onClose={() => setIsAssignModalOpen(false)}
          alumnosSinPlan={alumnosSinPlan}
          onAssignPlan={handleAssignPlan}
          onSelectAlumno={(id) => abrirFichaEnUrl(id)}
          onOpenAssignRoutine={(alumno) => {
            setIsAssignModalOpen(false);
            setAssignRoutineTarget(alumno);
          }}
        />
      )}

      {/* Modal de Previsualización y Confirmación de Rutinas Genéricas (GOZS-245) */}
      {assignRoutineTarget !== null && (
        <AssignRoutinePreviewModal
          isOpen={true}
          onClose={() => setAssignRoutineTarget(null)}
          alumno={assignRoutineTarget}
          datosRutinas={datosRutinasAsignables}
          onConfirmAssign={async (alumnoId, plantillaId) => {
            await asignarPlanDesdePlantilla(alumnoId, plantillaId);
            setAssignRoutineTarget(null);
          }}
          onCrearNueva={(alumno) => {
            setAssignRoutineTarget(null);
            setNuevaRutinaPara(alumno);
          }}
        />
      )}

      {/* Modal "Alta de alumno": alta directa + tarjeta de contingencia + recarga de alumnos */}
      {isInviteModalOpen && (
        <InviteStudentModal
          isOpen={isInviteModalOpen}
          onClose={() => {
            setIsInviteModalOpen(false);
            if (altaPendienteRef.current) setAlumnoNuevoId(altaPendienteRef.current);
            altaPendienteRef.current = null;
          }}
          puedeAltaAuxiliar={activeRole === "ADMIN"}
          puedeRegistrarCobro={veFinanzas}
          onInvited={(alumnoId) => {
            if (alumnoId) altaPendienteRef.current = alumnoId;
            return sincronizarStudio({ forzar: true });
          }}
        />
      )}

      {/* Constructor Visual de Rutinas Drag & Drop + Superseries */}
      {isBuilderModalVisible && (
        <RoutineBuilderModal
          isOpen={isBuilderModalVisible}
          onClose={handleCloseBuilderModal}
          catalogoEjercicios={ejercicios}
          alumnoId={nuevaRutinaPara?.id ?? selectedAlumno?.id}
          alumnoNombre={(nuevaRutinaPara ?? selectedAlumno)?.nombre_completo || "Plantilla maestra"}
          planInicial={nuevaRutinaPara ? null : activePlan}
          nombresExistentes={nombresPlanes}
          diasIniciales={dias}
          ejerciciosEnRutinaIniciales={ejerciciosEnRutina}
          onRoutineSaved={(guardada) =>
            // OPT-07: el plan y su árbol vienen en la respuesta del guardado; no se relee nada.
            void store.aplicarRutinaGuardada(guardada)
          }
        />
      )}

      {/* Modal Simulador / Vista Previa de Atleta en marco móvil (GOZS-345) */}
      {previewAlumno !== null && (
        <AthletePreviewModal
          isOpen={true}
          onClose={() => setPreviewAlumno(null)}
          alumnoId={previewAlumno?.id}
          alumnoNombre={previewAlumno?.nombre_completo}
          dataset={{
            alumnos,
            planes,
            dias,
            ejerciciosEnRutina,
            ejercicios,
          }}
          onSelectAlumno={(id) => {
            const found = alumnos.find((a) => a.id === id);
            if (found) setPreviewAlumno(found);
          }}
        />
      )}

      {/* Lateral Panel / Modal: Historical Loads & RPE */}
      {isHistoricalLoadsOpen && (
        <HistoricalLoadsDrawer
          isOpen={isHistoricalLoadsOpen}
          onClose={() => setHistoricalLoadsOpen(false)}
          alumno={selectedAlumno}
          historial={historialCargas}
        />
      )}

      {/* Floating Action Button (FAB) of Chat */}
      {isChatOpen && (
        <ChatFab
          alumno={chatAlumno}
          isOpen={isChatOpen}
          isLiveMode={isLiveInicio}
          onToggle={() => {
            if (isChatOpen) {
              setChatAlumnoId(null);
              // ADR-007 T07: el store de chat no viaja en el JS inicial (registro liviano).
              elegirConversacionChat(null);
            }
            setChatOpen(!isChatOpen);
          }}
        />
      )}
    </div>
  );
}

/** Filas del directorio en Inicio: el resto está en Alumnos. GOZS-1571: pocas filas montadas, vuelta rápida desde Cobros. */
const FILAS_INICIO = 8;
