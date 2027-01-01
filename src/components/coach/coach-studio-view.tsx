"use client";

import * as React from "react";
import { ViewTransition } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { abrirFichaEnUrl, PARAM_ALUMNO, scrollListaGuardado, volverDeFicha } from "@/lib/ficha-en-url";
import { useCoachStudioStore, type CoachStudioTab } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { type TipoRangoPeriodo } from "@/lib/kpis-negocio";
import { clienteNavegadorSiCargado, obtenerClienteNavegador } from "@/lib/supabase/perezoso";
import { precargarFichaAlumno, StudentDetailDiferida } from "@/components/coach/student-detail-diferida";
import { seleccionarDolorActivoAlumno } from "@/lib/dolor";
import { esAlumnoNuevo } from "@/lib/alumno-nuevo";
import { planActivoDirectorio } from "@/lib/plan-activo-directorio";
import { fechaLarga } from "@/lib/fechas-ar";
import { type CriticalAlert } from "@/components/coach/critical-alerts-data";
import { Plus, CloudOff } from "@/components/ui/icons-iniciales";
import { Chip } from "@/components/ui/chip";
import { PageHeader } from "@/components/ui/page-header";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { StudioButton } from "@/components/coach/glass";
import { datasetYaHidratado, hidratarStudioUnaVez } from "@/lib/studio-hidratacion";
import { puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import { estaDeBaja } from "@/lib/baja-alumno";

import type { LiveSupabaseDataset, AlumnoEstancado } from "@/services/alumnos-service";
import { type SemillaDirectorio } from "@/services/vista-alumnos-service";
import type { Perfil } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";
import { idUsuarioValidado } from "@/lib/identidad-alumno";
import { type ContextoColumnasAlumnos } from "@/components/coach/directorio/columnas-alumnos";
import { queryFiltroGestion } from "@/lib/gestion-alumnos";
import type { CuotaPendiente } from "@/lib/pendientes-hoy";
import { PAGO_GESTION } from "@/components/coach/inicio/filtro-cuota";
import { useCuotaInicio } from "@/components/coach/inicio/use-cuota-inicio";
import { useIndicadoresInicio } from "@/components/coach/inicio/use-indicadores-inicio";
import { useDirectorioInicio } from "@/components/coach/inicio/use-directorio-inicio";
import { ResumenInicio } from "@/components/coach/inicio/resumen-inicio";
import { useEsMovil } from "@/components/coach/glass/studio-button";
import { DirectorioInicio } from "@/components/coach/inicio/directorio-inicio";

/** "Jueves 3 de diciembre" en hora del gimnasio: el SSR y el navegador escriben lo mismo (GOZS-1095, A2). */
export function formatearFechaSaludo(now: Date): string {
  return fechaLarga(now, "Hoy");
}

const SIN_ESTANCADOS: AlumnoEstancado[] = [];

// GOZS-1770: el Inicio móvil (GOZS-1742/1746) solo se monta en el celular; en el escritorio y en el
// shell prerenderizado (`useEsMovil` da false en el servidor) no hace falta. Fuera del JS inicial.
const InicioMovilConectado = dynamic(() =>
  import("@/components/coach/inicio/inicio-movil-conectado").then((m) => m.InicioMovilConectado),
);

// GOZS-1853: «Entrenando ahora» y «Actividad» se piden por red después del arranque; su chunk tampoco
// viaja en el JS inicial de /studio (presupuesto de build). Con su propio límite (`loading: () => null`)
// para no suspender la sección entera mientras baja (GOZS-1444).
const InicioEnVivo = dynamic(
  () => import("@/components/coach/inicio/inicio-en-vivo").then((m) => m.InicioEnVivo),
  { loading: () => null },
);

// GOZS-1867: los modales de Inicio están todos cerrados en el primer render (cada uno ya se carga con
// `import()` al abrirse): el contenedor también sale del JS inicial de /studio. Si se abre uno antes de que
// llegue el chunk, el estado vive en esta vista y el modal aparece apenas carga.
const ModalesInicio = dynamic(
  () => import("@/components/coach/inicio/modales-inicio").then((m) => m.ModalesInicio),
  { ssr: false },
);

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
  "use no memo"; // Lee `Date` y el store al renderizar: el compilador ya lo salteaba antes de partirlo.
  const store = useCoachStudioStore();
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
  // GOZS-1742: en el celular, Inicio G1 («los números son el filtro»); en escritorio, sin cambios.
  const esCelular = useEsMovil();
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

  const {
    paymentFilter,
    handlePaymentFilterChange,
    cobrosInicio,
    planesCobros,
    cobroEstadoPorAlumnoId,
    cuotasEnMoraInicio,
    estadoAlumnoPorId,
    resolverEstadoCuota,
    esCuotaAlDia,
    esCuotaPorVencer,
    esCuotaVencida,
  } = useCuotaInicio({
    initialEstado,
    estadoUrl,
    setCurrentPage,
    hasInitialData,
    useHydratedStore,
    initialDataset,
    isLiveInicio,
    store,
  });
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

  const {
    kpis,
    kpisError,
    molestiasActivas,
    cargaMolestias,
    conteoClasesHoy,
    setConteoClasesHoy,
    totalParaRevisar,
    setTotalParaRevisar,
    cargarMolestias,
    handleDolorEstadoChange,
    actualizarKpis,
  } = useIndicadoresInicio({
    activeUserId,
    activeRole,
    isLiveInicio,
  });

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

  const {
    directorioEnBase,
    reintentarDirectorio,
    listaDirectorio,
    filteredAlumnos,
    listaInicial,
    conteoInicial,
    faltanAlumnos,
    personas,
    revisandoTodos,
    revisarTodos,
    alumnosSinPlan,
    sinEntrenarInicio,
    adelantarFila,
    filasInicio,
    conteosChips,
    totalDirectorio,
  } = useDirectorioInicio({
    filterQuery,
    paymentFilter,
    sinEntrenarFilter,
    userId,
    activeUserId,
    isLiveInicio,
    semillaDirectorio,
    alumnos,
    alumnosActivosFiltrados,
    planActivoDe,
    kpis,
    alumnoNuevoId,
    puedeVerFinanzasDe,
    esCuotaAlDia,
    esCuotaPorVencer,
    esCuotaVencida,
  });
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
      {!isOnline && !esCelular && (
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
            className={esCelular ? "s-pag-cab--compacta" : undefined}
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
              // GOZS-1746: en el celular el alta vive solo en la pestaña Alumnos (sin botón flotante en Inicio).
              esCelular ? (
                isLoading ? <Chip>Sincronizando…</Chip> : undefined
              ) : (
              <>
                {isLoading ? <Chip>Sincronizando…</Chip> : null}
                {/* Alta de alumno (P02). El período pasó a Cobros (GOZS-1496). */}
                <div className="s-accion-flotante">
                  <StudioButton
                    variant="default"
                    onClick={() => setIsInviteModalOpen(true)}
                    data-testid="open-invite-student-btn"
                    title="Dar de alta a un nuevo alumno al instante"
                  >
                    <Plus className="s-ic s-ic-16" aria-hidden="true" />
                    <span>Alta de alumno</span>
                  </StudioButton>
                </div>
              </>
              )
            }
          />

          {esCelular ? (
            <InicioMovilConectado
              kpis={kpis}
              isLiveInicio={isLiveInicio}
              isOnline={isOnline}
              activeRole={activeRole}
              accesoFinanciero={accesoFinanciero}
              veFinanzas={veFinanzas}
              faltanAlumnos={faltanAlumnos}
              conteoInicial={conteoInicial}
              personas={personas}
              esCuotaAlDia={esCuotaAlDia}
              resolverEstadoCuota={resolverEstadoCuota}
              sinEntrenarInicio={sinEntrenarInicio}
              alumnosSinPlan={alumnosSinPlan}
              molestiasActivas={molestiasActivas}
              cuotasParaRevisar={cuotasParaRevisar}
              cobrosInicio={cobrosInicio}
              navegar={navegar}
              setAssignRoutineTarget={setAssignRoutineTarget}
              openChatForAlumno={openChatForAlumno}
              setConteoClasesHoy={setConteoClasesHoy}
              setTotalParaRevisar={setTotalParaRevisar}
            />
          ) : (
            <ResumenInicio
              kpis={kpis}
              isLiveInicio={isLiveInicio}
              kpisError={kpisError}
              actualizarKpis={actualizarKpis}
              activeRole={activeRole}
              accesoFinanciero={accesoFinanciero}
              veFinanzas={veFinanzas}
              tipoPeriodo={tipoPeriodo}
              faltanAlumnos={faltanAlumnos}
              conteoInicial={conteoInicial}
              personas={personas}
              esCuotaAlDia={esCuotaAlDia}
              sinEntrenarInicio={sinEntrenarInicio}
              alumnosSinPlan={alumnosSinPlan}
              cuotasEnMoraInicio={cuotasEnMoraInicio}
              setIsAssignModalOpen={setIsAssignModalOpen}
              navegar={navegar}
              setSinEntrenarFilter={setSinEntrenarFilter}
              setCurrentPage={setCurrentPage}
              molestiasActivas={molestiasActivas}
              cuotasParaRevisar={cuotasParaRevisar}
              listaInicial={listaInicial}
              revisandoTodos={revisandoTodos}
              revisarTodos={revisarTodos}
              setAssignRoutineTarget={setAssignRoutineTarget}
              openChatForAlumno={openChatForAlumno}
              setTotalParaRevisar={setTotalParaRevisar}
              setConteoClasesHoy={setConteoClasesHoy}
            />
          )}

          {/* Inicio · «Entrenando ahora» y «Actividad»: en la página, debajo del resumen (escritorio y celular). */}
          <InicioEnVivo
            userId={activeUserId}
            isLiveMode={isLiveInicio}
            isOnline={isOnline}
            navegar={navegar}
            onEscribirle={openChatForAlumno}
          />

          {/* Directorio de Atletas · GOZS-1746: en el celular la lista de alumnos vive solo en Alumnos. */}
          {!esCelular && (
          <div className="w-full">
          <DirectorioInicio
            conteosChips={conteosChips}
            filterQuery={filterQuery}
            setFilterQuery={setFilterQuery}
            setCurrentPage={setCurrentPage}
            veFinanzas={veFinanzas}
            paymentFilter={paymentFilter}
            handlePaymentFilterChange={handlePaymentFilterChange}
            sinEntrenarFilter={sinEntrenarFilter}
            setSinEntrenarFilter={setSinEntrenarFilter}
            herramientasOpen={herramientasOpen}
            setHerramientasOpen={setHerramientasOpen}
            setLocalIsBuilderOpen={setLocalIsBuilderOpen}
            previewAlumno={previewAlumno}
            setPreviewAlumno={setPreviewAlumno}
            alumnos={alumnos}
            selectedAlumno={selectedAlumno}
            isWhatsAppEnabled={isWhatsAppEnabled}
            setWhatsAppEnabled={setWhatsAppEnabled}
            filasInicio={filasInicio}
            contextoTabla={contextoTabla}
            totalDirectorio={totalDirectorio}
            directorioEnBase={directorioEnBase}
            listaDirectorio={listaDirectorio}
            alumnoNuevoId={alumnoNuevoId}
            hayFiltros={hayFiltros}
            filteredAlumnos={filteredAlumnos}
            reintentarDirectorio={reintentarDirectorio}
            navegar={navegar}
            rutaTodosLosAlumnos={rutaTodosLosAlumnos}
          />
          </div>
          )}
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
          fuentesPedidas={isLiveInicio}
          cargaMolestias={cargaMolestias}
          onReintentarMolestias={cargarMolestias}
          onQuickSwap={handleOpenQuickSwapFromAlert}
        />
        </div>
        </ViewTransition>
      )}

      <ModalesInicio
        quickSwapData={quickSwapData}
        setQuickSwapData={setQuickSwapData}
        ejercicios={ejercicios}
        handleSwapSuccess={handleSwapSuccess}
        whatsappData={whatsappData}
        setWhatsappData={setWhatsappData}
        isAssignModalOpen={isAssignModalOpen}
        setIsAssignModalOpen={setIsAssignModalOpen}
        alumnosSinPlan={alumnosSinPlan}
        handleAssignPlan={handleAssignPlan}
        setAssignRoutineTarget={setAssignRoutineTarget}
        assignRoutineTarget={assignRoutineTarget}
        datosRutinasAsignables={datosRutinasAsignables}
        asignarPlanDesdePlantilla={asignarPlanDesdePlantilla}
        setNuevaRutinaPara={setNuevaRutinaPara}
        isInviteModalOpen={isInviteModalOpen}
        setIsInviteModalOpen={setIsInviteModalOpen}
        altaPendienteRef={altaPendienteRef}
        setAlumnoNuevoId={setAlumnoNuevoId}
        activeRole={activeRole}
        veFinanzas={veFinanzas}
        sincronizarStudio={sincronizarStudio}
        isBuilderModalVisible={isBuilderModalVisible}
        handleCloseBuilderModal={handleCloseBuilderModal}
        nuevaRutinaPara={nuevaRutinaPara}
        selectedAlumno={selectedAlumno}
        activePlan={activePlan}
        nombresPlanes={nombresPlanes}
        dias={dias}
        ejerciciosEnRutina={ejerciciosEnRutina}
        store={store}
        previewAlumno={previewAlumno}
        setPreviewAlumno={setPreviewAlumno}
        alumnos={alumnos}
        planes={planes}
        isHistoricalLoadsOpen={isHistoricalLoadsOpen}
        setHistoricalLoadsOpen={setHistoricalLoadsOpen}
        historialCargas={historialCargas}
        isChatOpen={isChatOpen}
        chatAlumno={chatAlumno}
        isLiveInicio={isLiveInicio}
        setChatAlumnoId={setChatAlumnoId}
        setChatOpen={setChatOpen}
      />
    </div>
  );
}

