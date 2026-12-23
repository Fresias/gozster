"use client";

import * as React from "react";
import { ViewTransition } from "react";
import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";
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
import { Button } from "@/components/ui/button";
import { DataTable, type ColumnDef } from "@/components/ui/data-table";
import { precargarFichaAlumno, StudentDetailDiferida } from "@/components/coach/student-detail-diferida";
import { adelantarFichaAlumno } from "@/lib/intencion-studio";
import { ParaRevisarHoy } from "@/components/coach/para-revisar-hoy";
import {
  type DolorActivo,
  type EstadoDolor,
  etiquetaNivelDolor,
  molestiasActivasCache,
  tonoNivelDolor,
  nivelDesdeEva,
  seleccionarDolorActivoAlumno,
} from "@/lib/dolor";
import { esAlumnoNuevo } from "@/lib/alumno-nuevo";
import { getRutinaVigenciaInfo } from "@/lib/rutina-vigencia";
import { planActivoDirectorio } from "@/lib/plan-activo-directorio";
import { diasCalendarioAr, etiquetaRecenciaEntrenoAr } from "@/lib/fechas-ar";
import { applyDemoEstados, useDemoAlertEstados } from "@/components/coach/critical-alerts-store";
import { getDemoCriticalAlerts, type CriticalAlert } from "@/components/coach/critical-alerts-data";
import {
  ETIQUETAS_FILTRO_ACTIVIDAD,
  ETIQUETAS_ACTIVIDAD,
  alumnoTieneActividad,
  derivarLabelsActividadAlumno,
  obtenerActividadesAlumno,
} from "@/lib/alumno-actividades";
import { ActivityLabels, ActivityLabelsLegend } from "@/components/coach/activity-labels";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { StatusBadge, type StatusBadgeVariant } from "@/components/ui/status-badge";
import {
  User,
  MessageSquare,
  Plus,
  ChevronDown,
  MoreHorizontal,
  AlertCircle,
  CloudOff,
  Eye,
  Pencil,
  WhatsApp,
  Check,
} from "@/components/ui/icons-iniciales";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ChipButton } from "@/components/ui/chip";
import { ListRow } from "@/components/ui/list-row";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Toast } from "@/components/ui/toast";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { esAlumno } from "@/lib/es-alumno";
import {
  StudioAviso,
  StudioButton,
  StudioInput,
  StudioRowActions,
  StudioTabs,
} from "@/components/coach/glass";
import { contarCuotasVencidas, contarCuotasVencidasDataset, useCobrosStore } from "@/store/use-cobros-store";
import { useInicioStudioSync } from "@/store/use-inicio-studio-sync";
import {
  claveKpisNegocio,
  periodoKpis,
  faltaParaVencerKpis,
  useKpisNegocioCache,
  vigilarCambiosDeKpis,
} from "@/store/use-kpis-negocio-cache";
import { datasetYaHidratado, hidratarStudioUnaVez } from "@/lib/studio-hidratacion";
import { derivarBadgePlan } from "@/lib/planes";
import { esEntrenadorDeApoyo, puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import { MontoOculto } from "@/components/coach/monto-oculto";
import { compararBajaMasReciente, estaDeBaja, formatearFechaBaja } from "@/lib/baja-alumno";

import type { LiveSupabaseDataset, AlumnoEstancado } from "@/services/alumnos-service";
import type { FiltroDirectorio, SemillaDirectorio } from "@/services/vista-alumnos-service";
import { claveConteoAlumnos, claveVistaAlumnos, semillaConsumida, useVistaAlumnos } from "@/store/use-vista-alumnos";
import { mapaEstadoCobros, resolverEstadoCuotaDirectorio, type EstadoCobroAlumno } from "@/lib/estado-cuota-directorio";
import type { Perfil, PlanEntrenamiento } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";
import { claveDia, ZONA_GIMNASIO } from "@/lib/hora-gimnasio";
import { elegirConversacionChat } from "@/store/chat-store-registro";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";
import { idUsuarioValidado } from "@/lib/identidad-alumno";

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
const StudioSankeyModal = dynamic(() =>
  import("@/components/coach/studio-sankey-modal").then((m) => m.StudioSankeyModal),
  { loading: () => null },
);

/**
 * "Jueves 3 de diciembre" en hora del gimnasio. Zona fija para que el SSR (UTC en
 * Vercel) y el navegador rendericen el mismo texto (GOZS-1095, A2: React #418).
 */
export function formatearFechaSaludo(now: Date): string {
  try {
    const fmt = (opts: Intl.DateTimeFormatOptions) =>
      now.toLocaleDateString("es-AR", { ...opts, timeZone: ZONA_GIMNASIO });
    const diaSemana = fmt({ weekday: "long" });
    return `${diaSemana.charAt(0).toUpperCase()}${diaSemana.slice(1)} ${fmt({ day: "numeric" })} de ${fmt({ month: "long" })}`;
  } catch {
    return "Hoy";
  }
}

const SIN_ESTANCADOS: AlumnoEstancado[] = [];

// Contract strings for studio-layout-testeo:
// grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]
// className="xl:col-span-2"
// relative self-stretch
// hasPendingAlerts ? "xl:col-start-1" : "xl:col-span-2"
// hasPendingAlerts && (

interface PropsCoachStudioView {
  coachName?: string | null;
  initialDataset?: LiveSupabaseDataset | null;
  estancados?: AlumnoEstancado[];
  initialAlumnosExpanded?: boolean;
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

/** GOZS-1693: `cuota` que proyecta el servidor para la fila del directorio (null si no viene). */
function cuotaDeServidor(alumno: Perfil): "AL_DIA" | "PENDIENTE" | "VENCIDA" | "EN_PAUSA" | "SIN_PLAN" | null {
  return (alumno as Perfil & { cuota?: "AL_DIA" | "PENDIENTE" | "VENCIDA" | "EN_PAUSA" | "SIN_PLAN" | null }).cuota ?? null;
}

function CoachStudioViewContenido({
  coachName,
  initialDataset,
  estancados = SIN_ESTANCADOS,
  initialAlumnosExpanded = true,
  userRole = null,
  userId = null,
  initialEstado = null,
  openMenuAlumnoIdProp = null,
  semillaDirectorio = null,
  estadoUrl,
  idAlumnoUrl,
  navegar,
}: PropsCoachStudioView & { estadoUrl: string | null; idAlumnoUrl: string | null; navegar: (url: string) => void }) {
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
    toast,
    currentPage,
    itemsPerPage,
    openChatForAlumno,
    setWhatsAppEnabled,
    setHistoricalLoadsOpen,
    setChatOpen,
    setChatAlumnoId,
    setRoutineBuilderOpen,
    setCurrentPage,
    dismissToast,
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
  // GOZS-380 / GOZS-131: Apertura por defecto (true) y persistencia en localStorage
  const [isAlumnosExpanded, setIsAlumnosExpanded] = React.useState(initialAlumnosExpanded);
  // P16: «Más herramientas del directorio» (K11, controlado para cerrar con Escape y devolver el foco).
  const [herramientasOpen, setHerramientasOpen] = React.useState(false);
  const showAlumnosBody = isAlumnosExpanded;

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.localStorage) {
      try {
        const saved = localStorage.getItem("gozster_directorio_alumnos_expanded");
        if (saved !== null) {
          setIsAlumnosExpanded(saved === "true");
        }
      } catch {
        // Fallback seguro si localStorage está inaccesible
      }
    }
  }, []);

  React.useEffect(() => {
    const handleExpandAndScroll = () => {
      setIsAlumnosExpanded(true);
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
    (param: string | null | undefined): "ALL" | "ACTIVA" | "PENDIENTE" | "NUEVOS" => {
      if (!param) return "ALL";
      const p = param.toLowerCase().trim();
      if (p === "pago_pendiente" || p === "pendiente" || p === "vencida") {
        return "PENDIENTE";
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
  const [pestanaEstado, setPestanaEstado] = React.useState<"activos" | "de-baja">("activos");
  const [paymentFilter, setPaymentFilter] = React.useState<
    "ALL" | "ACTIVA" | "PENDIENTE" | "NUEVOS"
  >(() => getFilterFromEstadoParam(initialEstado ?? estadoUrl));
  // Si `?estado=` cambia después (Atrás/Adelante del navegador), el filtro lo sigue.
  const [estadoUrlVisto, setEstadoUrlVisto] = React.useState(estadoUrl);
  if (estadoUrlVisto !== estadoUrl) {
    setEstadoUrlVisto(estadoUrl);
    setPaymentFilter(getFilterFromEstadoParam(estadoUrl));
  }

  const handlePaymentFilterChange = (filter: "ALL" | "ACTIVA" | "PENDIENTE" | "NUEVOS") => {
    setPaymentFilter(filter);
    setCurrentPage(1);

    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (filter === "PENDIENTE") {
        url.searchParams.set("estado", "pago_pendiente");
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
  const cuotasFrescas = useCobrosStore((s) => s.cuotasFrescas);
  const cuotasEnMoraInicio = React.useMemo(() => {
    if (hasInitialData && !useHydratedStore && Array.isArray(initialDataset!.cobros)) {
      return contarCuotasVencidasDataset(initialDataset!.cobros, hoyIsoAr);
    }
    if (cuotasFrescas) return contarCuotasVencidas(cobrosInicio, hoyIsoAr);
    return undefined;
  }, [hasInitialData, useHydratedStore, initialDataset, cuotasFrescas, cobrosInicio, hoyIsoAr]);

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

  const esCuotaVencida = React.useCallback((alumno: Perfil): boolean => {
    const estado = resolverEstadoCuota(alumno);
    return estado === "PENDIENTE" || estado === "VENCIDA";
  }, [resolverEstadoCuota]);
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
  const [isSankeyModalOpen, setIsSankeyModalOpen] = React.useState(false);
  const filtroActividad = store.filtroActividad ?? "TODAS";
  const setFiltroActividad = store.setFiltroActividad;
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
  // GOZS-1560 (decisión de Gabriel): del día 1 del mes a HOY, igual que Dashboard, Ingresos y Cobros.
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
  const alumnosSinEntrenarInicio = React.useMemo(() => {
    const ids = kpis?.sin_entrenar_7d_ids ?? [];
    return alumnos
      .filter((a) => ids.includes(a.id))
      .map((a) => ({ id: a.id, nombreCompleto: a.nombre_completo || "Alumno" }));
  }, [kpis?.sin_entrenar_7d_ids, alumnos]);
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
  // Fuente única de "Para revisar hoy": molestias activas + cuotas vencidas del mismo store que Cobros.
  const cuotasVencidasInicio = React.useMemo(() => {
    const permitidosIds = new Set(alumnos.filter(puedeVerFinanzasDe).map((a) => a.id));
    if (isLiveInicio) {
      return cobrosInicio.filter((c) => c.estado === "VENCIDO" && permitidosIds.has(c.alumnoId));
    }
    const restringidosIds = new Set(alumnos.filter((a) => !puedeVerFinanzasDe(a)).map((a) => a.id));
    return cobrosInicio.filter((c) => c.estado === "VENCIDO" && !restringidosIds.has(c.alumnoId));
  }, [cobrosInicio, isLiveInicio, alumnos, puedeVerFinanzasDe]);
  // null = todavía no se sabe (bloque diferido cargando o primera lectura en curso): el saludo muestra «—».
  const [conteoClasesHoy, setConteoClasesHoy] = React.useState<number | null>(null);
  const [totalParaRevisar, setTotalParaRevisar] = React.useState(0);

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
      // GOZS-1576: sesión vencida o revocada → «Tu sesión expiró» en /login, no «No se pudieron cargar».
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

  const getInitials = (nombre: string) => {
    return nombre
      .split(" ")
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();
  };

  // Retention metrics (calculadas en vivo o para dataset demo)
  const metricas = {
        cantActivas: alumnos.filter(
          (a) => a.estado_membresia === "ACTIVA",
        ).length,
        cantSinPlanEntrenamiento: alumnos.filter(
          (a) => a.estado_membresia === "ACTIVA" && !planActivoDe(a),
        ).length,
        cantClientesPerdidosMes: alumnos.filter(
          (a) => a.estado_membresia === "INACTIVA",
        ).length,
      };

  const alumnosSinPlan = alumnos.filter((a) => {
    if (!esAlumno(a)) return false;
    const isActiva = a.estado_membresia === "ACTIVA";
    if (!isActiva) return false;
    return !planActivoDe(a);
  });

  const filtradosSinPestana = alumnos.filter((a) => {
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
      matchPayment = puedeVerFinanzasDe(a) && esCuotaVencida(a);
    } else if (paymentFilter === "NUEVOS") {
      matchPayment = esAlumnoNuevo(a.created_at);
    }

    const matchSinEntrenar = !sinEntrenarFilter || (kpis?.sin_entrenar_7d_ids ?? []).includes(a.id);

    const alumnoActividadesEfectivas = hasInitialData
      ? (store.isLiveDatabase && store.alumnoActividades.length > 0
          ? store.alumnoActividades
          : (initialDataset?.alumnoActividades ?? []))
      : store.alumnoActividades;
    const contratacionesEfectivas = hasInitialData
      ? (store.isLiveDatabase && store.contrataciones.length > 0
          ? store.contrataciones
          : (initialDataset?.contrataciones ?? []))
      : store.contrataciones;

    const matchActividad =
      filtroActividad === "TODAS" ||
      alumnoTieneActividad({
        alumnoId: a.id,
        actividad: filtroActividad,
        alumnoActividades: alumnoActividadesEfectivas,
        contrataciones: contratacionesEfectivas,
        planes,
        alumno: a,
      });

    return matchQuery && matchPayment && matchSinEntrenar && matchActividad;
  });

  // GOZS-1374: pestañas «Activos / De baja»; los contadores respetan buscador y filtros.
  // Sin modo real (demo) el directorio se filtra acá sobre lo que hay en el store.
  const alumnosActivosFiltrados = filtradosSinPestana.filter((a) => !estaDeBaja(a));
  const alumnosDeBajaFiltrados = filtradosSinPestana
    .filter((a) => estaDeBaja(a))
    .sort(compararBajaMasReciente);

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
      pestana: pestanaEstado === "de-baja" ? "baja" : "activos",
      q: busquedaDirectorio,
      cuota:
        paymentFilter === "ACTIVA" ? "al_dia" : paymentFilter === "PENDIENTE" ? "pendiente" : paymentFilter === "NUEVOS" ? "nuevos" : null,
      actividad: filtroActividad === "TODAS" ? null : filtroActividad,
      sin_entrenar: sinEntrenarFilter,
    }),
    [pestanaEstado, busquedaDirectorio, paymentFilter, filtroActividad, sinEntrenarFilter],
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
  const filteredAlumnos: Perfil[] = directorioEnBase
    ? (listaDirectorio?.filas ?? []).map((f) => alumnoPorId.get(f.id) ?? (f as Perfil))
    : pestanaEstado === "de-baja"
      ? alumnosDeBajaFiltrados
      : alumnosActivosFiltrados;
  const conteoDirectorio = directorioEnBase ? conteoGuardado ?? semillaVigente?.conteo ?? null : null;
  // GOZS-1665: al señalar una fila se piden juntas las filas cargadas (1 pedido por tabla, no por alumno).
  const adelantarFila = (id: string) => adelantarFichaAlumno(id, Date.now(), filteredAlumnos.map((a) => a.id));
  // GOZS-1571 (ADR-007 T10e): en el DOM solo van las filas que el entrenador recorrió, de a
  // FILAS_POR_TRAMO. Cuando el Inicio vuelve a mostrarse (<Activity>), el navegador rehace el layout
  // de todo lo montado: con 40 filas eran ~1.460 nodos y la vuelta Cobros → Inicio pasaba de 30 ms.
  // Al bajar se suman filas de lo ya cargado y, recién al agotarlo, se pide la página siguiente.
  // Cada filtro (clave) arranca de nuevo desde el primer tramo.
  const [ventanaDirectorio, setVentanaDirectorio] = React.useState({ clave: claveDirectorio, filas: FILAS_POR_TRAMO });
  if (ventanaDirectorio.clave !== claveDirectorio) setVentanaDirectorio({ clave: claveDirectorio, filas: FILAS_POR_TRAMO });
  // El recorte va dentro de la tabla, después de su orden por columna: se ordena todo lo cargado.
  const hayMasCargados = directorioEnBase && filteredAlumnos.length > ventanaDirectorio.filas;
  const hayMasAlumnos = hayMasCargados || (directorioEnBase && Boolean(listaDirectorio?.siguiente));
  const cargandoMasAlumnos = !hayMasCargados && Boolean(listaDirectorio?.cargandoMas);
  const verMasAlumnos = React.useCallback(() => {
    // Sin filas cargadas de sobra se pide la página siguiente; el tramo nuevo se ve cuando llega.
    if (!hayMasCargados) {
      if (cargandoMasAlumnos) return;
      cargarMasDirectorio();
    }
    setVentanaDirectorio((v) => ({ ...v, filas: v.filas + FILAS_POR_TRAMO }));
  }, [hayMasCargados, cargandoMasAlumnos, cargarMasDirectorio]);
  const sinAlumnosConFiltros = directorioEnBase
    ? // Activos y De baja son totales sin el chip de cuota (GOZS-1672): con un chip puesto, vacío es por el filtro.
      conteoDirectorio !== null && (Boolean(filtroDirectorio.cuota) || conteoDirectorio.activos + conteoDirectorio.baja === 0)
    : filtradosSinPestana.length === 0;

  const selectedAlumno = idAlumnoUrl
    ? alumnos.find((a) => a.id === idAlumnoUrl) ??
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
      return alumnos.find((a) => a.id === chatAlumnoId) ?? null;
    }
    return null;
  }, [chatAlumnoId, alumnos]);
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

  const handleOpenQuickSwapFromBadge = (
    alumno: Perfil,
    ejercicio: string,
    zona: string,
    detalle: string,
  ) => {
    const planActivo =
      planes.find((p) => p.alumno_id === alumno.id && p.estado === "ACTIVO") ||
      planes.find((p) => p.alumno_id === alumno.id);
    setQuickSwapData({
      isOpen: true,
      alumnoNombre: alumno.nombre_completo,
      alumnoId: alumno.id,
      ejercicioActual: ejercicio,
      ejercicioActualId: undefined,
      ejercicioEnRutinaId: undefined,
      planId: planActivo?.id,
      dolorDetalle: detalle,
      zona,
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

  // GOZS-240: 6 columnas en el directorio de atletas (colSpan={6})
  const rowPaddingClass = "h-14 py-2";

  const columnsAlumnos = React.useMemo<ColumnDef<Perfil>[]>(() => [
    {
      id: "atleta",
      accessorKey: "nombre_completo",
      mobile: "title",
      header: "Alumno",
      headerClassName: "h-10 px-4 text-left font-medium w-80",
      className: `${rowPaddingClass} px-4`,
      sortable: true,
      cell: ({ row: alumno }) => {
        const alumnoActividadesEfectivas = hasInitialData
          ? (store.isLiveDatabase && store.alumnoActividades.length > 0
              ? store.alumnoActividades
              : (initialDataset?.alumnoActividades ?? []))
          : store.alumnoActividades;
        const contratacionesEfectivas = hasInitialData
          ? (store.isLiveDatabase && store.contrataciones.length > 0
              ? store.contrataciones
              : (initialDataset?.contrataciones ?? []))
          : store.contrataciones;
        const actividadesLocales = obtenerActividadesAlumno({
          alumnoId: alumno.id,
          alumnoActividades: alumnoActividadesEfectivas,
          contrataciones: contratacionesEfectivas,
          planes,
          alumno,
        });
        const actividadesVista = (alumno as Perfil & { actividades?: string[] }).actividades;
        const actividades = (
          actividadesLocales.length > 0
            ? actividadesLocales
            : Array.isArray(actividadesVista)
              ? actividadesVista.filter((a): a is keyof typeof ETIQUETAS_ACTIVIDAD => a in ETIQUETAS_ACTIVIDAD)
              : []
        ).map((act) => ETIQUETAS_ACTIVIDAD[act]);
        const labels = derivarLabelsActividadAlumno({
          alumnoId: alumno.id,
          alumnoActividades: alumnoActividadesEfectivas,
          contrataciones: contratacionesEfectivas,
          planes,
          planesMembresia: planesCobros,
        });
        const subtitulo = [...actividades, ...(esAlumnoNuevo(alumno.created_at) ? ["Nuevo"] : [])].join(" · ");
        return (
          // K29: la celda principal es una fila accionable (sigue siendo un `<button>` en el DOM).
          <ListRow
            onClick={() => abrirFichaEnUrl(alumno.id)}
            onPointerDown={() => adelantarFila(alumno.id)}
            onMouseEnter={() => adelantarFila(alumno.id)}
            aria-label={`Ver ficha de ${alumno.nombre_completo}`}
            size="compact"
            className="flex items-center gap-3 text-left w-full"
            leading={
              // GOZS-1297: el avatar viaja de la fila a la ficha (mismo `name` en student-detail.tsx).
              <ViewTransition name={`alumno-avatar-${alumno.id}`} share="s-vt-compartido" default="none">
                <span className="s-avatar inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">
                  {getInitials(alumno.nombre_completo)}
                </span>
              </ViewTransition>
            }
            title={
              <span className="flex items-center gap-1.5 min-w-0">
                {/* GOZS-1375: el nombre viaja a la ficha como el avatar (mismo `name` que el <h1> de student-detail.tsx). */}
                <ViewTransition name={`alumno-nombre-${alumno.id}`} share="s-vt-compartido" default="none">
                  <span className="s-persona__nombre truncate text-sm font-semibold text-foreground">{alumno.nombre_completo}</span>
                </ViewTransition>
                {esEntrenadorDeApoyo(alumno, viewerPermisos) && (
                  <StatusBadge variant="neutral" size="sm" data-testid={`badge-apoyo-tabla-${alumno.id}`} className="shrink-0">
                    Apoyo
                  </StatusBadge>
                )}
                <ActivityLabels labels={labels} />
              </span>
            }
            detail={
              subtitulo ? <span className="block truncate text-xs text-muted-foreground">{subtitulo}</span> : undefined
            }
          />
        );
      },
    },
    {
      id: "cuota",
      mobile: "meta",
      header: "Cuota",
      headerClassName: "h-10 px-4 text-left font-medium w-36",
      className: `${rowPaddingClass} px-4 text-left`,
      cellProps: { "data-testid": "columna-cuota-actividad" },
      cell: ({ row: alumno }) => {
        if (estaDeBaja(alumno)) {
          return (
            <StatusBadge variant="neutral" size="sm" data-testid={`badge-de-baja-${alumno.id}`}>
              {alumno.fecha_baja ? `De baja desde ${formatearFechaBaja(alumno.fecha_baja)}` : "De baja"}
            </StatusBadge>
          );
        }
        if (!puedeVerFinanzasDe(alumno)) {
          return (
            <div className="flex flex-col items-start gap-1" data-testid="columna-cuota-actividad">
              <span
                className="text-xs text-muted-foreground"
                data-testid={`cuota-oculta-apoyo-${alumno.id}`}
              >
                <MontoOculto />
              </span>
            </div>
          );
        }

        const estadoCuota = resolverEstadoCuota(alumno);
        const isAlDia = estadoCuota === "AL_DIA";
        const cobroEstado = cobroEstadoPorAlumnoId?.get(alumno.id) ?? null;
        const filaEstado = estadoAlumnoPorId?.get(alumno.id);
        // GOZS-1693: con `cuota` de servidor la etiqueta sale de ella ("Sin plan", "En pausa"), no del "Vencida" por defecto.
        const usaFuenteComercial = Boolean(estadoAlumnoPorId || cobroEstado || cuotaDeServidor(alumno));

        let isPendiente = estadoCuota === "PENDIENTE" || estadoCuota === "EN_PAUSA";
        let cuotaTooltip = isAlDia
          ? "Cuota al día"
          : isPendiente
          ? "Vence en ≤ 3 días (Pago Pendiente)"
          : "Cuota vencida / Inactiva";

        // Etiqueta del badge cuando no está al día según la fuente comercial (GOZS-694 + GOZS-1102).
        let etiquetaEstado: string | null = null;
        if (usaFuenteComercial) {
          const vence = filaEstado?.fecha_vencimiento;
          if (estadoCuota === "AL_DIA") {
            cuotaTooltip = vence ? `Cuota al día (vence el ${vence})` : "Cuota al día";
          } else if (estadoCuota === "PENDIENTE") {
            etiquetaEstado = "Pendiente";
            cuotaTooltip = cobroEstado === "PENDIENTE" ? "Pago pendiente" : "Renovación pendiente";
          } else if (estadoCuota === "EN_PAUSA") {
            etiquetaEstado = "En pausa";
            cuotaTooltip = "Contratación en pausa";
          } else if (estadoCuota === "VENCIDA") {
            etiquetaEstado = "Vencida";
            cuotaTooltip = filaEstado?.cobros_vencidos
              ? `Cuota vencida (${filaEstado.cobros_vencidos} cobro${filaEstado.cobros_vencidos > 1 ? "s" : ""} impago${filaEstado.cobros_vencidos > 1 ? "s" : ""})`
              : "Cuota vencida";
          } else {
            etiquetaEstado = "Sin plan";
            cuotaTooltip = "Sin contratación";
          }
        } else if (alumno.fecha_vencimiento_cuota) {
          const diasAtraso = diasCalendarioAr(alumno.fecha_vencimiento_cuota);
          const diffDays = diasAtraso === null ? 0 : -diasAtraso;
          if (diffDays > 3) {
            isPendiente = false;
            cuotaTooltip = `Cuota al día (vence en ${diffDays} días)`;
          } else if (diffDays >= 0) {
            isPendiente = true;
            cuotaTooltip =
              diffDays === 0
                ? "Vence hoy (Pago Pendiente)"
                : `Vence en ${diffDays} día${diffDays > 1 ? "s" : ""} (Pago Pendiente)`;
          } else {
            isPendiente = false;
            const diasVencida = Math.abs(diffDays);
            cuotaTooltip = `Cuota vencida hace ${diasVencida} ${diasVencida === 1 ? "día" : "días"}`;
          }
        }

        const cuotaDotColor = isAlDia
          ? "border-success-soft-border text-success-soft-foreground"
          : isPendiente
          ? "border-warning-soft-border text-warning-soft-foreground"
          : "border-danger-soft-border text-danger-soft-foreground";

        const contratacionesAlumno = store.getContratacionesAlumno
          ? store.getContratacionesAlumno(alumno.id)
          : (store.contrataciones?.filter((c) => c.alumno_id === alumno.id && c.estado !== "VENCIDA") ?? []);
        const badgesPlanes = contratacionesAlumno.map((c) => {
          const plan = planesCobros.find((p) => p.id === c.plan_membresia_id);
          const nombrePlan =
            plan?.nombre ??
            (!isLiveInicio && c.plan_membresia_id === "demo-plan-funcional-2x"
              ? "Funcional 2x"
              : !isLiveInicio && c.plan_membresia_id === "demo-plan-pase-libre"
              ? "Pase Libre"
              : c.actividad === "BOXEO"
              ? "Boxeo"
              : c.actividad === "FUNCIONAL"
              ? "Funcional"
              : c.tipo_servicio === "ASESORIA_ONLINE"
              ? "Rutinas Online"
              : "Plan");
          const precio =
            c.precio_pactado ??
            plan?.precio ??
            (!isLiveInicio ? (c.plan_membresia_id === "demo-plan-pase-libre" ? 40000 : 25000) : 0);
          return derivarBadgePlan({
            nombrePlan,
            precio,
            esVigente: c.estado === "VIGENTE" || c.estado === "POR_VENCER",
            esAlDia: isAlDia,
          });
        });

        const diasParaVencer = !usaFuenteComercial && alumno.fecha_vencimiento_cuota
          ? Math.ceil((new Date(alumno.fecha_vencimiento_cuota).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
          : null;
        const venceProntoTexto =
          isPendiente && diasParaVencer !== null && diasParaVencer >= 0
            ? `Vence en ${diasParaVencer} d`
            : etiquetaEstado === "Vencida"
            ? null
            : etiquetaEstado;
        const varianteCuota = isAlDia
          ? "success"
          : usaFuenteComercial
          ? isPendiente
            ? "warning"
            : etiquetaEstado === "Sin plan"
            ? "neutral"
            : "destructive"
          : venceProntoTexto
          ? "warning"
          : "destructive";

        return (
          <div className="flex flex-col items-start gap-1" data-testid="columna-cuota-actividad">
            <span className={`hidden ${cuotaDotColor}`} aria-hidden="true" />
            <StatusBadge
              variant={varianteCuota}
              size="sm"
              title={cuotaTooltip}
              aria-label={cuotaTooltip}
              role="status"
            >
              {isAlDia ? "Al día" : venceProntoTexto ?? "Vencida"}
            </StatusBadge>
            {/* Con más de un plan (multiactividad) se detalla el estado de cada uno */}
            {badgesPlanes.length > 1 && (
              <div className="flex flex-col gap-0.5 items-start" data-testid="badges-planes-apilados">
                {badgesPlanes.map((b, idx) => (
                  <span
                    key={idx}
                    data-testid="badge-plan-apilado"
                    className={`s-chip inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium border leading-tight ${b.className}`}
                    title={b.tooltip}
                  >
                    {b.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: "vigencia_rutina",
      mobile: "meta",
      header: "Rutina",
      headerClassName: "h-10 px-4 text-left font-medium",
      className: `${rowPaddingClass} px-4 text-left`,
      cell: ({ row: alumno }) => {
        const planActivo = planActivoDe(alumno);
        // La fila de vista_alumnos trae solo id y nombre: sin fechas no hay vigencia que calcular.
        const planConFechas = planActivo && "alumno_id" in planActivo ? planActivo : null;
        const vigenciaInfo = getRutinaVigenciaInfo(planConFechas);
        const rutinaPillColor = vigenciaInfo.pillColorClass;
        const rutinaTooltip = planActivo && !planConFechas ? "Rutina vigente: " + planActivo.nombre : vigenciaInfo.tooltip;
        const nombrePlan = planActivo ? planActivo.nombre : "Sin rutina";
        const diasRestantes = (vigenciaInfo as any).diasRestantes ?? null;
        const isPorVencer = diasRestantes !== null && diasRestantes <= 5 && diasRestantes >= 0;

        return (
          <div className="flex flex-col gap-0.5 text-left" title={rutinaTooltip} aria-label={rutinaTooltip}>
            {/* Vigencia Rutina micro-barra oculta para compatibilidad con suite coach-studio-v2-ui */}
            <span
              className={`hidden h-2.5 w-10 rounded-full ${rutinaPillColor}`}
              aria-hidden="true"
            />
            <span className={planActivo ? "text-sm text-foreground block truncate" : "text-sm text-subtle-foreground select-none"}>
              {nombrePlan}
            </span>
            {isPorVencer && (
              <span className="text-xs text-warning-soft-foreground">
                Vence en {diasRestantes} d
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: "actividad",
      mobile: "meta",
      header: "Último entreno",
      headerClassName: "h-10 px-4 text-left font-medium w-36",
      className: `${rowPaddingClass} px-4 text-left`,
      cell: ({ row: alumno }) => {
        const planActivo =
          planes.find((p) => p.alumno_id === alumno.id && p.estado === "ACTIVO") ?? null;
        const historial = getHistorialCargas(alumno.id);

        let recenciaDotColor = "bg-destructive";
        let recenciaTooltip = "Inactivo (> 14 días)";
        let textoRecencia = "—";

        if (alumno.ultimo_entreno_at) {
          const recencia = etiquetaRecenciaEntrenoAr(alumno.ultimo_entreno_at);
          if (recencia) {
            const diffDays = recencia.dias;
            if (diffDays < 7) {
              recenciaDotColor = "bg-success";
              textoRecencia = recencia.texto;
              recenciaTooltip =
                diffDays === 0
                  ? "Último entreno: hoy (< 7 días)"
                  : `Último entreno: < 7 días (${diffDays}d)`;
            } else if (diffDays <= 14) {
              recenciaDotColor = "bg-warning";
              textoRecencia = recencia.texto;
              recenciaTooltip = `Último entreno: 7-14 días (${diffDays}d)`;
            } else {
              recenciaDotColor = "bg-destructive";
              textoRecencia = recencia.texto;
              recenciaTooltip = `Inactivo (> 14 días, ${diffDays}d)`;
            }
          }
        } else if (planActivo && historial.length > 0) {
          const ultimaFecha = historial
            .map((h: any) => h.fecha || h.fecha_sesion || h.created_at)
            .filter(Boolean)
            .sort()
            .pop();
          if (ultimaFecha) {
            const recencia = etiquetaRecenciaEntrenoAr(ultimaFecha);
            if (recencia) {
              textoRecencia = recencia.texto;
              recenciaTooltip = `Último entreno: ${textoRecencia.toLowerCase()}`;
              recenciaDotColor = recencia.dias < 7 ? "bg-success" : recencia.dias <= 14 ? "bg-warning" : "bg-destructive";
            }
          }
        }

        // El estado se comunica con texto (sin semáforo de color): "Hoy", "Ayer", "Hace n días".
        return (
          <span className="text-sm text-foreground" title={recenciaTooltip} data-recencia={recenciaDotColor}>
            {textoRecencia}
          </span>
        );
      },
    },
    {
      id: "alertas",
      mobile: "meta",
      header: "Alertas",
      headerClassName: "h-10 px-4 text-left font-medium min-w-[150px]",
      className: `${rowPaddingClass} px-4 text-left`,
      cell: ({ row: alumno }) => {
        const estancadoInfo = estancadosMap.get(alumno.id);
        const molestiasAlumno = molestiasActivas.filter((m: any) => {
          const matchAlumno = m.alumno_id === alumno.id || m.alumnoId === alumno.id;
          const estado = String(m.estado || "PENDIENTE").toUpperCase();
          return matchAlumno && estado !== "RESUELTO" && estado !== "CERRADO";
        });

        const hasAnyAlerts = Boolean(estancadoInfo || molestiasAlumno.length > 0);

        return (
          <div className="flex flex-wrap gap-1.5 md:min-w-[130px] md:max-w-[190px]">
            {estancadoInfo && (
              <StatusBadge
                variant="neutral"
                size="sm"
                data-testid={`badge-estancado-${alumno.id}`}
                title={`Alumno estancado (+30 días sin PR: ${estancadoInfo.diasSinPR} días)`}
              >
                30 d sin récord
              </StatusBadge>
            )}
            {!hasAnyAlerts ? (
              <span className="text-subtle-foreground text-sm select-none" aria-label="Sin alertas">
                —
              </span>
            ) : (
              <>
                {molestiasAlumno.map((m: any, idx: number) => {
                  const nivel = nivelDesdeEva(typeof m.eva === "number" ? m.eva : 5, Boolean(m.es_sintoma_alarma || m.severidad === "CRITICA"));
                  const badgeTono = tonoNivelDolor(nivel);
                  const label = `${m.zona_articular || "Articular"} · ${etiquetaNivelDolor(nivel).toLowerCase()}`;

                  return (
                    <ChipButton
                      key={`live-dolor-${idx}`}
                      tone={badgeTono === "danger" ? "error" : badgeTono === "warning" ? "warning" : undefined}
                      onClick={() => {
                        handleOpenQuickSwapFromBadge(
                          alumno,
                          m.ejercicio_nombre || "Ejercicio",
                          m.zona_articular || "Articular",
                          m.notas_profesor || "",
                        );
                      }}
                    >
                      {label}
                    </ChipButton>
                  );
                })}
              </>
            )}
          </div>
        );
      },
    },
    {
      id: "acciones",
      mobile: "action",
      header: <span className="sr-only">Acciones</span>,
      headerClassName: "h-10 px-4 w-14",
      className: `${rowPaddingClass} px-4 text-right`,
      cell: ({ row: alumno }) => {
        const planActivo = planActivoDe(alumno);
        // GOZS-1374: a un alumno de baja no se le ofrece asignar rutina (se reactiva desde su ficha).
        const ofrecerAsignarRutina = !planActivo && !estaDeBaja(alumno);
        const isMenuControlledOpen =
          openMenuAlumnoIdProp === alumno.id || openMenuAlumnoIdProp === "all";

        return (
          <div
            className="flex items-center justify-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <StudioRowActions
              aria-label={`Acciones para ${alumno.nombre_completo}`}
              etiquetaMenu={`Más acciones para ${alumno.nombre_completo}`}
              acciones={[
                {
                  id: "ficha",
                  etiqueta: "Ver ficha",
                  icono: <User aria-hidden="true" />,
                  onSelect: () => abrirFichaEnUrl(alumno.id),
                  "data-testid": `btn-ver-ficha-${alumno.id}`,
                },
                {
                  id: "mensaje",
                  etiqueta: "Enviar mensaje",
                  icono: <MessageSquare aria-hidden="true" />,
                  onSelect: () => openChatForAlumno(alumno.id),
                  "data-testid": `btn-enviar-mensaje-${alumno.id}`,
                },
              ]}
              menu={[
                {
                  id: "editar",
                  etiqueta: "Editar datos",
                  onSelect: () => abrirFichaEnUrl(alumno.id),
                  "data-testid": `btn-editar-datos-${alumno.id}`,
                },
                ...(isWhatsAppEnabled
                  ? [
                      {
                        id: "whatsapp",
                        etiqueta: "Enviar WhatsApp",
                        onSelect: () => handleOpenWhatsAppModal(alumno),
                        "data-testid": `btn-whatsapp-${alumno.id}`,
                      },
                    ]
                  : []),
                ...(ofrecerAsignarRutina
                  ? [
                      {
                        id: "rutina",
                        etiqueta: "Asignar rutina",
                        onSelect: () => setAssignRoutineTarget(alumno),
                        "data-testid": `btn-asignar-plan-${alumno.id}`,
                      },
                    ]
                  : []),
              ]}
            >
            <DropdownMenu
              open={isMenuControlledOpen ? true : undefined}
            >
              <DropdownMenuTrigger
                className="s-icon-btn"
                aria-label={`Acciones para ${alumno.nombre_completo}`}
                data-testid={`btn-acciones-alumno-${alumno.id}`}
              >
                <MoreHorizontal className="s-ic s-ic-16" aria-hidden="true" />
                <span className="sr-only">Acciones</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48 z-50">
                <DropdownMenuItem
                  onClick={() => abrirFichaEnUrl(alumno.id)}
                  data-testid={`btn-ver-ficha-${alumno.id}`}
                  title="Ver ficha"
                  aria-label={`Ver ficha de ${alumno.nombre_completo}`}
                  className="cursor-pointer flex items-center"
                >
                  <User className="s-ic s-ic-16 mr-2 text-muted-foreground" aria-hidden="true" />
                  <span>Ver ficha</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => openChatForAlumno(alumno.id)}
                  data-testid={`btn-enviar-mensaje-${alumno.id}`}
                  title="Enviar mensaje"
                  aria-label={`Enviar mensaje a ${alumno.nombre_completo}`}
                  className="cursor-pointer flex items-center"
                >
                  <MessageSquare className="s-ic s-ic-16 mr-2 text-muted-foreground" aria-hidden="true" />
                  <span>Enviar mensaje</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => abrirFichaEnUrl(alumno.id)}
                  data-testid={`btn-editar-datos-${alumno.id}`}
                  title="Editar datos"
                  aria-label={`Editar datos de ${alumno.nombre_completo}`}
                  className="cursor-pointer flex items-center"
                >
                  <Pencil className="s-ic s-ic-16 mr-2 text-muted-foreground" aria-hidden="true" />
                  <span>Editar datos</span>
                </DropdownMenuItem>
                {isWhatsAppEnabled && (
                  <DropdownMenuItem
                    onClick={() => handleOpenWhatsAppModal(alumno)}
                    data-testid={`btn-whatsapp-${alumno.id}`}
                    title="Enviar WhatsApp"
                    aria-label={`Enviar WhatsApp a ${alumno.nombre_completo}`}
                    className="cursor-pointer flex items-center"
                  >
                    <WhatsApp className="s-ic s-ic-16 mr-2 text-muted-foreground" aria-hidden="true" />
                    <span>Enviar WhatsApp</span>
                  </DropdownMenuItem>
                )}
                {ofrecerAsignarRutina && (
                  <DropdownMenuItem
                    onClick={() => setAssignRoutineTarget(alumno)}
                    data-testid={`btn-asignar-plan-${alumno.id}`}
                    title="Asignar rutina"
                    aria-label={`Asignar rutina a ${alumno.nombre_completo}`}
                    className="cursor-pointer flex items-center"
                  >
                    <Plus className="s-ic s-ic-16 mr-2 text-muted-foreground" aria-hidden="true" />
                    <span>Asignar rutina</span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            </StudioRowActions>
          </div>
        );
      },
    },
  ], [
    estancadosMap,
    esAlumnoNuevo,
    store.alumnoActividades,
    store.contrataciones,
    store.getContratacionesAlumno,
    planes,
    planesCobros,
    getHistorialCargas,
    handleOpenQuickSwapFromBadge,
    handleOpenWhatsAppModal,
    openChatForAlumno,
    isWhatsAppEnabled,
    setPreviewAlumno,
    setAssignRoutineTarget,
    openMenuAlumnoIdProp,
    resolverEstadoCuota,
    cobroEstadoPorAlumnoId,
    estadoAlumnoPorId,
  ]);

  return (
    <div className="relative w-full max-w-full overflow-x-hidden pb-28 sm:pb-32">
      {/* Toast feedback visual optimista */}
      {toast && (
        // K13 (P17): aviso flotante de nivel 3, dentro del ámbito.
        <StudioAviso titulo={toast.title} mensaje={toast.message}>
        <div className="s-toasts fixed right-4 top-4 z-50 max-w-md">
          <Toast variant="success" onClose={dismissToast} closeLabel="Cerrar notificación" aria-live="polite">
            <span className="s-t-strong block text-sm font-semibold text-foreground">{toast.title}</span>
            <span className="s-t-body mt-0.5 block text-sm text-muted-foreground">{toast.message}</span>
          </Toast>
        </div>
        </StudioAviso>
      )}

      {/* Offline Status Warning Bar */}
      {!isOnline && (
        <div
          role="alert"
          className="s-aviso s-aviso--aviso mb-4 flex items-center justify-between rounded-2xl border border-warning-soft-border bg-warning-soft p-3 text-sm text-warning-soft-foreground"
        >
          <div className="flex items-center gap-2">
            <CloudOff className="s-ic s-ic-16 shrink-0" aria-hidden="true" />
            <span>
              <strong>Modo Offline Activo:</strong> Las métricas y cambios se guardan localmente ({pendingEvents.length} eventos pendientes).
            </span>
          </div>
        </div>
      )}

      {datasetError && alumnos.length === 0 && !isLoading && (
        <div
          role="alert"
          className="s-aviso s-aviso--error mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger-soft-border bg-danger-soft p-3 text-sm text-danger-soft-foreground"
          data-testid="studio-dataset-load-error"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="s-ic s-ic-16 shrink-0" aria-hidden="true" />
            <span>
              <strong>{datasetError}</strong> Revisá tu conexión e intentá de nuevo.
            </span>
          </div>
          <StudioButton
            size="sm"
            variant="outline"
            onClick={() => void sincronizarStudio({ forzar: true })}
            data-testid="btn-reintentar-carga-studio"
          >
            Reintentar
          </StudioButton>
        </div>
      )}

      {/* Main view switcher · GOZS-1297: un <ViewTransition> por rama, en el punto de montaje (con un
          <div> por encima no dispara). Lista ↔ ficha por el eje X (`s-vt-detalle`, --s-vt-eje). */}
      {!selectedAlumno ? (
        <ViewTransition key="lista" enter="s-vt-detalle" exit="s-vt-detalle" default="none">
        <div className="w-full max-w-[1280px] mx-auto space-y-6">
          {/* Header de Coach Studio (08 §4.1, 09 P02): Saludo H1 + Segmented + Alta de Alumno */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-col gap-1 min-w-0">
              <div className="flex items-center gap-3">
                <h1 className="s-t-d text-2xl font-semibold text-foreground m-0">
                  {coachFirstName ? `Hola, ${coachFirstName}` : "Hola"}
                </h1>
                {isLoading ? (
                  <span className="s-chip inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                    Sincronizando...
                  </span>
                ) : null}
              </div>
              <p className="text-sm text-muted-foreground tabular-nums m-0">
                <span className="sm:hidden">
                  {fechaSaludo.replace(/ de (\p{L}{3})\p{L}*$/u, " $1")} · {conteoClasesHoy ?? "—"} {conteoClasesHoy === 1 ? "clase" : "clases"} hoy
                </span>
                <span className="hidden sm:inline">
                  {fechaSaludo} · {conteoClasesHoy ?? "—"} {conteoClasesHoy === 1 ? "clase" : "clases"} hoy, {totalParaRevisar} alertas para revisar.
                </span>
              </p>
            </div>

            {/* Acciones de Cabecera: Alta de Alumno (P02). El período pasó a Cobros (GOZS-1496). */}
            <div className="flex items-center gap-3">
              <StudioButton
                variant="default"
                size="sm"
                onClick={() => setIsInviteModalOpen(true)}
                data-testid="open-invite-student-btn"
                title="Dar de alta a un nuevo alumno al instante"
              >
                <Plus className="s-ic s-ic-16" aria-hidden="true" />
                <span>Alta de alumno</span>
              </StudioButton>
            </div>
          </div>

          {/* Fila superior de 4 KPIs consumiendo la fuente única de verdad KpisNegocio (GOZS-379, FIX-06, FIX-08) */}
          <div>
            <BusinessKpiStrip
              kpis={kpis ?? undefined}
              cargando={isLiveInicio && kpis === null}
              error={kpisError}
              onRetry={actualizarKpis}
              puedeVer={puedeVerMontos(activeRole, accesoFinanciero)}
              rol={activeRole}
              periodo={tipoPeriodo}
              totalAlumnos={alumnos.length}
              alumnosAlDia={isLiveInicio ? alumnos.filter((a) => puedeVerFinanzasDe(a) && esCuotaAlDia(a)).length : undefined}
              sinEntrenarNombres={alumnosSinEntrenarInicio.map((a) => a.nombreCompleto)}
              sinEntrenarAlDia={
                alumnos.filter((a) => alumnosSinEntrenarInicio.some((x) => x.id === a.id) && puedeVerFinanzasDe(a) && esCuotaAlDia(a)).length
              }
              sinRutina={metricas.cantSinPlanEntrenamiento}
              cuotasEnMora={cuotasEnMoraInicio}
              onAsignarClick={() => setIsAssignModalOpen(true)}
              onIngresosClick={() => {
                navegar("/studio/ingresos");
              }}
              onSinEntrenarClick={() => {
                setIsAlumnosExpanded(true);
                setSinEntrenarFilter(true);
                if (typeof window !== "undefined" && window.localStorage) {
                  try {
                    localStorage.setItem("gozster_directorio_alumnos_expanded", "true");
                  } catch {}
                }
                setCurrentPage(1);
              }}
            />
          </div>

          {/* Bloque central: 'Para revisar hoy' + 'Clases de hoy y atajos de chat' (L02-P01: 2fr/1fr >=1024, 1 col debajo) */}
          <div className="grid grid-cols-1 gap-3 md:gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="min-w-0">
              <ParaRevisarHoy
                molestias={isLiveInicio ? molestiasActivas : undefined}
                cuotasVencidas={cuotasVencidasInicio}
                isLiveMode={isLiveInicio}
                onSelectAlumno={(id) => abrirFichaEnUrl(id)}
                onGestionarCobro={() => navegar("/studio/cobros")}
                onTotalChange={setTotalParaRevisar}
              />
            </div>
            <div className="min-w-0">
              <ClasesHoyAtajosChat
                isLiveMode={isLiveInicio}
                alumnosSinEntrenar={alumnosSinEntrenarInicio}
                onOpenChat={(alumnoId) => openChatForAlumno(alumnoId)}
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
            {/* Toolbar del Directorio en una línea (objetivo Inicio.html, 09 P08):
                título · chips h-8 · + Actividad · buscador 220 px · herramientas */}
            <div className={cn("flex flex-wrap items-center gap-3 px-4 py-3", showAlumnosBody && "border-b border-border")}>
              <h2 id="dir-t" className="s-t-bs m-0 text-base font-semibold text-foreground">
              <StudioButton
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setIsAlumnosExpanded((prev) => {
                  const next = !prev;
                  if (typeof window !== "undefined" && window.localStorage) {
                    try {
                      localStorage.setItem("gozster_directorio_alumnos_expanded", String(next));
                    } catch {}
                  }
                  return next;
                })}
                aria-expanded={isAlumnosExpanded}
                aria-controls="directorio-alumnos-body"
                aria-label={`${isAlumnosExpanded ? "Contraer" : "Expandir"} directorio de ${alumnos.length} alumnos`}
              >
                Alumnos
                <ChevronDown
                  className={cn("s-ic s-ic-16 text-muted-foreground transition-transform", !isAlumnosExpanded && "-rotate-90")}
                  aria-hidden="true"
                />
              </StudioButton>
              </h2>

              {showAlumnosBody && (
                <>
                  <div role="group" aria-label="Filtrar por estado" className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: "ALL", testId: "chip-filtro-todos", label: "Todos", count: directorioEnBase ? conteoDirectorio?.todos : alumnos.length },
                        {
                          id: "ACTIVA",
                          testId: "chip-filtro-al-dia",
                          label: "Al día",
                          // Con v_estado_alumno o cobros reales, mismo predicado que KPI, Cuota y filtro (GOZS-694 + GOZS-1102).
                          count: directorioEnBase
                            ? conteoDirectorio?.al_dia
                            : (estadoAlumnoPorId || (cobroEstadoPorAlumnoId && cobroEstadoPorAlumnoId.size > 0))
                            ? alumnos.filter((a) => puedeVerFinanzasDe(a) && esCuotaAlDia(a)).length
                            : alumnos.filter((a) => puedeVerFinanzasDe(a) && a.estado_membresia === "ACTIVA").length,
                        },
                        {
                          id: "PENDIENTE",
                          testId: "chip-filtro-pago-pendiente",
                          label: "Pago pendiente",
                          count: directorioEnBase
                            ? conteoDirectorio?.pendiente
                            : (estadoAlumnoPorId || (cobroEstadoPorAlumnoId && cobroEstadoPorAlumnoId.size > 0))
                            ? alumnos.filter((a) => puedeVerFinanzasDe(a) && esCuotaVencida(a)).length
                            : alumnos.filter((a) => puedeVerFinanzasDe(a) && a.estado_membresia === "PENDIENTE").length,
                        },
                        {
                          id: "NUEVOS",
                          testId: "chip-filtro-nuevos",
                          label: "Nuevos",
                          count: directorioEnBase
                            ? conteoDirectorio?.nuevos
                            : alumnos.filter((a) => esAlumnoNuevo(a.created_at)).length,
                        },
                      ] as const
                    ).map((chip) => {
                      const activo = paymentFilter === chip.id;
                      return (
                        <ChipButton
                          key={chip.id}
                          onClick={() => handlePaymentFilterChange(chip.id)}
                          data-testid={chip.testId}
                          pressed={activo}
                          data-selected={activo}
                          count={chip.count}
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

                  <div className="ml-auto flex flex-wrap items-center gap-2">
                    {/* Filtro por actividad (GOZS-349, P08): chip "+ Actividad" que despliega las opciones */}
                    <div data-testid="filtro-actividad-container">
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          className={cn(
                            "s-chip s-chip--accion",
                            filtroActividad === "TODAS" && "s-chip--agregar",
                          )}
                          aria-pressed={filtroActividad !== "TODAS"}
                        >
                          {filtroActividad === "TODAS" ? (
                            <>
                              <Plus className="s-ic s-ic-16" aria-hidden="true" />
                              Actividad
                            </>
                          ) : (
                            ({ FUNCIONAL: "Funcional", BOXEO: "Boxeo", RUTINAS: "Rutina online" } as Record<string, string>)[filtroActividad] ?? "Actividad"
                          )}
                        </DropdownMenuTrigger>
                        {/* K0 d: las opciones quedan montadas con el menú cerrado (las leen las pruebas en servidor). */}
                        <DropdownMenuContent forceMount align="end" data-testid="filtro-actividad-chips">
                          {(
                            [
                              { id: "TODAS", testId: "filtro-actividad-todas", label: "Todas" },
                              { id: "FUNCIONAL", testId: "filtro-actividad-funcional", label: "Funcional" },
                              { id: "BOXEO", testId: "filtro-actividad-boxeo", label: "Boxeo" },
                              { id: "RUTINAS", testId: "filtro-actividad-rutinas", label: "Rutina online" },
                            ] as const
                          ).map((op) => (
                            <DropdownMenuItem
                              key={op.id}
                              onClick={() => {
                                setFiltroActividad(op.id);
                                setCurrentPage(1);
                              }}
                              data-testid={op.testId}
                              aria-label={`Filtrar por actividad: ${op.label}`}
                              aria-current={filtroActividad === op.id ? "true" : undefined}
                            >
                              <span className="flex-1">{op.label}</span>
                              {filtroActividad === op.id && <Check className="s-ic s-ic-16" aria-hidden="true" />}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    {/* Buscador local compacto de 220 px con debounce de 150 ms (09 P08) */}
                    <div className="s-barra__busqueda w-56 max-w-full">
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
                      >
                      <SearchInput
                        size="sm"
                        value={filterQuery}
                        onChange={(e) => {
                          setFilterQuery(e.target.value);
                          setCurrentPage(1);
                        }}
                        placeholder="Buscar alumno"
                        aria-label="Buscar alumno"
                      />
                      </StudioInput>
                    </div>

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
                              aria-label="Previsualizar experiencia de alumno"
                            >
                              <option value="">Vista previa de…</option>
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
                              aria-label="Ver vista previa del alumno"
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
                </>
              )}
            </div>

            {showAlumnosBody && (
              <div className="px-4 pt-3">
                <StudioTabs<"activos" | "de-baja">
                  value={pestanaEstado}
                  onChange={(v) => {
                    setPestanaEstado(v);
                    setCurrentPage(1);
                  }}
                  aria-label="Estado de los alumnos"
                  data-testid="directorio-pestanas-estado"
                  size="sm"
                  options={[
                    {
                      value: "activos",
                      label: "Activos",
                      testId: "tab-activos",
                      badge: (
                        <span className="text-subtle-foreground tabular-nums">
                          {directorioEnBase ? conteoDirectorio?.activos : alumnosActivosFiltrados.length}
                        </span>
                      ),
                    },
                    {
                      value: "de-baja",
                      label: "De baja",
                      testId: "tab-de-baja",
                      badge: (
                        <span className="text-subtle-foreground tabular-nums">
                          {directorioEnBase ? conteoDirectorio?.baja : alumnosDeBajaFiltrados.length}
                        </span>
                      ),
                    },
                  ]}
                />
              </div>
            )}

            {showAlumnosBody && (
              <div
                id="directorio-alumnos-body"
                className="w-full min-w-0 max-w-full overflow-x-auto touch-pan-x overscroll-x-contain"
                style={{ WebkitOverflowScrolling: "touch" }}
              >
                <DataTable
                  columns={columnsAlumnos}
                  data={filteredAlumnos}
                  filasMontadas={directorioEnBase ? ventanaDirectorio.filas : undefined}
                  pageSize={15}
                  showPagination={!directorioEnBase}
                  onRowClick={(alumno) => abrirFichaEnUrl(alumno.id)}
                  onRowPointerDown={(alumno) => adelantarFila(alumno.id)}
                  onRowMouseEnter={(alumno) => adelantarFila(alumno.id)}
                  rowNuevo={(alumno) => alumno.id === alumnoNuevoId}
                  containerClassName="border-0 shadow-none rounded-none"
                  tableClassName="border-collapse"
                  headerRowClassName="border-b border-border text-xs font-medium text-muted-foreground"
                  rowClassName="group cursor-pointer"
                  emptyTitle={
                    pestanaEstado === "de-baja"
                      ? "Nadie de baja"
                      : sinAlumnosConFiltros
                      ? "Sin alumnos encontrados"
                      : "No tenés alumnos activos"
                  }
                  emptyDescription={
                    pestanaEstado === "de-baja"
                      ? "Cuando des de baja a un alumno, aparece acá con todo su historial."
                      : sinAlumnosConFiltros
                      ? "No hay alumnos con los filtros seleccionados."
                      : "Los alumnos que diste de baja están en la pestaña «De baja»."
                  }
                />
                {/* GOZS-1445: las páginas siguientes llegan al acercarse al final (o con el botón). */}
                {hayMasAlumnos && (
                  <MasAlumnos onCargar={verMasAlumnos} cargando={cargandoMasAlumnos} />
                )}
                {directorioEnBase && listaDirectorio?.error && (
                  <p role="alert" className="px-4 pb-2 text-sm text-destructive" data-testid="directorio-error">
                    No se pudieron cargar los alumnos. {listaDirectorio.error}
                  </p>
                )}
                {/* Leyenda de las letras de actividad (GOZS-1282) */}
                <ActivityLabelsLegend className="px-4 pb-4" />
              </div>
            )}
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
            volverDeFicha((url) => navegar(url));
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
          alumnoNombre={(nuevaRutinaPara ?? selectedAlumno)?.nombre_completo || "Plantilla Maestra"}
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

      {/* Modal de Diagrama de Sankey (GOZS-349) */}
      {!isLiveInicio && isSankeyModalOpen && (
        <StudioSankeyModal
          isOpen={isSankeyModalOpen}
          onClose={() => setIsSankeyModalOpen(false)}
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

/** GOZS-1571: filas del directorio por tramo. A 1440×900 la tabla arranca en y≈710 y entran 2–3 filas; con 10, la vuelta Cobros → Inicio midió 17–24 ms (15: 18–28 ms; 40: 30–44 ms). */
const FILAS_POR_TRAMO = 10;

/**
 * GOZS-1445: suma un tramo (o pide la página siguiente) cuando el final de la lista entra en pantalla.
 * El botón queda como alternativa (teclado, lectores de pantalla o sin IntersectionObserver).
 */
function MasAlumnos({ onCargar, cargando }: { onCargar: () => void; cargando: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observador = new IntersectionObserver(
      (entradas) => {
        if (entradas.some((e) => e.isIntersecting)) onCargar();
      },
      { rootMargin: "400px 0px" },
    );
    observador.observe(el);
    return () => observador.disconnect();
  }, [onCargar]);
  return (
    <div ref={ref} className="flex justify-center px-4 py-3" data-testid="directorio-mas-alumnos">
      <StudioButton
        variant="ghost"
        size="sm"
        onClick={onCargar}
        disabled={cargando}
        aria-busy={cargando}
        data-testid="btn-cargar-mas-alumnos"
      >
        {cargando ? "Cargando alumnos…" : "Ver más alumnos"}
      </StudioButton>
    </div>
  );
}
