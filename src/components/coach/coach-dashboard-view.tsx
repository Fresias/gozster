"use client";

import { obtenerMetricasRetencionRpc, type MetricasRetencionRpc } from "@/services/analiticas-service";
import { metricasRetencionCache } from "@/lib/metricas-retencion-cache";
import { construirRutinasAsignables } from "@/lib/rutinas-asignables";
import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { anotarOrigenFicha, rutaFichaAlumno, TIPO_FICHA_ENTRA } from "@/lib/ficha-en-url";
import { calcularMetricasRetencion, useCoachStudioStore } from "@/store/use-coach-studio";
import { useChatStore } from "@/store/use-chat-store";
import { useCobrosStore } from "@/store/use-cobros-store";
import { datasetYaHidratado, hidratarStudioUnaVez } from "@/lib/studio-hidratacion";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { RetentionKpiCards } from "@/components/coach/retention-kpi-cards";
import { AssignPlanModal } from "@/components/coach/assign-plan-modal";
import { AssignRoutinePreviewModal } from "@/components/coach/assign-routine-preview-modal";
import type { Perfil } from "@/types/database.types";
import { ProgressiveOverloadFeed } from "@/components/coach/progressive-overload-feed";
import { ActivityLabels } from "@/components/coach/activity-labels";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ChipButton } from "@/components/ui/chip";
import { AlertCircle, AlertTriangle, CloudOff, Users } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/page-header";
import { Toast } from "@/components/ui/toast";
import { StudioAviso, StudioButton } from "@/components/coach/glass";
import {
  ETIQUETAS_FILTRO_ACTIVIDAD,
  alumnoTieneActividad,
  derivarLabelsActividadAlumno,
} from "@/lib/alumno-actividades";

import type { AlumnoEstancado, LiveSupabaseDataset } from "@/services/alumnos-service";
import { crearKpisNegocioVacios, type KpisNegocio } from "@/lib/kpis-negocio";
import { esAlumno } from "@/lib/es-alumno";

// GOZS-1444: cada modal diferido lleva su propio límite (`loading: () => null`). Sin él, mientras baja su
// chunk el modal suspende hasta el límite de carga de la sección (`ConDatos`) y la página entera vuelve al
// esqueleto (y pierde el foco) al abrirlo en la primera carga.
const HistoricalLoadsDrawer = dynamic(() =>
  import("@/components/coach/historical-loads-drawer").then((m) => m.HistoricalLoadsDrawer),
  { loading: () => null },
);
const ChatFab = dynamic(() =>
  import("@/components/coach/chat-fab").then((m) => m.ChatFab),
);

export interface CoachDashboardViewProps {
  initialDataset?: LiveSupabaseDataset | null;
  /** GOZS-1437: `null` mientras el navegador lee estancados (el panel muestra su esqueleto). */
  estancados?: AlumnoEstancado[] | null;
  /** GOZS-1408: `null` mientras el navegador lee los KPIs (la tarjeta muestra el hueco, no ceros). */
  kpis?: KpisNegocio | null;
  /** Mensaje legible si falló `obtenerKpisNegocio` (GOZS-912); nunca el error crudo. */
  errorKpis?: string | null;
  /** Reintenta la lectura de KPIs (GOZS-1408); sin él, «Reintentar» recarga la ruta. */
  onReintentarKpis?: () => void;
  /** Id del coach de la sesión: es la clave de la última lectura de retención guardada. */
  userId?: string | null;
}

const ERROR_RETENCION = "No pudimos cargar las métricas de retención.";

export function CoachDashboardView({
  initialDataset,
  estancados = [],
  kpis: propKpis,
  errorKpis = null,
  onReintentarKpis,
  userId = null,
}: CoachDashboardViewProps = {}) {
  const router = useRouter();
  const store = useCoachStudioStore();

  const hasInitialData = Boolean(initialDataset);
  const isLive = hasInitialData || store.isLiveDatabase;
  const cargandoKpis = propKpis === null;
  const kpis: KpisNegocio = propKpis ?? crearKpisNegocioVacios();
  // GOZS-1299: si el layout ya volcó este dataset a los stores, se lee el store desde el primer render.
  const [hydratedDataset, setHydratedDataset] = React.useState<LiveSupabaseDataset | undefined>(() =>
    datasetYaHidratado(initialDataset) ? initialDataset ?? undefined : undefined,
  );
  const useHydratedStore = hasInitialData && hydratedDataset === initialDataset && store.isLiveDatabase;

  const alumnos = hasInitialData
    ? (useHydratedStore ? store.alumnos : initialDataset!.alumnos)
    : store.alumnos;

  const planes = hasInitialData
    ? (useHydratedStore ? store.planes : initialDataset!.planes)
    : store.planes;

  const planesCobros = useCobrosStore((s) => s.planes);
  const cobrosIsLiveMode = useCobrosStore((s) => s.isLiveMode);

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

  const planesMembresiaEfectivos =
    hasInitialData && !cobrosIsLiveMode && Array.isArray(initialDataset?.planesMembresia)
      ? (initialDataset.planesMembresia.length > 0
          ? initialDataset.planesMembresia
          : planesCobros.filter((p) => !p.id.startsWith("demo-")))
      : planesCobros;

  const getLabelsAlumno = React.useCallback(
    (alumnoId: string) =>
      derivarLabelsActividadAlumno({
        alumnoId,
        alumnoActividades: alumnoActividadesEfectivas,
        contrataciones: contratacionesEfectivas,
        planes,
        planesMembresia: planesMembresiaEfectivos,
      }),
    [alumnoActividadesEfectivas, contratacionesEfectivas, planes, planesMembresiaEfectivos],
  );

  const {
    toast,
    isHistoricalLoadsOpen,
    isChatOpen,
    chatAlumnoId,
    dismissToast,
    setHistoricalLoadsOpen,
    setChatOpen,
    setChatAlumnoId,
    getAlertasSobrecargaProgresiva,
    asignarPlanUrgente,
    asignarPlanDesdePlantilla,
    getHistorialCargasAlumno,
    sincronizarStudio,
    filtroActividad,
    setFiltroActividad,
  } = store;

  React.useEffect(() => {
    if (initialDataset) {
      const timer = setTimeout(() => {
        // GOZS-1299: una sola vez por dataset; volver a Métricas no pisa el store con la foto del layout.
        // GOZS-1276: el árbol días lo pide `hidratarStudioUnaVez` (el historial de cargas lo lee del store).
        hidratarStudioUnaVez(initialDataset);
        setHydratedDataset(initialDataset);
      }, 0);
      return () => clearTimeout(timer);
    } else {
      void sincronizarStudio();
    }
  }, [initialDataset, sincronizarStudio]);

  const { isOnline, pendingEvents } = useOfflineQueueStore();
  const [isAssignModalOpen, setIsAssignModalOpen] = React.useState(false);
  const [assignRoutineTarget, setAssignRoutineTarget] = React.useState<Perfil | null>(null);
  // GOZS-1497: mis plantillas y las rutinas de mis otros alumnos; el árbol de días se pide al abrir.
  const { dias, ejerciciosEnRutina, ejercicios } = store;
  const rutinasAsignables = React.useMemo(
    () =>
      assignRoutineTarget
        ? construirRutinasAsignables({ planes, dias, ejerciciosEnRutina, ejercicios, alumnos }, assignRoutineTarget.id)
        : [],
    [assignRoutineTarget, planes, dias, ejerciciosEnRutina, ejercicios, alumnos],
  );
  React.useEffect(() => {
    // OPT-15 (GOZS-1667): la lista; el árbol de una plantilla se pide al elegirla en la vista previa.
    if (assignRoutineTarget) void useCoachStudioStore.getState().asegurarPlanesRutinas();
  }, [assignRoutineTarget]);

  // Retention metrics from RPC sincronizadas con KpisNegocio (GOZS-401)
  // Con las filas de esta pantalla y no con el store: el servidor y el navegador calculan lo mismo.
  const baseMetricas = calcularMetricasRetencion({
    alumnos,
    planes,
    alumnoActividades: alumnoActividadesEfectivas,
    contrataciones: contratacionesEfectivas,
    actividad: filtroActividad,
  });
  const valorKpisActivas = kpis.cantActivas ?? kpis.alumnos_activos;
  // Métricas oficiales vía RPC (solo datos reales y sin filtro de actividad; si falla, queda el cálculo local)
  // Al volver a la sección se parte de la última lectura de esta pestaña (null en la primera carga).
  const [metricasRpc, setMetricasRpc] = React.useState<MetricasRetencionRpc | null>(() =>
    metricasRetencionCache.leer(userId),
  );
  const [errorRetencion, setErrorRetencion] = React.useState<string | null>(null);
  const [intentoRetencion, setIntentoRetencion] = React.useState(0);
  React.useEffect(() => {
    if (!isLive) return;
    let cancelado = false;
    const pedir = () => {
      obtenerMetricasRetencionRpc()
        .then((m) => {
          metricasRetencionCache.guardar(userId, m);
          if (cancelado) return;
          setMetricasRpc(m);
          setErrorRetencion(null);
        })
        .catch(() => {
          if (!cancelado) setErrorRetencion(ERROR_RETENCION);
        });
    };
    // Con una lectura reciente no se repite al montar, sino cuando se le acaba la frescura.
    // «Reintentar» (intentoRetencion > 0) pide siempre.
    const espera = intentoRetencion === 0 ? metricasRetencionCache.faltaParaVencer(userId) : 0;
    const timer = espera > 0 ? setTimeout(pedir, espera) : null;
    if (!timer) pedir();
    return () => {
      cancelado = true;
      if (timer) clearTimeout(timer);
    };
  }, [isLive, intentoRetencion, userId]);
  const errorCarga = errorKpis ?? errorRetencion;
  const handleReintentarCarga = () => {
    setIntentoRetencion((n) => n + 1);
    if (onReintentarKpis) onReintentarKpis();
    else router.refresh();
  };
  const usarRpc = isLive && filtroActividad === "TODAS" && metricasRpc !== null;
  const metricas = {
    ...baseMetricas,
    ...(usarRpc ? metricasRpc : {}),
    cantActivas:
      filtroActividad === "TODAS" && typeof valorKpisActivas === "number"
        ? valorKpisActivas
        : baseMetricas.cantActivas,
  };

  // Progressive overload alerts from RPC
  const alertas = getAlertasSobrecargaProgresiva();

  // Students requiring routine
  const alumnosSinPlan = alumnos.filter((a) => {
    if (!esAlumno(a)) return false;
    const isActiva = a.estado_membresia === "ACTIVA";
    if (!isActiva) return false;
    if (filtroActividad !== "TODAS") {
      const tiene = alumnoTieneActividad({
        alumnoId: a.id,
        actividad: filtroActividad,
        alumnoActividades: alumnoActividadesEfectivas,
        contrataciones: contratacionesEfectivas,
        planes,
        alumno: a,
      });
      if (!tiene) return false;
    }
    const planActivo = planes.find((p) => p.alumno_id === a.id && p.estado === "ACTIVO");
    return !planActivo;
  });

  // Alumno del panel de cargas históricas: estado local de esta pantalla (GOZS-1297: ya no es la ficha del store).
  const [alumnoCargasId, setAlumnoCargasId] = React.useState<string | null>(null);
  const alumnoCargas = alumnoCargasId ? alumnos.find((a) => a.id === alumnoCargasId) ?? null : null;
  const historialCargas = alumnoCargas ? getHistorialCargasAlumno(alumnoCargas.id) : [];
  const chatAlumno = React.useMemo(() => {
    if (chatAlumnoId) {
      return alumnos.find((a) => a.id === chatAlumnoId) ?? null;
    }
    return null;
  }, [chatAlumnoId, alumnos]);

  const handleOpenHistoricalLoadsFor = (alumnoId: string) => {
    setAlumnoCargasId(alumnoId);
    setHistoricalLoadsOpen(true);
  };

  // GOZS-1297: la ficha vive en la URL; se llega con el tipo de transición de entrada.
  const handleSelectAlumno = (alumnoId: string) => {
    anotarOrigenFicha();
    router.push(rutaFichaAlumno(alumnoId), { transitionTypes: [TIPO_FICHA_ENTRA] });
  };

  const handleAssignPlan = async (alumnoId: string) => {
    await asignarPlanUrgente(alumnoId);
  };

  return (
    <div className="relative w-full max-w-full overflow-x-hidden pb-28 sm:pb-32 space-y-6">
      {/* Toast feedback visual optimista */}
      {toast && (
        <StudioAviso titulo={toast.title} mensaje={toast.message}>
        <div className="s-toasts" aria-live="polite">
          <Toast variant="success" onClose={dismissToast} closeLabel="Cerrar notificación">
            <span className="s-t-strong block text-foreground">{toast.title}</span>
            <span className="s-t-sec block text-muted-foreground">{toast.message}</span>
          </Toast>
        </div>
        </StudioAviso>
      )}

      {/* Aviso de error de carga de KPIs / retención con reintento (GOZS-912) */}
      {errorCarga && (
        <Alert
          variant="destructive"
          data-testid="dashboard-error-carga"
          icon={<AlertCircle className="s-ic s-ic-20" aria-hidden="true" />}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span className="s-t-body">
              <strong className="s-t-strong">{errorCarga}</strong> Las métricas se muestran en cero hasta que la carga funcione.
            </span>
            <StudioButton type="button" variant="outline" size="sm" onClick={handleReintentarCarga}>
              Reintentar
            </StudioButton>
          </div>
        </Alert>
      )}

      {/* Offline Status Warning Bar */}
      {!isOnline && (
        <Alert
          variant="warning"
          icon={<CloudOff className="s-ic s-ic-16" aria-hidden="true" />}
        >
          <span className="s-t-body">
            <strong className="s-t-strong">Modo Offline Activo:</strong> Las métricas y alertas se calculan en local. (<span className="tabular-nums">{pendingEvents.length}</span> eventos en cola).
          </span>
        </Alert>
      )}

      {/* Header & Quick Navigation */}
      <PageHeader
        title={<>Métricas &amp; Retención</>}
        description="Métricas de retención del gimnasio y supervisión automática de sobrecarga progresiva."
        actions={
          <Link href="/studio" prefetch={false} className="s-btn s-btn--contorno">
            <Users className="s-ic s-ic-16" aria-hidden="true" />
            Ver Directorio de Atletas
          </Link>
        }
      />

      {/* Selector de Filtro por Actividad */}
      <div
        className="s-barra__filtros"
        data-testid="filtro-actividad-container"
      >
        <span className="s-t-label text-subtle-foreground">Actividad:</span>
        {(["TODAS", "FUNCIONAL", "BOXEO", "RUTINAS"] as const).map((act) => {
          const isActive = filtroActividad === act;
          const label = ETIQUETAS_FILTRO_ACTIVIDAD[act];
          const count = act === "TODAS"
            ? alumnos.length
            : alumnos.filter((a) =>
                alumnoTieneActividad({
                  alumnoId: a.id,
                  actividad: act,
                  alumnoActividades: alumnoActividadesEfectivas,
                  contrataciones: contratacionesEfectivas,
                  planes,
                  alumno: a,
                })
              ).length;

          return (
            <ChipButton
              key={act}
              pressed={isActive}
              data-testid={`filtro-actividad-${act.toLowerCase()}`}
              onClick={() => setFiltroActividad(act)}
            >
              {label} ({count})
            </ChipButton>
          );
        })}
      </div>

      {/* Tarjetas KPI de Retención (RPC: obtener_metricas_retencion sincronizadas con KpisNegocio) */}
      <RetentionKpiCards
        metricas={metricas}
        kpis={cargandoKpis ? undefined : kpis}
        cargando={cargandoKpis}
        onAssignPlanClick={() => setIsAssignModalOpen(true)}
      />

      {/* Alerta de estancamiento: 30+ días sin PR (GOZS-226) */}
      {estancados === null && (
        <div role="status" aria-label="Cargando alumnos estancados" data-testid="estancados-cargando">
          <Skeleton style={{ height: 72 }} />
        </div>
      )}
      {estancados !== null && estancados.length > 0 && (
        <section className="s-aviso s-aviso--aviso" data-testid="alerta-estancamiento">
          <AlertTriangle className="s-ic s-ic-20" aria-hidden="true" />
          <div>
            <h2 className="s-t-bs text-warning-soft-foreground">Alumnos estancados (30+ días sin PR)</h2>
            <ul className="s-t-body mt-2 space-y-1 text-foreground">
              {estancados.map((e) => (
                <li key={e.alumnoId} className="flex flex-wrap items-center gap-1.5">
                  <Button variant="link" onClick={() => handleSelectAlumno(e.alumnoId)}>
                    {alumnos.find((a) => a.id === e.alumnoId)?.nombre_completo ?? "Alumno"}
                  </Button>
                  <ActivityLabels labels={getLabelsAlumno(e.alumnoId)} />
                  <span className="s-t-sec tabular-nums text-muted-foreground">· {e.diasSinPR} días sin PR</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* Feed de Alertas de Sobrecarga Progresiva (RPC: detectar_sobrecarga_progresiva y 1RM) */}
      <div className="pt-2">
        <ProgressiveOverloadFeed
          alertas={alertas}
          onSelectAlumno={handleSelectAlumno}
          onOpenHistoricalLoads={handleOpenHistoricalLoadsFor}
          getLabelsAlumno={getLabelsAlumno}
        />
      </div>

      {/* Modal de Asignación Urgente de Rutinas */}
      <AssignPlanModal
        isOpen={isAssignModalOpen}
        onClose={() => setIsAssignModalOpen(false)}
        alumnosSinPlan={alumnosSinPlan}
        onAssignPlan={handleAssignPlan}
        onSelectAlumno={handleSelectAlumno}
        onOpenAssignRoutine={(alumno) => {
          setIsAssignModalOpen(false);
          setAssignRoutineTarget(alumno);
        }}
        getLabelsAlumno={getLabelsAlumno}
      />

      {/* Modal de Previsualización y Confirmación de Rutinas Genéricas (GOZS-245) */}
      <AssignRoutinePreviewModal
        isOpen={!!assignRoutineTarget}
        onClose={() => setAssignRoutineTarget(null)}
        alumno={assignRoutineTarget}
        rutinas={rutinasAsignables}
        onConfirmAssign={async (alumnoId, plantillaId) => {
          await asignarPlanDesdePlantilla(alumnoId, plantillaId);
          setAssignRoutineTarget(null);
        }}
      />

      {/* Drawer Lateral de Cargas Históricas */}
      {isHistoricalLoadsOpen && (
        <HistoricalLoadsDrawer
          isOpen={isHistoricalLoadsOpen}
          onClose={() => setHistoricalLoadsOpen(false)}
          alumno={alumnoCargas}
          historial={historialCargas}
        />
      )}

      {/* Floating Action Button (FAB) de Chat */}
      {isChatOpen && (
        <ChatFab
          alumno={chatAlumno}
          isOpen={isChatOpen}
          onToggle={() => {
            if (isChatOpen) {
              setChatAlumnoId(null);
              useChatStore.getState().setAlumnoConversacionId(null);
            }
            setChatOpen(!isChatOpen);
          }}
        />
      )}
    </div>
  );
}
