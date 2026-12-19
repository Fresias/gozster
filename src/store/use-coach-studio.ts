import { create } from "zustand";
import type {
  ActividadAlumno,
  AlumnoActividad,
  AlumnoCuestionarioInicial,
  Contratacion,
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  Json,
  MedioPago,
  NivelVistaAlumno,
  Perfil,
  PlanEntrenamiento,
  SustitucionEjercicio,
} from "@/types/database.types";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import {
  actualizarSnapshotStudioLocal,
  fusionarSyncEnSnapshot,
  type SyncStudioRespuesta,
} from "@/lib/studio-snapshot-cache";
import {
  computeAnchoredRenewalDate,
  derivarContratacionDesdePerfil,
} from "@/lib/contrataciones";
import type { HistoricalLoadEntry } from "@/types/historial";
import type { RutinaGuardada } from "@/services/rutinas-service";
import {
  type FiltroActividad,
  obtenerActividadesAlumno,
  alumnoTieneActividad,
} from "@/lib/alumno-actividades";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { elegirConversacionChat } from "@/store/chat-store-registro";
import {
  fetchAlumnosDirectorioLazy,
  fetchArbolRutinas,
  fetchEstadosAlumno,
  fetchFichaAlumnoComercialLazy,
  fetchHistorialCargasAlumno,
  fetchPlanesYArbolAfectado,
  fetchPlanesYCompartidosLazy,
  syncStudioDesdeSupabase,
  type EstadoAlumno,
  type SyncStudioVersiones,
} from "@/services/alumnos-service";
import type { CursorHistorialFicha, MarcasFichaAlumno } from "@/services/ficha-alumno-service";
import type { ConteoDirectorio, CursorVistaAlumnos } from "@/services/vista-alumnos-service";
import { registerScopedStore } from "@/lib/session-store-registry";
import { asignarSuscripcionYCobro } from "@/services/cobros-service";
import {
  extenderContratacionExcepcionalRpc,
  renovarContratacionRpc,
} from "@/services/contrataciones-service";
import { esUuid } from "@/lib/athlete/uuid";
import { useCobrosStore } from "@/store/use-cobros-store";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
// GOZS-1638: de `formulas-1rm` y no de `strength-metrics`, que entero pesa en el JS inicial de /studio.
import { calculateBrzycki1RM, calculateEpley1RM } from "@/lib/formulas-1rm";
import { esAlumno } from "@/lib/es-alumno";
import { idUsuarioValidado } from "@/lib/identidad-alumno";

export type CoachStudioTab = "rutina_actual" | "historial_rutinas" | "registros_sesiones";

export interface ToastNotification {
  id: string;
  type: "success" | "info" | "warning";
  title: string;
  message: string;
}

export interface MetricasRetencion {
  cantActivas: number;
  cantSinPlanEntrenamiento: number;
  cantClientesPerdidosMes: number;
}

/** GOZS-1374 · Campos del perfil que el entrenador edita desde la ficha (el email no). */
export interface CambiosPerfilAlumno {
  perfil?: Partial<
    Pick<Perfil, "nombre_completo" | "nombre_preferido" | "telefono" | "sexo" | "peso_corporal_kg">
  >;
  /** Lista completa de actividades habilitadas: las que no vienen se quitan. */
  actividades?: Pick<AlumnoActividad, "actividad" | "veces_por_semana" | "pase_libre" | "sin_dias_fijos">[];
  /** Arancel (precio pactado) de la contratación vigente; solo con permiso financiero. */
  arancel?: { contratacionId: string; precio: number };
}

/** `offline`: sin conexión (Studio no encola) · `permiso`: RLS no dejó tocar la fila · `red`: el resto. */
export type ResultadoMutacionAlumno =
  | { ok: true }
  | { ok: false; error: "offline" | "permiso" | "red"; detalle?: string };

/** Árbol ya cargado de los planes que siguen vigentes, mientras se pide el nuevo aparte. */
function arbolDePlanesVigentes(
  prev: { dias: DiaRutina[]; ejerciciosEnRutina: EjercicioEnRutina[] },
  planes: PlanEntrenamiento[],
): { dias: DiaRutina[]; ejerciciosEnRutina: EjercicioEnRutina[] } {
  const planIds = new Set(planes.map((p) => p.id));
  const dias = prev.dias.filter((d) => planIds.has(d.plan_id));
  const diaIds = new Set(dias.map((d) => d.id));
  return { dias, ejerciciosEnRutina: prev.ejerciciosEnRutina.filter((e) => diaIds.has(e.dia_id)) };
}

/**
 * Rollback acotado de una mutación optimista: restaura solo el ítem `id` con su versión previa
 * sobre la lista vigente, sin pisar cambios concurrentes (Realtime u otra mutación) en otros ítems.
 */
function restaurarItem<T extends { id: string }>(vigente: T[], previo: T | undefined, id: string): T[] {
  if (!previo) return vigente;
  return vigente.map((x) => (x.id === id ? previo : x));
}

function sinConexion(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function errorDeMutacion(err: unknown): ResultadoMutacionAlumno {
  const e = err as { code?: string; message?: string } | null;
  const detalle = e?.message ?? (err instanceof Error ? err.message : undefined);
  if (e?.code === "42501" || /permiso|permission|row-level security/i.test(detalle ?? "")) {
    return { ok: false, error: "permiso", detalle };
  }
  return { ok: false, error: "red", detalle };
}

export interface SobrecargaProgresivaResultado {
  sesion_id: string;
  fecha: string;
  volumen_ejercicio_kg: number;
  peso_max_kg: number;
  hubo_sobrecarga: boolean;
}

export interface RecordHistoricoResultado {
  ejercicio_id: string;
  peso_max_kg: number;
  mejor_1rm_epley: number;
  mejor_1rm_brzycki: number;
}

export interface AlertaSobrecargaProgresiva {
  id: string;
  alumnoId: string;
  alumnoNombre: string;
  ejercicioId: string;
  ejercicioNombre: string;
  sesionId: string;
  fecha: string;
  pesoMaxKg: number;
  pesoPrevioKg: number | null;
  deltaPesoKg: number | null;
  volumenEjercicioKg: number;
  volumenPrevioKg: number | null;
  deltaVolumenKg: number | null;
  mejor1rmEpley: number;
  mejor1rmBrzycki: number;
  esNuevoRecord1RM: boolean;
  tipo: "CARGA" | "VOLUMEN" | "RECORD_1RM" | "AMBOS";
}

interface CoachStudioState {
  alumnos: Perfil[];
  planes: PlanEntrenamiento[];
  dias: DiaRutina[];
  ejerciciosEnRutina: EjercicioEnRutina[];
  ejercicios: Ejercicio[];
  historialCargas: Record<string, HistoricalLoadEntry[]>;
  /** OPT-03: bloques de la ficha que llegan con `ficha_alumno` (adherencia, cuestionario, cursor del historial). */
  fichaAlumno: Record<string, FichaAlumnoEstado>;
  contrataciones: Contratacion[];
  /** Filas de v_estado_alumno (undefined = no disponible, se usa el criterio local). */
  estadosAlumno?: EstadoAlumno[];
  sustituciones: SustitucionEjercicio[];
  alumnoActividades: AlumnoActividad[];
  filtroActividad: FiltroActividad;

  chatAlumnoId: string | null;
  isHistoricalLoadsOpen: boolean;
  isChatOpen: boolean;
  isWhatsAppEnabled: boolean;
  isRoutineBuilderOpen: boolean;
  routineBuilderMode: "modal" | "tablero";
  isInviteModalOpen: boolean;
  toast: ToastNotification | null;

  currentPage: number;
  itemsPerPage: number;

  isLoading: boolean;
  isLiveDatabase: boolean;
  currentUserId: string | null;
  currentUserRol: string | null;
  /** true cuando el dataset SSR llegó sin días/ejercicios y todavía no se pidieron bajo demanda. */
  arbolRutinasPendiente: boolean;
  /** ADR-007 T05b: true cuando `sync_studio` omitió `planes_entrenamiento` hasta entrar a Rutinas o ficha. */
  planesPendientes: boolean;
  /** true si `directorio_p1` quedó paginado (`siguiente !== null`) y faltan páginas para selectores. */
  hayMasAlumnosDirectorio: boolean;
  cursorDirectorioSiguiente: CursorVistaAlumnos | null;
  /** true si el último intento lazy de directorio se cortó o falló; corta bucles automáticos hasta reintento explícito o nuevo sync. */
  directorioCargaFallida: boolean;
  /** true cuando ya se consultó el directorio al menos una vez desde la última hidratación. */
  directorioConsultado: boolean;
  /** Últimas versiones del protocolo delta `sync_studio`. */
  syncVersiones: SyncStudioVersiones | null;
  /** Contadores de directorio devueltos por `sync_studio`. */
  contadoresDirectorio: ConteoDirectorio | null;
  /** Fallo al cargar alumnos (perfiles) o de conexión en la última carga en vivo; null si cargó bien. */
  datasetError: string | null;
  /** Fallo al cargar rutinas (planes_entrenamiento) en la última carga en vivo; null si cargó bien. */
  planesError: string | null;
  /** ADR-007 T05b: sincroniza el núcleo chico de Studio vía `public.sync_studio(p_versiones)`. */
  sincronizarStudio: (opciones?: { forzar?: boolean }) => Promise<void>;
  /** GOZS-1095 (B1): hidrata historialCargas[alumnoId] desde registro_sesiones/registro_series. */
  loadHistorialCargasAlumno: (alumnoId: string) => Promise<void>;
  /**
   * OPT-03: la ficha en 1 pedido (`ficha_alumno`). Escribe la primera página del historial, la adherencia,
   * el cuestionario y fusiona los días/ejercicios de los planes del alumno sin marcar el árbol global como cargado.
   */
  cargarFichaAlumno: (alumnoId: string) => Promise<void>;
  /** OPT-03: trae la página siguiente del historial con el cursor (scroll). No hace nada si no hay más. */
  cargarMasHistorial: (alumnoId: string) => Promise<void>;
  /** ADR-007 T05b: carga bajo demanda `planes_entrenamiento` + `planes_compartidos` (sin cobros). */
  asegurarPlanesRutinas: () => Promise<void>;
  /** ADR-007 T05b: garantiza alumnos en store vía `vista_alumnos` para selectores (chat/agenda/preview). */
  asegurarAlumnosDirectorio: (opciones?: { forzar?: boolean }) => Promise<void>;
  /** ADR-007 T05b: carga comercial y de actividades acotada a 1 alumno al abrir su ficha. */
  cargarFichaAlumnoLazy: (alumnoId: string) => Promise<void>;
  /**
   * OPT-15 (GOZS-1667): árboles por plan ya cargados. La clave es el id del plan y `version` es el
   * `updated_at` del plan cuando se pidió; los días y ejercicios viven en `dias` y `ejerciciosEnRutina`.
   */
  arbolesPlan: Record<string, ArbolDePlanEstado>;
  /**
   * OPT-15 (GOZS-1667): pide el árbol de un solo plan al abrirlo. No pide nada si ya está cargado con el
   * mismo `updated_at` que tiene la lista. Reemplaza a la carga del árbol de todos los planes.
   */
  asegurarArbolDePlan: (planId: string) => Promise<void>;
  /** GOZS-1403: recarga liviana tras guardar, asignar o archivar una rutina (solo planes + árbol afectado). */
  recargarRutinasAfectadas: (planIdsAfectados?: string[]) => Promise<PlanEntrenamiento[] | null>;
  /** OPT-07: aplica el plan, su árbol y los otros planes que devolvió `guardar_rutina_con_arbol`, sin releer. */
  aplicarRutinaGuardada: (guardada: RutinaGuardada) => Promise<void>;

  // Actions
  setChatAlumnoId: (alumnoId: string | null) => void;
  setHistoricalLoadsOpen: (open: boolean) => void;
  setChatOpen: (open: boolean) => void;
  setWhatsAppEnabled: (enabled: boolean) => void;
  toggleWhatsAppEnabled: () => void;
  openChatForAlumno: (alumnoId: string) => void;
  setFiltroActividad: (filtro: FiltroActividad) => void;
  setAlumnoActividades: (actividades: AlumnoActividad[]) => void;
  setCurrentPage: (page: number) => void;
  setRoutineBuilderOpen: (open: boolean) => void;
  setRoutineBuilderMode: (mode: "modal" | "tablero") => void;
  setInviteModalOpen: (open: boolean) => void;
  dismissToast: () => void;

  clonarUltimaRutina: (alumnoId: string) => Promise<PlanEntrenamiento | null>;
  asignarPlanUrgente: (
    alumnoId: string,
    nombrePlan?: string,
  ) => Promise<PlanEntrenamiento>;
  asignarPlanDesdePlantilla: (
    alumnoId: string,
    plantillaId?: string,
  ) => Promise<PlanEntrenamiento | null>;

  // Contrataciones y Pagos (ADR-001)
  getContratacionAlumno: (alumno: Perfil) => Contratacion;
  getContratacionesAlumno: (alumnoId: string) => Contratacion[];
  vincularPlanMembresiaAlumno: (input: {
    alumnoId: string;
    planId?: string | null;
    actividad?: ActividadAlumno | null;
    monto?: number;
    pagado?: boolean;
    medioPago?: "TRANSFERENCIA" | "EFECTIVO";
    esAdicional?: boolean;
    concepto?: string;
    notas?: string;
    vecesPorSemana?: number | null;
    paseLibre?: boolean;
  }) => Promise<Contratacion>;
  registrarRenovacionManual: (input: {
    contratacion: Contratacion;
    monto: number;
    medioPago: MedioPago;
  }) => Promise<Contratacion>;
  extenderContratacionExcepcional: (input: {
    contratacion: Contratacion;
    nuevaFechaFin: string;
    motivo: string;
  }) => Promise<Contratacion>;

  // Nivel de Vista del Alumno (SIMPLE vs TECNICA)
  actualizarNivelVistaAlumno: (
    alumnoId: string,
    nivel: NivelVistaAlumno,
  ) => Promise<boolean>;

  // Entrenador de apoyo y permiso financiero ($) (GOZS-760)
  actualizarEntrenadorApoyo: (
    alumnoId: string,
    profesorApoyoId: string | null,
  ) => Promise<{ ok: boolean; error?: string }>;
  /** GOZS-1412: el ADMIN habilita o revoca el permiso financiero del perfil de un entrenador. */
  actualizarPermisoFinanciero: (
    perfilId: string,
    accesoFinanciero: boolean,
  ) => Promise<{ ok: boolean; error?: string }>;

  // Editar perfil y baja administrativa reversible (GOZS-1374)
  actualizarPerfilAlumno: (
    alumnoId: string,
    cambios: CambiosPerfilAlumno,
  ) => Promise<ResultadoMutacionAlumno>;
  cambiarEstadoCuentaAlumno: (
    alumnoId: string,
    estado: "ACTIVO" | "BAJA_ADMINISTRATIVA",
  ) => Promise<ResultadoMutacionAlumno>;
  // ADR-007 T06: editar serie/plan optimista con rollback determinista
  editarSerieEnRutina: (
    ejercicioEnRutinaId: string,
    cambios: Partial<
      Pick<
        EjercicioEnRutina,
        "series" | "repeticiones" | "rpe_objetivo" | "descanso_segundos" | "tempo" | "notas"
      >
    >,
  ) => Promise<ResultadoMutacionAlumno>;
  editarPlanOptimista: (
    planId: string,
    cambios: Partial<Pick<PlanEntrenamiento, "nombre" | "comentarios" | "estado">>,
  ) => Promise<ResultadoMutacionAlumno>;

  // Sustituciones Trazables de Ejercicios (ADR-002)
  registrarSustitucion: (input: {
    planId: string;
    ejercicioEnRutinaId?: string | null;
    ejercicioOriginalId: string;
    ejercicioSustitutoId: string;
    motivo?: string | null;
    responsableId?: string | null;
    originalNombre?: string;
    nuevoNombre?: string;
    alertaId?: string | null;
  }) => Promise<SustitucionEjercicio>;

  // Getters & RPCs
  getPlanesAlumno: (alumnoId: string) => PlanEntrenamiento[];
  getPlanesAlumnoCronologico: (alumnoId: string) => PlanEntrenamiento[];
  getRutinaActivaAlumno: (alumnoId: string) => PlanEntrenamiento | null;
  getHistorialCargasAlumno: (alumnoId: string) => HistoricalLoadEntry[];
  getSustitucionesPlan: (planId: string) => SustitucionEjercicio[];
  getSustitucionesAlumno: (alumnoId: string) => SustitucionEjercicio[];
  getActividadesAlumno: (alumnoId: string) => ActividadAlumno[];

  obtenerMetricasRetencion: (
    profesorId?: string | null,
    actividad?: FiltroActividad,
  ) => MetricasRetencion;
  detectarSobrecargaProgresiva: (
    alumnoId: string,
    ejercicioId: string,
  ) => SobrecargaProgresivaResultado[];
  obtenerRecordsHistoricos: (
    alumnoId: string,
    ejercicioId?: string | null,
  ) => RecordHistoricoResultado[];
  getAlertasSobrecargaProgresiva: (
    profesorId?: string | null,
  ) => AlertaSobrecargaProgresiva[];
}

/**
 * Métricas de retención a partir de las filas que recibe (sin leer el store). La pantalla de
 * Métricas las calcula con las mismas filas en el servidor y en el navegador: si leyera el store,
 * el servidor lo vería vacío y el navegador lleno, y React descartaría el HTML (error 418).
 */
export function calcularMetricasRetencion({
  alumnos,
  planes,
  alumnoActividades,
  contrataciones,
  profesorId,
  actividad = "TODAS",
}: Pick<CoachStudioState, "alumnos" | "planes" | "alumnoActividades" | "contrataciones"> & {
  profesorId?: string | null;
  actividad?: FiltroActividad;
}): MetricasRetencion {
  let alumnosFiltrados = profesorId
    ? alumnos.filter((a) => a.profesor_asignado_id === profesorId)
    : alumnos;

  if (actividad !== "TODAS") {
    alumnosFiltrados = alumnosFiltrados.filter((a) =>
      alumnoTieneActividad({
        alumnoId: a.id,
        actividad,
        alumnoActividades,
        contrataciones,
        planes,
        alumno: a,
      }),
    );
  }

  // cantActivas: es alumno (rol ALUMNO o «También entrena», GOZS-1530) y estado_membresia = 'ACTIVA'
  const activas = alumnosFiltrados.filter(
    (a) =>
      esAlumno(a) &&
      a.estado_membresia === "ACTIVA",
  );

  // cantSinPlanEntrenamiento: activas sin plan con estado = 'ACTIVO'
  const sinPlan = activas.filter((a) => {
    const planActivo = planes.find(
      (p) => p.alumno_id === a.id && p.estado === "ACTIVO",
    );
    return !planActivo;
  });

  // cantClientesPerdidosMes: es alumno (GOZS-1530), estado IN ('INACTIVA', 'BAJA', 'ARCHIVED')
  // y fecha_baja >= inicio de mes actual (PostgreSQL date_trunc('month', now()))
  const now = new Date();
  const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const perdidosMes = alumnosFiltrados.filter((a) => {
    if (!esAlumno(a)) return false;
    const isBaja =
      a.estado_membresia === "INACTIVA" ||
      a.estado_membresia === "BAJA";
    if (!isBaja) return false;
    if (!a.fecha_baja) return true;
    const fechaBaja = new Date(a.fecha_baja);
    return fechaBaja >= startOfMonth;
  });

  return {
    cantActivas: activas.length,
    cantSinPlanEntrenamiento: sinPlan.length,
    cantClientesPerdidosMes: perdidosMes.length,
  };
}

/** OPT-03: estado de los bloques de la ficha de un alumno. */
export interface FichaAlumnoEstado {
  estado: "cargando" | "listo" | "error";
  /** true si el error fue 42501 (entrenador sin acceso a ese alumno). */
  sinAcceso?: boolean;
  adherencia?: { fechas: string[]; primera: string | null };
  cuestionario?: AlumnoCuestionarioInicial | null;
  cuestionarioRequerido?: boolean | null;
  /** Total real de sesiones del alumno (no solo las cargadas). */
  totalSesiones?: number;
  /** Mejores pesos y PR sobre todo el historial, calculados en el servidor. */
  marcas?: MarcasFichaAlumno;
  /** Cursor de la página siguiente del historial; null cuando no hay más. */
  siguiente: CursorHistorialFicha | null;
  cargandoMas?: boolean;
  errorMas?: boolean;
}

/** OPT-15: estado del árbol de un plan en `arbolesPlan`. */
export interface ArbolDePlanEstado {
  /** `updated_at` del plan en la lista cuando se pidió el árbol. */
  version: string | null;
  estado: "cargando" | "listo" | "error";
}

/** OPT-15: tope de árboles por plan en memoria; al pasarlo se descarta el abierto hace más tiempo. */
export const MAX_ARBOLES_PLAN = 50;

/**
 * OPT-15: true si el árbol del plan está en el store y corresponde a la versión de la lista. Sin base en
 * vivo (demo) el árbol completo ya está en memoria. Sin plan (rutina nueva) no hay nada que esperar.
 */
export function arbolDePlanListo(
  state: Pick<CoachStudioState, "isLiveDatabase" | "planes" | "arbolesPlan">,
  planId: string | null | undefined,
): boolean {
  if (!planId || !state.isLiveDatabase) return true;
  const registro = state.arbolesPlan[planId];
  if (!registro || registro.estado !== "listo") return false;
  const plan = state.planes.find((p) => p.id === planId);
  return registro.version === (plan?.updated_at ?? null);
}

type ArbolRutinas = { dias: DiaRutina[]; ejerciciosEnRutina: EjercicioEnRutina[] };

/** OPT-15: saca del árbol en memoria los planes dados y suma el árbol nuevo de los que llegan. */
function reemplazarArbolDePlanes(
  prev: ArbolRutinas,
  quitar: ReadonlySet<string>,
  arbol: ArbolRutinas,
): ArbolRutinas {
  const diasQuitados = new Set(prev.dias.filter((d) => quitar.has(d.plan_id)).map((d) => d.id));
  return {
    dias: [...prev.dias.filter((d) => !quitar.has(d.plan_id)), ...arbol.dias].sort((a, b) => a.orden - b.orden),
    ejerciciosEnRutina: [
      ...prev.ejerciciosEnRutina.filter((e) => !diasQuitados.has(e.dia_id)),
      ...arbol.ejerciciosEnRutina,
    ].sort((a, b) => a.orden - b.orden),
  };
}

/**
 * OPT-15: registra árboles listos (el último queda como el más reciente) y devuelve los planes que salen
 * por el tope de `MAX_ARBOLES_PLAN`.
 */
function registrarArboles(
  previos: Record<string, ArbolDePlanEstado>,
  listos: Record<string, string | null>,
): { arbolesPlan: Record<string, ArbolDePlanEstado>; descartados: string[] } {
  const siguiente: Record<string, ArbolDePlanEstado> = {};
  for (const [id, reg] of Object.entries(previos)) if (!(id in listos)) siguiente[id] = reg;
  for (const [id, version] of Object.entries(listos)) siguiente[id] = { version, estado: "listo" };
  const descartados: string[] = [];
  const idsListos = Object.keys(siguiente).filter((id) => siguiente[id]?.estado === "listo");
  for (const id of idsListos.slice(0, Math.max(0, idsListos.length - MAX_ARBOLES_PLAN))) {
    delete siguiente[id];
    descartados.push(id);
  }
  return { arbolesPlan: siguiente, descartados };
}

const arbolesPlanEnCurso = new Map<string, Promise<void>>();
let planesRutinasEnCurso: Promise<void> | null = null;
let alumnosDirectorioEnCurso: Promise<void> | null = null;
const fichasLazyEnCurso = new Map<string, Promise<void>>();
const fichasEnCurso = new Map<string, Promise<void>>();

export const useCoachStudioStore = create<CoachStudioState>()(
  (set, get) => ({
    alumnos: [],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    historialCargas: {},
    fichaAlumno: {},
    contrataciones: [],
    alumnoActividades: [],
    filtroActividad: "TODAS",
    sustituciones: [],

    chatAlumnoId: null,
    isHistoricalLoadsOpen: false,
    isChatOpen: false,
    isWhatsAppEnabled: false,
    isRoutineBuilderOpen: false,
    routineBuilderMode: "modal",
    isInviteModalOpen: false,
    toast: null,

    currentPage: 1,
    itemsPerPage: 15,

    isLoading: false,
    isLiveDatabase: false,
    currentUserId: null,
    currentUserRol: null,
    arbolRutinasPendiente: false,
    arbolesPlan: {},
    planesPendientes: false,
    hayMasAlumnosDirectorio: false,
    cursorDirectorioSiguiente: null,
    directorioCargaFallida: false,
    directorioConsultado: false,
    syncVersiones: null,
    contadoresDirectorio: null,
    datasetError: null,
    planesError: null,

    sincronizarStudio: async (opciones) => {
      set({ isLoading: true });
      const prev = get();
      const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
      const res = await syncStudioDesdeSupabase(supabase, {
        versiones: opciones?.forzar ? null : prev.syncVersiones,
        currentUserId: prev.currentUserId,
        currentUserRol: prev.currentUserRol,
      });

      if (!res.ok) {
        set({
          isLoading: false,
          isLiveDatabase: true,
          datasetError: res.dataset.datasetError ?? "No se pudieron cargar los alumnos.",
        });
        return;
      }

      if (res.sinCambios) {
        set({
          isLoading: false,
          isLiveDatabase: true,
          datasetError: null,
          syncVersiones: res.versiones ?? prev.syncVersiones,
        });
        return;
      }

      const bloques = res.bloques;
      const nuevosAlumnos = bloques.directorio_p1 ? (bloques.directorio_p1.filas as Perfil[]) : prev.alumnos;
      set({
        alumnos: nuevosAlumnos,
        isLiveDatabase: true,
        currentUserId: res.userId ?? prev.currentUserId,
        currentUserRol: res.userRole ?? prev.currentUserRol,
        hayMasAlumnosDirectorio: bloques.directorio_p1
          ? Boolean(bloques.directorio_p1.siguiente)
          : prev.hayMasAlumnosDirectorio,
        cursorDirectorioSiguiente: bloques.directorio_p1
          ? (bloques.directorio_p1.siguiente ?? null)
          : prev.cursorDirectorioSiguiente,
        directorioCargaFallida: bloques.directorio_p1 ? false : prev.directorioCargaFallida,
        directorioConsultado: bloques.directorio_p1 ? false : prev.directorioConsultado,
        syncVersiones: res.versiones ?? prev.syncVersiones,
        contadoresDirectorio: res.contadores ?? prev.contadoresDirectorio,
        isLoading: false,
        datasetError: null,
      });

      if (bloques.planes_membresia) {
        useCobrosStore.getState().hidratarDesdeSyncStudio({
          alumnos: nuevosAlumnos,
          planesMembresia: bloques.planes_membresia,
        });
      }

      // GOZS-1568: lo que trajo este `sync_studio` (por ejemplo, tras un alta) también va al snapshot
      // local, con sus versiones. Si no, una recarga pinta la lista anterior. Se espera la escritura:
      // quien llama (el alta) recién cierra cuando el snapshot ya tiene al alumno nuevo.
      // Solo entran las versiones de los bloques que llegaron: este pedido usó las versiones del store,
      // no las del snapshot, y una versión sin su bloque dejaría filas de otra versión guardadas.
      const userId = res.userId ?? prev.currentUserId;
      if (userId) {
        const versionesLlegadas: SyncStudioRespuesta["versiones"] = {};
        const bloqueDeVersion = {
          perfil: "perfil",
          staff: "staff",
          planes_membresia: "planes_membresia",
          directorio: "directorio_p1",
        } as const;
        for (const [claveVersion, claveBloque] of Object.entries(bloqueDeVersion)) {
          const version = res.versiones?.[claveVersion as keyof typeof bloqueDeVersion];
          if (bloques[claveBloque] !== undefined && typeof version === "string") {
            versionesLlegadas[claveVersion as keyof typeof bloqueDeVersion] = version;
          }
        }
        await actualizarSnapshotStudioLocal(userId, (actual) =>
          fusionarSyncEnSnapshot(actual, userId, {
            sin_cambios: false,
            versiones: versionesLlegadas,
            bloques: bloques as SyncStudioRespuesta["bloques"],
          }),
        );
      }
    },

    asegurarPlanesRutinas: async () => {
      const state = get();
      if (!state.planesPendientes && state.planes.length > 0) return;
      if (!state.isLiveDatabase && !state.planesPendientes) return;
      if (planesRutinasEnCurso) return planesRutinasEnCurso;

      const promesa = (async () => {
        const actual = get();
        const res = await fetchPlanesYCompartidosLazy({
          userId: actual.currentUserId,
          userRol: actual.currentUserRol,
          alumnoIds: actual.alumnos.map((a) => a.id),
        });
        if (res.planesError) {
          set({ planesError: res.planesError, planesPendientes: false, arbolRutinasPendiente: false });
          return;
        }
        set({
          planes: res.planes,
          planesPendientes: false,
          planesError: null,
        });
        const restoStore = (globalThis as {
          __restoDatasetStudioStore?: {
            setState: (fn: (s: { resto: Record<string, unknown> | null }) => { resto: Record<string, unknown> | null }) => void;
          };
        }).__restoDatasetStudioStore;
        if (restoStore) {
          restoStore.setState((s) =>
            s.resto ? { resto: { ...s.resto, planesCompartidos: res.planesCompartidos } } : s,
          );
        }
      })().finally(() => {
        planesRutinasEnCurso = null;
      });
      planesRutinasEnCurso = promesa;
      return promesa;
    },

    asegurarAlumnosDirectorio: async (opciones) => {
      const state = get();
      if (!state.isLiveDatabase) return;
      if (!opciones?.forzar && state.directorioCargaFallida) return;
      if (state.alumnos.length > 0 && !state.hayMasAlumnosDirectorio) return;
      if (!opciones?.forzar && state.alumnos.length === 0 && !state.hayMasAlumnosDirectorio && state.directorioConsultado) {
        return;
      }
      if (alumnosDirectorioEnCurso) return alumnosDirectorioEnCurso;

      const promesa = (async () => {
        const actual = get();
        const cursorInicial = actual.alumnos.length > 0 ? actual.cursorDirectorioSiguiente : null;
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        const res = await fetchAlumnosDirectorioLazy(supabase, { cursorInicial });
        if (res.alumnos.length === 0) {
          set({
            hayMasAlumnosDirectorio: res.completo ? false : actual.hayMasAlumnosDirectorio,
            cursorDirectorioSiguiente: res.completo ? null : (res.siguienteCursor ?? actual.cursorDirectorioSiguiente),
            directorioCargaFallida: !res.completo,
            directorioConsultado: true,
          });
          return;
        }
        set((prev) => {
          const porId = new Map<string, Perfil>();
          for (const a of prev.alumnos) porId.set(a.id, a);
          for (const a of res.alumnos) porId.set(a.id, a);
          const combinados = [...porId.values()].sort((a, b) =>
            (a.nombre_completo ?? "").localeCompare(b.nombre_completo ?? ""),
          );
          return {
            alumnos: combinados,
            hayMasAlumnosDirectorio: !res.completo,
            cursorDirectorioSiguiente: res.completo ? null : res.siguienteCursor,
            directorioCargaFallida: !res.completo,
            directorioConsultado: true,
          };
        });
      })().finally(() => {
        alumnosDirectorioEnCurso = null;
      });
      alumnosDirectorioEnCurso = promesa;
      return promesa;
    },

    cargarFichaAlumnoLazy: async (alumnoId) => {
      if (!get().isLiveDatabase || !esUuid(alumnoId)) return;
      const existente = fichasLazyEnCurso.get(alumnoId);
      if (existente) return existente;

      const promesa = (async () => {
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        const res = await fetchFichaAlumnoComercialLazy(alumnoId, supabase);
        if (!res) return;

        set((prev) => {
          const otrasContrataciones = prev.contrataciones.filter((c) => c.alumno_id !== alumnoId);
          const otrasActividades = prev.alumnoActividades.filter((a) => a.alumno_id !== alumnoId);
          const estadosActualizados =
            res.estadosAlumno !== undefined
              ? [
                  ...(prev.estadosAlumno ?? []).filter((e) => e.alumno_id !== alumnoId),
                  ...res.estadosAlumno,
                ]
              : prev.estadosAlumno;
          return {
            contrataciones: [...otrasContrataciones, ...res.contrataciones],
            alumnoActividades: [...otrasActividades, ...res.alumnoActividades],
            estadosAlumno: estadosActualizados,
          };
        });

        const alumno = get().alumnos.find((a) => a.id === alumnoId);
        useCobrosStore.getState().fusionarCobrosAlumno({
          alumnoId,
          cobros: res.cobros,
          contrataciones: res.contrataciones,
          perfiles: alumno ? [alumno] : [],
        });
      })().finally(() => {
        fichasLazyEnCurso.delete(alumnoId);
      });
      fichasLazyEnCurso.set(alumnoId, promesa);
      return promesa;
    },

    loadHistorialCargasAlumno: async (alumnoId) => {
      if (!get().isLiveDatabase || !esUuid(alumnoId)) return;
      const historial = await fetchHistorialCargasAlumno(alumnoId);
      if (!historial) return;
      set((state) => ({ historialCargas: { ...state.historialCargas, [alumnoId]: historial } }));
    },

    cargarFichaAlumno: async (alumnoId) => {
      if (!get().isLiveDatabase || !esUuid(alumnoId)) return;
      const existente = fichasEnCurso.get(alumnoId);
      if (existente) return existente;

      const promesa = (async () => {
        set((prev) => ({
          fichaAlumno: {
            ...prev.fichaAlumno,
            [alumnoId]: { ...(prev.fichaAlumno[alumnoId] ?? { siguiente: null }), estado: "cargando" },
          },
        }));
        // OPT-03: el servicio de la ficha baja al abrir una ficha, no en el JS inicial de /studio. El import()
        // va dentro del try: sin red (o con el chunk de otro deploy) la ficha termina en error con «Reintentar».
        let ficha: typeof import("@/services/ficha-alumno-service") | null = null;
        try {
          ficha = await import("@/services/ficha-alumno-service");
          const res = await ficha.fetchFichaAlumno(alumnoId);
          const modulo = ficha;
          set((prev) => ({
            ...modulo.cambiosFichaCargada(prev, alumnoId, res),
            fichaAlumno: {
              ...prev.fichaAlumno,
              [alumnoId]: {
                estado: "listo",
                adherencia: res.adherencia,
                cuestionario: res.cuestionario ?? null,
                cuestionarioRequerido: res.cuestionarioRequerido ?? null,
                totalSesiones: res.totalSesiones,
                marcas: res.marcas,
                siguiente: res.siguiente,
              },
            },
          }));
        } catch (e) {
          set((prev) => ({
            fichaAlumno: {
              ...prev.fichaAlumno,
              [alumnoId]: {
                ...(prev.fichaAlumno[alumnoId] ?? { siguiente: null }),
                estado: "error",
                // Si el módulo no llegó a cargar, el error no es de acceso.
                sinAcceso: ficha ? ficha.esSinAccesoFicha(e) : false,
              },
            },
          }));
        }
      })().finally(() => {
        fichasEnCurso.delete(alumnoId);
      });
      fichasEnCurso.set(alumnoId, promesa);
      return promesa;
    },

    cargarMasHistorial: async (alumnoId) => {
      const actualFicha = get().fichaAlumno[alumnoId];
      if (!actualFicha?.siguiente || actualFicha.cargandoMas || actualFicha.estado !== "listo") return;
      const cursor = actualFicha.siguiente;
      const marcar = (cambios: Partial<FichaAlumnoEstado>) =>
        set((prev) => {
          const actual = prev.fichaAlumno[alumnoId];
          return actual ? { fichaAlumno: { ...prev.fichaAlumno, [alumnoId]: { ...actual, ...cambios } } } : {};
        });
      marcar({ cargandoMas: true, errorMas: false });
      try {
        const ficha = await import("@/services/ficha-alumno-service");
        const res = await ficha.fetchFichaAlumno(alumnoId, { cursor, soloHistorial: true });
        set((prev) => {
          const actual = prev.fichaAlumno[alumnoId];
          // Si la ficha se recargó mientras tanto, esta página ya no corresponde.
          if (!actual || actual.siguiente !== cursor) return {};
          return {
            historialCargas: {
              ...prev.historialCargas,
              [alumnoId]: ficha.sumarPaginaHistorial(prev.historialCargas[alumnoId] ?? [], res.historial),
            },
            fichaAlumno: { ...prev.fichaAlumno, [alumnoId]: { ...actual, siguiente: res.siguiente, cargandoMas: false } },
          };
        });
      } catch {
        marcar({ cargandoMas: false, errorMas: true });
      }
    },

    asegurarArbolDePlan: async (planId) => {
      if (!get().isLiveDatabase || typeof planId !== "string" || planId.length === 0) return;
      // La versión sale de la lista: si las rutinas quedaron pendientes tras un sync, se piden primero.
      if (get().planesPendientes) await get().asegurarPlanesRutinas();
      if (arbolDePlanListo(get(), planId)) return;
      const existente = arbolesPlanEnCurso.get(planId);
      if (existente) return existente;

      const usuario = get().currentUserId;
      const version = get().planes.find((p) => p.id === planId)?.updated_at ?? null;
      const marcar = (estado: ArbolDePlanEstado["estado"]) =>
        set((prev) => ({ arbolesPlan: { ...prev.arbolesPlan, [planId]: { version, estado } } }));
      const promesa = (async () => {
        marcar("cargando");
        const arbol = await fetchArbolRutinas([planId]);
        // R-01: si cambió la cuenta mientras tanto, el store ya se reinició y este árbol no es de ella.
        if (get().currentUserId !== usuario) return;
        if (!arbol) {
          marcar("error");
          return;
        }
        set((prev) => {
          const { arbolesPlan, descartados } = registrarArboles(prev.arbolesPlan, { [planId]: version });
          return {
            ...reemplazarArbolDePlanes(prev, new Set([planId, ...descartados]), arbol),
            arbolesPlan,
          };
        });
      })().finally(() => {
        arbolesPlanEnCurso.delete(planId);
      });
      arbolesPlanEnCurso.set(planId, promesa);
      return promesa;
    },

    recargarRutinasAfectadas: async (planIdsAfectados = []) => {
      const state = get();
      const res = await fetchPlanesYArbolAfectado({
        userId: state.currentUserId,
        userRol: state.currentUserRol,
        alumnoIds: state.alumnos.map((a) => a.id),
        planIdsAfectados,
      });
      if (!res || res.planesError) {
        if (res?.planesError) set({ planesError: res.planesError });
        return null;
      }

      set((prev) => {
        const planesIdsVigentes = new Set(res.planes.map((p) => p.id));
        const afectadosSet = new Set(res.planIdsAfectados);
        let nextDias = prev.dias.filter(
          (d) => planesIdsVigentes.has(d.plan_id) && (!res.arbolAfectado || !afectadosSet.has(d.plan_id)),
        );
        if (res.arbolAfectado) {
          nextDias = [...nextDias, ...res.arbolAfectado.dias].sort((a, b) => a.orden - b.orden);
        }
        const diasVigentesIds = new Set(nextDias.map((d) => d.id));
        const diasAfectadosIds = new Set(
          res.arbolAfectado ? res.arbolAfectado.dias.map((d) => d.id) : [],
        );
        let nextEer = prev.ejerciciosEnRutina.filter(
          (e) =>
            diasVigentesIds.has(e.dia_id) &&
            (!res.arbolAfectado || !diasAfectadosIds.has(e.dia_id)),
        );
        if (res.arbolAfectado) {
          nextEer = [...nextEer, ...res.arbolAfectado.ejerciciosEnRutina].sort(
            (a, b) => a.orden - b.orden,
          );
        }
        // OPT-15: el árbol releído de los planes afectados queda como versión cargada.
        const versiones: Record<string, string | null> = {};
        if (res.arbolAfectado) {
          for (const id of res.planIdsAfectados) {
            const plan = res.planes.find((p) => p.id === id);
            if (plan) versiones[id] = plan.updated_at ?? null;
          }
        }
        const { arbolesPlan, descartados } = registrarArboles(prev.arbolesPlan, versiones);
        return {
          planes: res.planes,
          ...reemplazarArbolDePlanes(
            { dias: nextDias, ejerciciosEnRutina: nextEer },
            new Set(descartados),
            { dias: [], ejerciciosEnRutina: [] },
          ),
          arbolesPlan,
          planesError: null,
        };
      });
      return res.planes;
    },

    aplicarRutinaGuardada: async (guardada) => {
      const { plan } = guardada;
      // OPT-07: la RPC ya devolvió el plan, su árbol y los otros planes que tocó; no se relee nada.
      // ADR-007 T07: la fusión de la Biblioteca baja al guardar una rutina, no en el primer paint.
      const { fusionarRutinaGuardada } = await import("@/lib/rutinas-biblioteca");
      set((prev) => {
        const fusion = fusionarRutinaGuardada(prev, plan, guardada, guardada.otrosPlanes);
        // OPT-15: el árbol que devolvió el guardado queda en la caché por plan con su `updated_at` nuevo.
        const { arbolesPlan, descartados } = registrarArboles(prev.arbolesPlan, {
          [plan.id]: plan.updated_at ?? null,
        });
        return {
          ...fusion,
          ...reemplazarArbolDePlanes(fusion, new Set(descartados), { dias: [], ejerciciosEnRutina: [] }),
          arbolesPlan,
        };
      });
      // ADR-007 T06: sincroniza plan activo en snapshot local tras guardar la rutina.
      const userId = get().currentUserId;
      if (userId && plan.alumno_id && plan.estado === "ACTIVO") {
        void actualizarSnapshotStudioLocal(userId, (actual) => ({
          ...actual,
          directorio_p1: {
            ...actual.directorio_p1,
            filas: actual.directorio_p1.filas.map((f) => {
              const fila = f as Record<string, unknown>;
              return fila.id === plan.alumno_id
                ? { ...fila, plan_activo: { id: plan.id, nombre: plan.nombre } }
                : f;
            }),
          },
        }));
      }
    },

    setChatAlumnoId: (chatAlumnoId) => set({ chatAlumnoId }),

    setHistoricalLoadsOpen: (isHistoricalLoadsOpen) =>
      set({ isHistoricalLoadsOpen }),

    setChatOpen: (isChatOpen) => set({ isChatOpen }),

    setWhatsAppEnabled: (isWhatsAppEnabled) => set({ isWhatsAppEnabled }),

    toggleWhatsAppEnabled: () =>
      set((state) => ({ isWhatsAppEnabled: !state.isWhatsAppEnabled })),

    openChatForAlumno: (alumnoId) => {
      // ADR-007 T07: el store de chat no viaja en el JS inicial de Studio (registro liviano).
      elegirConversacionChat(alumnoId);
      set({ chatAlumnoId: alumnoId, isChatOpen: true });
    },

    setFiltroActividad: (filtroActividad) =>
      set({ filtroActividad, currentPage: 1 }),

    setAlumnoActividades: (alumnoActividades) => set({ alumnoActividades }),

    setCurrentPage: (currentPage) => set({ currentPage }),

    setRoutineBuilderOpen: (isRoutineBuilderOpen) => set({ isRoutineBuilderOpen }),

    setRoutineBuilderMode: (routineBuilderMode) => set({ routineBuilderMode }),

    setInviteModalOpen: (isInviteModalOpen) => set({ isInviteModalOpen }),

    dismissToast: () => set({ toast: null }),

    getPlanesAlumno: (alumnoId) => {
      const { planes } = get();
      return planes.filter((p) => p.alumno_id === alumnoId);
    },

    getPlanesAlumnoCronologico: (alumnoId) => {
      const { planes } = get();
      return planes
        .filter((p) => p.alumno_id === alumnoId)
        .sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
        );
    },

    getRutinaActivaAlumno: (alumnoId) => {
      const planes = get().getPlanesAlumnoCronologico(alumnoId);
      return planes.find((p) => p.estado === "ACTIVO") ?? planes[0] ?? null;
    },

    getHistorialCargasAlumno: (alumnoId) => {
      const { historialCargas, dias, planes } = get();
      const raw = historialCargas[alumnoId] ?? [];
      return raw.map((entry) => {
        if (entry.plan !== undefined) {
          return entry;
        }
        if (!entry.sesion.dia_id) {
          return { ...entry, plan: null };
        }
        const dia = dias.find((d) => d.id === entry.sesion.dia_id);
        if (!dia || !dia.plan_id) {
          return { ...entry, plan: null };
        }
        const plan = planes.find((p) => p.id === dia.plan_id);
        return {
          ...entry,
          plan: plan ? { id: plan.id, nombre: plan.nombre } : null,
        };
      });
    },

    getSustitucionesPlan: (planId: string) => {
      const { sustituciones } = get();
      return sustituciones.filter((s) => s.plan_id === planId);
    },

    getSustitucionesAlumno: (alumnoId: string) => {
      const state = get();
      const planIds = state.planes.filter((p) => p.alumno_id === alumnoId).map((p) => p.id);
      return state.sustituciones.filter((s) => planIds.includes(s.plan_id));
    },

    getActividadesAlumno: (alumnoId: string) => {
      const { alumnoActividades, contrataciones, planes, alumnos } = get();
      return obtenerActividadesAlumno({
        alumnoId,
        alumnoActividades,
        contrataciones,
        planes,
        alumno: alumnos.find((a) => a.id === alumnoId),
      });
    },

    registrarSustitucion: async (input) => {
      const nowIso = new Date().toISOString();
      const nuevaSustitucion: SustitucionEjercicio = {
        id: `sust-${Date.now()}`,
        plan_id: input.planId,
        ejercicio_en_rutina_id: input.ejercicioEnRutinaId || null,
        ejercicio_original_id: input.ejercicioOriginalId,
        ejercicio_sustituto_id: input.ejercicioSustitutoId,
        reporte_dolor_id: null,
        motivo: input.motivo || "Sustitución biomecánica por molestia",
        responsable_id: input.responsableId || "",
        created_at: nowIso,
      };

      set((state) => {
        // Actualizar ejerciciosEnRutina para toda la rutina vigente
        const updatedEjerciciosEnRutina = state.ejerciciosEnRutina.map((item) => {
          if (
            (input.ejercicioEnRutinaId && item.id === input.ejercicioEnRutinaId) ||
            (!input.ejercicioEnRutinaId && item.ejercicio_id === input.ejercicioOriginalId)
          ) {
            const nota = `Sustituido por ${input.nuevoNombre || "ejercicio alternativo"}${
              input.motivo ? ` (Motivo: ${input.motivo})` : ""
            }`;
            return {
              ...item,
              ejercicio_id: input.ejercicioSustitutoId,
              notas: item.notas ? `${item.notas}\n${nota}` : nota,
              updated_at: nowIso,
            };
          }
          return item;
        });

        return {
          sustituciones: [nuevaSustitucion, ...state.sustituciones],
          ejerciciosEnRutina: updatedEjerciciosEnRutina,
          toast: {
            id: `swap-${Date.now()}`,
            type: "success",
            title: "Sustitución confirmada (ADR-002)",
            message: `Reemplazado "${input.originalNombre || "Ejercicio"}" por "${
              input.nuevoNombre || "Alternativa"
            }" para toda la rutina vigente. Sesiones finalizadas inmutables.`,
          },
        };
      });

      // Intentar persistir en Supabase RPC
      try {
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (input.ejercicioEnRutinaId) {
          await supabase.rpc("quick_swap_ejercicio", {
            p_ejercicio_en_rutina_id: input.ejercicioEnRutinaId,
            p_nuevo_ejercicio_id: input.ejercicioSustitutoId,
            p_alerta_id: input.alertaId || null,
            p_motivo: input.motivo || null,
          });
        }
      } catch {
        // Resiliencia offline/mock
      }

      return nuevaSustitucion;
    },

    clonarUltimaRutina: async (alumnoId: string) => {
      const planBase = get().getPlanesAlumnoCronologico(alumnoId)[0];
      if (!planBase) {
        throw new Error("El alumno no tiene una rutina para clonar.");
      }
      // Persiste en Supabase (clona y archiva la ACTIVA); si la RPC falla, lanza y no se toca el estado.
      return get().asignarPlanDesdePlantilla(alumnoId, planBase.id);
    },

    getContratacionAlumno: (alumno: Perfil) => {
      const stored = get().contrataciones.find(
        (c) => c.alumno_id === alumno.id && c.estado !== "VENCIDA",
      );
      if (stored) return stored;
      return derivarContratacionDesdePerfil(alumno);
    },

    getContratacionesAlumno: (alumnoId: string) => {
      const stored = get().contrataciones.filter(
        (c) => c.alumno_id === alumnoId && c.estado !== "VENCIDA",
      );
      if (stored.length > 0) return stored;
      if (get().isLiveDatabase) {
        return [];
      }
      const alumno = get().alumnos.find((a) => a.id === alumnoId);
      if (alumno) {
        return [derivarContratacionDesdePerfil(alumno)];
      }
      return [];
    },

    vincularPlanMembresiaAlumno: async ({
      alumnoId,
      planId = null,
      actividad = null,
      monto,
      pagado,
      medioPago = "TRANSFERENCIA",
      esAdicional = true,
      concepto,
      notas,
      vecesPorSemana,
      paseLibre,
    }) => {
      const nowIso = new Date().toISOString();
      const alumnoEnStudio = get().alumnos.find((a) => a.id === alumnoId);
      const cobroAlumno = useCobrosStore.getState().cobros.find((c) => c.alumnoId === alumnoId);
      const alumnoNombre = alumnoEnStudio?.nombre_completo ?? cobroAlumno?.alumnoNombre ?? "Alumno";
      const alumnoEmail = alumnoEnStudio?.email ?? cobroAlumno?.alumnoEmail ?? "";
      const alumnoTelefono = alumnoEnStudio?.telefono ?? cobroAlumno?.alumnoTelefono ?? null;
      if (!alumnoEnStudio && !cobroAlumno && !esUuid(alumnoId)) {
        throw new Error(`Alumno con id ${alumnoId} no encontrado`);
      }

      const planesCobros = useCobrosStore.getState().planes;
      const plan: PlanMembresiaConVigencia | undefined = planId
        ? planesCobros.find((p) => p.id === planId)
        : undefined;

      const esRutina =
        actividad === "RUTINAS" ||
        plan?.actividad_tipo === "RUTINAS" ||
        /rutina|corpo/i.test(concepto ?? plan?.nombre ?? "");

      const actividadFinal: ActividadAlumno | null =
        actividad ??
        (plan?.actividad_tipo === "FUNCIONAL_BOXEO"
          ? null
          : ((plan?.actividad_tipo as ActividadAlumno | undefined) ?? (esRutina ? "RUTINAS" : null)));

      const precio = monto ?? plan?.precio ?? 0;
      const estaPagado = pagado ?? precio === 0;
      const servicioNombre =
        concepto?.trim() ||
        plan?.nombre ||
        (actividadFinal === "BOXEO"
          ? esAdicional
            ? "Boxeo (adicional)"
            : "Boxeo"
          : actividadFinal === "FUNCIONAL"
          ? esAdicional
            ? "Funcional (adicional)"
            : "Funcional"
          : actividadFinal === "RUTINAS"
          ? "Rutinas Online"
          : "Plan Membresía");

      const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
      // OPT-11 (c): identidad ya validada en esta carga, sin otro `GET /auth/v1/user`.
      const idAuth = await idUsuarioValidado(supabase);
      const userAuth: { id: string } | null = idAuth ? { id: idAuth } : null;

      let rpcContratacionId: string | null = null;
      let rpcCobroId: string | null = null;
      let rpcEstadoCobro: "PENDIENTE" | "PAGADO" | "VENCIDO" | null = null;
      let rpcConcepto: string | null = null;
      let rpcMonto: number | null = null;

      if (userAuth && esUuid(alumnoId)) {
        const resRpc = await asignarSuscripcionYCobro(
          {
            alumnoId,
            planId: esUuid(planId) ? planId : null,
            actividad: actividadFinal,
            monto: precio,
            pagado: estaPagado,
            medioPago,
            esAdicional,
            concepto: servicioNombre,
            nota: notas?.trim() || null,
            vecesPorSemana: vecesPorSemana ?? plan?.limite_semanal ?? null,
            paseLibre:
              paseLibre ??
              (plan?.actividad_tipo === "FUNCIONAL_BOXEO" ||
                (!plan?.limite_semanal && actividadFinal !== "RUTINAS")),
          },
          supabase,
        );
        rpcContratacionId = resRpc.contratacion_id;
        rpcCobroId = resRpc.cobro_id;
        rpcEstadoCobro = resRpc.estado_cobro;
        rpcConcepto = resRpc.concepto;
        rpcMonto = Number(resRpc.monto);
      }

      const nuevoId =
        rpcContratacionId ??
        (typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `contratacion-${Date.now()}`);

      const hoy = new Date();
      const fechaFin = new Date(hoy);
      fechaFin.setMonth(fechaFin.getMonth() + (plan?.duracion_meses ?? 1));
      const fechaFinStr =
        fechaFin.toISOString().split("T")[0] ?? new Date().toISOString().slice(0, 10);

      const nuevaContratacion: Contratacion = {
        id: nuevoId,
        alumno_id: alumnoId,
        plan_membresia_id: planId ?? null,
        actividad: actividadFinal,
        tipo_servicio: esRutina ? "ASESORIA_ONLINE" : "PRESENCIAL",
        precio_pactado: rpcMonto ?? precio,
        estado: "VIGENTE",
        dia_vencimiento: hoy.getDate(),
        dias_aviso_previo: 5,
        fecha_inicio: nowIso.slice(0, 10),
        fecha_fin: fechaFinStr,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const actividadesAAgregar: ActividadAlumno[] =
        plan?.actividad_tipo === "FUNCIONAL_BOXEO"
          ? ["FUNCIONAL", "BOXEO"]
          : actividadFinal
          ? [actividadFinal]
          : [];

      set((state) => {
        const contratacionesActualizadas = esAdicional
          ? [...state.contrataciones, nuevaContratacion]
          : [
              ...state.contrataciones.filter((c) => c.alumno_id !== alumnoId),
              nuevaContratacion,
            ];

        let actividadesActualizadas = state.alumnoActividades;
        for (const act of actividadesAAgregar) {
          const yaExiste = actividadesActualizadas.some(
            (aa) => aa.alumno_id === alumnoId && aa.actividad === act,
          );
          if (!yaExiste) {
            actividadesActualizadas = [
              ...actividadesActualizadas,
              {
                id: `aa-${alumnoId}-${act}`,
                alumno_id: alumnoId,
                actividad: act,
                veces_por_semana: vecesPorSemana ?? plan?.limite_semanal ?? null,
                pase_libre: Boolean(paseLibre ?? !plan?.limite_semanal),
                sin_dias_fijos: false,
                created_at: nowIso,
                updated_at: nowIso,
              },
            ];
          }
        }

        return {
          contrataciones: contratacionesActualizadas,
          alumnoActividades: actividadesActualizadas,
          toast: {
            id: `toast-${Date.now()}`,
            type: "success",
            title: esAdicional ? "Plan adicional vinculado" : "Plan actualizado",
            message: `'${rpcConcepto ?? servicioNombre}' asignado a ${alumnoNombre}.`,
          },
        };
      });

      // Sincronizar en useCobrosStore
      useCobrosStore.getState().vincularCobroPlan({
        cobroId: rpcCobroId ?? undefined,
        contratacionId: nuevaContratacion.id,
        alumnoId,
        alumnoNombre,
        alumnoEmail,
        alumnoTelefono,
        servicioNombre: rpcConcepto ?? servicioNombre,
        actividad: actividadFinal ?? plan?.actividad_tipo ?? null,
        monto: rpcMonto ?? precio,
        pagado: rpcEstadoCobro ? rpcEstadoCobro === "PAGADO" : estaPagado,
        medioPago,
        diaVencimiento: nuevaContratacion.dia_vencimiento,
        fechaVencimiento: nuevaContratacion.fecha_fin,
        esAdicional,
        notas: notas ?? plan?.notas ?? null,
        planId: plan?.id ?? (planId ?? undefined),
      });

      // Fuente única de "al día" (GOZS-694): la nueva contratación cambia v_estado_alumno.
      // No bloquea el retorno; si la lectura falla se conserva el estado previo.
      if (rpcContratacionId) {
        void fetchEstadosAlumno().then((estados) => {
          if (estados) set({ estadosAlumno: estados });
        });
      }

      return nuevaContratacion;
    },

    registrarRenovacionManual: async ({ contratacion, monto, medioPago }) => {
      // Clave estable por contratación + vencimiento + medio: un reintento no duplica el pago.
      const idempotencyKey = `renov-${contratacion.id}-${contratacion.fecha_fin}-${medioPago}`;

      // Si la RPC falla lanza y el estado local queda intacto.
      const { fechaFin, estado } = await renovarContratacionRpc({
        contratacionId: contratacion.id,
        monto,
        medioPago,
        idempotencyKey,
      });

      const actualizada: Contratacion = {
        ...contratacion,
        estado: estado as Contratacion["estado"],
        fecha_fin: fechaFin,
        updated_at: new Date().toISOString(),
      };

      set((state) => ({
        contrataciones: state.contrataciones.map((c) =>
          c.id === contratacion.id ? actualizada : c,
        ),
        toast: {
          id: `toast-${Date.now()}`,
          type: "success",
          title: "Renovación confirmada",
          message: `Pago por ${medioPago === "TRANSFERENCIA" ? "transferencia" : "efectivo"} registrado. Próximo vencimiento: ${fechaFin}.`,
        },
      }));

      // La cuota pagada del período vive en Cobros: se relee solo el alumno afectado (sin volcado masivo).
      const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
      const ficha = await fetchFichaAlumnoComercialLazy(contratacion.alumno_id, supabase);
      if (ficha) {
        const alumno = get().alumnos.find((a) => a.id === contratacion.alumno_id);
        useCobrosStore.getState().fusionarCobrosAlumno({
          alumnoId: contratacion.alumno_id,
          cobros: ficha.cobros,
          contrataciones: ficha.contrataciones,
          perfiles: alumno ? [alumno] : [],
        });
        if (ficha.estadosAlumno) {
          set((prev) => ({
            estadosAlumno: [
              ...(prev.estadosAlumno ?? []).filter((e) => e.alumno_id !== contratacion.alumno_id),
              ...ficha.estadosAlumno!,
            ],
          }));
        }
      }

      return actualizada;
    },

    extenderContratacionExcepcional: async ({
      contratacion,
      nuevaFechaFin,
      motivo,
    }) => {
      const motivoLimpio = motivo.trim();
      if (!motivoLimpio) {
        throw new Error(
          "La extensión excepcional requiere un motivo obligatorio.",
        );
      }

      // Si la RPC falla lanza y el estado local queda intacto.
      const persistida = await extenderContratacionExcepcionalRpc({
        contratacionId: contratacion.id,
        nuevaFechaFin,
        motivo: motivoLimpio,
      });
      const actualizada: Contratacion = { ...contratacion, ...persistida };

      set((state) => ({
        contrataciones: state.contrataciones.map((c) =>
          c.id === contratacion.id ? actualizada : c,
        ),
        toast: {
          id: `toast-${Date.now()}`,
          type: "warning",
          title: "Extensión excepcional aplicada",
          message: `Vencimiento extendido a ${nuevaFechaFin}. Motivo registrado en auditoría.`,
        },
      }));

      return actualizada;
    },

    actualizarNivelVistaAlumno: async (alumnoId: string, nivel: NivelVistaAlumno) => {
      const prevAlumnos = get().alumnos;
      const target = prevAlumnos.find((a) => a.id === alumnoId);
      if (!target) return false;

      const updatedAlumno: Perfil = {
        ...target,
        nivel_vista_alumno: nivel,
      };

      set({
        alumnos: prevAlumnos.map((a) => (a.id === alumnoId ? updatedAlumno : a)),
        toast: {
          id: `toast-${Date.now()}`,
          type: "success",
          title: "Nivel de vista actualizado",
          message: `El alumno ${target.nombre_completo.split(" ")[0]} ahora usa ${
            nivel === "SIMPLE" ? "Vista Simple (Minimalista)" : "Vista Técnica Avanzada"
          }.`,
        },
      });

      const nivelEventId = `update-view-mode-${Date.now()}`;
      useOfflineQueueStore.getState().enqueueEvent({
        id: nivelEventId,
        action: "UPDATE_ALUMNO_NIVEL_VISTA",
        payload: { alumnoId, nivel },
      });

      try {
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (supabase) {
          const { error } = await supabase
            .from("perfiles")
            .update({ nivel_vista_alumno: nivel })
            .eq("id", alumnoId);
          // Confirmado por el servidor: no se reenvía en el próximo flushQueue().
          if (!error) useOfflineQueueStore.getState().removeEvent(nivelEventId);
          if (error) {
            console.warn("Aviso actualizando nivel_vista_alumno en Supabase:", error.message);
            if (!error.message?.includes("schema cache")) {
            set({
              alumnos: restaurarItem(get().alumnos, target, alumnoId),
              toast: {
                id: `toast-${Date.now()}`,
                type: "warning",
                title: "Error al actualizar nivel de vista",
                message: "No se pudo guardar, intentá de nuevo",
              },
            });
            return false;
            }
          }
        }
      } catch (err: any) {
        console.warn("Excepción actualizando nivel_vista_alumno en Supabase:", err?.message || err);
        set({
          alumnos: restaurarItem(get().alumnos, target, alumnoId),
          toast: {
            id: `toast-${Date.now()}`,
            type: "warning",
            title: "Error al actualizar nivel de vista",
            message: "No se pudo guardar, intentá de nuevo",
          },
        });
        return false;
      }

      return true;
    },

    actualizarEntrenadorApoyo: async (alumnoId: string, profesorApoyoId: string | null) => {
      const prevAlumnos = get().alumnos;
      const target = prevAlumnos.find((a) => a.id === alumnoId);

      // Al asignar o dar de baja un apoyo, el permiso financiero siempre queda en false por defecto.
      const patch = {
        profesor_apoyo_id: profesorApoyoId,
        apoyo_acceso_financiero: false,
      };

      if (target) {
        set({
          alumnos: prevAlumnos.map((a) =>
            a.id === alumnoId ? { ...a, ...patch } : a,
          ),
        });
      }

      const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
      if (esUuid(alumnoId) && typeof supabase?.from === "function") {
        try {
          const { error } = await supabase
            .from("perfiles")
            .update(patch)
            .eq("id", alumnoId);

          if (error) {
            if (target) set({ alumnos: restaurarItem(get().alumnos, target, alumnoId) });
            const msg = error.message || "No se pudo actualizar el entrenador de apoyo.";
            set({
              toast: {
                id: `toast-${Date.now()}`,
                type: "warning",
                title: "Error al actualizar entrenador de apoyo",
                message: msg,
              },
            });
            return { ok: false, error: msg };
          }
        } catch (err: unknown) {
          if (target) set({ alumnos: restaurarItem(get().alumnos, target, alumnoId) });
          const msg =
            err instanceof Error ? err.message : "No se pudo actualizar el entrenador de apoyo.";
          set({
            toast: {
              id: `toast-${Date.now()}`,
              type: "warning",
              title: "Error al actualizar entrenador de apoyo",
              message: msg,
            },
          });
          return { ok: false, error: msg };
        }
      }

      set({
        toast: {
          id: `toast-${Date.now()}`,
          type: "success",
          title: profesorApoyoId ? "Entrenador de apoyo asignado" : "Entrenador de apoyo dado de baja",
          message: profesorApoyoId
            ? "Quedó habilitado para entrenamiento sin acceso financiero ($)."
            : "Se quitó el acceso del entrenador de apoyo sobre este alumno.",
        },
      });
      return { ok: true };
    },

    actualizarPermisoFinanciero: async (alumnoId: string, accesoFinanciero: boolean) => {
      const prevAlumnos = get().alumnos;
      const target = prevAlumnos.find((a) => a.id === alumnoId);

      if (target) {
        set({
          alumnos: prevAlumnos.map((a) =>
            a.id === alumnoId
              ? { ...a, acceso_financiero: accesoFinanciero }
              : a,
          ),
        });
      }

      const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
      if (esUuid(alumnoId) && typeof supabase?.from === "function") {
        try {
          const { error } = await supabase
            .from("perfiles")
            .update({ acceso_financiero: accesoFinanciero })
            .eq("id", alumnoId);

          if (error) {
            if (target) set({ alumnos: restaurarItem(get().alumnos, target, alumnoId) });
            const msg = error.message || "No se pudo actualizar el permiso para ver montos ($).";
            set({
              toast: {
                id: `toast-${Date.now()}`,
                type: "warning",
                title: "Error al actualizar permiso para ver montos ($)",
                message: msg,
              },
            });
            return { ok: false, error: msg };
          }
        } catch (err: unknown) {
          if (target) set({ alumnos: restaurarItem(get().alumnos, target, alumnoId) });
          const msg =
            err instanceof Error ? err.message : "No se pudo actualizar el permiso para ver montos ($).";
          set({
            toast: {
              id: `toast-${Date.now()}`,
              type: "warning",
              title: "Error al actualizar permiso para ver montos ($)",
              message: msg,
            },
          });
          return { ok: false, error: msg };
        }
      }

      set({
        toast: {
          id: `toast-${Date.now()}`,
          type: "success",
          title: accesoFinanciero
            ? "Permiso para ver montos ($) habilitado"
            : "Permiso para ver montos ($) revocado",
          message: accesoFinanciero
            ? "Ahora ve cobros, cuotas, pagos y totales del negocio."
            : "Los montos vuelven a mostrarse como ***.",
        },
      });
      return { ok: true };
    },

    actualizarPerfilAlumno: async (alumnoId, cambios) => {
      if (sinConexion()) return { ok: false, error: "offline" };
      // El cliente se resuelve antes de fotografiar el estado: entre la foto y el cambio optimista no
      // puede haber un tick (otra edición concurrente quedaría pisada al revertir).
      const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
      const prevAlumnos = get().alumnos;
      const prevActividades = get().alumnoActividades;
      const prevContrataciones = get().contrataciones;
      const remoto = esUuid(alumnoId) && typeof supabase?.from === "function";
      const ahora = new Date().toISOString();

      // ADR-007 T06: actualización optimista inmediata; ante error revierte exactamente al estado previo.
      const alumnosOptimistas = cambios.perfil
        ? prevAlumnos.map((a) => (a.id === alumnoId ? { ...a, ...cambios.perfil } : a))
        : prevAlumnos;
      const actividadesOptimistas = cambios.actividades
        ? [
            ...prevActividades.filter((a) => a.alumno_id !== alumnoId),
            ...cambios.actividades.map((a) => {
              const previa = prevActividades.find(
                (x) => x.alumno_id === alumnoId && x.actividad === a.actividad,
              );
              return {
                id: previa?.id ?? `act-${alumnoId}-${a.actividad}`,
                created_at: previa?.created_at ?? ahora,
                updated_at: ahora,
                alumno_id: alumnoId,
                ...a,
              };
            }),
          ]
        : prevActividades;
      const contratacionesOptimistas = cambios.arancel
        ? prevContrataciones.map((c) =>
            c.id === cambios.arancel!.contratacionId
              ? { ...c, precio_pactado: cambios.arancel!.precio }
              : c,
          )
        : prevContrataciones;

      set({
        alumnos: alumnosOptimistas,
        alumnoActividades: actividadesOptimistas,
        contrataciones: contratacionesOptimistas,
      });

      const revertirConAviso = (res: ResultadoMutacionAlumno) => {
        const vigente = get();
        set({
          alumnos: restaurarItem(
            vigente.alumnos,
            prevAlumnos.find((a) => a.id === alumnoId),
            alumnoId,
          ),
          alumnoActividades: cambios.actividades
            ? [
                ...vigente.alumnoActividades.filter((a) => a.alumno_id !== alumnoId),
                ...prevActividades.filter((a) => a.alumno_id === alumnoId),
              ]
            : vigente.alumnoActividades,
          contrataciones: cambios.arancel
            ? restaurarItem(
                vigente.contrataciones,
                prevContrataciones.find((c) => c.id === cambios.arancel!.contratacionId),
                cambios.arancel.contratacionId,
              )
            : vigente.contrataciones,
          toast: {
            id: `toast-${Date.now()}`,
            type: "warning",
            title: "No se pudieron guardar los cambios",
            message:
              !res.ok && res.error === "permiso"
                ? "No tenés permiso para editar a este alumno. Se revirtieron los cambios."
                : "Error de red al actualizar el alumno. Se revirtieron los cambios.",
          },
        });
        return res;
      };

      if (remoto) {
        // GOZS-1656 (OPT-08): perfil, actividades y arancel en una sola transacción. Si una parte no
        // se puede (p. ej. arancel sin permiso financiero), no queda escrita ninguna.
        const pCambios: Record<string, unknown> = {};
        if (cambios.perfil && Object.keys(cambios.perfil).length > 0) pCambios.perfil = cambios.perfil;
        if (cambios.actividades) pCambios.actividades = cambios.actividades;
        if (cambios.arancel) {
          pCambios.arancel = { contratacion_id: cambios.arancel.contratacionId, precio: cambios.arancel.precio };
        }
        try {
          const { data, error } = await supabase.rpc("actualizar_perfil_alumno", {
            p_alumno_id: alumnoId,
            p_cambios: pCambios as Json,
          });
          if (error) return revertirConAviso(errorDeMutacion(error));
          // Lo que devolvió la base (ids y updated_at reales) reemplaza a lo optimista.
          const r = (data ?? {}) as {
            perfil?: Partial<Perfil> & { id: string };
            actividades?: AlumnoActividad[];
            contratacion?: Pick<Contratacion, "id" | "precio_pactado" | "updated_at">;
          };
          set((prev) => ({
            alumnos: r.perfil
              ? prev.alumnos.map((a) => (a.id === alumnoId ? { ...a, ...r.perfil } : a))
              : prev.alumnos,
            alumnoActividades: r.actividades
              ? [...prev.alumnoActividades.filter((a) => a.alumno_id !== alumnoId), ...r.actividades]
              : prev.alumnoActividades,
            contrataciones: r.contratacion
              ? prev.contrataciones.map((c) =>
                  c.id === r.contratacion!.id
                    ? {
                        ...c,
                        precio_pactado: r.contratacion!.precio_pactado,
                        updated_at: r.contratacion!.updated_at,
                      }
                    : c,
                )
              : prev.contrataciones,
          }));
        } catch (err: unknown) {
          return revertirConAviso(errorDeMutacion(err));
        }
      }

      set({
        toast: {
          id: `toast-${Date.now()}`,
          type: "success",
          title: "Perfil actualizado",
          message: "Los cambios ya se ven en la ficha.",
        },
      });

      const userId = get().currentUserId;
      if (userId) {
        const actividadesLista = cambios.actividades?.map((a) => a.actividad);
        void actualizarSnapshotStudioLocal(userId, (actual) => ({
          ...actual,
          directorio_p1: {
            ...actual.directorio_p1,
            filas: actual.directorio_p1.filas.map((f) => {
              const fila = f as Record<string, unknown>;
              if (fila.id !== alumnoId) return f;
              return {
                ...fila,
                ...(cambios.perfil ?? {}),
                ...(actividadesLista ? { actividades: actividadesLista } : {}),
              };
            }),
          },
        }));
      }
      return { ok: true };
    },

    cambiarEstadoCuentaAlumno: async (alumnoId, estadoCuenta) => {
      if (sinConexion()) return { ok: false, error: "offline" };
      const prevAlumnos = get().alumnos;
      const target = prevAlumnos.find((a) => a.id === alumnoId);
      const darDeBaja = estadoCuenta === "BAJA_ADMINISTRATIVA";
      // Solo se manda la cuenta: fecha_baja y membresía las decide el trigger de la base
      // (20261213110000) y se toman de la fila que devuelve el `.select`.
      const patch = { estado_cuenta: estadoCuenta };

      // Optimista con la misma regla del trigger (el alumno cambia de pestaña al instante);
      // se reemplaza por la fila real o se revierte si falla.
      if (target) {
        const m = target.estado_membresia;
        const optimista: Pick<Perfil, "estado_cuenta" | "estado_membresia" | "fecha_baja"> = darDeBaja
          ? {
              estado_cuenta: estadoCuenta,
              estado_membresia: m === "BAJA" || m === "INACTIVA" ? m : "BAJA",
              fecha_baja: new Date().toISOString(),
            }
          : { estado_cuenta: estadoCuenta, estado_membresia: m === "BAJA" ? "ACTIVA" : m, fecha_baja: null };
        set({
          alumnos: prevAlumnos.map((a) => (a.id === alumnoId ? { ...a, ...optimista } : a)),
        });
      }

      const revertirEstado = (res: ResultadoMutacionAlumno) => {
        set({
          ...(target ? { alumnos: restaurarItem(get().alumnos, target, alumnoId) } : {}),
          toast: {
            id: `toast-${Date.now()}`,
            type: "warning",
            title: "No se pudo actualizar el estado",
            message:
              !res.ok && res.error === "permiso"
                ? "No tenés permiso para cambiar el estado de este alumno."
                : "Error de red al cambiar el estado del alumno. Se revirtió el cambio.",
          },
        });
        return res;
      };

      let filaFinal: Partial<Pick<Perfil, "estado_cuenta" | "estado_membresia" | "fecha_baja">> | null = null;
      const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
      if (esUuid(alumnoId) && typeof supabase?.from === "function") {
        try {
          const { data, error } = await supabase
            .from("perfiles")
            .update(patch)
            .eq("id", alumnoId)
            .select("estado_cuenta, estado_membresia, fecha_baja");
          const fila = data?.[0];
          if (error || !fila) {
            return revertirEstado(error ? errorDeMutacion(error) : { ok: false, error: "permiso" });
          }
          filaFinal = fila;
          set({
            alumnos: get().alumnos.map((a) => (a.id === alumnoId ? { ...a, ...fila } : a)),
          });
        } catch (err: unknown) {
          return revertirEstado(errorDeMutacion(err));
        }
      }

      const nombre = target?.nombre_completo ?? "El alumno";
      set({
        toast: {
          id: `toast-${Date.now()}`,
          type: "success",
          title: darDeBaja ? "Alumno dado de baja" : "Alumno reactivado",
          message: darDeBaja
            ? `${nombre} pasó a «De baja». Su historial se conserva.`
            : `${nombre} volvió a tu lista de alumnos activos.`,
        },
      });

      const userId = get().currentUserId;
      if (userId) {
        void actualizarSnapshotStudioLocal(userId, (actual) => {
          const contadores = { ...actual.contadores };
          const estabaEnActivos = actual.directorio_p1.filas.some(
            (f) => (f as Record<string, unknown>).id === alumnoId,
          );
          const filas = darDeBaja
            ? actual.directorio_p1.filas.filter((f) => (f as Record<string, unknown>).id !== alumnoId)
            : actual.directorio_p1.filas.map((f) =>
                (f as Record<string, unknown>).id === alumnoId
                  ? { ...(f as Record<string, unknown>), ...(filaFinal ?? patch) }
                  : f,
              );
          if (darDeBaja && estabaEnActivos) {
            if (typeof contadores.activos === "number") contadores.activos = Math.max(0, contadores.activos - 1);
            if (typeof contadores.baja === "number") contadores.baja += 1;
          } else if (!darDeBaja && !estabaEnActivos) {
            if (typeof contadores.activos === "number") contadores.activos += 1;
            if (typeof contadores.baja === "number") contadores.baja = Math.max(0, contadores.baja - 1);
          }
          return {
            ...actual,
            contadores,
            directorio_p1: { ...actual.directorio_p1, filas },
          };
        });
      }
      return { ok: true };
    },

    editarSerieEnRutina: async (ejercicioEnRutinaId, cambios) => {
      if (sinConexion()) return { ok: false, error: "offline" };
      const prevEjercicios = get().ejerciciosEnRutina;
      const existe = prevEjercicios.some((e) => e.id === ejercicioEnRutinaId);
      if (existe) {
        set({
          ejerciciosEnRutina: prevEjercicios.map((e) =>
            e.id === ejercicioEnRutinaId ? { ...e, ...cambios } : e,
          ),
        });
      }

      const revertir = (res: ResultadoMutacionAlumno) => {
        set({
          ejerciciosEnRutina: restaurarItem(
            get().ejerciciosEnRutina,
            prevEjercicios.find((e) => e.id === ejercicioEnRutinaId),
            ejercicioEnRutinaId,
          ),
          toast: {
            id: `toast-${Date.now()}`,
            type: "warning",
            title: "No se pudo actualizar la serie",
            message:
              !res.ok && res.error === "permiso"
                ? "No tenés permiso para editar esta serie. Se revirtió el cambio."
                : "Error de red al guardar la serie. Se revirtió el cambio.",
          },
        });
        return res;
      };

      const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
      if (esUuid(ejercicioEnRutinaId) && typeof supabase?.from === "function") {
        try {
          const { data, error } = await supabase
            .from("ejercicios_en_rutina")
            .update(cambios)
            .eq("id", ejercicioEnRutinaId)
            .select("*");
          const fila = Array.isArray(data) ? data[0] : null;
          if (error || !fila) {
            return revertir(error ? errorDeMutacion(error) : { ok: false, error: "permiso" });
          }
          set({
            ejerciciosEnRutina: get().ejerciciosEnRutina.map((e) =>
              e.id === ejercicioEnRutinaId ? { ...e, ...(fila as EjercicioEnRutina) } : e,
            ),
          });
        } catch (err: unknown) {
          return revertir(errorDeMutacion(err));
        }
      }

      set({
        toast: {
          id: `toast-${Date.now()}`,
          type: "success",
          title: "Serie actualizada",
          message: "Los cambios quedaron guardados en la rutina.",
        },
      });
      const userId = get().currentUserId;
      if (userId) {
        void actualizarSnapshotStudioLocal(userId, (actual) => actual);
      }
      return { ok: true };
    },

    editarPlanOptimista: async (planId, cambios) => {
      if (sinConexion()) return { ok: false, error: "offline" };
      const prevPlanes = get().planes;
      const target = prevPlanes.find((p) => p.id === planId);
      if (target) {
        set({
          planes: prevPlanes.map((p) => (p.id === planId ? { ...p, ...cambios } : p)),
        });
      }

      const revertir = (res: ResultadoMutacionAlumno) => {
        set({
          planes: restaurarItem(get().planes, target, planId),
          toast: {
            id: `toast-${Date.now()}`,
            type: "warning",
            title: "No se pudo actualizar el plan",
            message:
              !res.ok && res.error === "permiso"
                ? "No tenés permiso para editar este plan. Se revirtió el cambio."
                : "Error de red al guardar el plan. Se revirtió el cambio.",
          },
        });
        return res;
      };

      let filaFinal: PlanEntrenamiento | null = null;
      const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
      if (esUuid(planId) && typeof supabase?.from === "function") {
        try {
          const { data, error } = await supabase
            .from("planes_entrenamiento")
            .update(cambios)
            .eq("id", planId)
            .select("*");
          const fila = Array.isArray(data) ? (data[0] as PlanEntrenamiento | undefined) : undefined;
          if (error || !fila) {
            return revertir(error ? errorDeMutacion(error) : { ok: false, error: "permiso" });
          }
          filaFinal = fila;
          set({
            planes: get().planes.map((p) => (p.id === planId ? { ...p, ...fila } : p)),
          });
        } catch (err: unknown) {
          return revertir(errorDeMutacion(err));
        }
      }

      const planActualizado = filaFinal ?? (target ? { ...target, ...cambios } : null);
      set({
        toast: {
          id: `toast-${Date.now()}`,
          type: "success",
          title: "Plan actualizado",
          message: "Los cambios del plan ya se reflejan en Studio.",
        },
      });
      const userId = get().currentUserId;
      if (userId && planActualizado?.alumno_id && planActualizado.estado === "ACTIVO") {
        void actualizarSnapshotStudioLocal(userId, (actual) => ({
          ...actual,
          directorio_p1: {
            ...actual.directorio_p1,
            filas: actual.directorio_p1.filas.map((f) => {
              const fila = f as Record<string, unknown>;
              return fila.id === planActualizado.alumno_id
                ? { ...fila, plan_activo: { id: planActualizado.id, nombre: planActualizado.nombre } }
                : f;
            }),
          },
        }));
      }
      return { ok: true };
    },

    asignarPlanUrgente: async (alumnoId: string, nombrePlan?: string) => {
      const nowIso = new Date().toISOString();
      const planId = `plan-urgente-${Date.now()}`;
      const alumno = get().alumnos.find((a) => a.id === alumnoId);
      const nombreFinal =
        nombrePlan ||
        `Plan de Fuerza & Sobrecarga (${alumno?.nombre_completo.split(" ")[0] ?? "Atleta"})`;

      const nuevoPlan: PlanEntrenamiento = {
        id: planId,
        profesor_id: alumno?.profesor_asignado_id ?? "",
        alumno_id: alumnoId,
        nombre: nombreFinal,
        estado: "ACTIVO",
        comentarios: "Plan asignado con urgencia desde el Dashboard de Retención.",
        fecha_inicio: nowIso,
        fecha_fin: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        tags: ["Fuerza"],
        created_at: nowIso,
        updated_at: nowIso,
      };

      const diaId = `dia-urg-${Date.now()}-1`;
      const nuevoDia: DiaRutina = {
        id: diaId,
        plan_id: planId,
        nombre: "Día 1: Fuerza Básica & Sobrecarga",
        orden: 1,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const ej1: EjercicioEnRutina = {
        id: `er-urg-${Date.now()}-1`,
        dia_id: diaId,
        ejercicio_id: "e1111111-1111-4111-8111-111111111101", // Sentadilla Trasera
        orden: 1,
        series: 3,
        repeticiones: "8",
        descanso_segundos: 120,
        rpe_objetivo: 7.5,
        notas: "Iniciando con foco en sobrecarga progresiva.",
        es_superserie: false,
        grupo_superserie: null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const ej2: EjercicioEnRutina = {
        id: `er-urg-${Date.now()}-2`,
        dia_id: diaId,
        ejercicio_id: "e2222222-2222-4222-8222-222222222202", // Press Banca
        orden: 2,
        series: 3,
        repeticiones: "8",
        descanso_segundos: 120,
        rpe_objetivo: 7.5,
        notas: "Pausa en pecho.",
        es_superserie: false,
        grupo_superserie: null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      set((state) => ({
        planes: [nuevoPlan, ...state.planes],
        dias: [...state.dias, nuevoDia],
        ejerciciosEnRutina: [...state.ejerciciosEnRutina, ej1, ej2],
        toast: {
          id: `toast-${Date.now()}`,
          type: "success",
          title: "¡Plan Asignado con Éxito!",
          message: `Se asignó "${nuevoPlan.nombre}" a ${alumno?.nombre_completo ?? "alumno"}.`,
        },
      }));

      useOfflineQueueStore.getState().enqueueEvent({
        id: `rpc-asignar-plan-${Date.now()}`,
        action: "RPC_ASIGNAR_PLAN_URGENTE",
        payload: {
          alumnoId,
          planId: nuevoPlan.id,
          nombre: nuevoPlan.nombre,
        },
      });

      return nuevoPlan;
    },

    asignarPlanDesdePlantilla: async (
      alumnoId: string,
      plantillaElegida?: string,
    ) => {
      // ADR-007 T07: el servicio y el catálogo de genéricas bajan al asignar, no en el primer paint.
      const plantillaId =
        plantillaElegida ?? (await import("@/services/plantillas-genericas")).PLANTILLA_ADAPTACION_ID;
      const { asignarRutinaAAlumno } = await import("@/services/rutinas-service");
      const nuevoPlanId = await asignarRutinaAAlumno(plantillaId, alumnoId);
      // ADR-007 T05b: solo planes_entrenamiento + árbol del clon (sin cobros, contrataciones ni catálogo).
      const recarga = await fetchPlanesYArbolAfectado({
        userId: get().currentUserId,
        userRol: get().currentUserRol,
        alumnoIds: get().alumnos.map((a) => a.id),
        planIdsAfectados: [nuevoPlanId],
      });
      const planesFrescos = recarga && !recarga.planesError ? recarga.planes : null;
      const arbolClon = recarga?.arbolAfectado;
      const nuevoPlan = planesFrescos?.find((p) => p.id === nuevoPlanId) ?? null;
      const plantilla = planesFrescos?.find((p) => p.id === plantillaId);
      if (nuevoPlan && (!nuevoPlan.tags || nuevoPlan.tags.length === 0) && plantilla?.tags && plantilla.tags.length > 0) {
        nuevoPlan.tags = [...plantilla.tags];
      }
      const alumno = get().alumnos.find((a) => a.id === alumnoId);
      const nombreAlumno = alumno?.nombre_completo ?? "alumno";

      // La RPC ya asignó: si la recarga no trae el clon (dataset de respaldo) no se pisa el estado.
      if (!nuevoPlan || !planesFrescos) {
        set({
          toast: {
            id: `toast-${Date.now()}`,
            type: "success",
            title: "¡Rutina Asignada con Éxito!",
            message: `Se asignó la rutina a ${nombreAlumno}. Recarga la página para verla.`,
          },
        });
        return null;
      }

      const vigentes = arbolDePlanesVigentes(
        get(),
        planesFrescos.filter((p) => p.id !== nuevoPlanId),
      );
      set({
        planes: planesFrescos,
        planesPendientes: false,
        dias: [...vigentes.dias, ...(arbolClon?.dias ?? [])].sort((a, b) => a.orden - b.orden),
        ejerciciosEnRutina: [...vigentes.ejerciciosEnRutina, ...(arbolClon?.ejerciciosEnRutina ?? [])].sort(
          (a, b) => a.orden - b.orden,
        ),
        toast: {
          id: `toast-${Date.now()}`,
          type: "success",
          title: "¡Rutina Asignada con Éxito!",
          message: `Se asignó "${nuevoPlan.nombre}" a ${nombreAlumno}.`,
        },
      });

      return nuevoPlan;
    },

    obtenerMetricasRetencion: (
      profesorId?: string | null,
      actividad?: FiltroActividad,
    ) => {
      const { alumnos, planes, filtroActividad, alumnoActividades, contrataciones } = get();
      return calcularMetricasRetencion({
        alumnos,
        planes,
        alumnoActividades,
        contrataciones,
        profesorId,
        actividad: actividad ?? filtroActividad ?? "TODAS",
      });
    },

    detectarSobrecargaProgresiva: (alumnoId: string, ejercicioId: string) => {
      const { historialCargas } = get();
      const alumnoHistorial = historialCargas[alumnoId] ?? [];

      const metricasPorSesion: {
        sesion_id: string;
        fecha: string;
        volumen_ejercicio_kg: number;
        peso_max_kg: number;
      }[] = [];

      for (const entry of alumnoHistorial) {
        const seriesValidas = entry.series.filter(
          (s) =>
            s.ejercicio_id === ejercicioId &&
            s.completada &&
            s.peso_kg > 0 &&
            s.reps_hechas > 0,
        );
        if (seriesValidas.length > 0) {
          const volumen = seriesValidas.reduce(
            (sum, s) => sum + s.peso_kg * s.reps_hechas,
            0,
          );
          const pesoMax = Math.max(...seriesValidas.map((s) => s.peso_kg));
          metricasPorSesion.push({
            sesion_id: entry.sesion.id,
            fecha: entry.sesion.fecha,
            volumen_ejercicio_kg: Math.round(volumen * 100) / 100,
            peso_max_kg: Math.round(pesoMax * 100) / 100,
          });
        }
      }

      // Ordenar cronológicamente ascendente para calcular LAG
      metricasPorSesion.sort(
        (a, b) => new Date(a.fecha).getTime() - new Date(b.fecha).getTime(),
      );

      const resultado: SobrecargaProgresivaResultado[] = [];

      for (let i = 0; i < metricasPorSesion.length; i++) {
        const actual = metricasPorSesion[i]!;
        if (i === 0) {
          resultado.push({
            ...actual,
            hubo_sobrecarga: false,
          });
        } else {
          const previo = metricasPorSesion[i - 1]!;
          const huboSobrecarga =
            actual.peso_max_kg > previo.peso_max_kg ||
            actual.volumen_ejercicio_kg > previo.volumen_ejercicio_kg;
          resultado.push({
            ...actual,
            hubo_sobrecarga: huboSobrecarga,
          });
        }
      }

      // Devolver ordenado DESC por fecha como la RPC de Supabase
      return resultado.sort(
        (a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime(),
      );
    },

    obtenerRecordsHistoricos: (alumnoId: string, ejercicioId?: string | null) => {
      const { historialCargas } = get();
      const alumnoHistorial = historialCargas[alumnoId] ?? [];

      const seriesPorEjercicio: Record<
        string,
        { peso_kg: number; reps_hechas: number }[]
      > = {};

      for (const entry of alumnoHistorial) {
        for (const serie of entry.series) {
          if (
            serie.completada &&
            serie.peso_kg > 0 &&
            serie.reps_hechas > 0 &&
            (!ejercicioId || serie.ejercicio_id === ejercicioId)
          ) {
            if (!seriesPorEjercicio[serie.ejercicio_id]) {
              seriesPorEjercicio[serie.ejercicio_id] = [];
            }
            seriesPorEjercicio[serie.ejercicio_id]!.push({
              peso_kg: serie.peso_kg,
              reps_hechas: serie.reps_hechas,
            });
          }
        }
      }

      const records: RecordHistoricoResultado[] = [];

      for (const [ejId, series] of Object.entries(seriesPorEjercicio)) {
        const pesoMax = Math.max(...series.map((s) => s.peso_kg));
        const epleyVals = series.map((s) => calculateEpley1RM(s.peso_kg, s.reps_hechas));
        const brzyckiVals = series.map((s) => calculateBrzycki1RM(s.peso_kg, s.reps_hechas));

        records.push({
          ejercicio_id: ejId,
          peso_max_kg: Math.round(pesoMax * 100) / 100,
          mejor_1rm_epley: Math.round(Math.max(...epleyVals) * 100) / 100,
          mejor_1rm_brzycki: Math.round(Math.max(...brzyckiVals) * 100) / 100,
        });
      }

      return records;
    },

    getAlertasSobrecargaProgresiva: (profesorId?: string | null) => {
      const { alumnos, ejercicios } = get();
      const alumnosFiltrados = profesorId
        ? alumnos.filter((a) => a.profesor_asignado_id === profesorId)
        : alumnos;

      const alertas: AlertaSobrecargaProgresiva[] = [];

      for (const alumno of alumnosFiltrados) {
        for (const ejercicio of ejercicios) {
          const sobrecargas = get().detectarSobrecargaProgresiva(alumno.id, ejercicio.id);
          const records = get().obtenerRecordsHistoricos(alumno.id, ejercicio.id);
          const recordEj = records.find((r) => r.ejercicio_id === ejercicio.id);

          // Recorrer las sobrecargas cronológicas ascendente para hallar previos
          const sobrecargasAsc = [...sobrecargas].sort(
            (a, b) => new Date(a.fecha).getTime() - new Date(b.fecha).getTime(),
          );

          for (let i = 0; i < sobrecargasAsc.length; i++) {
            const actual = sobrecargasAsc[i]!;
            if (!actual.hubo_sobrecarga) continue;

            const previo = i > 0 ? sobrecargasAsc[i - 1]! : null;
            const deltaPeso = previo ? Math.round((actual.peso_max_kg - previo.peso_max_kg) * 100) / 100 : null;
            const deltaVolumen = previo ? Math.round((actual.volumen_ejercicio_kg - previo.volumen_ejercicio_kg) * 100) / 100 : null;

            const esRecord = recordEj ? actual.peso_max_kg >= recordEj.peso_max_kg : false;

            const sesionEntry = (get().historialCargas[alumno.id] ?? []).find(
              (e) => e.sesion.id === actual.sesion_id,
            );
            const seriesEj = sesionEntry
              ? sesionEntry.series.filter((s) => s.ejercicio_id === ejercicio.id && s.completada)
              : [];
            const epleyVals = seriesEj.map((s) => calculateEpley1RM(s.peso_kg, s.reps_hechas));
            const brzyckiVals = seriesEj.map((s) => calculateBrzycki1RM(s.peso_kg, s.reps_hechas));

            const mejor1rmEpley = epleyVals.length > 0 ? Math.round(Math.max(...epleyVals) * 100) / 100 : actual.peso_max_kg;
            const mejor1rmBrzycki = brzyckiVals.length > 0 ? Math.round(Math.max(...brzyckiVals) * 100) / 100 : actual.peso_max_kg;

            let tipo: "CARGA" | "VOLUMEN" | "RECORD_1RM" | "AMBOS" = "CARGA";
            if (esRecord) {
              tipo = "RECORD_1RM";
            } else if ((deltaPeso ?? 0) > 0 && (deltaVolumen ?? 0) > 0) {
              tipo = "AMBOS";
            } else if ((deltaPeso ?? 0) > 0) {
              tipo = "CARGA";
            } else {
              tipo = "VOLUMEN";
            }

            alertas.push({
              id: `alerta-${alumno.id}-${ejercicio.id}-${actual.sesion_id}`,
              alumnoId: alumno.id,
              alumnoNombre: alumno.nombre_completo,
              ejercicioId: ejercicio.id,
              ejercicioNombre: ejercicio.nombre,
              sesionId: actual.sesion_id,
              fecha: actual.fecha,
              pesoMaxKg: actual.peso_max_kg,
              pesoPrevioKg: previo ? previo.peso_max_kg : null,
              deltaPesoKg: deltaPeso,
              volumenEjercicioKg: actual.volumen_ejercicio_kg,
              volumenPrevioKg: previo ? previo.volumen_ejercicio_kg : null,
              deltaVolumenKg: deltaVolumen,
              mejor1rmEpley,
              mejor1rmBrzycki,
              esNuevoRecord1RM: esRecord,
              tipo,
            });
          }
        }
      }

      return alertas.sort(
        (a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime(),
      );
    },
  }),
);

export const useCoachStudio = useCoachStudioStore;

registerScopedStore({
  id: "coach-studio",
  reset: () => {
    arbolesPlanEnCurso.clear();
    useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
  },
});

if (typeof globalThis !== "undefined") {
  (globalThis as any).__coachStudioStore = useCoachStudioStore;
}
