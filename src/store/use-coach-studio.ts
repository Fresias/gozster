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
import { claveDia } from "@/lib/hora-gimnasio";
import type { HistoricalLoadEntry } from "@/types/historial";
import type { RutinaGuardada } from "@/services/rutinas-service";
import type { FiltroActividad } from "@/lib/alumno-actividades";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { elegirConversacionChat } from "@/store/chat-store-registro";
import {
  fetchAlumnosDirectorioLazy,
  fetchEstadosAlumno,
  fetchFichasComercialesLazy,
  FICHAS_COMERCIALES_LOTE_MAX,
  fetchPlanesYArbolAfectado,
  fetchPlanesYCompartidosLazy,
  syncStudioDesdeSupabase,
  type EstadoAlumno,
  type SyncStudioVersiones,
} from "@/services/alumnos-service";
import type { CursorHistorialFicha, MarcasFichaAlumno } from "@/services/ficha-alumno-service";
import type { CargasPorEjercicio } from "@/lib/cargas-por-ejercicio";
import type { ConteoDirectorio, CursorVistaAlumnos } from "@/services/vista-alumnos-service";
import { registerScopedStore } from "@/lib/session-store-registry";
import { crearCacheFresca, SECCION_STUDIO_FRESCURA_MS } from "@/lib/frescura";
import { comoVolcado } from "@/lib/volcado-stores";
import { alFallar, alLlegar, alPedir, type EstadoFuente } from "@/lib/ficha-carga-fuente";
import { asignarSuscripcionYCobro } from "@/services/cobros-service";
import {
  extenderContratacionExcepcionalRpc,
  renovarContratacionRpc,
} from "@/services/contrataciones-service";
import { esUuid } from "@/lib/athlete/uuid";
import { useCobrosStore } from "@/store/use-cobros-store";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import { idUsuarioValidado } from "@/lib/identidad-alumno";
import { mensajeDeError } from "@/lib/mensaje-error";
import { fechaCorta } from "@/lib/fechas-ar";

export type CoachStudioTab = "rutina_actual" | "historial_rutinas" | "registros_sesiones";

export interface ToastNotification {
  id: string;
  type: "success" | "info" | "warning";
  title: string;
  message: string;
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
export function restaurarItem<T extends { id: string }>(vigente: T[], previo: T | undefined, id: string): T[] {
  if (!previo) return vigente;
  return vigente.map((x) => (x.id === id ? previo : x));
}

export function sinConexion(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function errorDeMutacion(err: unknown): ResultadoMutacionAlumno {
  const e = err as { code?: string; message?: string } | null;
  const detalle = e?.message ?? (err instanceof Error ? err.message : undefined);
  if (e?.code === "42501" || /permiso|permission|row-level security/i.test(detalle ?? "")) {
    return { ok: false, error: "permiso", detalle };
  }
  return { ok: false, error: "red", detalle };
}

export interface CoachStudioState {
  alumnos: Perfil[];
  planes: PlanEntrenamiento[];
  dias: DiaRutina[];
  ejerciciosEnRutina: EjercicioEnRutina[];
  ejercicios: Ejercicio[];
  historialCargas: Record<string, HistoricalLoadEntry[]>;
  /** OPT-03: bloques de la ficha que llegan con `ficha_alumno` (adherencia, cuestionario, cursor del historial). */
  fichaAlumno: Record<string, FichaAlumnoEstado>;
  /**
   * Carga de la parte comercial de cada ficha (contrataciones, cuotas, actividades), por alumno. Es una de las
   * tres fuentes de la ficha (`src/lib/ficha-carga.ts`); la de `ficha_alumno` va en `fichaAlumno`.
   */
  cargaComercialFicha: Record<string, EstadoFuente>;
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
  /** GOZS-1664: `fresco` tras una escritura (no reutiliza el sync en vuelo ni uno reciente); `forzar` lo implica. */
  sincronizarStudio: (opciones?: { forzar?: boolean; fresco?: boolean }) => Promise<void>;
  /**
   * OPT-03: la ficha en 1 pedido (`ficha_alumno`). Escribe la primera página del historial, la adherencia,
   * el cuestionario y fusiona los días/ejercicios de los planes del alumno sin marcar el árbol global como cargado.
   */
  cargarFichaAlumno: (alumnoId: string) => Promise<void>;
  /** OPT-03: trae la página siguiente del historial con el cursor (scroll). No hace nada si no hay más. */
  cargarMasHistorial: (alumnoId: string) => Promise<void>;
  /**
   * Ficha · «Ejercicios por día»: destaca (o deja de destacar) un ejercicio de un alumno para quien mira.
   * Se ve enseguida y se deshace si la base lo rechaza. Devuelve `false` si no se guardó.
   */
  destacarEjercicioFicha: (alumnoId: string, ejercicioId: string, destacado: boolean) => Promise<boolean>;
  /** ADR-007 T05b: carga bajo demanda `planes_entrenamiento` + `planes_compartidos` (sin cobros). */
  asegurarPlanesRutinas: () => Promise<void>;
  /** ADR-007 T05b: garantiza alumnos en store vía `vista_alumnos` para selectores (chat/agenda/preview). */
  asegurarAlumnosDirectorio: (opciones?: { forzar?: boolean }) => Promise<void>;
  /** ADR-007 T05b: carga comercial y de actividades acotada a 1 alumno al abrir su ficha. */
  cargarFichaAlumnoLazy: (alumnoId: string) => Promise<void>;
  /** GOZS-1665: la misma carga para varios alumnos en 1 pedido por tabla; omite lo fresco o en curso. */
  cargarFichasAlumnosLazy: (alumnoIds: readonly string[]) => Promise<void>;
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
  getPlanesAlumnoCronologico: (alumnoId: string) => PlanEntrenamiento[];
  getRutinaActivaAlumno: (alumnoId: string) => PlanEntrenamiento | null;
  getHistorialCargasAlumno: (alumnoId: string) => HistoricalLoadEntry[];
  getSustitucionesPlan: (planId: string) => SustitucionEjercicio[];
  getSustitucionesAlumno: (alumnoId: string) => SustitucionEjercicio[];
}

/** OPT-03: estado de los bloques de la ficha de un alumno. */
export interface FichaAlumnoEstado {
  estado: "cargando" | "listo" | "error";
  /** true si el error fue 42501 (entrenador sin acceso a ese alumno). */
  sinAcceso?: boolean;
  /** true desde que una lectura de `ficha_alumno` llegó bien: al releer se ve lo que había (`ficha-carga.ts`). */
  llego?: boolean;
  /** true mientras se relee después de una falla. */
  reintentando?: boolean;
  adherencia?: { fechas: string[]; primera: string | null };
  cuestionario?: AlumnoCuestionarioInicial | null;
  cuestionarioRequerido?: boolean | null;
  /** Total real de sesiones del alumno (no solo las cargadas). */
  totalSesiones?: number;
  /** Mejores pesos y PR sobre todo el historial, calculados en el servidor. */
  marcas?: MarcasFichaAlumno;
  /** «Ejercicios por día»: últimas sesiones por ejercicio de la rutina y los destacados de quien mira. */
  cargasPorEjercicio?: CargasPorEjercicio;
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

let planesRutinasEnCurso: Promise<void> | null = null;
let alumnosDirectorioEnCurso: Promise<void> | null = null;
const fichasLazyEnCurso = new Map<string, Promise<void>>();
/** GOZS-1665: alumnos cuya parte comercial ya se leyó (por id); dentro de la frescura no se repite. */
const fichasLazyLeidas = crearCacheFresca<true>(SECCION_STUDIO_FRESCURA_MS);
interface LoteFichasLazy {
  ids: Set<string>;
  promesa: Promise<void>;
  resolver: () => void;
  programado: boolean;
}
function nuevoLoteFichasLazy(): LoteFichasLazy {
  let resolver: () => void = () => {};
  const promesa = new Promise<void>((r) => {
    resolver = r;
  });
  return { ids: new Set(), promesa, resolver, programado: false };
}
let loteFichasLazy = nuevoLoteFichasLazy();
/**
 * GOZS-1665: el lote actual sale al terminar la tarea (una sola vez). `cerrar` lo reemplaza ya por uno
 * nuevo, para que lo que siga en la misma tarea se junte aparte.
 */
function programarLoteFichasLazy(cerrar: boolean): void {
  const lote = loteFichasLazy;
  if (cerrar) loteFichasLazy = nuevoLoteFichasLazy();
  if (lote.programado) return;
  lote.programado = true;
  queueMicrotask(() => {
    if (loteFichasLazy === lote) loteFichasLazy = nuevoLoteFichasLazy();
    void leerLoteFichasLazy([...lote.ids]).then(lote.resolver, lote.resolver);
  });
}

/** GOZS-1665: un cambio del entrenador (alta, cobro, contratación) deja viejo lo leído: se vuelve a pedir. */
export function olvidarFichasComercialesLeidas(): void {
  fichasLazyLeidas.vaciar();
}

/**
 * Carga por fuente de la ficha: anota cómo va la lectura comercial de cada alumno del lote. Es una lectura,
 * no un cambio del entrenador (va como volcado), y no toca `contrataciones` ni `alumnoActividades`.
 */
function marcarCargaComercial(ids: readonly string[], paso: (previo: EstadoFuente | undefined) => EstadoFuente): void {
  if (ids.length === 0) return;
  comoVolcado(() => {
    useCoachStudioStore.setState((prev) => {
      const cargaComercialFicha = { ...prev.cargaComercialFicha };
      for (const id of ids) cargaComercialFicha[id] = paso(cargaComercialFicha[id]);
      return { cargaComercialFicha };
    });
  });
}

/**
 * GOZS-1665: lee contrataciones, cobros, actividades y estado de un lote de alumnos y lo vuelca en los
 * stores. Es una lectura, no un cambio del entrenador: va como volcado para no invalidar el directorio
 * (antes cada ficha leída volvía a pedir `vista_alumnos` y `contar_alumnos`).
 */
async function leerLoteFichasLazy(ids: string[]): Promise<void> {
  try {
    const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
    const res = await fetchFichasComercialesLazy(ids, supabase);
    if (!res) {
      marcarCargaComercial(ids, (previo) => alFallar(previo));
      return;
    }
    const delLote = new Set(ids);
    comoVolcado(() => {
      useCoachStudioStore.setState((prev) => ({
        contrataciones: [...prev.contrataciones.filter((c) => !delLote.has(c.alumno_id)), ...res.contrataciones],
        alumnoActividades: [...prev.alumnoActividades.filter((a) => !delLote.has(a.alumno_id)), ...res.alumnoActividades],
        estadosAlumno:
          res.estadosAlumno !== undefined
            ? [...(prev.estadosAlumno ?? []).filter((e) => !delLote.has(e.alumno_id ?? "")), ...res.estadosAlumno]
            : prev.estadosAlumno,
      }));
      const alumnos = useCoachStudioStore.getState().alumnos;
      for (const alumnoId of ids) {
        const alumno = alumnos.find((a) => a.id === alumnoId);
        useCobrosStore.getState().fusionarCobrosAlumno({
          alumnoId,
          cobros: res.cobros.filter((c) => c.alumno_id === alumnoId),
          contrataciones: res.contrataciones.filter((c) => c.alumno_id === alumnoId),
          perfiles: alumno ? [alumno] : [],
        });
      }
    });
    if (res.completa) for (const id of ids) fichasLazyLeidas.guardar(id, true);
    // Con alguna de las lecturas caída no se da por cargada: el panel lo dice y ofrece «Reintentar».
    marcarCargaComercial(ids, res.completa ? alLlegar : (previo) => alFallar(previo));
  } catch {
    // Sin red: la ficha se vuelve a pedir en el próximo intento.
    marcarCargaComercial(ids, (previo) => alFallar(previo));
  } finally {
    for (const id of ids) fichasLazyEnCurso.delete(id);
  }
}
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
    cargaComercialFicha: {},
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
        fresco: Boolean(opciones?.forzar || opciones?.fresco),
      });

      if (!res.ok) {
        set({
          isLoading: false,
          isLiveDatabase: true,
          datasetError: res.dataset.datasetError ?? "No pudimos cargar los alumnos.",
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
          userRol: actual.currentUserRol,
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

    cargarFichaAlumnoLazy: (alumnoId) => get().cargarFichasAlumnosLazy([alumnoId]),

    cargarFichasAlumnosLazy: (alumnoIds) => {
      if (!get().isLiveDatabase) return Promise.resolve();
      // GOZS-1665: lo leído hace menos de la frescura o ya en camino no se vuelve a pedir; el resto se
      // junta en un lote (1 pedido por tabla) que sale al terminar la tarea actual.
      const esperas: Promise<void>[] = [];
      const pedidos: string[] = [];
      const yaLeidas: string[] = [];
      const carga = get().cargaComercialFicha;
      for (const id of alumnoIds) {
        if (!esUuid(id)) continue;
        const enCurso = fichasLazyEnCurso.get(id);
        if (enCurso) {
          esperas.push(enCurso);
          continue;
        }
        if (fichasLazyLeidas.faltaParaVencer(id) > 0) {
          // Leída hace poco y no se vuelve a pedir: para la ficha ya llegó (que no se quede esperando).
          if (carga[id]?.llego !== true) yaLeidas.push(id);
          continue;
        }
        // Lote lleno (`.in()` tiene tope): sale ese y lo que sigue va en otro, no se descarta.
        if (loteFichasLazy.ids.size >= FICHAS_COMERCIALES_LOTE_MAX) programarLoteFichasLazy(true);
        loteFichasLazy.ids.add(id);
        fichasLazyEnCurso.set(id, loteFichasLazy.promesa);
        esperas.push(loteFichasLazy.promesa);
        pedidos.push(id);
      }
      marcarCargaComercial(pedidos, alPedir);
      marcarCargaComercial(yaLeidas, alLlegar);
      if (loteFichasLazy.ids.size > 0) programarLoteFichasLazy(false);
      return Promise.all(esperas).then(() => undefined);
    },

    cargarFichaAlumno: async (alumnoId) => {
      if (!get().isLiveDatabase || !esUuid(alumnoId)) return;
      const existente = fichasEnCurso.get(alumnoId);
      if (existente) return existente;

      const promesa = (async () => {
        set((prev) => {
          const previa = prev.fichaAlumno[alumnoId];
          return {
            fichaAlumno: {
              ...prev.fichaAlumno,
              [alumnoId]: {
                ...(previa ?? { siguiente: null }),
                estado: "cargando",
                // Lo que ya había llegado se sigue viendo mientras se relee.
                llego: previa?.llego === true || previa?.estado === "listo",
                // Después de una falla, esto es un reintento: el aviso sigue a la vista con «Reintentando…».
                reintentando: previa?.estado === "error" || previa?.reintentando === true,
              },
            },
          };
        });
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
                llego: true,
                adherencia: res.adherencia,
                cuestionario: res.cuestionario ?? null,
                cuestionarioRequerido: res.cuestionarioRequerido ?? null,
                totalSesiones: res.totalSesiones,
                marcas: res.marcas,
                cargasPorEjercicio: res.cargasPorEjercicio,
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
                reintentando: false,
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

    destacarEjercicioFicha: async (alumnoId, ejercicioId, destacado) => {
      if (!get().isLiveDatabase || !esUuid(alumnoId) || !esUuid(ejercicioId)) return false;
      // Solo se toca este ejercicio: dos cambios seguidos sobre ejercicios distintos no se pisan entre sí.
      const marcar = (queda: boolean) =>
        set((prev) => {
          const actual = prev.fichaAlumno[alumnoId];
          const cargas = actual?.cargasPorEjercicio;
          if (!actual || !cargas) return {};
          const resto = cargas.destacados.filter((id) => id !== ejercicioId);
          const destacados = queda ? [...resto, ejercicioId] : resto;
          return {
            fichaAlumno: { ...prev.fichaAlumno, [alumnoId]: { ...actual, cargasPorEjercicio: { ...cargas, destacados } } },
          };
        });
      marcar(destacado);
      try {
        const ficha = await import("@/services/ficha-alumno-service");
        await ficha.destacarEjercicioAlumno(alumnoId, ejercicioId, destacado);
        return true;
      } catch {
        marcar(!destacado);
        return false;
      }
    },

    asegurarArbolDePlan: async (planId) => {
      // OPT-15: la lógica baja al abrir un plan, no en el JS inicial de /studio.
      const { cargarArbolDePlan } = await import("@/lib/arbol-de-plan");
      return cargarArbolDePlan(planId);
    },

    aplicarRutinaGuardada: async (guardada) => {
      const { plan } = guardada;
      // OPT-07: la RPC ya devolvió el plan, su árbol y los otros planes que tocó; no se relee nada.
      // ADR-007 T07: la fusión de la Biblioteca baja al guardar una rutina, no en el primer paint.
      const [{ fusionarRutinaGuardada }, { registrarArbolesListos }] = await Promise.all([
        import("@/lib/rutinas-biblioteca"),
        import("@/lib/arbol-de-plan"),
      ]);
      set((prev) => {
        const fusion = fusionarRutinaGuardada(prev, plan, guardada, guardada.otrosPlanes);
        // OPT-15: el árbol que devolvió el guardado queda en la caché por plan con su `updated_at` nuevo.
        return {
          ...fusion,
          ...registrarArbolesListos({ ...fusion, arbolesPlan: prev.arbolesPlan }, { [plan.id]: plan.updated_at ?? null }),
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

    setCurrentPage: (currentPage) => set({ currentPage }),

    setRoutineBuilderOpen: (isRoutineBuilderOpen) => set({ isRoutineBuilderOpen }),

    setRoutineBuilderMode: (routineBuilderMode) => set({ routineBuilderMode }),

    setInviteModalOpen: (isInviteModalOpen) => set({ isInviteModalOpen }),

    dismissToast: () => set({ toast: null }),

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
            title: "Sustitución confirmada",
            message: `Reemplazado "${input.originalNombre || "Ejercicio"}" por "${
              input.nuevoNombre || "Alternativa"
            }" para toda la rutina vigente. Las sesiones terminadas no cambian.`,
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
          ? "Rutina online"
          : "Plan de membresía");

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

      // GOZS-1724 B-2: mismas fechas que asignar_suscripcion_y_cobro. La primera cuota vence el día del alta
      // (día del gimnasio, que queda como día de vencimiento) y la vigencia corre un período anclado a ese día.
      // Antes la cuota local vencía en `fecha_fin`: la ficha decía un mes más que la tabla de Cuotas.
      const hoyGimnasio = claveDia(new Date());
      const diaVencimiento = Number(hoyGimnasio.slice(8, 10));
      let fechaFinStr = hoyGimnasio;
      for (let i = 0; i < (plan?.duracion_meses ?? 1); i++) {
        fechaFinStr = computeAnchoredRenewalDate(fechaFinStr, diaVencimiento);
      }

      const nuevaContratacion: Contratacion = {
        id: nuevoId,
        alumno_id: alumnoId,
        plan_membresia_id: planId ?? null,
        actividad: actividadFinal,
        tipo_servicio: esRutina ? "ASESORIA_ONLINE" : "PRESENCIAL",
        precio_pactado: rpcMonto ?? precio,
        estado: "VIGENTE",
        dia_vencimiento: diaVencimiento,
        dias_aviso_previo: 5,
        fecha_inicio: hoyGimnasio,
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
        fechaVencimiento: hoyGimnasio,
        vigenciaHasta: nuevaContratacion.fecha_fin,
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
      const { releerCuotasAlumno, revisarAntesDeRenovar } = await import("@/store/cuotas-alumno");
      if (esUuid(contratacion.id)) await revisarAntesDeRenovar(contratacion);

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
          message: `Pago por ${medioPago === "TRANSFERENCIA" ? "transferencia" : "efectivo"} registrado. Próximo vencimiento: ${fechaCorta(fechaFin)}.`,
        },
      }));

      // La cuota pagada del período vive en Cobros: se relee solo el alumno afectado. El pago ya entró: si la
      // relectura falla no se informa como error.
      await releerCuotasAlumno(contratacion.alumno_id, actualizada).catch(() => null);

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
          type: "info",
          title: "Extensión excepcional aplicada",
          message: `Vencimiento extendido al ${fechaCorta(nuevaFechaFin)}. Motivo registrado en auditoría.`,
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
            nivel === "SIMPLE" ? "la vista simple" : "la vista técnica"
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
                title: "No pudimos cambiar el nivel de vista",
                message: "Intentá de nuevo.",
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
            title: "No pudimos cambiar el nivel de vista",
            message: "Intentá de nuevo.",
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
            const msg = mensajeDeError(error, "No pudimos actualizar el entrenador de apoyo.", "coach.ficha.permisos");
            set({
              toast: {
                id: `toast-${Date.now()}`,
                type: "warning",
                title: "No pudimos cambiar el entrenador de apoyo",
                message: msg,
              },
            });
            return { ok: false, error: msg };
          }
        } catch (err: unknown) {
          if (target) set({ alumnos: restaurarItem(get().alumnos, target, alumnoId) });
          const msg =
            mensajeDeError(err, "No pudimos actualizar el entrenador de apoyo.", "coach.ficha.permisos");
          set({
            toast: {
              id: `toast-${Date.now()}`,
              type: "warning",
              title: "No pudimos cambiar el entrenador de apoyo",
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
            ? "Quedó habilitado para entrenamiento sin ver montos."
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
            const msg = mensajeDeError(error, "No pudimos actualizar el permiso para ver montos.", "coach.ficha.permisos");
            set({
              toast: {
                id: `toast-${Date.now()}`,
                type: "warning",
                title: "No pudimos cambiar el permiso para ver montos",
                message: msg,
              },
            });
            return { ok: false, error: msg };
          }
        } catch (err: unknown) {
          if (target) set({ alumnos: restaurarItem(get().alumnos, target, alumnoId) });
          const msg =
            mensajeDeError(err, "No pudimos actualizar el permiso para ver montos.", "coach.ficha.permisos");
          set({
            toast: {
              id: `toast-${Date.now()}`,
              type: "warning",
              title: "No pudimos cambiar el permiso para ver montos",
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
            ? "Permiso para ver montos habilitado"
            : "Permiso para ver montos revocado",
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
            title: "No pudimos guardar los cambios",
            message:
              !res.ok && res.error === "permiso"
                ? "No tenés permiso para editar a este alumno. Se revirtieron los cambios."
                : "No pudimos guardar los datos del alumno. Se revirtieron los cambios.",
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
            title: "No pudimos actualizar el estado",
            message:
              !res.ok && res.error === "permiso"
                ? "No tenés permiso para cambiar el estado de este alumno."
                : "Revisá tu conexión. Se revirtió el cambio.",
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

    asignarPlanUrgente: async (alumnoId: string, nombrePlan?: string) => {
      const nowIso = new Date().toISOString();
      const planId = `plan-urgente-${Date.now()}`;
      const alumno = get().alumnos.find((a) => a.id === alumnoId);
      const nombreFinal =
        nombrePlan ||
        `Fuerza y sobrecarga (${alumno?.nombre_completo.split(" ")[0] ?? "Alumno"})`;

      const nuevoPlan: PlanEntrenamiento = {
        id: planId,
        profesor_id: alumno?.profesor_asignado_id ?? "",
        alumno_id: alumnoId,
        nombre: nombreFinal,
        estado: "ACTIVO",
        comentarios: "Rutina asignada con urgencia desde Métricas.",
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
        nombre: "Día 1: Fuerza básica y sobrecarga",
        orden: 1,
        repetible: false,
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
          title: "Rutina asignada",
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
            title: "Rutina asignada",
            message: `Se asignó la rutina a ${nombreAlumno}. Recargá la página para verla.`,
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
          title: "Rutina asignada",
          message: `Se asignó "${nuevoPlan.nombre}" a ${nombreAlumno}.`,
        },
      });

      return nuevoPlan;
    },
  }),
);

export const useCoachStudio = useCoachStudioStore;

registerScopedStore({
  id: "coach-studio",
  reset: () => {
    fichasLazyLeidas.vaciar();
    useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
  },
});

if (typeof globalThis !== "undefined") {
  (globalThis as any).__coachStudioStore = useCoachStudioStore;
}
