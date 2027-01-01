import type { HistoricalLoadEntry } from "@/types/historial";
import { ClasesFijasPanel } from "@/components/coach/clases-fijas-panel";
import { SparringAlumnoPanel } from "@/components/coach/sparring-alumno-panel";
import { Settings } from "@/components/ui/icons";
import * as React from "react";
import { ViewTransition } from "react";
import type {
  AlumnoCuestionarioInicial,
  Contratacion,
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  MedioPago,
  NivelVistaAlumno,
  Perfil,
  PlanEntrenamiento,
} from "@/types/database.types";
import { StudioButton } from "@/components/coach/glass";
import { estaDeBaja } from "@/lib/baja-alumno";
import { useCoachStudioStore, type CoachStudioTab } from "@/store/use-coach-studio";
import { StudentPainAlerts } from "@/components/coach/student-pain-alerts";
import type { CriticalAlert } from "@/components/coach/critical-alerts-data";
import type { DolorActivo, EstadoDolor } from "@/lib/dolor";
import { AdherenciaCard } from "@/components/coach/adherencia-card";
import {
  IslaTimelineRibbon,
  IslaActivityFeed,
  IslaRoutineWorkbench,
  IslaMetricas1RM,
  IslaSaludAnamnesis,
  IslaAdministrativa,
  IslaPuestaAPunto,
  IslaEjerciciosPorDia,
  type ActivityFeedItem,
} from "@/components/coach/student-detail/islas";
import { armarActividadFicha } from "@/components/coach/student-detail/actividad-ficha";
import { CabeceraFicha } from "@/components/coach/student-detail/cabecera-ficha";
import { CargaFichaContexto } from "@/components/coach/student-detail/carga-ficha-contexto";
import { bloqueCascada } from "@/components/coach/student-detail/cascada-ficha";
import { ChatResponsableCard } from "@/components/coach/student-detail/chat-responsable-card";
import { AYUDA_PANELES_TECLADO_ID } from "@/components/coach/student-detail/islas/isla-card-shell";
import { ConfigurarIslasDialog } from "@/components/coach/student-detail/configurar-islas-dialog";
import { ContratacionPanel } from "@/components/coach/student-detail/contratacion-panel";
import { CuestionarioCard } from "@/components/coach/student-detail/cuestionario-card";
import { AvisoBaja, DarDeBajaDialog } from "@/components/coach/student-detail/dar-de-baja";
import { DialogosCobroFicha } from "@/components/coach/student-detail/dialogos-cobro-ficha";
import { EditarPerfilHoja } from "@/components/coach/student-detail/editar-perfil-hoja";
import { EntrenadorApoyoPanel } from "@/components/coach/student-detail/entrenador-apoyo-panel";
import { HistorialPagosCard } from "@/components/coach/student-detail/historial-pagos-card";
import { LienzoFichaContexto } from "@/components/coach/student-detail/lienzo-ficha-contexto";
import { NivelVistaCard } from "@/components/coach/student-detail/nivel-vista-card";
import { PermisoMontosPanel } from "@/components/coach/student-detail/permiso-montos-panel";
import { ResetPasswordAlumno } from "@/components/coach/student-detail/reset-password-alumno";
import { ResumenFicha } from "@/components/coach/student-detail/resumen-ficha";
import { RutinaPestanas, type FiltroRutinaRegistros } from "@/components/coach/student-detail/rutina-pestanas";
import { SuscripcionCard } from "@/components/coach/student-detail/suscripcion-card";
import { useBloquesFicha } from "@/components/coach/student-detail/use-bloques-ficha";
import { NOMBRE_PANEL, PANELES_FICHA, useCanvasFicha } from "@/components/coach/student-detail/use-canvas-ficha";
import { useCargaFicha } from "@/components/coach/student-detail/use-carga-ficha";
import { useChatFicha } from "@/components/coach/student-detail/use-chat-ficha";
import { useDolorFicha } from "@/components/coach/student-detail/use-dolor-ficha";
import { useEquipoFicha } from "@/components/coach/student-detail/use-equipo-ficha";
import { useFichaFinanzas } from "@/components/coach/student-detail/use-ficha-finanzas";
import { useNivelVistaFicha } from "@/components/coach/student-detail/use-nivel-vista-ficha";
import { ChipButton } from "@/components/ui/chip";
import { fechaCorta, mesAnio } from "@/lib/fechas-ar";
import type { EstadoFuente } from "@/lib/ficha-carga";
import { formatearNumero } from "@/lib/formato";
import { mensajeDeError } from "@/lib/mensaje-error";
import { planActivoDirectorio } from "@/lib/plan-activo-directorio";
import { comprobarPuestaAPunto, hayLineaDeCuota, type LineaPuesta } from "@/lib/puesta-a-punto";

export { TIPO_REVELA } from "@/components/coach/student-detail/use-bloques-ficha";

export interface StudentDetailProps {
  alumno: Perfil;
  activeTab: CoachStudioTab;
  onTabChange: (tab: CoachStudioTab) => void;
  onBack: () => void;
  rutinaActiva: PlanEntrenamiento | null;
  historialPlanes: PlanEntrenamiento[];
  dias: DiaRutina[];
  ejerciciosEnRutina: EjercicioEnRutina[];
  ejerciciosCatalogo: Ejercicio[];
  historialCargas?: HistoricalLoadEntry[];
  onOpenHistoricalLoads: () => void;
  onClonarUltimaRutina: (alumnoId: string) => Promise<unknown>;
  isOffline: boolean;
  contratacion?: Contratacion | null;
  onRegistrarRenovacion?: (input: {
    contratacion: Contratacion;
    monto: number;
    medioPago: MedioPago;
  }) => Promise<unknown>;
  onExtenderExcepcional?: (input: {
    contratacion: Contratacion;
    nuevaFechaFin: string;
    motivo: string;
  }) => Promise<unknown>;
  onOpenChat?: () => void;
  onActualizarNivelVista?: (
    alumnoId: string,
    nivel: NivelVistaAlumno,
  ) => Promise<unknown>;
  cuestionario?: AlumnoCuestionarioInicial | null;
  dolorActivo?: DolorActivo | null;
  onDolorEstadoChange?: (
    reporteId: string,
    nuevoEstado: EstadoDolor,
  ) => Promise<boolean | void> | void;
  onQuickSwap?: (alert: CriticalAlert) => void;
  /**
   * Carga por fuente de datos (`src/lib/ficha-carga.ts`). `fuentesPedidas`: quien abre la ficha pide
   * `ficha_alumno` y la parte comercial de este alumno, así que los paneles las esperan desde el primer render.
   */
  fuentesPedidas?: boolean;
  /** Cómo va la lectura de las molestias del coach (una de las fuentes de la ficha). Sin dato, no se espera. */
  cargaMolestias?: EstadoFuente;
  onReintentarMolestias?: () => void;
  onPreviewAthlete?: (alumno: Perfil) => void;
  onAssignRoutine?: (alumno: Perfil) => void;
  onEditProfile?: (alumno: Perfil) => void;
  onRegisterPayment?: (alumno: Perfil) => void;
  onExportStudentSheet?: (alumno: Perfil) => void;
  headerMenuOpen?: boolean;
  onHeaderMenuOpenChange?: (open: boolean) => void;
  currentUserId?: string | null;
  currentUserRole?: string | null;
  /** GOZS-1412: permiso financiero del perfil del usuario (`sync_studio.bloques.perfil.acceso_financiero`). */
  currentUserAccesoFinanciero?: boolean | null;
  onActualizarEntrenadorApoyo?: (
    alumnoId: string,
    profesorApoyoId: string | null,
  ) => Promise<{ ok: boolean; error?: string }>;
  /** GOZS-1412: el ADMIN habilita o revoca «Puede ver montos ($)» en el perfil de un entrenador. */
  onActualizarPermisoFinanciero?: (
    perfilId: string,
    permitido: boolean,
  ) => Promise<{ ok: boolean; error?: string }>;
  initialConfirmFinancieroOpen?: boolean;
}

export function StudentDetail({
  alumno,
  activeTab,
  onTabChange,
  onBack,
  rutinaActiva,
  historialPlanes,
  dias,
  ejerciciosEnRutina,
  ejerciciosCatalogo,
  historialCargas,
  onOpenHistoricalLoads,
  onClonarUltimaRutina,
  isOffline,
  contratacion: contratacionProp,
  onRegistrarRenovacion,
  onExtenderExcepcional,
  onOpenChat,
  onActualizarNivelVista,
  cuestionario: cuestionarioProp,
  dolorActivo: dolorActivoProp = null,
  onDolorEstadoChange,
  onQuickSwap,
  fuentesPedidas,
  cargaMolestias,
  onReintentarMolestias,
  onPreviewAthlete,
  onAssignRoutine,
  onEditProfile,
  onRegisterPayment,
  onExportStudentSheet,
  headerMenuOpen,
  onHeaderMenuOpenChange,
  currentUserId = null,
  currentUserRole = null,
  currentUserAccesoFinanciero = null,
  onActualizarEntrenadorApoyo,
  onActualizarPermisoFinanciero,
  initialConfirmFinancieroOpen = false,
}: StudentDetailProps) {
  // Sin React Compiler, como siempre: antes lo frenaba un `eslint-disable` que hoy vive en `use-bloques-ficha`.
  "use no memo";

  const [isCloning, setIsCloning] = React.useState(false);
  const [errorAccion, setErrorAccion] = React.useState<string | null>(null);

  // El orden de estos hooks es el orden de sus efectos.
  const {
    alumnoConApoyo,
    puedeVerFinanzas,
    puedeOperarCuenta,
    gestionaPermisoMontos,
    permisoMontos,
    puedeGestionarApoyo,
    esApoyoViewer,
    handleAsignarEntrenadorApoyo,
    handleQuitarEntrenadorApoyo,
    handleCambiarPermisoMontos,
  } = useEquipoFicha({
    alumno,
    currentUserId,
    currentUserRole,
    currentUserAccesoFinanciero,
    onActualizarEntrenadorApoyo,
    onActualizarPermisoFinanciero,
  });
  const chat = useChatFicha(alumno);
  const { isLiveDatabase, isLiveStudent, availableTransferCoaches } = chat;
  const { dolorLocal, chatActivePainAlert, handleDolorEstadoChange } = useDolorFicha(
    alumno,
    dolorActivoProp,
    onDolorEstadoChange,
  );
  const nivelVista = useNivelVistaFicha(alumno, onActualizarNivelVista);
  const {
    cuestionario,
    cuestionarioError,
    cuestionarioRequerido,
    estadoFicha,
    reintentarFicha,
    adherencia,
    estadoAdherencia,
    adherenciaFicha,
    totalSesionesFicha,
    marcasFicha,
    mejorPesoGlobalFicha,
  } = useBloquesFicha({ alumno, rutinaActiva, dias, historialCargas, cuestionarioProp, isLiveDatabase });
  const finanzas = useFichaFinanzas({
    alumno,
    rutinaActiva,
    historialPlanes,
    contratacionProp,
    onRegistrarRenovacion,
    onExtenderExcepcional,
    puedeVerFinanzas,
    isLiveDatabase,
    isLiveStudent,
    setErrorAccion,
  });
  const {
    alumnoActividadesStudio,
    contratacionesRealesAlumno,
    membresiaPorActividad,
    tienePlanComercialReal,
    estadoPagoInfo,
    estadoCuotaFicha,
    nombrePlanReal,
    fechaFinReal,
    montoReal,
  } = finanzas;
  const canvas = useCanvasFicha(currentUserId);
  // Carga por fuente de datos: qué panel muestra su silueta, su falla o su contenido (`IslaCardShell`).
  const { carga, avisoCarga } = useCargaFicha({
    alumnoId: alumno.id,
    fuentesPedidas,
    userId: currentUserId,
    cargaMolestias,
    onReintentarMolestias,
  });
  // La falla de un panel sin red lo dice y no ofrece reintentar hasta que vuelva la conexión (v10, pieza 10).
  const cargaConRed = React.useMemo(() => ({ ...carga, sinConexion: isOffline }), [carga, isOffline]);

  // GOZS-1374: «Editar perfil» abre la hoja propia salvo que el padre inyecte otra acción.
  const [editarPerfilAbierto, setEditarPerfilAbierto] = React.useState(false);
  const [darDeBajaAbierto, setDarDeBajaAbierto] = React.useState(false);
  const actualizarPerfilAlumno = useCoachStudioStore((s) => s.actualizarPerfilAlumno);
  const cambiarEstadoCuentaAlumno = useCoachStudioStore((s) => s.cambiarEstadoCuentaAlumno);
  const alumnoDeBaja = estaDeBaja(alumno);

  const handleEditarPerfil = () => {
    if (onEditProfile) {
      onEditProfile(alumno);
    } else {
      setEditarPerfilAbierto(true);
    }
  };

  const effectiveHistorialCargas = React.useMemo(() => {
    return historialCargas && historialCargas.length > 0 ? historialCargas : [];
  }, [historialCargas]);

  // La ficha trae solo las últimas sesiones; el resto llega por páginas (el mismo cursor de «Cargas históricas»).
  const paginasHistorial = useCoachStudioStore((s) => s.fichaAlumno[alumno.id]);
  const activityFeedItems = React.useMemo<ActivityFeedItem[]>(
    () => armarActividadFicha(effectiveHistorialCargas, chatActivePainAlert),
    [effectiveHistorialCargas, chatActivePainAlert],
  );

  const [filtroRutinaRegistros, setFiltroRutinaRegistros] = React.useState<FiltroRutinaRegistros>("TODAS");
  // GOZS-1698: memo para que el agrupado del Registro no se recalcule en cada render de la ficha.
  const registrosFiltrados = React.useMemo(
    () =>
      effectiveHistorialCargas.filter((entry) => {
        if (filtroRutinaRegistros === "ACTUAL" && rutinaActiva) {
          return entry.plan?.id === rutinaActiva.id || entry.sesion.dia_id?.startsWith("d");
        }
        if (filtroRutinaRegistros === "PASADAS" && rutinaActiva) {
          return entry.plan?.id !== rutinaActiva.id && !entry.sesion.dia_id?.startsWith("d");
        }
        return true;
      }),
    [effectiveHistorialCargas, filtroRutinaRegistros, rutinaActiva],
  );

  const handleClonar = async () => {
    setIsCloning(true);
    setErrorAccion(null);
    try {
      await onClonarUltimaRutina(alumno.id);
    } catch (e) {
      setErrorAccion(mensajeDeError(e, "No pudimos completar la acción. Intentá de nuevo.", "coach.ficha.accion"));
    } finally {
      setIsCloning(false);
    }
  };

  // «Puesta a punto»: las comprobaciones salen de lo que la ficha ya cargó (ninguna lectura nueva).
  // La cuota entra solo si la base la mandó: `vista_alumnos` proyecta `cuota = NULL` a quien no ve finanzas.
  const cuotaDeLaBase = (alumno as Perfil & { cuota?: string | null }).cuota;
  const veCuota = hayLineaDeCuota(cuotaDeLaBase, puedeVerFinanzas);
  const puesta = React.useMemo(() => {
    if (!adherencia) return null;
    // «Sin rutina» como en Inicio: cuenta la rutina activa, también la que la fila del directorio ya conoce.
    const planes = rutinaActiva ? [rutinaActiva, ...historialPlanes] : historialPlanes;
    const rutina = planActivoDirectorio(alumno as Parameters<typeof planActivoDirectorio>[0], planes);
    return comprobarPuestaAPunto({
      cuota: veCuota ? { estado: estadoCuotaFicha, vencimiento: fechaFinReal } : null,
      rutina: rutina ? { fechaFin: "fecha_fin" in rutina ? rutina.fecha_fin : null } : null,
      entreno: {
        sesionesSemana: adherencia.semanas[adherencia.semanas.length - 1]?.sesiones ?? 0,
        objetivoSemanal: adherencia.objetivo,
        diasSinEntrenar: adherencia.diasSinEntrenar,
        nuncaEntreno: adherencia.nuncaEntreno,
        alta: alumno.created_at ?? null,
      },
      cuestionario: { respondido: cuestionario?.completado_at ?? null, requerido: cuestionarioRequerido },
      dolor: dolorLocal,
      hoy: new Date(),
    });
  }, [
    adherencia,
    alumno,
    rutinaActiva,
    historialPlanes,
    veCuota,
    estadoCuotaFicha,
    fechaFinReal,
    cuestionario,
    cuestionarioRequerido,
    dolorLocal,
  ]);
  const estadoPuesta =
    estadoAdherencia === "error" || cuestionarioError ? "error" : estadoAdherencia === "cargando" || !puesta ? "cargando" : "listo";
  const irDesdePuesta = (linea: LineaPuesta) => {
    // «Entrenó esta semana» se ve en Registros; la rutina, en su pestaña.
    if (linea.id === "semana") onTabChange("registros_sesiones");
    else if (linea.id === "rutina") onTabChange("rutina_actual");
    canvas.irAPanel(linea.panel);
  };

  const adherenciaNode = (
    // GOZS-1375: esqueleto (alto reservado, h-44) → dato con `s-vt-revela` cuando llega en una Transition `revela`.
    <ViewTransition update="s-vt-revela" default="none">
      <AdherenciaCard
        estado={estadoAdherencia}
        data={adherencia}
        onReintentar={reintentarFicha}
      />
    </ViewTransition>
  );

  const cuestionarioNode = (
    <CuestionarioCard
      cuestionario={cuestionario}
      cuestionarioError={cuestionarioError}
      cuestionarioRequerido={cuestionarioRequerido}
      reintentarFicha={reintentarFicha}
    />
  );

  const routineTabsNode = (
    <RutinaPestanas
      activeTab={activeTab}
      rutinaActiva={rutinaActiva}
      historialPlanes={historialPlanes}
      dias={dias}
      ejerciciosCatalogo={ejerciciosCatalogo}
      onOpenHistoricalLoads={onOpenHistoricalLoads}
      handleClonar={handleClonar}
      isCloning={isCloning}
      errorAccion={errorAccion}
      filtroRutinaRegistros={filtroRutinaRegistros}
      setFiltroRutinaRegistros={setFiltroRutinaRegistros}
      registrosFiltrados={registrosFiltrados}
      effectiveHistorialCargas={effectiveHistorialCargas}
    />
  );

  // «Últimas sesiones» vive en Registros. Conserva su lugar en la configuración de paneles: quien la había
  // ocultado o plegado la sigue teniendo así.
  const ultimasSesionesNode =
    canvas.visibleIslands["timeline"] !== false ? (
      <div data-testid="canvas-row-timeline" className="w-full min-w-0">
        <IslaTimelineRibbon
          historialCargas={effectiveHistorialCargas}
          totalSesiones={totalSesionesFicha}
          primeraSesionFecha={adherenciaFicha?.primera ?? null}
          prsServidor={marcasFicha?.prs}
          mejorPesoGlobal={mejorPesoGlobalFicha}
          isCollapsed={!!canvas.collapsedIslands["timeline"]}
          onToggleCollapse={() => canvas.toggleCollapseIsland("timeline")}
        />
      </div>
    ) : null;

  const renderIsland = (islandId: string) => {
    switch (islandId) {
      case "activity_feed":
        return (
          <IslaActivityFeed
            key="activity_feed"
            {...canvas.propsIsla(islandId)}
            isRailCollapsed={canvas.isFeedRailCollapsed}
            onToggleRail={canvas.toggleFeedRail}
            items={activityFeedItems}
            hayMas={Boolean(paginasHistorial?.siguiente)}
            cargandoMas={paginasHistorial?.cargandoMas === true}
            errorMas={paginasHistorial?.errorMas === true}
            onCargarMas={() => void useCoachStudioStore.getState().cargarMasHistorial(alumno.id)}
          />
        );

      case "routine_workbench":
        return (
          <IslaRoutineWorkbench
            key="routine_workbench"
            {...canvas.propsIsla(islandId)}
            totalRegistros={totalSesionesFicha}
            rutinaActiva={rutinaActiva}
            dias={dias}
            ejerciciosEnRutina={ejerciciosEnRutina}
            ejerciciosCatalogo={ejerciciosCatalogo}
            onQuickSwap={
              onQuickSwap && chatActivePainAlert
                ? () => onQuickSwap(chatActivePainAlert)
                : undefined
            }
            activeTab={activeTab}
            onTabChange={onTabChange}
            alumno={alumno}
            alumnoId={alumno.id}
            alumnoNombre={alumno.nombre_completo}
            alertasDolor={chatActivePainAlert ? [chatActivePainAlert] : []}
            historialCargas={effectiveHistorialCargas}
            historialPlanes={historialPlanes}
            onOpenHistoricalLoads={onOpenHistoricalLoads}
            childrenTabs={routineTabsNode}
            registrosNode={
              <div className="space-y-4">
                {/* P06: el heatmap de adherencia vive arriba de la pestaña Registros */}
                {adherenciaNode}
                {ultimasSesionesNode}
                {routineTabsNode}
              </div>
            }
          />
        );

      case "metricas_1rm":
        return (
          <IslaMetricas1RM
            key="metricas_1rm"
            {...canvas.propsIsla(islandId)}
            historialCargas={effectiveHistorialCargas}
            mejoresServidor={marcasFicha?.mejores}
            pesoCorporalActual={(alumno as any).peso_corporal_kg ?? null}
          />
        );

      case "ejercicios_por_dia":
        // Los datos son el bloque `cargas_por_ejercicio` de `ficha_alumno`; sin base en vivo, el historial cargado.
        return (
          <IslaEjerciciosPorDia
            key="ejercicios_por_dia"
            {...canvas.propsIsla(islandId)}
            enVivo={isLiveDatabase}
            estado={estadoFicha}
            onReintentar={reintentarFicha}
            cargasServidor={paginasHistorial?.cargasPorEjercicio}
            rutinaActiva={rutinaActiva}
            dias={dias}
            ejerciciosEnRutina={ejerciciosEnRutina}
            ejerciciosCatalogo={ejerciciosCatalogo}
            historialCargas={effectiveHistorialCargas}
            onDestacar={(ejercicioId, destacado) =>
              useCoachStudioStore.getState().destacarEjercicioFicha(alumno.id, ejercicioId, destacado)
            }
            sinConexion={isOffline}
          />
        );

      case "salud_anamnesis":
        return (
          <IslaSaludAnamnesis
            key="salud_anamnesis"
            {...canvas.propsIsla(islandId)}
            alumnoId={alumno.id}
            cuestionarioNode={cuestionarioNode}
            estadoCuestionario={
              cuestionario
                ? "Cuestionario inicial respondido"
                : cuestionarioError || estadoFicha === "cargando"
                  ? "Cuestionario inicial"
                  : "Cuestionario inicial sin respuestas"
            }
            painAlertsNode={<StudentPainAlerts alumnoId={alumno.id} onQuickSwap={onQuickSwap} />}
            dolorActivo={dolorLocal}
            evaDolorActual={dolorLocal?.eva ?? 0}
            zonaDolorActual={dolorLocal?.zona_articular || "Ninguna"}
            reporteId={dolorLocal?.id}
            ejercicioNombre={dolorLocal?.ejercicio_nombre ?? undefined}
            fechaReporte={dolorLocal?.fecha_reporte ?? undefined}
            onEstadoChange={
              dolorLocal
                ? (nuevoEstado) => handleDolorEstadoChange(dolorLocal.id, nuevoEstado)
                : undefined
            }
            onQuickSwap={
              onQuickSwap && chatActivePainAlert
                ? () => onQuickSwap(chatActivePainAlert)
                : undefined
            }
          />
        );

      case "puesta_a_punto":
        // «Volver a comprobar» es la relectura que la ficha ya tiene (`ficha_alumno`); sin ficha en vivo no va.
        return (
          <IslaPuestaAPunto
            key="puesta_a_punto"
            {...canvas.propsIsla(islandId)}
            estado={estadoPuesta}
            puesta={puesta}
            onIrAPanel={irDesdePuesta}
            panelALaVista={canvas.panelALaVista}
            onRecargar={estadoFicha ? reintentarFicha : undefined}
            recargando={estadoFicha === "cargando"}
            sinConexion={isOffline}
          />
        );

      case "administracion": {
        const entrenadorApoyoNode = (
            <EntrenadorApoyoPanel
              alumno={alumnoConApoyo}
              coaches={availableTransferCoaches}
              puedeGestionar={puedeGestionarApoyo}
              esViewerApoyo={esApoyoViewer}
              onAsignarApoyo={handleAsignarEntrenadorApoyo}
              onQuitarApoyo={handleQuitarEntrenadorApoyo}
            />
        );

        return (
          <IslaAdministrativa
            key="administracion"
            {...canvas.propsIsla(islandId)}
            ocultarFinanzas={!puedeVerFinanzas}
            suscripcionNode={puedeVerFinanzas ? <SuscripcionCard alumno={alumno} finanzas={finanzas} /> : undefined}
            historialPagosNode={puedeVerFinanzas ? <HistorialPagosCard historialCobros={finanzas.historialCobros} /> : undefined}
            contratacionNode={
              puedeVerFinanzas ? (
                <ContratacionPanel
                  finanzas={finanzas}
                  rutinaActiva={rutinaActiva}
                  isLiveStudent={isLiveStudent}
                  errorAccion={errorAccion}
                  onExtenderExcepcional={onExtenderExcepcional}
                />
              ) : undefined
            }
            clasesFijasNode={
              isLiveStudent ? (
                <>
                  {/* Se vuelve a pedir el cupo cuando cambian las actividades (p. ej. al editar «Sin días fijos»). */}
                  <ClasesFijasPanel
                    alumnoId={alumno.id}
                    claveCupo={alumnoActividadesStudio
                      .filter((a) => a.alumno_id === alumno.id)
                      .map((a) => `${a.actividad}:${a.veces_por_semana}:${a.pase_libre}:${a.sin_dias_fijos}`)
                      .join("|")}
                  />
                  <SparringAlumnoPanel
                    alumnoId={alumno.id}
                    tieneBoxeo={alumnoActividadesStudio.some((a) => a.alumno_id === alumno.id && a.actividad === "BOXEO")}
                  />
                </>
              ) : undefined
            }
            chatResponsableNode={
              <ChatResponsableCard
                alumno={alumno}
                alumnoConApoyo={alumnoConApoyo}
                chat={chat}
                chatActivePainAlert={chatActivePainAlert}
                onOpenChat={onOpenChat}
              />
            }
            entrenadorApoyoNode={entrenadorApoyoNode}
            apoyoResumen={
              alumnoConApoyo.profesor_apoyo_id
                ? availableTransferCoaches.find((c) => c.id === alumnoConApoyo.profesor_apoyo_id)?.nombre ?? "Asignado"
                : "Sin apoyo"
            }
            permisoMontosNode={
              gestionaPermisoMontos ? (
                <PermisoMontosPanel
                  nombre={alumno.nombre_completo || "Este entrenador"}
                  permitido={permisoMontos}
                  onCambiar={handleCambiarPermisoMontos}
                  initialConfirmDialogOpen={initialConfirmFinancieroOpen}
                />
              ) : undefined
            }
            nivelVistaNode={<NivelVistaCard {...nivelVista} />}
            cuestionarioNode={cuestionarioNode}
            accesoNode={
              isLiveStudent ? (
                <ResetPasswordAlumno alumnoId={alumno.id} nombre={alumno.nombre_completo} />
              ) : undefined
            }
            planActivo={puedeVerFinanzas && tienePlanComercialReal ? nombrePlanReal : undefined}
            monto={puedeVerFinanzas && tienePlanComercialReal ? montoReal : undefined}
            fechaVencimiento={puedeVerFinanzas && fechaFinReal ? fechaCorta(fechaFinReal) : undefined}
            estadoCobro={puedeVerFinanzas && tienePlanComercialReal ? estadoPagoInfo.estado : undefined}
            detalleCobro={
              !puedeVerFinanzas
                ? undefined
                : !tienePlanComercialReal
                ? "Sin cobros ni suscripción activa"
                : estadoPagoInfo.pago
                ? fechaFinReal
                  ? `Pagada · vence ${fechaCorta(fechaFinReal)}`
                  : "Pagada"
                : estadoPagoInfo.estado === "VENCIDO"
                ? fechaFinReal
                  ? `Cuota vencida · venció ${fechaCorta(fechaFinReal)}`
                  : "Cuota vencida"
                : fechaFinReal
                ? `Por vencer · vence ${fechaCorta(fechaFinReal)}`
                : "Por vencer"
            }
            onRegistrarPago={puedeVerFinanzas ? finanzas.pago.abrir : undefined}
            onAsignarPlan={puedeVerFinanzas ? () => finanzas.planes.setAsignarAbierto(true) : undefined}
            actividadesMembresia={
              puedeVerFinanzas
                ? membresiaPorActividad.map((m) => ({
                    id: m.id,
                    actividad: m.actividad,
                    nombre: m.nombre,
                    vencimiento: m.vencimientoIso ? fechaCorta(m.vencimientoIso) : null,
                  }))
                : undefined
            }
            onAgregarActividad={puedeVerFinanzas ? () => finanzas.planes.setAgregarAbierto(true) : undefined}
          />
        );
      }

      default:
        return null;
    }
  };

  // La ficha siempre tiene un bloque de dos columnas, aunque esté vacío (con todo quitado o todo a lo ancho).
  const tramosFicha = canvas.tramos.some((t) => t.tipo === "columnas")
    ? canvas.tramos
    : [...canvas.tramos, { tipo: "columnas" as const, left: [], right: [] }];
  const primerBloque = tramosFicha.find((t) => t.tipo === "columnas");
  const panelesQuitados = PANELES_FICHA.filter((id) => canvas.visibleIslands[id] === false);

  return (
    <div className="space-y-4">
      {/* 1. Cabecera de la ficha (objetivo Ficha.html): avatar, nombre, insignias con texto
             y acciones (Asignar rutina · Enviar mensaje · Personalizar) + menú «Más» con lo secundario */}
      <CabeceraFicha
        alumno={alumno}
        rutinaActiva={rutinaActiva}
        historialCargas={historialCargas}
        isOffline={isOffline}
        onBack={onBack}
        onTabChange={onTabChange}
        onOpenChat={onOpenChat}
        onOpenHistoricalLoads={onOpenHistoricalLoads}
        onPreviewAthlete={onPreviewAthlete}
        onAssignRoutine={onAssignRoutine}
        onRegisterPayment={onRegisterPayment}
        onExportStudentSheet={onExportStudentSheet}
        headerMenuOpen={headerMenuOpen}
        onHeaderMenuOpenChange={onHeaderMenuOpenChange}
        finanzas={finanzas}
        canvas={canvas}
        chatActivePainAlert={chatActivePainAlert}
        puedeVerFinanzas={puedeVerFinanzas}
        puedeOperarCuenta={puedeOperarCuenta}
        esApoyoViewer={esApoyoViewer}
        alumnoDeBaja={alumnoDeBaja}
        handleEditarPerfil={handleEditarPerfil}
        setDarDeBajaAbierto={setDarDeBajaAbierto}
      />

      {alumnoDeBaja && (
        <AvisoBaja
          nombre={alumno.nombre_completo}
          fechaBaja={alumno.fecha_baja}
          onReactivar={
            puedeOperarCuenta ? () => cambiarEstadoCuentaAlumno(alumno.id, "ACTIVO") : undefined
          }
        />
      )}

      <EditarPerfilHoja
        open={editarPerfilAbierto}
        onOpenChange={setEditarPerfilAbierto}
        alumno={alumno}
        actividades={alumnoActividadesStudio.filter((a) => a.alumno_id === alumno.id)}
        puedeVerFinanzas={puedeVerFinanzas}
        contratacionArancel={
          contratacionesRealesAlumno.length === 1 ? contratacionesRealesAlumno[0]! : null
        }
        onGuardar={(cambios) => actualizarPerfilAlumno(alumno.id, cambios)}
      />

      <DarDeBajaDialog
        open={darDeBajaAbierto}
        onOpenChange={setDarDeBajaAbierto}
        nombre={alumno.nombre_completo}
        onConfirmar={() => cambiarEstadoCuentaAlumno(alumno.id, "BAJA_ADMINISTRATIVA")}
        onOfrecerPausa={() => useCoachStudioStore.getState().openChatForAlumno(alumno.id)}
        detalleOferta={
          alumno.created_at ? `${alumno.nombre_completo} entrena desde ${mesAnio(alumno.created_at)}.` : undefined
        }
        hechos={[
          ...(puedeVerFinanzas && tienePlanComercialReal && montoReal ? [{ rotulo: "Cuota", valor: montoReal }] : []),
          ...(typeof totalSesionesFicha === "number" ? [{ rotulo: "Sesiones", valor: formatearNumero(totalSesionesFicha, 0) }] : []),
        ]}
      />

      {/* Región accesible aria-live para anunciar reordenamiento y cambios de personalización */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="student-detail-live-announcer"
      >
        {canvas.liveAnnouncement}
      </div>
      {/* El único aviso de la carga: una frase cuando la ficha terminó de cargar o cuando algo falló. */}
      <p role="status" className="sr-only" data-testid="ficha-carga-aviso">
        {avisoCarga}
      </p>

      {/* Banner de Modo Canvas / Personalizar. La ayuda dice solo lo que la ficha hace; lo que pasa al mover se
          anuncia en la región viva de arriba (una sola), no acá. */}
      {canvas.isPersonalizing && (
        <div
          data-testid="banner-modo-canvas"
          className="flex flex-wrap items-center justify-between gap-3 s-bloque border border-primary bg-accent s-t-sec"
        >
          <div className="flex min-w-0 flex-1 basis-60 items-center gap-2">
            <Settings className="s-ic s-ic-16" aria-hidden="true" />
            <span>
              <strong>Estás personalizando la ficha.</strong> Arrastrá los paneles desde su asa, o tocá el asa de uno
              para levantarlo y la de otro para dejarlo debajo. También podés plegarlos o quitarlos.
              <span className="max-[959px]:hidden"> Con el botón de ancho, un panel pasa a ocupar las dos columnas.</span>{" "}
              Se guarda solo en tu cuenta, para todas las fichas.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <StudioButton
              type="button"
              variant="outline"
              size="sm"
              onClick={canvas.resetLayout}
              
            >
              Restablecer
            </StudioButton>
            <StudioButton
              type="button"
              variant="ghost"
              size="sm"
              id="paneles-listo"
              onClick={() => {
                canvas.setIsPersonalizing(false);
                canvas.announce("Personalización desactivada");
              }}
              
            >
              Listo
            </StudioButton>
          </div>

          {/* Con teclado: no se ofrece en el celular, y el ancho solo donde la ficha tiene dos columnas. */}
          <p id={AYUDA_PANELES_TECLADO_ID} data-testid="ayuda-paneles-teclado" className="basis-full max-md:hidden">
            Con el teclado, parado en el asa de un panel: las flechas lo mueven
            <span className="max-[959px]:hidden">
              , <kbd className="s-kbd">Mayús</kbd> con flecha derecha lo pasa a lo ancho y con flecha izquierda lo
              devuelve a su columna
            </span>{" "}
            y <kbd className="s-kbd">Esc</kbd> apoya el que esté levantado.
          </p>

          {/* Lo que se quitó vuelve desde acá (o desde «Personalizar paneles», en el menú). */}
          {panelesQuitados.length > 0 && (
            <div
              data-testid="paneles-para-agregar"
              role="group"
              aria-label="Paneles quitados"
              className="flex basis-full flex-wrap items-center gap-2"
            >
              <span className="s-t-label" aria-hidden="true">
                Agregar
              </span>
              {panelesQuitados.map((id) => (
                <ChipButton
                  key={id}
                  id={`agregar-panel-${id}`}
                  variant="add"
                  onClick={() => canvas.agregarPanel(id)}
                  aria-label={`Agregar panel ${NOMBRE_PANEL[id] ?? ""}`}
                  // «Sesiones» no está en la grilla: quien la agrega la encuentra en Registros.
                  title={id === "timeline" ? "Se ve en la pestaña Registros de la rutina" : undefined}
                  data-testid={`agregar-panel-${id}`}
                >
                  {NOMBRE_PANEL[id]}
                </ChipButton>
              ))}
            </div>
          )}
        </div>
      )}

      <div {...bloqueCascada("resumen", 1)}>
        <ResumenFicha
          cuota={
            puedeVerFinanzas
              ? {
                  estado: estadoCuotaFicha,
                  plan: tienePlanComercialReal ? nombrePlanReal : undefined,
                  vencimiento: fechaFinReal,
                  monto: tienePlanComercialReal ? montoReal : undefined,
                }
              : null
          }
          historialCargas={effectiveHistorialCargas}
          totalSesiones={totalSesionesFicha}
          primeraSesionFecha={adherenciaFicha?.primera ?? null}
          mejoresServidor={marcasFicha?.mejores}
          dolor={dolorLocal}
        />
      </div>

      {/* Canvas Modular de Islas Autónomas y Colapsables con Layout en 2 Columnas Balanceado (GOZS-395) */}
      <div
        data-testid="student-detail-modular-canvas"
        className="space-y-4 pt-1 max-w-full overflow-x-hidden"
      >
        {/* Grilla de 12 en desktop (≥ 960px) y 1 columna en < 960px. Cada tramo es un bloque de dos columnas
            (8 y 4) o un panel a lo ancho (12), uno debajo del otro: el orden en que se ven es el orden del DOM,
            y el alto sale del contenido (sin filas fijas ni `dense`).
            Se dibujan solo los paneles que este cliente conoce: un id guardado por una versión más nueva
            sigue en el layout (no se pierde al guardar) pero no deja un bloque vacío.
            `-mt-1 pt-1`: el lienzo recorta lo que se sale, y un panel levantado sube 4 px. */}
        <CargaFichaContexto.Provider value={cargaConRed}>
        <LienzoFichaContexto.Provider value={canvas.lienzo}>
          <div
            data-testid="student-detail-grid-columns"
            className="grid grid-cols-1 min-[960px]:grid-cols-12 gap-4 items-start w-full max-w-full overflow-x-hidden -mt-1 pt-1"
            onDragEnd={canvas.handleDragEnd}
          >
            {tramosFicha.map((tramo, lugar) => {
              if (tramo.tipo === "entero") {
                return (
                  <div
                    key={`entero-${tramo.id}`}
                    data-testid={`canvas-row-${tramo.id}`}
                    className="w-full min-w-0 col-span-1 min-[960px]:col-span-12"
                    {...bloqueCascada(tramo.id, lugar === 0 ? 2 : 4)}
                  >
                    {renderIsland(tramo.id)}
                  </div>
                );
              }
              // El primer bloque de dos columnas lleva los `data-testid` de siempre; los siguientes, su número.
              // Una columna vacía guarda su lugar en la grilla de dos (la otra no se corre); en una sola, se oculta.
              const sufijo = tramo === primerBloque ? "" : `-${lugar + 1}`;
              return (
                <React.Fragment key={`bloque-${tramo === primerBloque ? 0 : lugar}`}>
                  {/* Columna Izquierda (≥ 960px: 8 cols): Rutina y Fuerza */}
                  <div
                    data-testid={`canvas-column-left${sufijo}`}
                    className="space-y-4 w-full min-w-0 col-span-1 min-[960px]:col-span-8 max-[959px]:empty:hidden"
                  >
                    {tramo.left.map((id, index) => (
                      <div key={id} className="w-full min-w-0" {...bloqueCascada(id, lugar === 0 && index === 0 ? 2 : 4)}>
                        {renderIsland(id)}
                      </div>
                    ))}
                  </div>

                  {/* Columna Derecha (≥ 960px: 4 cols): Salud, Actividad y Membresía */}
                  <div
                    data-testid={`canvas-column-right${sufijo}`}
                    className="space-y-4 w-full min-w-0 col-span-1 min-[960px]:col-span-4 max-[959px]:empty:hidden"
                  >
                    {tramo.right.map((id, index) => (
                      <div key={id} className="w-full min-w-0" {...bloqueCascada(id, lugar === 0 && index === 0 ? 3 : 4)}>
                        {renderIsland(id)}
                      </div>
                    ))}
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        </LienzoFichaContexto.Provider>
        </CargaFichaContexto.Provider>
      </div>

      {/* Diálogo de Configuración de Visibilidad de Islas en el Canvas */}
      <ConfigurarIslasDialog canvas={canvas} />

      <DialogosCobroFicha
        alumno={alumno}
        finanzas={finanzas}
        puedeVerFinanzas={puedeVerFinanzas}
      />
    </div>
  );
}
