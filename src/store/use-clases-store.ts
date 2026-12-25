import { create } from "zustand";
import {
  asignarClaseFijaRpc,
  asignarClasesFijasRpc,
  invalidarHorariosActivos,
  quitarClaseFijaRpc,
} from "@/services/clases-fijas-service";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  MENSAJES_ERROR,
  MENSAJE_SIN_SENAL,
  MAX_LARGO_NOTA_CLASE,
  actualizarNotaClase,
  buildCancelacionAvisoTexto,
  guardarFeedbackClase,
  obtenerFeedbackDeReservas,
  normalizarResumenClasesAlumno,
  obtenerResumenClasesAlumno,
  ocupaCupo,
  resolverActividadesHabilitadas,
  semanaEnCurso,
  claseSolapaRango,
  inicioMinimoConsultaAgenda,
  claveDia,
  rangoDeClavesAgenda,
  type RangoAgenda,
  rangoClasesAlumno,
  COLUMNAS_CLASES_ALUMNO,
  validarAnotacionCoach,
  type ResumenClasesAlumno,
} from "@/lib/clases";
import { registerScopedStore } from "@/lib/session-store-registry";
import { getStorageUser } from "@/lib/user-storage";
import { safeStorage, useOfflineQueueStore } from "@/store/use-offline-queue";
import { chatRealtimeActivo, useChatStore, STAFF_COACH_PRINCIPAL } from "@/store/use-chat-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import type {
  ActividadClase,
  AlumnoActividad,
  Clase,
  Contratacion,
  Database,
  FeedbackClase,
  PlanMembresia,
  Reserva,
  SensacionClase,
} from "@/types/database.types";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import { programarRealtimeResync } from "@/lib/realtime-lazy";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import { bloqueValido, registrarProveedorVersionesSync, sincronizarAlumno, type BloqueClasesSync } from "@/lib/athlete/sync-alumno";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GOZS-1254: ventana de frescura de `cargarClasesAlumno`. Dentro de ella, volver a Inicio o pasar
 * por Progreso / Historial / Clases no repite las lecturas (clases, reservas, contrataciones,
 * alumno_actividades, resumen_clases_alumno). Realtime y «Reintentar» fuerzan la recarga.
 */
export const CLASES_FRESCURA_MS = 60_000;

// En memoria (no se persiste): una recarga de la página siempre revalida una vez.
let cargaClasesEnCurso: Promise<void> | null = null;
let ultimaCargaClases: { userId: string; ms: number; actualizadoAt: string } | null = null;

/**
 * Agenda del coach: caché multi-rango LRU (últimas 6 semanas/meses con TTL 30 s), invalidada por
 * Realtime y mutaciones. Las lecturas en curso se comparten por clave de rango (incluyendo prefetch
 * oportunista de la semana siguiente). `clases_fijas` se cachea aparte con TTL largo (10 min) y se
 * invalida solo ante mutaciones de fijas o reinicio de sesión.
 */
export const AGENDA_FRESCURA_MS = 30_000;
export const AGENDA_LRU_MAX = 6;
export const CLASES_FIJAS_TTL_MS = 10 * 60_000;

interface EntradaCacheAgenda {
  clave: string;
  rango: RangoAgenda;
  userId: string;
  ms: number;
  actualizadoAt: string;
  clases: Clase[];
  profesoresPorClase: Record<string, ProfesorClaseInfo[]>;
  agendaReservas: ReservaAgenda[];
  sinCupo: string[];
  feedbacksPorReserva: Record<string, SensacionClase>;
}

/** GOZS-1407: respuesta de `obtener_agenda_rango` (un viaje por rango). */
interface AgendaRangoRpc {
  clases: Clase[];
  reservas: Array<Reserva & { perfiles: { nombre_completo: string } | null }>;
  profesores: Array<{ clase_id: string; profesor_id: string; nombre_completo: string | null }>;
  feedbacks: Array<{ reserva_id: string; sensacion: SensacionClase }>;
}

/**
 * GOZS-1670: mes leído sin detalle (`p_detalle:false`). Vive aparte de `clases`/`agendaReservas`, que
 * siempre tienen sus reservas: así Semana, Día, Inicio, el diálogo de cancelar y la copia sin conexión
 * nunca toman «sin reservas leídas» por «sin inscriptos». En memoria: no se persiste.
 */
export interface AgendaMes {
  rango: RangoAgenda;
  userId: string;
  ms: number;
  clases: Clase[];
}

const cacheAgendaMes = new Map<string, AgendaMes>();
const cargasAgendaMesEnCurso = new Map<string, Promise<void>>();

const cacheAgendaLru = new Map<string, EntradaCacheAgenda>();
const cargasAgendaEnCurso = new Map<string, Promise<void>>();
let ultimaCargaAgenda: { clave: string; userId: string; ms: number; actualizadoAt: string } | null = null;
let ultimoActualizadoAtAgenda: string | null = null;

let cacheClasesFijas: { userId: string; ms: number; datos: ClaseFijaItem[] } | null = null;
let cargaClasesFijasEnCurso: { userId: string; promesa: Promise<ClaseFijaItem[] | null> } | null = null;

let cargaClasesHoyEnCurso: Promise<void> | null = null;
let ultimaCargaClasesHoy: { userId: string; clave: string; ms: number } | null = null;

/** Reemplaza las clases (y sus reservas) del día `hoyClave` en el estado; el resto de los días queda. */
function fusionarClasesHoy(
  state: Pick<ClasesState, "clases" | "agendaReservas">,
  hoyClave: string,
  clasesHoy: Clase[],
  reservasHoy: ReservaAgenda[],
): Pick<ClasesState, "clases" | "agendaReservas" | "cargandoClasesHoy" | "clasesHoyCargadas"> {
  const idsOtrosDias = state.clases.filter((c) => claveDia(c.inicio) !== hoyClave);
  const idsClasesHoyPrevias = new Set(
    state.clases.filter((c) => claveDia(c.inicio) === hoyClave).map((c) => c.id),
  );
  const idsClasesHoyNuevas = new Set(clasesHoy.map((c) => c.id));
  const reservasFiltradas = state.agendaReservas.filter(
    (r) => !idsClasesHoyPrevias.has(r.clase_id) && !idsClasesHoyNuevas.has(r.clase_id),
  );
  return {
    clases: mergeClasesOrdenadas(idsOtrosDias, clasesHoy),
    agendaReservas: [...reservasFiltradas, ...reservasHoy],
    cargandoClasesHoy: false,
    clasesHoyCargadas: true,
  };
}

const claveRangoAgenda = (rango: RangoAgenda | null | undefined) =>
  rango ? `${rango.desde}|${rango.hasta}` : "todo";

function guardarEnCacheAgendaLru(entrada: EntradaCacheAgenda): void {
  if (cacheAgendaLru.has(entrada.clave)) {
    cacheAgendaLru.delete(entrada.clave);
  } else if (cacheAgendaLru.size >= AGENDA_LRU_MAX) {
    const masAntigua = cacheAgendaLru.keys().next().value;
    if (masAntigua !== undefined) cacheAgendaLru.delete(masAntigua);
  }
  cacheAgendaLru.set(entrada.clave, entrada);
}

function leerDeCacheAgendaLru(clave: string, userId: string, ahoraMs: number): EntradaCacheAgenda | null {
  const entrada = cacheAgendaLru.get(clave);
  if (!entrada) return null;
  if (entrada.userId !== userId || ahoraMs - entrada.ms >= AGENDA_FRESCURA_MS || ahoraMs < entrada.ms) {
    cacheAgendaLru.delete(clave);
    return null;
  }
  // Touch LRU: mover al final como más recientemente usado.
  cacheAgendaLru.delete(clave);
  cacheAgendaLru.set(clave, entrada);
  return entrada;
}

function invalidarCacheAgenda(soloClave?: string): void {
  if (soloClave) {
    cacheAgendaLru.delete(soloClave);
    if (ultimaCargaAgenda?.clave === soloClave) ultimaCargaAgenda = null;
  } else {
    cacheAgendaLru.clear();
    cacheAgendaMes.clear();
    ultimaCargaAgenda = null;
    ultimoActualizadoAtAgenda = null;
  }
  ultimaCargaClasesHoy = null;
}

/**
 * OPT-18: un cambio de Realtime invalida solo las entradas de la caché cuyo rango se cruza con los
 * intervalos `[desdeMs, hastaMs]` de las clases afectadas. Sin intervalos conocidos (`null`), marca
 * toda la caché como vencida sin borrarla: la próxima lectura de cada rango vuelve al servidor.
 */
function invalidarCacheAgendaPorIntervalos(intervalos: Array<[number, number]> | null): void {
  if (intervalos === null) {
    for (const [clave, entrada] of [...cacheAgendaLru]) cacheAgendaLru.set(clave, { ...entrada, ms: 0 });
    cacheAgendaMes.clear();
    ultimaCargaClasesHoy = null;
    return;
  }
  const seCruza = ({ rango }: { rango: RangoAgenda }) => {
    const desde = Date.parse(rango.desde);
    const hasta = Date.parse(rango.hasta);
    return intervalos.some(([a, b]) => a <= hasta && b >= desde);
  };
  const afectadas = [...cacheAgendaLru.values()].filter(seCruza).map((entrada) => entrada.clave);
  for (const clave of afectadas) invalidarCacheAgenda(clave);
  for (const [clave, mes] of [...cacheAgendaMes]) if (seCruza(mes)) cacheAgendaMes.delete(clave);
  ultimaCargaClasesHoy = null;
}

/** Intervalo que ocupa una clase (inicio → fin), o `null` si no se puede saber. */
function intervaloDeClase(clase: Pick<Clase, "inicio" | "duracion_minutos"> | Partial<Clase> | null | undefined): [number, number] | null {
  const inicioMs = clase?.inicio ? Date.parse(clase.inicio) : Number.NaN;
  if (!Number.isFinite(inicioMs)) return null;
  const duracion = Number(clase?.duracion_minutos);
  return [inicioMs, inicioMs + (Number.isFinite(duracion) && duracion > 0 ? duracion : 0) * 60_000];
}

/** OPT-18: ventana para aplicar en un solo `set` la ráfaga de eventos de `clases` (p. ej. `crear_clases_agenda`). */
export const CLASES_REALTIME_AGRUPAR_MS = 400;

/** OPT-18: topic único por suscripción (realtime-js reutiliza un canal en `leaving` con el mismo topic). */
let secuenciaCanalClases = 0;

/** Filtro de Postgres Changes `inicio=gte.<ISO>` sin milisegundos. */
const isoSinMs = (fecha: Date) => fecha.toISOString().replace(/\.\d{3}Z$/, "Z");

function invalidarCacheClasesFijas(): void {
  cacheClasesFijas = null;
  cargaClasesFijasEnCurso = null;
}

/** Limpia las cachés en memoria del store de clases (logout / cambio de usuario / tests). */
export function resetCachesClasesStore(): void {
  cancelarRevalidacionAgenda();
  cacheAgendaLru.clear();
  cargasAgendaEnCurso.clear();
  cacheAgendaMes.clear();
  cargasAgendaMesEnCurso.clear();
  ultimaCargaAgenda = null;
  ultimoActualizadoAtAgenda = null;
  cacheClasesFijas = null;
  cargaClasesFijasEnCurso = null;
  cargaClasesEnCurso = null;
  ultimaCargaClases = null;
  cargaClasesHoyEnCurso = null;
  ultimaCargaClasesHoy = null;
}

function buscarEntradaFrescaQueCubra(rango: RangoAgenda, userId: string, ahoraMs: number): EntradaCacheAgenda | null {
  const desdeMs = Date.parse(rango.desde);
  const hastaMs = Date.parse(rango.hasta);
  for (const entrada of cacheAgendaLru.values()) {
    if (entrada.userId !== userId) continue;
    if (ahoraMs - entrada.ms >= AGENDA_FRESCURA_MS || ahoraMs < entrada.ms) continue;
    if (Date.parse(entrada.rango.desde) <= desdeMs && Date.parse(entrada.rango.hasta) >= hastaMs) {
      return entrada;
    }
  }
  return null;
}

async function obtenerClasesFijasCacheadas(
  userId: string,
  forzar: boolean,
): Promise<ClaseFijaItem[] | null> {
  const ahora = Date.now();
  if (
    !forzar &&
    cacheClasesFijas &&
    cacheClasesFijas.userId === userId &&
    ahora >= cacheClasesFijas.ms &&
    ahora - cacheClasesFijas.ms < CLASES_FIJAS_TTL_MS
  ) {
    return cacheClasesFijas.datos;
  }
  if (!forzar && cargaClasesFijasEnCurso && cargaClasesFijasEnCurso.userId === userId) {
    return cargaClasesFijasEnCurso.promesa;
  }

  const promesa = (async (): Promise<ClaseFijaItem[] | null> => {
    const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
    const fijasJoinRes = await supabase
      .from("clases_fijas")
      .select("id, alumno_id, horario_id, created_at, clases_horario(actividad, dia_semana, hora_inicio)");
    // OPT-23 (23.2): sin respaldo `select("*")`; un error conserva lo que ya había (null).
    if (fijasJoinRes.error) return null;
    const fijasData = fijasJoinRes.data as any[] | null;
    const clasesFijasReales: ClaseFijaItem[] = (fijasData ?? []).map((f) => {
      const horario = Array.isArray(f.clases_horario) ? f.clases_horario[0] : f.clases_horario;
      return {
        id: f.id,
        alumno_id: f.alumno_id,
        horario_id: f.horario_id,
        actividad: horario?.actividad,
        dia_semana: horario?.dia_semana,
        hora_inicio: horario?.hora_inicio,
        created_at: f.created_at,
      };
    });
    cacheClasesFijas = { userId, ms: Date.now(), datos: clasesFijasReales };
    return clasesFijasReales;
  })();

  const registro = { userId, promesa };
  cargaClasesFijasEnCurso = registro;
  void promesa.finally(() => {
    if (cargaClasesFijasEnCurso === registro) cargaClasesFijasEnCurso = null;
  });
  return promesa;
}

/**
 * Realtime solo corre con la Agenda a la vista. Si al volver se reutiliza la lectura, lo que haya
 * cambiado mientras tanto desde otro dispositivo se trae al vencer la ventana: una sola vez (no es
 * un sondeo) y solo si la Agenda sigue abierta, en ese rango y sin una lectura más nueva.
 */
let agendaALaVista = 0;
let revalidacionAgenda: ReturnType<typeof setTimeout> | null = null;
function cancelarRevalidacionAgenda() {
  if (revalidacionAgenda) clearTimeout(revalidacionAgenda);
  revalidacionAgenda = null;
}
function programarRevalidacionAgenda(faltaMs: number, revalidar: () => void) {
  cancelarRevalidacionAgenda();
  if (agendaALaVista === 0) return;
  const lectura = ultimaCargaAgenda;
  revalidacionAgenda = setTimeout(() => {
    revalidacionAgenda = null;
    if (agendaALaVista > 0 && ultimaCargaAgenda === lectura) revalidar();
  }, Math.max(0, faltaMs));
}

export const MSG_ERROR_CLASES = "No pudimos cargar las clases. Intentá de nuevo.";

export interface ReservaAgenda extends Reserva {
  alumno_nombre: string;
}

export interface ClaseFijaItem {
  id: string;
  alumno_id: string;
  horario_id: string;
  actividad?: ActividadClase;
  dia_semana?: number;
  hora_inicio?: string;
  created_at?: string;
}

export type VistaAgenda = "semana" | "dia" | "mes";

export interface CrearClasesRecurrentesInput {
  actividad: ActividadClase;
  hora_inicio: string;
  fecha_inicio: string;
  dias_semana: number[];
  semanas?: number;
  fecha_fin?: string | null;
  duracion_minutos?: number;
  capacidad?: number | null;
}

function extraerMensajeRpcError(
  error: { code?: string; message?: string } | null,
  fallback: string,
): string {
  if (!error) return fallback;
  if (error.code && MENSAJES_ERROR[error.code]) {
    return MENSAJES_ERROR[error.code]!;
  }
  return error.message || fallback;
}

/**
 * OPT-11 (e3): tras cancelar o reactivar una clase, el aviso de chat llega por Realtime si el canal
 * está activo y la conversación de cada alumno ya está en el store (el handler ignora conversaciones
 * desconocidas). Solo si falta alguna de las dos cosas se baja la bandeja completa.
 */
function sincronizarChatSiHaceFalta(alumnoIds: string[]): void {
  const chat = useChatStore.getState();
  const conocidas = alumnoIds.every((id) => UUID_RE.test(chat.conversations[id]?.id ?? ""));
  if (chatRealtimeActivo() && conocidas) return;
  void chat.syncWithSupabase();
}

async function getAuthenticatedUserId(): Promise<string | null> {
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  return (await obtenerIdentidadAlumno(supabase)).userId;
}

function calcularSinCupo(clases: Clase[], reservas: ReservaAgenda[]): string[] {
  return clases
    .filter((c) => {
      if (!c.capacidad) return false;
      const ocupados = reservas.filter((r) => r.clase_id === c.id && ocupaCupo(r)).length;
      return ocupados >= c.capacidad;
    })
    .map((c) => c.id);
}

function recalcularSinCupoClase(
  sinCupoActual: string[],
  clase: Clase | undefined,
  reservas: ReservaAgenda[],
): string[] {
  if (!clase) return sinCupoActual;
  if (clase.capacidad === null) {
    return sinCupoActual.filter((id) => id !== clase.id);
  }
  const ocupados = reservas.filter((r) => r.clase_id === clase.id && ocupaCupo(r)).length;
  if (ocupados >= clase.capacidad) {
    return [...new Set([...sinCupoActual, clase.id])];
  }
  return sinCupoActual.filter((id) => id !== clase.id);
}

function mergeClasesOrdenadas(existentes: Clase[], nuevas: Clase[]): Clase[] {
  const mapa = new Map<string, Clase>();
  for (const c of existentes) mapa.set(c.id, c);
  for (const c of nuevas) mapa.set(c.id, c);
  return Array.from(mapa.values()).sort(
    (a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime(),
  );
}

/** GOZS-1670: las clases recién creadas se ven en el mes abierto sin releerlo. */
function sumarAlMes(mes: AgendaMes | null, creadas: Clase[]): AgendaMes | null {
  return mes && { ...mes, clases: mergeClasesOrdenadas(mes.clases, creadas.filter((c) => claseSolapaRango(c, mes.rango))) };
}

/**
 * GOZS-1670: lee las clases del mes sin reservas ni feedbacks y las deja en `agendaMes`. No escribe
 * `clases` ni `agendaReservas`. Reutiliza la lectura durante `AGENDA_FRESCURA_MS`, como los demás rangos.
 */
function cargarAgendaMes(rango: RangoAgenda, forzar: boolean): Promise<void> {
  const { setState: set, getState: get } = useClasesStore;
  const clave = claveRangoAgenda(rango);
  const aLaVista = () => claveRangoAgenda(get().rangoMes) === clave && get().rangoMes !== null;
  cancelarRevalidacionAgenda();
  set({ rangoMes: rango });

  const enCurso = cargasAgendaMesEnCurso.get(clave);
  if (enCurso) {
    // La lectura en curso escribe `agendaMes` al llegar si este mes sigue a la vista.
    set({ cargando: true });
    return enCurso;
  }

  const promesa = (async () => {
    const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
    const isOnline = useOfflineQueueStore.getState().isOnline;
    const userId = isOnline && typeof supabase?.rpc === "function" ? await getAuthenticatedUserId() : null;
    if (!userId) {
      if (aLaVista()) set({ cargando: false });
      return;
    }

    const guardado = cacheAgendaMes.get(clave);
    const edad = guardado ? Date.now() - guardado.ms : Number.NaN;
    if (!forzar && guardado?.userId === userId && edad >= 0 && edad < AGENDA_FRESCURA_MS) {
      if (!aLaVista()) return;
      set({ agendaMes: guardado, cargando: false, error: null });
      programarRevalidacionAgenda(AGENDA_FRESCURA_MS - edad, () => {
        if (aLaVista()) void cargarAgendaMes(rango, true);
      });
      return;
    }

    if (aLaVista()) set({ cargando: true });
    try {
      const args = { p_desde: inicioMinimoConsultaAgenda(rango), p_hasta: rango.hasta };
      let res = await supabase.rpc("obtener_agenda_rango", { ...args, p_detalle: false });
      // Base todavía sin la migración: la versión de 2 argumentos; sus reservas se descartan.
      if (res.error?.code === "PGRST202") res = await supabase.rpc("obtener_agenda_rango", args);
      const filas = (res.data as unknown as { clases?: Clase[] } | null)?.clases;
      if (res.error || !Array.isArray(filas)) throw new Error(res.error?.message || "No pudimos cargar la agenda.");
      const mes: AgendaMes = { rango, userId, ms: Date.now(), clases: filas.filter((c) => claseSolapaRango(c, rango)) };
      cacheAgendaMes.delete(clave);
      if (cacheAgendaMes.size >= AGENDA_LRU_MAX) cacheAgendaMes.delete(cacheAgendaMes.keys().next().value!);
      cacheAgendaMes.set(clave, mes);
      if (aLaVista()) set({ agendaMes: mes, cargando: false, error: null });
    } catch (err) {
      if (aLaVista()) {
        set({ cargando: false, error: (err instanceof Error && err.message) || "No pudimos cargar la agenda." });
      }
    }
  })();

  cargasAgendaMesEnCurso.set(clave, promesa);
  void promesa.finally(() => {
    if (cargasAgendaMesEnCurso.get(clave) === promesa) cargasAgendaMesEnCurso.delete(clave);
  });
  return promesa;
}

function resolverNombreAlumno(alumnoId: string, perfilJoin?: unknown): string {
  if (perfilJoin && typeof perfilJoin === "object") {
    const row = Array.isArray(perfilJoin) ? perfilJoin[0] : perfilJoin;
    if (row && typeof (row as { nombre_completo?: string }).nombre_completo === "string") {
      return (row as { nombre_completo: string }).nombre_completo;
    }
  }
  const deStudio = useCoachStudioStore
    .getState()
    .alumnos.find((a) => a.id === alumnoId)?.nombre_completo;
  if (deStudio) return deStudio;
  return "Alumno";
}

function generarInstanciasRecurrentesDemo(datos: CrearClasesRecurrentesInput): Clase[] {
  const duracion = datos.duracion_minutos ?? 60;
  const capacidad = datos.capacidad !== undefined ? datos.capacidad : null;
  const diasSet = new Set(
    datos.dias_semana.length > 0 ? datos.dias_semana : [1],
  );
  const inicioDate = new Date(`${datos.fecha_inicio}T12:00:00-03:00`);
  const finDate = datos.fecha_fin
    ? new Date(`${datos.fecha_fin}T12:00:00-03:00`)
    : new Date(inicioDate.getTime() + ((datos.semanas ?? 4) * 7 - 1) * 86_400_000);

  const creadas: Clase[] = [];
  const ahoraIso = new Date().toISOString();
  for (
    let t = inicioDate.getTime();
    t <= finDate.getTime();
    t += 86_400_000
  ) {
    const d = new Date(t);
    const isoDay = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
    if (!diasSet.has(isoDay)) continue;
    const fechaStr = d.toISOString().slice(0, 10);
    const inicioIso = new Date(`${fechaStr}T${datos.hora_inicio}:00-03:00`).toISOString();
    creadas.push({
      id: `demo-clase-${Date.now()}-${creadas.length}-${Math.random().toString(36).slice(2, 6)}`,
      horario_id: null,
      actividad: datos.actividad,
      inicio: inicioIso,
      duracion_minutos: duracion,
      capacidad,
      estado: "PROGRAMADA",
      motivo_cancelacion: null,
      created_at: ahoraIso,
      updated_at: ahoraIso,
    });
  }
  return creadas;
}

export interface ProfesorClaseInfo {
  id: string;
  nombre_completo: string;
}

interface ClasesState {
  vista: VistaAgenda;
  setVista: (v: VistaAgenda) => void;

  semanaInicio: string | null;
  /** Último rango visible pedido por la Agenda (GOZS-1256); lo reusan las recargas por Realtime. */
  rangoAgenda: RangoAgenda | null;
  /** GOZS-1670: mes a la vista, leído sin detalle; `null` si se ve Semana o Día. */
  rangoMes: RangoAgenda | null;
  agendaMes: AgendaMes | null;
  clases: Clase[];
  profesoresPorClase: Record<string, ProfesorClaseInfo[]>;
  misReservas: Reserva[];
  clasesFijas: ClaseFijaItem[];
  membresia: Contratacion | null;
  plan: PlanMembresia | null;
  contratacionesAlumno: Contratacion[];
  actividadesAlumno: AlumnoActividad[];
  actividadesHabilitadas: ActividadClase[];
  sinCupo: string[];
  agendaReservas: ReservaAgenda[];
  resumenClases: ResumenClasesAlumno | null;
  feedbacksPorReserva: Record<string, SensacionClase>;
  actualizadoAt: string | null;
  /** GOZS-1442: versión del bloque `clases` de `sync_alumno` aplicada, con el usuario dueño. */
  versionSyncClases: { usuario: string; version: string } | null;

  // Referencia de alumno/fecha para tests locales
  demoAlumnoId: string;
  testAhora: string | null;
  setDemoAlumnoId: (id: string) => void;
  setTestAhora: (fechaIso: string | null) => void;

  cargando: boolean;
  /** Efímero (no se persiste): estado de la lectura liviana de «Clases de hoy» en /studio Inicio. */
  clasesHoyCargadas: boolean;
  cargandoClasesHoy: boolean;
  accionEnCurso: string | null;
  error: string | null;
  /** Efímero (no se persiste): falló la carga online de clases; habilita «Reintentar» (G12). */
  errorCargaClases: boolean;
  aviso: string | null;

  cargarClasesAlumno: (opciones?: { forzar?: boolean }) => Promise<void>;
  cargarResumenClases: () => Promise<void>;
  /** Lectura liviana de las clases de hoy para Inicio (evita falso vacío inicial sin cargar toda la semana). */
  cargarClasesHoyStudio: (fechaReferencia?: Date | string) => Promise<void>;
  responderFeedbackClase: (
    reservaId: string,
    sensacion: SensacionClase,
  ) => Promise<{ ok: boolean; queued?: boolean; error?: string }>;
  guardarNotaClase: (claseId: string, nota: string | null) => Promise<boolean>;
  subscribeToRealtime: (alumnoId?: string) => () => void;
  reservar: (claseId: string) => Promise<void>;
  cancelarReserva: (reservaId: string) => Promise<void>;
  /**
   * Lee la agenda del rango. Con rango explícito reutiliza la caché multi-rango LRU
   * (`AGENDA_FRESCURA_MS`, últimas `AGENDA_LRU_MAX` semanas/meses); sin rango (Realtime) o con
   * `forzar` lee siempre. Con `prefetch: true` calienta la caché LRU sin mutar la grilla visible.
   * Con `detalle: false` (vista Mes) lee solo las clases y las deja en `agendaMes`.
   */
  cargarAgenda: (
    rango?: RangoAgenda,
    opciones?: { forzar?: boolean; prefetch?: boolean; detalle?: false },
  ) => Promise<void>;
  /** Prefetch oportunista de un rango adyacente directo a la caché LRU sin alterar la vista actual. */
  prefetchAgendaRango: (rango: RangoAgenda) => Promise<void>;
  marcarAusente: (reservaId: string) => Promise<void>;
  cancelarClase: (claseId: string, motivo: string, pushearInicio?: boolean) => Promise<boolean>;
  eliminarClase: (claseId: string) => Promise<boolean>;
  reactivarClase: (claseId: string) => Promise<boolean>;

  // Métodos Coach Studio (GOZS-184 / GOZS-638)
  crearClase: (datos: {
    actividad: ActividadClase;
    inicio: string;
    duracion_minutos?: number;
    capacidad?: number | null;
  }) => Promise<Clase>;
  crearClasesRecurrentes: (datos: CrearClasesRecurrentesInput) => Promise<Clase[]>;
  actualizarClase: (
    claseId: string,
    datos: {
      actividad?: ActividadClase;
      inicio?: string;
      duracion_minutos?: number;
      capacidad?: number | null;
      /** GOZS-1704: comentario del entrenador para los alumnos; vacío lo borra. */
      nota?: string | null;
    },
  ) => Promise<boolean>;
  editarClase: (
    claseId: string,
    datos: {
      actividad?: ActividadClase;
      inicio?: string;
      duracion_minutos?: number;
      capacidad?: number | null;
    },
  ) => Promise<boolean>;
  moverClase: (claseId: string, nuevoInicio: string) => Promise<boolean>;
  redimensionarClase: (claseId: string, nuevaDuracionMinutos: number) => Promise<boolean>;
  actualizarCupoClase: (claseId: string, nuevaCapacidad: number | null) => Promise<boolean>;
  anotarAlumnoCoach: (
    claseId: string,
    alumnoId: string,
    forzar?: boolean,
  ) => Promise<{ ok: boolean; advertencia?: string; requiereConfirmacion?: boolean }>;
  quitarAnotadoCoach: (reservaId: string) => Promise<boolean>;

  // Métodos Clases Fijas (GOZS-225 / GOZS-246)
  asignarClaseFija: (horarioId: string, alumnoId: string) => Promise<boolean>;
  /**
   * GOZS-1656 (OPT-08): varias clases fijas del alumno en 1 viaje (alta). Devuelve los horarios
   * asignados y los que fallaron con su motivo; nunca lanza.
   */
  asignarClasesFijas: (
    horarioIds: string[],
    alumnoId: string,
  ) => Promise<{ asignadas: string[]; fallidas: Array<{ horario_id: string; message: string }> }>;
  quitarClaseFija: (claseFijaId: string) => Promise<boolean>;
  obtenerClasesFijasAlumno: (alumnoId: string) => ClaseFijaItem[];

  limpiarMensajes: () => void;
}

export const useClasesStore = create<ClasesState>()(
  persist(
    (set, get) => ({
      vista: "semana",
      setVista: (vista) => set({ vista }),

      semanaInicio: null,
      rangoAgenda: null,
      rangoMes: null,
      agendaMes: null,
      clases: [],
      profesoresPorClase: {},
      misReservas: [],
      clasesFijas: [],
      membresia: null,
      plan: null,
      contratacionesAlumno: [],
      actividadesAlumno: [],
      actividadesHabilitadas: [],
      sinCupo: [],
      agendaReservas: [],
      resumenClases: null,
      feedbacksPorReserva: {},
      actualizadoAt: null,
      versionSyncClases: null,

      demoAlumnoId: "",
      testAhora: null,
      setDemoAlumnoId: (id: string) => {
        set({ demoAlumnoId: id, error: null, aviso: null });
        const contratacion =
          useCoachStudioStore.getState().contrataciones.find((c) => c.alumno_id === id) ?? null;
        const plan = contratacion?.plan_membresia_id
          ? useCobrosStore.getState().planes.find((p) => p.id === contratacion.plan_membresia_id) ?? null
          : null;
        const misReservas = get().agendaReservas.filter((r) => r.alumno_id === id);
        const refDate = get().testAhora ? new Date(get().testAhora!) : new Date();
        const actividadesHabilitadas = resolverActividadesHabilitadas({
          contrataciones: contratacion ? [contratacion] : [],
          membresia: contratacion,
          plan,
          ahora: refDate,
        });
        set({
          membresia: contratacion,
          plan,
          contratacionesAlumno: contratacion ? [contratacion] : [],
          actividadesAlumno: [],
          actividadesHabilitadas,
          misReservas,
        });
      },
      setTestAhora: (fechaIso: string | null) => {
        set({ testAhora: fechaIso });
      },

      cargando: false,
      clasesHoyCargadas: false,
      cargandoClasesHoy: false,
      accionEnCurso: null,
      error: null,
      errorCargaClases: false,
      aviso: null,

      cargarClasesAlumno: (opciones?: { forzar?: boolean }) => {
        // Una lectura idéntica ya en curso se comparte en vez de repetirse en paralelo.
        if (cargaClasesEnCurso) return cargaClasesEnCurso;
        const carga = (async () => {
          const ahora = get().testAhora ? new Date(get().testAhora!) : new Date();
          const { inicio } = semanaEnCurso();
          const isOnline = useOfflineQueueStore.getState().isOnline;

          const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
          if (isOnline && typeof supabase?.from === "function") {
            // Datos frescos del mismo alumno (y el store no fue reseteado desde entonces): no se relee.
            const fresco = (id: string) =>
              opciones?.forzar !== true &&
              !!ultimaCargaClases &&
              ultimaCargaClases.userId === id &&
              ultimaCargaClases.actualizadoAt === get().actualizadoAt &&
              Date.now() - ultimaCargaClases.ms < CLASES_FRESCURA_MS;
            // OPT-11 (e2): igual que el plan (slice-plan), `sync_alumno` sale con el id local (sin red) y
            // se suma al pedido en curso; la validación en vivo corre en paralelo y decide si se usa.
            let idLocal: string | null = getStorageUser();
            if (!idLocal) {
              try {
                idLocal = (await supabase.auth.getSession()).data?.session?.user?.id ?? null;
              } catch {
                idLocal = null;
              }
            }
            const syncTemprano =
              idLocal && !fresco(idLocal) ? sincronizarAlumno(idLocal, { reusar: opciones?.forzar !== true }) : null;
            const userId = await getAuthenticatedUserId();
            if (userId) {
              if (fresco(userId)) {
                return;
              }
              const { desde, hasta } = rangoClasesAlumno(ahora);
              // Arma el estado de clases con los datos del alumno (de `sync_alumno` o de las lecturas).
              const aplicarDatosClases = (datos: {
                clasesReales: Clase[];
                reservasReales: Reserva[];
                contratacionesReales: Contratacion[];
                actividadesReales: AlumnoActividad[];
                planesPorId: Record<string, PlanMembresia>;
                resumen: ResumenClasesAlumno | null;
                versionSync: string | null;
              }) => {
                const { clasesReales, reservasReales, contratacionesReales, actividadesReales, planesPorId, resumen } = datos;
                const contratacionReal =
                  contratacionesReales.find(
                    (c) =>
                      c.plan_membresia_id !== null &&
                      c.estado !== "VENCIDA" &&
                      c.estado !== "EN_PAUSA",
                  ) ??
                  contratacionesReales[0] ??
                  null;
                const planReal =
                  (contratacionReal?.plan_membresia_id &&
                    planesPorId[contratacionReal.plan_membresia_id]) ||
                  null;

                const actividadesHabilitadas = resolverActividadesHabilitadas({
                  contrataciones: contratacionesReales,
                  planesPorId,
                  actividadesAlumno: actividadesReales,
                  membresia: contratacionReal,
                  plan: planReal,
                });

                const agendaReservasReales: ReservaAgenda[] = reservasReales.map((r) => ({
                  ...r,
                  alumno_nombre: "Vos",
                }));

                let resumenClases = get().resumenClases;
                const feedbacksMerged: Record<string, SensacionClase> = {
                  ...get().feedbacksPorReserva,
                };
                if (resumen) {
                  for (const item of resumen.asistencias) {
                    if (item.sensacion !== null) {
                      feedbacksMerged[item.reserva_id] = item.sensacion;
                    }
                  }
                  // Respetar respuestas encoladas offline aún no sincronizadas
                  for (const ev of useOfflineQueueStore.getState().pendingEvents) {
                    if (ev.action === "FEEDBACK_CLASE") {
                      const p = ev.payload as { reservaId?: string; sensacion?: SensacionClase };
                      if (p.reservaId && p.sensacion) {
                        feedbacksMerged[p.reservaId] = p.sensacion;
                      }
                    }
                  }
                  resumenClases = {
                    ...resumen,
                    asistencias: resumen.asistencias.map((item) => ({
                      ...item,
                      sensacion: feedbacksMerged[item.reserva_id] ?? item.sensacion,
                    })),
                  };
                }

                const actualizadoAt = new Date().toISOString();
                set({
                  semanaInicio: inicio.toISOString(),
                  clases: clasesReales,
                  misReservas: reservasReales,
                  agendaReservas: agendaReservasReales,
                  membresia: contratacionReal,
                  plan: planReal,
                  contratacionesAlumno: contratacionesReales,
                  actividadesAlumno: actividadesReales,
                  actividadesHabilitadas,
                  sinCupo: [],
                  resumenClases,
                  feedbacksPorReserva: feedbacksMerged,
                  actualizadoAt,
                  cargando: false,
                  error: null,
                  errorCargaClases: false,
                  versionSyncClases: datos.versionSync ? { usuario: userId, version: datos.versionSync } : get().versionSyncClases,
                });
                ultimaCargaClases = { userId, ms: Date.now(), actualizadoAt };
              };

              // GOZS-1442: 1 viaje compartido con el plan (`sync_alumno`); el bloque vuelve solo si cambió.
              // Sin la RPC (PGRST202) o sin el bloque (rango inválido), se leen las tablas como antes.
              const sync =
                syncTemprano && idLocal === userId
                  ? await syncTemprano
                  : await sincronizarAlumno(userId, { reusar: opciones?.forzar !== true });
              const bloque =
                sync.ok &&
                bloqueValido<BloqueClasesSync>(sync.datos.clases, ["resumen", "clases", "reservas", "contrataciones", "actividades", "planesMembresia"])
                  ? sync.datos.clases!
                  : null;
              const versionPrevia = get().versionSyncClases;
              const actualizadoPrevio = get().actualizadoAt;
              if (
                bloque?.sinCambios &&
                actualizadoPrevio &&
                versionPrevia?.usuario === userId &&
                versionPrevia.version === bloque.version
              ) {
                set({ cargando: false, error: null, errorCargaClases: false });
                ultimaCargaClases = { userId, ms: Date.now(), actualizadoAt: actualizadoPrevio };
                return;
              }
              if (bloque && !bloque.sinCambios) {
                const planesPorId: Record<string, PlanMembresia> = {};
                for (const p of bloque.planesMembresia ?? []) planesPorId[p.id] = p;
                aplicarDatosClases({
                  clasesReales: bloque.clases ?? [],
                  reservasReales: bloque.reservas ?? [],
                  contratacionesReales: bloque.contrataciones ?? [],
                  actividadesReales: bloque.actividades ?? [],
                  planesPorId,
                  resumen: bloque.resumen ? normalizarResumenClasesAlumno(bloque.resumen) : null,
                  versionSync: bloque.version,
                });
                return;
              }

              try {
                // Disparar rpc/resumen_clases_alumno en paralelo con la tanda de 4 tablas
                // (no depende de ellas; antes esperaba en cascada serial después de planes_membresia).
                const resumenPromise: Promise<ResumenClasesAlumno | null> =
                  typeof supabase?.rpc === "function"
                    ? obtenerResumenClasesAlumno(null, supabase).catch(() => null)
                    : Promise.resolve(null);

                const [clasesRes, reservasRes, contratacionesRes, actividadesRes] = await Promise.all([
                  supabase
                    .from("clases")
                    .select(COLUMNAS_CLASES_ALUMNO)
                    .gte("inicio", desde.toISOString())
                    .lt("inicio", hasta.toISOString())
                    .order("inicio", { ascending: true }),
                  // GOZS-1671: mismo recorte que `sync_alumno` (clases desde `desde`, sin tope superior).
                  supabase
                    .from("reservas")
                    .select("*, clases!inner(inicio)")
                    .eq("alumno_id", userId)
                    .gte("clases.inicio", desde.toISOString()),
                  supabase
                    .from("contrataciones")
                    .select("*")
                    .eq("alumno_id", userId)
                    .order("created_at", { ascending: false }),
                  supabase.from("alumno_actividades").select("*").eq("alumno_id", userId),
                ]);

                if (
                  !clasesRes.error &&
                  !reservasRes.error &&
                  Array.isArray(clasesRes.data) &&
                  Array.isArray(reservasRes.data)
                ) {
                  const clasesReales = clasesRes.data as Clase[];
                  // `clases` viene solo para filtrar: no se guarda en la reserva.
                  const reservasReales = reservasRes.data.map(({ clases: _clase, ...reserva }) => reserva as Reserva);
                  const contratacionesReales =
                    !contratacionesRes?.error && Array.isArray(contratacionesRes?.data)
                      ? (contratacionesRes.data as Contratacion[])
                      : [];
                  const actividadesReales =
                    !actividadesRes?.error && Array.isArray(actividadesRes?.data)
                      ? (actividadesRes.data as AlumnoActividad[])
                      : [];

                  const planIds = Array.from(
                    new Set(
                      contratacionesReales
                        .map((c) => c.plan_membresia_id)
                        .filter((id): id is string => Boolean(id)),
                    ),
                  );
                  const planesPorId: Record<string, PlanMembresia> = {};
                  if (planIds.length > 0) {
                    try {
                      const planesQuery = supabase.from("planes_membresia").select("*");
                      const planesRes =
                        typeof (planesQuery as any).in === "function"
                          ? await (planesQuery as any).in("id", planIds)
                          : await planesQuery.eq("id", planIds[0]!).maybeSingle();
                      if (!planesRes?.error && planesRes?.data) {
                        const rows = Array.isArray(planesRes.data)
                          ? (planesRes.data as PlanMembresia[])
                          : [planesRes.data as PlanMembresia];
                        for (const p of rows) planesPorId[p.id] = p;
                      }
                    } catch {
                      // Tolerar fallo parcial de lectura de planes
                    }
                  }

                  aplicarDatosClases({
                    clasesReales,
                    reservasReales,
                    contratacionesReales,
                    actividadesReales,
                    planesPorId,
                    resumen: await resumenPromise,
                    versionSync: null,
                  });
                  return;
                }
              } catch {
                // Se trata igual que un error de PostgREST (abajo).
              }
              // Online y autenticado pero la lectura falló: se conserva la caché local,
              // no se marca como carga exitosa y se avisa con opción de reintentar.
              set({ cargando: false, error: MSG_ERROR_CLASES, errorCargaClases: true });
              return;
            }
          }

          // Caché offline-first de sesión real: no pisar reservas reales con dataset demo
          const tieneCacheReal =
            get().misReservas.some((r) => UUID_RE.test(r.id)) ||
            get().clases.some((c) => UUID_RE.test(c.id));
          if (tieneCacheReal) {
            set({ cargando: false });
            return;
          }

          const clases = get().clases;
          const agendaReservas = get().agendaReservas;
          set({
            semanaInicio: inicio.toISOString(),
            clases,
            agendaReservas,
            sinCupo: calcularSinCupo(clases, agendaReservas),
            actualizadoAt: new Date().toISOString(),
            cargando: false,
          });
        })();
        cargaClasesEnCurso = carga;
        void carga.finally(() => {
          if (cargaClasesEnCurso === carga) cargaClasesEnCurso = null;
        });
        return carga;
      },

      subscribeToRealtime: (alumnoId?: string) => {
        const channelName = `${alumnoId ? `clases-reservas-${alumnoId}` : "clases-reservas-global"}-${++secuenciaCanalClases}`;
        // GOZS-1439: el alumno escucha solo sus reservas. `clases` es el calendario común (todos los
        // alumnos necesitan sus cambios) y `feedback_clase` no se escucha: solo lo escribe el propio
        // alumno y no tiene columna por la que filtrar. Studio sigue con el canal global.
        const reservasCfg = alumnoId
          ? { event: "*" as const, schema: "public", table: "reservas", filter: `alumno_id=eq.${alumnoId}` }
          : { event: "*" as const, schema: "public", table: "reservas" };
        // OPT-18: el alumno solo recibe altas y cambios de clases desde el inicio de su rango
        // (fijo al abrir: en una sesión que cruza el mes queda más ancho, nunca más angosto). Las
        // bajas van sin filtro: Postgres Changes no filtra eventos DELETE.
        const clasesCfgs = alumnoId
          ? (() => {
              const testAhora = get().testAhora;
              const desde = rangoClasesAlumno(testAhora ? new Date(testAhora) : new Date()).desde;
              const filter = `inicio=gte.${isoSinMs(desde)}`;
              return [
                { event: "INSERT" as const, schema: "public", table: "clases", filter },
                { event: "UPDATE" as const, schema: "public", table: "clases", filter },
                { event: "DELETE" as const, schema: "public", table: "clases" },
              ];
            })()
          : [{ event: "*" as const, schema: "public", table: "clases" }];

        // GOZS-1670: con el mes a la vista, sus clases no están en `clases` (no se leyeron sus reservas).
        const claseConocida = (id: string) =>
          get().clases.find((c) => c.id === id) ??
          (!alumnoId && get().rangoMes ? get().agendaMes?.clases.find((c) => c.id === id) : undefined);

        // OPT-18 (Studio): invalidar la caché de agenda solo en los rangos de la clase afectada.
        const invalidarPorClaseId = (claseId: string | null | undefined) => {
          if (alumnoId) return;
          const clase = claseId ? claseConocida(claseId) : undefined;
          const intervalo = intervaloDeClase(clase);
          invalidarCacheAgendaPorIntervalos(intervalo ? [intervalo] : null);
        };
        const invalidarPorReservaId = (reservaId: string | null | undefined) => {
          if (alumnoId) return;
          const reserva = reservaId ? get().agendaReservas.find((r) => r.id === reservaId) : undefined;
          invalidarPorClaseId(reserva?.clase_id);
        };

        // OPT-18: la ráfaga de eventos de `clases` se aplica en un solo `set` (último evento por id).
        const pendientesClases = new Map<string, { borrar: true } | { borrar: false; fila: Clase }>();
        let timerClases: ReturnType<typeof setTimeout> | null = null;
        let cerradoClases = false;
        const aplicarClasesPendientes = () => {
          timerClases = null;
          if (cerradoClases || pendientesClases.size === 0) return;
          const lote = [...pendientesClases];
          pendientesClases.clear();
          if (!alumnoId) {
            const enMemoria = new Map(
              [...(get().agendaMes?.clases ?? []), ...get().clases].map((c) => [c.id, c] as const),
            );
            const intervalos: Array<[number, number]> = [];
            let desconocida = false;
            for (const [id, cambio] of lote) {
              const previo = intervaloDeClase(enMemoria.get(id));
              const nuevo = cambio.borrar ? null : intervaloDeClase(cambio.fila);
              if (previo) intervalos.push(previo);
              if (nuevo) intervalos.push(nuevo);
              if (!previo && !nuevo) desconocida = true;
            }
            invalidarCacheAgendaPorIntervalos(desconocida ? null : intervalos);
          }
          set((state) => {
            const porId = new Map(state.clases.map((c) => [c.id, c] as const));
            for (const [id, cambio] of lote) {
              if (cambio.borrar) porId.delete(id);
              else porId.set(id, cambio.fila);
            }
            // Las existentes conservan su orden; las nuevas van al final, como antes.
            const clases: Clase[] = [];
            for (const c of state.clases) {
              const actual = porId.get(c.id);
              if (actual) {
                clases.push(actual);
                porId.delete(c.id);
              }
            }
            // GOZS-1670: con el mes a la vista, una clase nueva entra solo al mes: en `clases` quedaría sin
            // sus reservas, y Semana la mostraría vacía hasta releer.
            if (alumnoId || !state.rangoMes) clases.push(...porId.values());
            if (alumnoId || !state.agendaMes) return { clases };
            const { agendaMes } = state;
            const cambiadas = lote.flatMap(([, c]) =>
              !c.borrar && claseSolapaRango(c.fila, agendaMes.rango) ? [c.fila] : [],
            );
            const idsLote = new Set(lote.map(([id]) => id));
            return {
              clases,
              agendaMes: {
                ...agendaMes,
                clases: mergeClasesOrdenadas(agendaMes.clases.filter((c) => !idsLote.has(c.id)), cambiadas),
              },
            };
          });
        };
        const alEventoClase = (payload: any) => {
          if (cerradoClases) return;
          const eventType = payload?.eventType as string | undefined;
          const newRow = payload?.new as Clase | undefined;
          const oldRow = payload?.old as Partial<Clase> | undefined;
          if (eventType === "DELETE" && oldRow?.id) {
            pendientesClases.set(oldRow.id, { borrar: true });
          } else if (newRow?.id) {
            pendientesClases.set(newRow.id, { borrar: false, fila: newRow });
          } else {
            return;
          }
          if (!timerClases) timerClases = setTimeout(aplicarClasesPendientes, CLASES_REALTIME_AGRUPAR_MS);
        };

        // ADR-007 T07 (GOZS-1545): el canal (y el SDK) se abren en idle, fuera del primer paint;
        // un unmount o SIGNED_OUT antes del idle cancela sin abrir el WebSocket.
        if (!alumnoId) agendaALaVista += 1;
        const cancelarRealtime = programarRealtimeResync({
          conectar: async () => {
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (typeof supabase?.channel !== "function") return { desuscribir: () => {} };
        let canal = supabase
          .channel(channelName)
          .on(
            "postgres_changes",
            reservasCfg,
            (payload: any) => {
              const eventType = payload?.eventType as string | undefined;
              const newRow = payload?.new as Reserva | undefined;
              const oldRow = payload?.old as Partial<Reserva> | undefined;
              if (!alumnoId) {
                invalidarPorClaseId(newRow?.clase_id ?? oldRow?.clase_id ?? get().agendaReservas.find((r) => r.id === oldRow?.id)?.clase_id);
              }

              if (eventType === "DELETE" && oldRow?.id) {
                set((state) => ({
                  misReservas: state.misReservas.filter((r) => r.id !== oldRow.id),
                  agendaReservas: state.agendaReservas.filter((r) => r.id !== oldRow.id),
                }));
                return;
              }

              if (!newRow?.id) return;
              if (alumnoId && newRow.alumno_id !== alumnoId) return;

              const nombre = resolverNombreAlumno(newRow.alumno_id);
              const reservaAgenda: ReservaAgenda = { ...newRow, alumno_nombre: nombre };

              set((state) => {
                const existsMis = state.misReservas.some((r) => r.id === newRow.id);
                const misReservas =
                  !alumnoId || newRow.alumno_id === alumnoId
                    ? existsMis
                      ? state.misReservas.map((r) => (r.id === newRow.id ? newRow : r))
                      : [...state.misReservas, newRow]
                    : state.misReservas;

                // GOZS-1670: con el mes a la vista, una reserva de una clase que no está en `clases` no se
                // suma: quedaría como la única de esa clase. La semana la trae al leerse con detalle.
                if (!alumnoId && state.rangoMes && !state.clases.some((c) => c.id === newRow.clase_id)) return { misReservas };

                const existsAgenda = state.agendaReservas.some((r) => r.id === newRow.id);
                const agendaReservas = existsAgenda
                  ? state.agendaReservas.map((r) =>
                      r.id === newRow.id
                        ? { ...newRow, alumno_nombre: r.alumno_nombre || nombre }
                        : r,
                    )
                  : [...state.agendaReservas, reservaAgenda];

                return { misReservas, agendaReservas };
              });

              if (!claseConocida(newRow.clase_id)) {
                if (alumnoId) {
                  void get().cargarClasesAlumno({ forzar: true });
                } else {
                  // OPT-18: con el rango visible (`obtener_agenda_rango`), no la lectura sin rango.
                  const { rangoMes, rangoAgenda } = get();
                  void (rangoMes
                    ? get().cargarAgenda(rangoMes, { detalle: false })
                    : get().cargarAgenda(rangoAgenda ?? undefined));
                }
              }
            },
          );
        for (const cfg of clasesCfgs) canal = canal.on("postgres_changes", cfg, alEventoClase);
        if (!alumnoId) {
          canal = canal
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "feedback_clase" },
            (payload: any) => {
              const eventType = payload?.eventType as string | undefined;
              const newRow = payload?.new as Partial<FeedbackClase> | undefined;
              const oldRow = payload?.old as Partial<FeedbackClase> | undefined;
              invalidarPorReservaId(newRow?.reserva_id ?? oldRow?.reserva_id);
              if (eventType === "DELETE" && oldRow?.reserva_id) {
                set((state) => {
                  const next = { ...state.feedbacksPorReserva };
                  delete next[oldRow.reserva_id!];
                  return { feedbacksPorReserva: next };
                });
                return;
              }
              if (newRow?.reserva_id && newRow.sensacion) {
                set((state) => ({
                  feedbacksPorReserva: {
                    ...state.feedbacksPorReserva,
                    [newRow.reserva_id!]: newRow.sensacion!,
                  },
                }));
              }
            },
          );
        }
        const channel = canal.subscribe();
        return {
          desuscribir: () => {
            if (typeof supabase?.removeChannel === "function") {
              void supabase.removeChannel(channel);
            }
          },
        };
          },
        });

        return () => {
          if (!alumnoId) {
            agendaALaVista = Math.max(0, agendaALaVista - 1);
            if (agendaALaVista === 0) cancelarRevalidacionAgenda();
          }
          cerradoClases = true;
          if (timerClases) clearTimeout(timerClases);
          timerClases = null;
          pendientesClases.clear();
          cancelarRealtime();
        };
      },

      cargarClasesHoyStudio: (fechaReferencia?: Date | string) => {
        if (cargaClasesHoyEnCurso) return cargaClasesHoyEnCurso;
        const carga = (async () => {
          const base = fechaReferencia
            ? new Date(fechaReferencia)
            : get().testAhora
              ? new Date(get().testAhora!)
              : new Date();
          const hoyClave = claveDia(base);
          const rangoHoy = rangoDeClavesAgenda(hoyClave, hoyClave);
          const isOnline = useOfflineQueueStore.getState().isOnline;
          const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
          if (!isOnline || typeof supabase?.from !== "function") {
            set({ cargandoClasesHoy: false, clasesHoyCargadas: true });
            return;
          }

          const userId = await getAuthenticatedUserId();
          if (!userId) {
            set({ cargandoClasesHoy: false, clasesHoyCargadas: true });
            return;
          }

          const ahoraMs = Date.now();
          // Si Agenda ya leyó recientemente un rango que cubre hoy (o ya leímos hoy), no repetimos red.
          const entradaAgenda = buscarEntradaFrescaQueCubra(rangoHoy, userId, ahoraMs);
          if (
            entradaAgenda ||
            (ultimaCargaClasesHoy &&
              ultimaCargaClasesHoy.userId === userId &&
              ultimaCargaClasesHoy.clave === hoyClave &&
              ahoraMs >= ultimaCargaClasesHoy.ms &&
              ahoraMs - ultimaCargaClasesHoy.ms < AGENDA_FRESCURA_MS)
          ) {
            if (entradaAgenda) {
              set((state) => {
                const existentesHoy = state.clases.some((c) => claveDia(c.inicio) === hoyClave);
                if (existentesHoy || state.clasesHoyCargadas) {
                  return { cargandoClasesHoy: false, clasesHoyCargadas: true };
                }
                const clasesHoyEntrada = entradaAgenda.clases.filter((c) => claveDia(c.inicio) === hoyClave);
                const idsHoy = new Set(clasesHoyEntrada.map((c) => c.id));
                const reservasHoyEntrada = entradaAgenda.agendaReservas.filter((r) => idsHoy.has(r.clase_id));
                return {
                  clases: mergeClasesOrdenadas(state.clases, clasesHoyEntrada),
                  agendaReservas: [
                    ...state.agendaReservas.filter((r) => !idsHoy.has(r.clase_id)),
                    ...reservasHoyEntrada,
                  ],
                  cargandoClasesHoy: false,
                  clasesHoyCargadas: true,
                };
              });
            } else {
              set({ cargandoClasesHoy: false, clasesHoyCargadas: true });
            }
            return;
          }

          set({ cargandoClasesHoy: true });
          try {
            const minInicio = inicioMinimoConsultaAgenda(rangoHoy);
            const res = await supabase
              .from("clases")
              .select("*, reservas(id, clase_id, alumno_id, estado, created_at, updated_at)")
              .gte("inicio", minInicio)
              .lt("inicio", rangoHoy.hasta)
              .order("inicio", { ascending: true });

            if (!res.error && Array.isArray(res.data)) {
              const filas = res.data as Array<Clase & { reservas?: Array<Reserva> | null }>;
              const clasesHoy: Clase[] = [];
              const reservasHoy: ReservaAgenda[] = [];
              for (const fila of filas) {
                const { reservas: reservasAnidadas, ...clase } = fila;
                if (!claseSolapaRango(clase, rangoHoy) || claveDia(clase.inicio) !== hoyClave) continue;
                clasesHoy.push(clase as Clase);
                for (const r of reservasAnidadas ?? []) {
                  if (r.estado === "CANCELADO") continue;
                  reservasHoy.push({
                    id: r.id,
                    clase_id: r.clase_id,
                    alumno_id: r.alumno_id,
                    estado: r.estado,
                    created_at: r.created_at,
                    updated_at: r.updated_at,
                    alumno_nombre: resolverNombreAlumno(r.alumno_id),
                  });
                }
              }

              set((state) => fusionarClasesHoy(state, hoyClave, clasesHoy, reservasHoy));
              ultimaCargaClasesHoy = { userId, clave: hoyClave, ms: Date.now() };
              return;
            }
          } catch {
            // Silencioso: no inventar clases en modo real
          }
          set({ cargandoClasesHoy: false, clasesHoyCargadas: true });
        })();
        cargaClasesHoyEnCurso = carga;
        void carga.finally(() => {
          if (cargaClasesHoyEnCurso === carga) cargaClasesHoyEnCurso = null;
        });
        return carga;
      },

      cargarResumenClases: async () => {
        const isOnline = useOfflineQueueStore.getState().isOnline;
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (!isOnline || typeof supabase?.rpc !== "function") return;
        const userId = await getAuthenticatedUserId();
        if (!userId) return;
        try {
          const resumen = await obtenerResumenClasesAlumno(null, supabase);
          const feedbacksMerged: Record<string, SensacionClase> = {
            ...get().feedbacksPorReserva,
          };
          for (const item of resumen.asistencias) {
            if (item.sensacion !== null) {
              feedbacksMerged[item.reserva_id] = item.sensacion;
            }
          }
          for (const ev of useOfflineQueueStore.getState().pendingEvents) {
            if (ev.action === "FEEDBACK_CLASE") {
              const p = ev.payload as { reservaId?: string; sensacion?: SensacionClase };
              if (p.reservaId && p.sensacion) {
                feedbacksMerged[p.reservaId] = p.sensacion;
              }
            }
          }
          set({
            resumenClases: {
              ...resumen,
              asistencias: resumen.asistencias.map((item) => ({
                ...item,
                sensacion: feedbacksMerged[item.reserva_id] ?? item.sensacion,
              })),
            },
            feedbacksPorReserva: feedbacksMerged,
          });
        } catch {
          // Mantener resumen persistido offline
        }
      },

      responderFeedbackClase: async (reservaId, sensacion) => {
        const prevFeedback = get().feedbacksPorReserva[reservaId];
        const prevResumen = get().resumenClases;

        set((state) => ({
          feedbacksPorReserva: {
            ...state.feedbacksPorReserva,
            [reservaId]: sensacion,
          },
          resumenClases: state.resumenClases
            ? {
                ...state.resumenClases,
                asistencias: state.resumenClases.asistencias.map((a) =>
                  a.reserva_id === reservaId ? { ...a, sensacion } : a,
                ),
              }
            : null,
        }));

        if (!UUID_RE.test(reservaId)) {
          return { ok: true };
        }

        const queue = useOfflineQueueStore.getState();
        const encolar = () => {
          const eventId = `feedback-${reservaId}`;
          queue.removeEvent(eventId);
          queue.enqueueEvent({
            id: eventId,
            action: "FEEDBACK_CLASE",
            payload: { reservaId, sensacion },
          });
        };

        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (!queue.isOnline || typeof supabase?.from !== "function") {
          encolar();
          return { ok: true, queued: true };
        }

        const userId = await getAuthenticatedUserId();
        if (!userId) {
          encolar();
          return { ok: true, queued: true };
        }

        try {
          await guardarFeedbackClase({ reservaId, sensacion }, supabase);
          queue.removeEvent(`feedback-${reservaId}`);
          return { ok: true };
        } catch (err: any) {
          const code = typeof err?.code === "string" ? err.code : "";
          if (code === "23514" || code === "23503" || code === "42501") {
            set((state) => {
              const nextFeedbacks = { ...state.feedbacksPorReserva };
              if (prevFeedback !== undefined) nextFeedbacks[reservaId] = prevFeedback;
              else delete nextFeedbacks[reservaId];
              return {
                feedbacksPorReserva: nextFeedbacks,
                resumenClases: prevResumen,
              };
            });
            return {
              ok: false,
              error: extraerMensajeRpcError(err, "No pudimos guardar tu devolución."),
            };
          }
          encolar();
          return { ok: true, queued: true };
        }
      },

      guardarNotaClase: async (claseId, nota) => {
        const isOnline = useOfflineQueueStore.getState().isOnline;
        if (!isOnline) {
          set({ error: MENSAJE_SIN_SENAL });
          return false;
        }

        const claseExistente = get().clases.find((c) => c.id === claseId);
        if (!claseExistente) {
          set({ error: MENSAJES_ERROR.P0002 });
          return false;
        }

        const notaLimpia = nota?.trim() ? nota.trim() : null;
        if (notaLimpia && notaLimpia.length > MAX_LARGO_NOTA_CLASE) {
          set({
            error: `La nota no puede superar los ${MAX_LARGO_NOTA_CLASE} caracteres.`,
          });
          return false;
        }

        let claseActualizada: Clase = {
          ...claseExistente,
          nota: notaLimpia,
          updated_at: new Date().toISOString(),
        };

        const userId = await getAuthenticatedUserId();
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (userId && UUID_RE.test(claseId) && typeof supabase?.from === "function") {
          try {
            claseActualizada = await actualizarNotaClase(
              { claseId, nota: notaLimpia },
              supabase,
            );
          } catch (err: any) {
            set({
              error: extraerMensajeRpcError(err, "No pudimos guardar la nota de la clase."),
              aviso: null,
            });
            return false;
          }
        }

        invalidarCacheAgenda();
        set({
          clases: get().clases.map((c) => (c.id === claseId ? claseActualizada : c)),
          aviso: notaLimpia ? "Nota guardada" : "Nota eliminada",
          error: null,
        });
        return true;
      },

      reservar: async (claseId) => {
        const isOnline = useOfflineQueueStore.getState().isOnline;
        if (!isOnline) {
          set({ accionEnCurso: null, error: MENSAJE_SIN_SENAL });
          return;
        }

        set({ accionEnCurso: claseId, error: null, aviso: null });
        const userId = await getAuthenticatedUserId();

        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (userId && UUID_RE.test(claseId)) {
          try {
            const { data, error } = await supabase.rpc("reservar_clase", {
              p_clase_id: claseId,
            });
            if (error) {
              set({
                accionEnCurso: null,
                error: extraerMensajeRpcError(error, "No pudimos completar tu reserva."),
              });
              return;
            }
            const row = Array.isArray(data) ? data[0] : data;
            const reservaId = row?.reserva_id ?? `res-${Date.now()}`;
            const ahoraIso = new Date().toISOString();
            const nuevaReserva: ReservaAgenda = {
              id: reservaId,
              clase_id: claseId,
              alumno_id: userId,
              alumno_nombre: "Vos",
              estado: "ANOTADO",
              created_at: ahoraIso,
              updated_at: ahoraIso,
            };
            const clase = get().clases.find((c) => c.id === claseId);
            const nuevaAgenda = [
              ...get().agendaReservas.filter((r) => r.id !== reservaId),
              nuevaReserva,
            ];
            const nuevasMis = [
              ...get().misReservas.filter((r) => r.id !== reservaId),
              nuevaReserva,
            ];
            invalidarCacheAgenda();
            set({
              agendaReservas: nuevaAgenda,
              misReservas: nuevasMis,
              sinCupo: recalcularSinCupoClase(get().sinCupo, clase, nuevaAgenda),
              accionEnCurso: null,
              aviso: row?.aviso || "Reserva confirmada.",
              error: null,
            });
            return;
          } catch (err: any) {
            set({
              accionEnCurso: null,
              error: err?.message || "No pudimos completar tu reserva.",
            });
            return;
          }
        }

        // Fallback controlado para entorno de test/demo sin sesión Supabase real
        const ahoraMs = get().testAhora ? new Date(get().testAhora!).getTime() : Date.now();
        const hoyStr = new Date(ahoraMs).toISOString().split("T")[0]!;

        const alumnoId = get().demoAlumnoId;
        const alumno = useCoachStudioStore.getState().alumnos.find((a) => a.id === alumnoId);
        const clase = get().clases.find((c) => c.id === claseId);

        if (!clase) {
          set({ accionEnCurso: null, error: MENSAJES_ERROR.P0002 });
          return;
        }
        if (clase.estado === "CANCELADA") {
          set({ accionEnCurso: null, error: MENSAJES_ERROR.GZ007 });
          return;
        }
        if (new Date(clase.inicio).getTime() <= ahoraMs) {
          set({ accionEnCurso: null, error: MENSAJES_ERROR.GZ006 });
          return;
        }

        const contratacion = get().membresia;
        const plan = get().plan;
        if (!contratacion || !plan) {
          set({ accionEnCurso: null, error: MENSAJES_ERROR.GZ004 });
          return;
        }

        if (contratacion.estado === "VENCIDA" || (contratacion.fecha_fin && contratacion.fecha_fin < hoyStr)) {
          set({ accionEnCurso: null, error: MENSAJES_ERROR.GZ004 });
          return;
        }
        if (contratacion.fecha_inicio && contratacion.fecha_inicio > hoyStr) {
          set({ accionEnCurso: null, error: MENSAJES_ERROR.GZ004 });
          return;
        }

        if (plan.cantidad_actividades === 1 && contratacion.actividad && contratacion.actividad !== clase.actividad) {
          set({ accionEnCurso: null, error: MENSAJES_ERROR.GZ003 });
          return;
        }

        const yaAnotado = get().misReservas.some(
          (r) => r.clase_id === claseId && r.estado !== "CANCELADO",
        );
        if (yaAnotado) {
          set({ accionEnCurso: null, error: MENSAJES_ERROR.GZ008 });
          return;
        }

        if (plan.limite_semanal !== null) {
          const usadas = new Set(
            get()
              .misReservas.filter((r) => ocupaCupo(r))
              .map((r) => r.clase_id),
          ).size;
          if (usadas >= plan.limite_semanal) {
            set({ accionEnCurso: null, error: MENSAJES_ERROR.GZ002 });
            return;
          }
        }

        if (clase.capacidad !== null) {
          const ocupados = get().agendaReservas.filter(
            (r) => r.clase_id === claseId && ocupaCupo(r),
          ).length;
          if (ocupados >= clase.capacidad) {
            set({
              accionEnCurso: null,
              error: MENSAJES_ERROR.GZ001,
              sinCupo: [...new Set([...get().sinCupo, claseId])],
            });
            return;
          }
        }

        const nuevaReserva: ReservaAgenda = {
          id: `demo-res-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          clase_id: claseId,
          alumno_id: alumnoId,
          alumno_nombre: alumno?.nombre_completo ?? "Alumno",
          estado: "ANOTADO",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        const nuevaAgenda = [...get().agendaReservas, nuevaReserva];
        const nuevasMis = [...get().misReservas, nuevaReserva];

        set({
          agendaReservas: nuevaAgenda,
          misReservas: nuevasMis,
          sinCupo: recalcularSinCupoClase(get().sinCupo, clase, nuevaAgenda),
          accionEnCurso: null,
          error: null,
        });
      },

      cancelarReserva: async (reservaId) => {
        const isOnline = useOfflineQueueStore.getState().isOnline;
        if (!isOnline) {
          set({ accionEnCurso: null, error: MENSAJE_SIN_SENAL });
          return;
        }

        set({ accionEnCurso: reservaId, error: null, aviso: null });
        const userId = await getAuthenticatedUserId();

        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (userId && UUID_RE.test(reservaId)) {
          try {
            const { data, error } = await supabase.rpc("cancelar_reserva", {
              p_reserva_id: reservaId,
            });
            if (error) {
              set({
                accionEnCurso: null,
                error: extraerMensajeRpcError(error, "No pudimos cancelar tu reserva."),
              });
              return;
            }
            const updated = (data as Reserva | null) ?? null;
            const claseId = updated?.clase_id ?? get().misReservas.find((r) => r.id === reservaId)?.clase_id;
            invalidarCacheAgenda();
            set({
              agendaReservas: get().agendaReservas.map((r) =>
                r.id === reservaId ? { ...r, ...(updated ?? {}), estado: "CANCELADO" as const } : r,
              ),
              misReservas: get().misReservas.map((r) =>
                r.id === reservaId ? { ...r, ...(updated ?? {}), estado: "CANCELADO" as const } : r,
              ),
              sinCupo: claseId ? get().sinCupo.filter((id) => id !== claseId) : get().sinCupo,
              accionEnCurso: null,
              aviso: "Reserva cancelada.",
              error: null,
            });
            return;
          } catch (err: any) {
            set({
              accionEnCurso: null,
              error: err?.message || "No pudimos cancelar tu reserva.",
            });
            return;
          }
        }

        const ahoraMs = get().testAhora ? new Date(get().testAhora!).getTime() : Date.now();
        const reserva = get().agendaReservas.find((r) => r.id === reservaId);
        if (!reserva) {
          set({ accionEnCurso: null, error: MENSAJES_ERROR.P0002 });
          return;
        }
        if (reserva.estado !== "ANOTADO") {
          set({ accionEnCurso: null, error: MENSAJES_ERROR.GZ009 });
          return;
        }
        const clase = get().clases.find((c) => c.id === reserva.clase_id);
        if (clase && new Date(clase.inicio).getTime() <= ahoraMs) {
          set({ accionEnCurso: null, error: MENSAJES_ERROR.GZ006 });
          return;
        }

        set({
          agendaReservas: get().agendaReservas.map((r) =>
            r.id === reservaId ? { ...r, estado: "CANCELADO" as const } : r,
          ),
          misReservas: get().misReservas.map((r) =>
            r.id === reservaId ? { ...r, estado: "CANCELADO" as const } : r,
          ),
          sinCupo: get().sinCupo.filter((id) => id !== reserva.clase_id),
          accionEnCurso: null,
          error: null,
        });
      },

      prefetchAgendaRango: (rango: RangoAgenda) => {
        return get().cargarAgenda(rango, { prefetch: true });
      },

      cargarAgenda: (rangoPedido, opciones) => {
        if (rangoPedido && opciones?.detalle === false) {
          return cargarAgendaMes(rangoPedido, opciones.forzar === true);
        }
        const esPrefetch = opciones?.prefetch === true;
        if (!esPrefetch && rangoPedido) set({ rangoAgenda: rangoPedido, rangoMes: null });
        const rango = rangoPedido ?? get().rangoAgenda;
        const clave = claveRangoAgenda(rango);
        const puedeReusar = Boolean(rangoPedido) && opciones?.forzar !== true;

        const aplicarEntradaLruAlStore = (entrada: EntradaCacheAgenda) => {
          const { inicio } = semanaEnCurso();
          const feedbacksMerged = {
            ...get().feedbacksPorReserva,
            ...entrada.feedbacksPorReserva,
          };
          const actualizadoAt = get().actualizadoAt ?? entrada.actualizadoAt;
          ultimoActualizadoAtAgenda = actualizadoAt;
          set({
            semanaInicio: inicio.toISOString(),
            clases: entrada.clases,
            profesoresPorClase: entrada.profesoresPorClase,
            agendaReservas: entrada.agendaReservas,
            ...(cacheClasesFijas && cacheClasesFijas.userId === entrada.userId
              ? { clasesFijas: cacheClasesFijas.datos }
              : {}),
            sinCupo: entrada.sinCupo,
            feedbacksPorReserva: feedbacksMerged,
            actualizadoAt,
            clasesHoyCargadas: true,
            cargando: false,
            error: null,
          });
          ultimaCargaAgenda = {
            clave: entrada.clave,
            userId: entrada.userId,
            ms: entrada.ms,
            actualizadoAt,
          };
          programarRevalidacionAgenda(
            AGENDA_FRESCURA_MS - (Date.now() - entrada.ms),
            () => {
              if (!get().rangoMes && claveRangoAgenda(get().rangoAgenda) === clave) {
                void get().cargarAgenda(rango ?? undefined, { forzar: true });
              }
            },
          );
        };

        const enCurso = cargasAgendaEnCurso.get(clave);
        if (enCurso) {
          if (esPrefetch) return enCurso;
          return enCurso.then(() => {
            if (claveRangoAgenda(get().rangoAgenda) !== clave) return;
            const entrada = cacheAgendaLru.get(clave);
            if (entrada) {
              if (ultimaCargaAgenda?.clave !== clave) aplicarEntradaLruAlStore(entrada);
              return;
            }
            // GOZS-1407: la lectura a la que se sumó (un prefetch de N+1) falló y no dejó nada en la
            // caché. Sin reintento la grilla quedaba con la semana anterior. Si la que falló era una
            // carga visible, ya dejó su error en el store y no se repite.
            if (ultimaCargaAgenda?.clave !== clave && !get().error) {
              return get().cargarAgenda(rango ?? undefined, { forzar: true });
            }
          });
        }

        const promesa = (async () => {
          const { inicio } = semanaEnCurso();
          const isOnline = useOfflineQueueStore.getState().isOnline;

          const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
          if (isOnline && typeof supabase?.from === "function") {
            const userId = await getAuthenticatedUserId();
            if (userId) {
              // Detectar si el store fue reiniciado externamente (otra sesión o reset en test).
              if (
                ultimoActualizadoAtAgenda !== null &&
                get().actualizadoAt !== ultimoActualizadoAtAgenda
              ) {
                cacheAgendaLru.clear();
                cacheClasesFijas = null;
                ultimaCargaAgenda = null;
                ultimoActualizadoAtAgenda = null;
              }
              // Cambio de usuario: nunca reutilizar cachés de otro entrenador.
              if (ultimaCargaAgenda && ultimaCargaAgenda.userId !== userId) {
                cacheAgendaLru.clear();
                cacheClasesFijas = null;
                ultimaCargaAgenda = null;
                ultimoActualizadoAtAgenda = null;
              }

              if (!rangoPedido || opciones?.forzar === true) {
                invalidarCacheAgenda(rangoPedido ? clave : undefined);
              }

              const ahoraMs = Date.now();
              if (puedeReusar) {
                const entrada = leerDeCacheAgendaLru(clave, userId, ahoraMs);
                if (entrada) {
                  if (!esPrefetch) {
                    aplicarEntradaLruAlStore(entrada);
                  }
                  return;
                }
              }

              if (!esPrefetch) set({ cargando: true });
              try {
                // GOZS-1256: con rango, filtro por `inicio` (desde − margen, hasta) en clases y, vía
                // clases!inner, en reservas y clases_profesores; después se recorta por solapamiento.
                const minInicio = rango ? inicioMinimoConsultaAgenda(rango) : null;
                const enRango = (q: any, columna: string) =>
                  rango ? q.gte(columna, minInicio).lt(columna, rango.hasta) : q;
                const clasesFijasPromise = esPrefetch
                  ? Promise.resolve<ClaseFijaItem[] | null>(null)
                  : obtenerClasesFijasCacheadas(userId, opciones?.forzar === true);
                // GOZS-1407: con rango, clases, reservas, profesores y feedback llegan en 1 viaje
                // (`obtener_agenda_rango`, SECURITY INVOKER). Sin rango (recarga de Realtime), o si la
                // RPC todavía no está desplegada (PGRST202), se leen las tablas como antes.
                const agendaRpc =
                  rango && typeof (supabase as any).rpc === "function"
                    ? await supabase.rpc("obtener_agenda_rango", { p_desde: minInicio!, p_hasta: rango.hasta })
                    : null;
                let clasesRes: { data: unknown; error: { message?: string } | null };
                let reservasJoinRes: { data: unknown; error: { message?: string } | null };
                let profesoresJoinRes: { data: unknown; error: { message?: string } | null };
                let feedbacksIncluidos: AgendaRangoRpc["feedbacks"] | null = null;
                if (agendaRpc && agendaRpc.error?.code !== "PGRST202") {
                  const datos = agendaRpc.data as AgendaRangoRpc | null;
                  const error =
                    agendaRpc.error ??
                    (datos && Array.isArray(datos.clases) ? null : { message: "No pudimos cargar la agenda." });
                  clasesRes = { data: error ? null : datos!.clases, error };
                  reservasJoinRes = { data: datos?.reservas ?? [], error: null };
                  profesoresJoinRes = {
                    data: (datos?.profesores ?? []).map((p) => ({
                      clase_id: p.clase_id,
                      profesor_id: p.profesor_id,
                      perfiles: p.nombre_completo ? { nombre_completo: p.nombre_completo } : null,
                    })),
                    error: null,
                  };
                  feedbacksIncluidos = error ? null : (datos!.feedbacks ?? []);
                } else {
                  [clasesRes, reservasJoinRes, profesoresJoinRes] = await Promise.all([
                    enRango(supabase.from("clases").select("*"), "inicio").order("inicio", { ascending: true }),
                    enRango(
                      supabase
                        .from("reservas")
                        .select(rango ? "*, perfiles(nombre_completo), clases!inner(inicio)" : "*, perfiles(nombre_completo)"),
                      "clases.inicio",
                    ).order("created_at", { ascending: true }),
                    enRango(
                      supabase
                        .from("clases_profesores")
                        .select(
                          rango
                            ? "clase_id, profesor_id, perfiles(nombre_completo), clases!inner(inicio)"
                            : "clase_id, profesor_id, perfiles(nombre_completo)",
                        ),
                      "clases.inicio",
                    ),
                  ]);
                }
                const clasesFijasRes = await clasesFijasPromise;

                if (!clasesRes.error && Array.isArray(clasesRes.data)) {
                  const clasesReales = rango
                    ? (clasesRes.data as Clase[]).filter((c) => claseSolapaRango(c, rango))
                    : (clasesRes.data as Clase[]);
                  const idsEnRango = rango ? new Set(clasesReales.map((c) => c.id)) : null;

                  let reservasData = reservasJoinRes.data as any[] | null;
                  if (reservasJoinRes.error) {
                    let fallbackQuery: any = supabase.from("reservas").select("*");
                    if (idsEnRango) fallbackQuery = fallbackQuery.in("clase_id", [...idsEnRango]);
                    const fallbackRes = await fallbackQuery.order("created_at", { ascending: true });
                    reservasData = !fallbackRes.error && Array.isArray(fallbackRes.data) ? fallbackRes.data : [];
                  }
                  if (idsEnRango) {
                    reservasData = (reservasData ?? []).filter((r) => idsEnRango.has(r.clase_id));
                  }

                  const agendaReservasReales: ReservaAgenda[] = (reservasData ?? [])
                    .filter((r) => r.estado !== "CANCELADO")
                    .map((r) => ({
                      id: r.id,
                      clase_id: r.clase_id,
                      alumno_id: r.alumno_id,
                      estado: r.estado,
                      created_at: r.created_at,
                      updated_at: r.updated_at,
                      alumno_nombre: resolverNombreAlumno(r.alumno_id, r.perfiles),
                    }));

                  const profesoresPorClase: Record<string, ProfesorClaseInfo[]> = {};
                  if (profesoresJoinRes && !profesoresJoinRes.error && Array.isArray(profesoresJoinRes.data)) {
                    for (const row of profesoresJoinRes.data as any[]) {
                      if (!row?.clase_id || !row?.profesor_id) continue;
                      if (idsEnRango && !idsEnRango.has(row.clase_id)) continue;
                      const perfilJoin = Array.isArray(row.perfiles) ? row.perfiles[0] : row.perfiles;
                      const nombre =
                        perfilJoin && typeof perfilJoin.nombre_completo === "string" && perfilJoin.nombre_completo.trim()
                          ? perfilJoin.nombre_completo.trim()
                          : "Entrenador asignado";
                      const lista = profesoresPorClase[row.clase_id] ?? [];
                      if (!lista.some((p) => p.id === row.profesor_id)) {
                        lista.push({ id: row.profesor_id, nombre_completo: nombre });
                      }
                      profesoresPorClase[row.clase_id] = lista;
                    }
                  }

                  const sinCupoReales = calcularSinCupo(clasesReales, agendaReservasReales);
                  const feedbacksDeLaLectura: Record<string, SensacionClase> = {};
                  for (const fb of feedbacksIncluidos ?? []) feedbacksDeLaLectura[fb.reserva_id] = fb.sensacion;
                  const actualizadoAt = new Date().toISOString();
                  const msLectura = Date.now();
                  const entradaNueva: EntradaCacheAgenda | null = rango
                    ? {
                        clave,
                        rango,
                        userId,
                        ms: msLectura,
                        actualizadoAt,
                        clases: clasesReales,
                        profesoresPorClase,
                        agendaReservas: agendaReservasReales,
                        sinCupo: sinCupoReales,
                        feedbacksPorReserva: { ...feedbacksDeLaLectura },
                      }
                    : null;
                  if (entradaNueva) guardarEnCacheAgendaLru(entradaNueva);

                  // La grilla se escribe apenas llegan clases y reservas; el feedback (una consulta
                  // más, que depende de los ids de reserva) la completa después sin frenarla.
                  if (!esPrefetch) {
                    ultimoActualizadoAtAgenda = actualizadoAt;
                    set({
                      semanaInicio: inicio.toISOString(),
                      clases: clasesReales,
                      profesoresPorClase,
                      agendaReservas: agendaReservasReales,
                      ...(clasesFijasRes !== null ? { clasesFijas: clasesFijasRes } : {}),
                      sinCupo: sinCupoReales,
                      // Lo que llegó por Realtime durante la lectura se conserva.
                      ...(feedbacksIncluidos
                        ? { feedbacksPorReserva: { ...get().feedbacksPorReserva, ...feedbacksDeLaLectura } }
                        : {}),
                      actualizadoAt,
                      clasesHoyCargadas: true,
                      cargando: false,
                      error: null,
                    });
                    ultimaCargaAgenda = { clave, userId, ms: msLectura, actualizadoAt };
                  }
                  if (feedbacksIncluidos) return;

                  const reservaIdsReales = agendaReservasReales
                    .map((r) => r.id)
                    .filter((id) => UUID_RE.test(id));
                  if (reservaIdsReales.length > 0 && typeof supabase?.from === "function") {
                    try {
                      const feedbacks = await obtenerFeedbackDeReservas(
                        reservaIdsReales,
                        supabase,
                      );
                      if (feedbacks.length > 0) {
                        if (entradaNueva) {
                          for (const fb of feedbacks) {
                            entradaNueva.feedbacksPorReserva[fb.reserva_id] = fb.sensacion;
                          }
                        }
                        if (!esPrefetch && claveRangoAgenda(get().rangoAgenda) === clave) {
                          set((state) => {
                            const feedbacksPorReserva = { ...state.feedbacksPorReserva };
                            for (const fb of feedbacks) {
                              feedbacksPorReserva[fb.reserva_id] = fb.sensacion;
                            }
                            return { feedbacksPorReserva };
                          });
                        }
                      }
                    } catch {
                      // Tolerar mocks o fallo parcial de lectura de feedback_clase
                    }
                  }
                  return;
                }

                if (clasesRes.error) {
                  invalidarCacheAgenda(clave);
                  if (!esPrefetch) {
                    set({
                      cargando: false,
                      error: clasesRes.error.message || "No pudimos cargar la agenda.",
                    });
                  }
                  return;
                }
              } catch (err: any) {
                invalidarCacheAgenda(clave);
                if (!esPrefetch) {
                  set({
                    cargando: false,
                    error: err?.message || "No pudimos cargar la agenda.",
                  });
                }
                return;
              }
            }
          }

          if (esPrefetch) return;
          // Offline o sin sesión autenticada: preservar caché existente sin inventar datos demo
          const clases = get().clases;
          const agendaReservas = get().agendaReservas;
          set({
            semanaInicio: inicio.toISOString(),
            clases,
            agendaReservas,
            sinCupo: calcularSinCupo(clases, agendaReservas),
            actualizadoAt: new Date().toISOString(),
            cargando: false,
          });
        })();

        cargasAgendaEnCurso.set(clave, promesa);
        void promesa.finally(() => {
          if (cargasAgendaEnCurso.get(clave) === promesa) {
            cargasAgendaEnCurso.delete(clave);
          }
        });
        return promesa;
      },

      marcarAusente: async (reservaId) => {
        const isOnline = useOfflineQueueStore.getState().isOnline;
        const userId = isOnline ? await getAuthenticatedUserId() : null;

        if (!isOnline && UUID_RE.test(reservaId)) {
          set({ error: MENSAJE_SIN_SENAL });
          return;
        }

        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (userId && UUID_RE.test(reservaId)) {
          const { data, error } = await supabase.rpc("marcar_ausente", {
            p_reserva_id: reservaId,
          });
          if (error) {
            set({ error: extraerMensajeRpcError(error, "No pudimos marcar ausente.") });
            return;
          }
          const updated = (data as Reserva | null) ?? null;
          invalidarCacheAgenda();
          set({
            agendaReservas: get().agendaReservas.map((r) =>
              r.id === reservaId ? { ...r, ...(updated ?? {}), estado: "AUSENTE" as const } : r,
            ),
            misReservas: get().misReservas.map((r) =>
              r.id === reservaId ? { ...r, ...(updated ?? {}), estado: "AUSENTE" as const } : r,
            ),
            error: null,
          });
          return;
        }

        const ahoraMs = get().testAhora ? new Date(get().testAhora!).getTime() : Date.now();
        const reserva = get().agendaReservas.find((r) => r.id === reservaId);
        if (!reserva) {
          set({ error: MENSAJES_ERROR.P0002 });
          return;
        }
        const clase = get().clases.find((c) => c.id === reserva.clase_id);
        if (clase && new Date(clase.inicio).getTime() > ahoraMs) {
          set({ error: MENSAJES_ERROR.GZ006 });
          return;
        }
        set({
          agendaReservas: get().agendaReservas.map((r) =>
            r.id === reservaId ? { ...r, estado: "AUSENTE" as const } : r,
          ),
          misReservas: get().misReservas.map((r) =>
            r.id === reservaId ? { ...r, estado: "AUSENTE" as const } : r,
          ),
          error: null,
        });
      },

      eliminarClase: async (claseId) => {
        const clase = get().clases.find((c) => c.id === claseId);
        if (!clase) {
          set({ error: MENSAJES_ERROR.P0002 });
          return false;
        }
        const isOnline = useOfflineQueueStore.getState().isOnline;
        if (!isOnline) {
          set({ error: MENSAJE_SIN_SENAL });
          return false;
        }

        const userId = await getAuthenticatedUserId();
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (userId && UUID_RE.test(claseId)) {
          const { error } = await supabase.rpc("eliminar_clase_vacia", {
            p_clase_id: claseId,
          });
          if (error) {
            set({ error: extraerMensajeRpcError(error, "No pudimos eliminar la clase.") });
            return false;
          }
        }

        invalidarCacheAgenda();
        set({
          clases: get().clases.filter((c) => c.id !== claseId),
          agendaReservas: get().agendaReservas.filter((r) => r.clase_id !== claseId),
          misReservas: get().misReservas.filter((r) => r.clase_id !== claseId),
          sinCupo: get().sinCupo.filter((id) => id !== claseId),
          aviso: "Clase eliminada.",
          error: null,
        });
        return true;
      },

      cancelarClase: async (claseId, motivo, pushearInicio = true) => {
        const clase = get().clases.find((c) => c.id === claseId);
        if (!clase) {
          set({ error: MENSAJES_ERROR.P0002 });
          return false;
        }
        if (clase.estado === "CANCELADA") {
          set({ error: MENSAJES_ERROR.GZ007 });
          return false;
        }

        const isOnline = useOfflineQueueStore.getState().isOnline;
        if (!isOnline) {
          set({ error: MENSAJE_SIN_SENAL });
          return false;
        }

        const inscriptos = get().agendaReservas.filter(
          (r) => r.clase_id === claseId && ocupaCupo(r),
        );

        // GOZS-1703: sin inscriptos también se cancela (queda tachada en la agenda); antes se borraba.
        const isClaseUuid = UUID_RE.test(claseId);
        const userId = await getAuthenticatedUserId();
        let syncedViaRpc = false;

        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (isClaseUuid && isOnline) {
          try {
            const { data, error } = await supabase.rpc("cancelar_clase_con_aviso", {
              p_clase_id: claseId,
              p_motivo: motivo.trim() || null,
              p_pushear_inicio: pushearInicio,
            });
            if (error) {
              if (userId) {
                set({ error: extraerMensajeRpcError(error, "No pudimos cancelar la clase.") });
                return false;
              }
            } else if (data) {
              syncedViaRpc = true;
            }
          } catch (err: any) {
            if (userId) {
              set({ error: err?.message || "No pudimos cancelar la clase." });
              return false;
            }
          }
        }

        invalidarCacheAgenda();
        set({
          clases: get().clases.map((c) =>
            c.id === claseId
              ? { ...c, estado: "CANCELADA" as const, motivo_cancelacion: motivo || null }
              : c,
          ),
          agendaReservas: get().agendaReservas.map((r) =>
            r.clase_id === claseId && r.estado === "ANOTADO"
              ? { ...r, estado: "ANULADO" as const }
              : r,
          ),
          misReservas: get().misReservas.map((r) =>
            r.clase_id === claseId && r.estado === "ANOTADO"
              ? { ...r, estado: "ANULADO" as const }
              : r,
          ),
          aviso: "Clase cancelada.",
          error: null,
        });

        if (syncedViaRpc) {
          sincronizarChatSiHaceFalta(inscriptos.map((r) => r.alumno_id));
        } else {
          const alumnoIds = Array.from(new Set(inscriptos.map((r) => r.alumno_id)));
          const remitente = useChatStore.getState().activeCoachSender || STAFF_COACH_PRINCIPAL;
          const mensajeTexto = buildCancelacionAvisoTexto({
            actividad: clase.actividad,
            inicio: clase.inicio,
            motivo,
          });

          for (const alumnoId of alumnoIds) {
            try {
              useChatStore.getState().sendMessage({
                alumnoId,
                remitente,
                contenido: mensajeTexto,
                requiereLecturaInicio: pushearInicio,
              });
            } catch {
              // si falla o se encola offline, no interrumpe
            }
          }
        }

        return true;
      },

      reactivarClase: async (claseId) => {
        const clase = get().clases.find((c) => c.id === claseId);
        if (!clase) {
          set({ error: MENSAJES_ERROR.P0002 });
          return false;
        }
        if (clase.estado !== "CANCELADA") {
          set({ error: "La clase no está cancelada" });
          return false;
        }

        const isOnline = useOfflineQueueStore.getState().isOnline;
        if (!isOnline) {
          set({ error: MENSAJE_SIN_SENAL });
          return false;
        }

        const userId = await getAuthenticatedUserId();
        let claseReactivada: Clase = {
          ...clase,
          estado: "PROGRAMADA",
          motivo_cancelacion: null,
          updated_at: new Date().toISOString(),
        };

        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (userId && UUID_RE.test(claseId)) {
          const { data, error } = await supabase.rpc("reactivar_clase", {
            p_clase_id: claseId,
          });
          if (error) {
            set({ error: extraerMensajeRpcError(error, "No pudimos reactivar la clase.") });
            return false;
          }
          if (data) {
            claseReactivada = data as Clase;
          }
          sincronizarChatSiHaceFalta(get().agendaReservas.filter((r) => r.clase_id === claseId).map((r) => r.alumno_id));
        }

        const nuevaAgenda = get().agendaReservas.map((r) =>
          r.clase_id === claseId && r.estado === "ANULADO"
            ? { ...r, estado: "ANOTADO" as const, updated_at: new Date().toISOString() }
            : r,
        );
        const nuevasMis = get().misReservas.map((r) =>
          r.clase_id === claseId && r.estado === "ANULADO"
            ? { ...r, estado: "ANOTADO" as const, updated_at: new Date().toISOString() }
            : r,
        );

        invalidarCacheAgenda();
        set({
          clases: get().clases.map((c) => (c.id === claseId ? claseReactivada : c)),
          agendaReservas: nuevaAgenda,
          misReservas: nuevasMis,
          sinCupo: recalcularSinCupoClase(get().sinCupo, claseReactivada, nuevaAgenda),
          aviso: "Clase reactivada. Los alumnos anotados volvieron a su lugar.",
          error: null,
        });

        return true;
      },

      // Métodos Coach Studio (GOZS-184 / GOZS-638)
      crearClase: async (datos) => {
        const isOnline = useOfflineQueueStore.getState().isOnline;
        if (!isOnline) {
          set({ error: MENSAJE_SIN_SENAL });
          throw new Error(MENSAJE_SIN_SENAL);
        }

        const duracion = datos.duracion_minutos ?? 60;
        const capacidad = datos.capacidad !== undefined ? datos.capacidad : null;
        const userId = await getAuthenticatedUserId();

        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (userId) {
          const { data, error } = await supabase.rpc("crear_clases_agenda", {
            p_actividad: datos.actividad,
            p_inicio: datos.inicio,
            p_duracion_minutos: duracion,
            p_capacidad: capacidad,
            p_recurrente: false,
          });
          if (error) {
            const msg = extraerMensajeRpcError(error, "No pudimos crear la clase.");
            set({ error: msg });
            throw new Error(msg);
          }
          const creadas = (Array.isArray(data) ? data : data ? [data] : []) as Clase[];
          const primera = creadas[0];
          if (!primera) {
            const msg = "No se generó ninguna clase en la agenda.";
            set({ error: msg });
            throw new Error(msg);
          }
          invalidarCacheAgenda();
          set({
            clases: mergeClasesOrdenadas(get().clases, creadas),
            agendaMes: sumarAlMes(get().agendaMes, creadas),
            aviso: "Clase creada.",
            error: null,
          });
          return primera;
        }

        const nuevaClase: Clase = {
          id: `demo-clase-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          horario_id: null,
          actividad: datos.actividad,
          inicio: datos.inicio,
          duracion_minutos: duracion,
          capacidad,
          estado: "PROGRAMADA",
          motivo_cancelacion: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        set({
          clases: mergeClasesOrdenadas(get().clases, [nuevaClase]),
          aviso: "Clase creada.",
          error: null,
        });
        return nuevaClase;
      },

      crearClasesRecurrentes: async (datos) => {
        const isOnline = useOfflineQueueStore.getState().isOnline;
        if (!isOnline) {
          set({ error: MENSAJE_SIN_SENAL });
          throw new Error(MENSAJE_SIN_SENAL);
        }

        const duracion = datos.duracion_minutos ?? 60;
        const capacidad = datos.capacidad !== undefined ? datos.capacidad : null;
        const userId = await getAuthenticatedUserId();

        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (userId) {
          const { data, error } = await supabase.rpc("crear_clases_agenda", {
            p_actividad: datos.actividad,
            p_duracion_minutos: duracion,
            p_capacidad: capacidad,
            p_recurrente: true,
            p_dias_semana: datos.dias_semana,
            p_hora_inicio: datos.hora_inicio,
            p_fecha_inicio: datos.fecha_inicio,
            p_fecha_fin: datos.fecha_fin ?? null,
            p_semanas: datos.semanas ?? 4,
          });
          if (error) {
            const msg = extraerMensajeRpcError(error, "No pudimos crear las clases recurrentes.");
            set({ error: msg });
            throw new Error(msg);
          }
          // OPT-03: un horario semanal nuevo tiene que aparecer al fijar clases desde la ficha.
          invalidarHorariosActivos();
          const creadas = (Array.isArray(data) ? data : data ? [data] : []) as Clase[];
          invalidarCacheAgenda();
          set({
            clases: mergeClasesOrdenadas(get().clases, creadas),
            agendaMes: sumarAlMes(get().agendaMes, creadas),
            aviso:
              creadas.length > 0
                ? `Se crearon ${creadas.length} ${creadas.length === 1 ? "clase" : "clases"} en la agenda.`
                : "Los horarios ya estaban creados en la agenda.",
            error: null,
          });
          return creadas;
        }

        const creadas = generarInstanciasRecurrentesDemo(datos);
        set({
          clases: mergeClasesOrdenadas(get().clases, creadas),
          aviso: `Se crearon ${creadas.length} ${creadas.length === 1 ? "clase" : "clases"} en la agenda.`,
          error: null,
        });
        return creadas;
      },

      actualizarClase: async (claseId, datos) => {
        const isOnline = useOfflineQueueStore.getState().isOnline;
        if (!isOnline) {
          set({ error: MENSAJE_SIN_SENAL });
          return false;
        }

        const claseExistente = get().clases.find((c) => c.id === claseId);
        if (!claseExistente) {
          set({ error: MENSAJES_ERROR.P0002 });
          return false;
        }

        const notaLimpia =
          datos.nota === undefined ? undefined : datos.nota?.trim() ? datos.nota.trim() : null;
        if (notaLimpia && notaLimpia.length > MAX_LARGO_NOTA_CLASE) {
          set({ error: `La nota no puede superar los ${MAX_LARGO_NOTA_CLASE} caracteres.` });
          return false;
        }

        const updatedAt = new Date().toISOString();
        let claseActualizada: Clase = {
          ...claseExistente,
          ...(notaLimpia !== undefined ? { nota: notaLimpia } : {}),
          ...(datos.actividad !== undefined ? { actividad: datos.actividad } : {}),
          ...(datos.inicio !== undefined ? { inicio: datos.inicio } : {}),
          ...(datos.duracion_minutos !== undefined
            ? { duracion_minutos: datos.duracion_minutos }
            : {}),
          ...(datos.capacidad !== undefined ? { capacidad: datos.capacidad } : {}),
          updated_at: updatedAt,
        };

        const userId = await getAuthenticatedUserId();
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (userId && UUID_RE.test(claseId)) {
          const payload: Database["public"]["Tables"]["clases"]["Update"] = {
            updated_at: updatedAt,
          };
          if (datos.actividad !== undefined) payload.actividad = datos.actividad;
          if (datos.inicio !== undefined) payload.inicio = datos.inicio;
          if (datos.duracion_minutos !== undefined) payload.duracion_minutos = datos.duracion_minutos;
          if (datos.capacidad !== undefined) payload.capacidad = datos.capacidad;
          if (notaLimpia !== undefined) payload.nota = notaLimpia;

          const { data, error } = await supabase
            .from("clases")
            .update(payload)
            .eq("id", claseId)
            .select("*")
            .maybeSingle();

          if (error) {
            set({
              error: extraerMensajeRpcError(error, "No pudimos actualizar la clase."),
              aviso: null,
            });
            return false;
          }
          if (!data) {
            set({
              error: "No pudimos guardar los cambios de la clase.",
              aviso: null,
            });
            return false;
          }
          claseActualizada = data;
        }

        const sinCupo = recalcularSinCupoClase(
          get().sinCupo,
          claseActualizada,
          get().agendaReservas,
        );

        invalidarCacheAgenda();
        set({
          clases: get().clases.map((c) => (c.id === claseId ? claseActualizada : c)),
          sinCupo,
          aviso: "Clase actualizada",
          error: null,
        });

        return true;
      },

      editarClase: async (claseId, datos) => {
        return get().actualizarClase(claseId, datos);
      },

      moverClase: async (claseId, nuevoInicio) => {
        return get().actualizarClase(claseId, { inicio: nuevoInicio });
      },

      redimensionarClase: async (claseId, nuevaDuracionMinutos) => {
        return get().actualizarClase(claseId, { duracion_minutos: nuevaDuracionMinutos });
      },

      actualizarCupoClase: async (claseId, nuevaCapacidad) => {
        return get().actualizarClase(claseId, { capacidad: nuevaCapacidad });
      },

      anotarAlumnoCoach: async (claseId, alumnoId, forzar = false) => {
        const isOnline = useOfflineQueueStore.getState().isOnline;
        if (!isOnline) {
          set({ error: MENSAJE_SIN_SENAL });
          return { ok: false, advertencia: MENSAJE_SIN_SENAL, requiereConfirmacion: false };
        }

        const clase = get().clases.find((c) => c.id === claseId);
        if (!clase) {
          set({ error: MENSAJES_ERROR.P0002 });
          return { ok: false, advertencia: MENSAJES_ERROR.P0002, requiereConfirmacion: false };
        }
        if (clase.estado === "CANCELADA") {
          set({ error: MENSAJES_ERROR.GZ007 });
          return { ok: false, advertencia: MENSAJES_ERROR.GZ007, requiereConfirmacion: false };
        }

        const yaAnotado = get().agendaReservas.some(
          (r) =>
            r.clase_id === claseId &&
            r.alumno_id === alumnoId &&
            r.estado !== "CANCELADO" &&
            r.estado !== "ANULADO",
        );
        if (yaAnotado) {
          set({ error: MENSAJES_ERROR.GZ008 });
          return { ok: false, advertencia: MENSAJES_ERROR.GZ008, requiereConfirmacion: false };
        }

        const studioAlumnos = useCoachStudioStore.getState().alumnos;
        const nombreAlumno = resolverNombreAlumno(alumnoId);
        const userId = await getAuthenticatedUserId();

        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (userId && UUID_RE.test(claseId) && UUID_RE.test(alumnoId)) {
          const { data, error } = await supabase.rpc("anotar_alumno_coach", {
            p_clase_id: claseId,
            p_alumno_id: alumnoId,
            p_forzar: forzar,
          });

          if (error) {
            const msg = extraerMensajeRpcError(error, "No pudimos anotar al alumno.");
            set({ error: msg });
            return { ok: false, advertencia: msg, requiereConfirmacion: false };
          }

          const row = Array.isArray(data) ? data[0] : data;
          if (row?.requiere_confirmacion && !row?.reserva_id) {
            return {
              ok: false,
              advertencia: row.aviso ?? "Esta inscripción requiere confirmación del coach.",
              requiereConfirmacion: true,
            };
          }

          const ahoraIso = new Date().toISOString();
          const nuevaReserva: ReservaAgenda = {
            id: row?.reserva_id ?? `res-coach-${Date.now()}`,
            clase_id: claseId,
            alumno_id: alumnoId,
            alumno_nombre: nombreAlumno,
            estado: "ANOTADO",
            created_at: ahoraIso,
            updated_at: ahoraIso,
          };

          const nuevaAgenda = [...get().agendaReservas, nuevaReserva];
          invalidarCacheAgenda();
          set({
            agendaReservas: nuevaAgenda,
            sinCupo: recalcularSinCupoClase(get().sinCupo, clase, nuevaAgenda),
            error: null,
            aviso: row?.aviso
              ? `Alumno anotado (${row.aviso}).`
              : "Alumno anotado correctamente.",
          });

          return {
            ok: true,
            advertencia: row?.aviso ?? undefined,
            requiereConfirmacion: false,
          };
        }

        // Fallback local para entorno de test sin sesión Supabase real
        const alumno = studioAlumnos.find((a) => a.id === alumnoId) ?? {
          id: alumnoId,
          nombre_completo: nombreAlumno,
          email: "",
          telefono: null,
          rol: "ALUMNO" as const,
          estado_membresia: "ACTIVA" as const,
          profesor_asignado_id: null,
          fecha_baja: null,
          fecha_vencimiento_cuota: null,
          ultimo_entreno_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        const contratacion =
          useCoachStudioStore.getState().contrataciones.find((c) => c.alumno_id === alumnoId) ??
          null;
        const plan = contratacion?.plan_membresia_id
          ? useCobrosStore.getState().planes.find((p) => p.id === contratacion.plan_membresia_id) ?? null
          : null;

        const anotadosClaseActual = get().agendaReservas.filter(
          (r) => r.clase_id === claseId && ocupaCupo(r),
        ).length;
        const { inicio: semIni, fin: semFin } = semanaEnCurso(new Date(clase.inicio));
        const clasesSemanaIds = new Set(
          get()
            .clases.filter((c) => {
              const t = new Date(c.inicio).getTime();
              return t >= semIni.getTime() && t <= semFin.getTime();
            })
            .map((c) => c.id),
        );

        const usadasSemanaAlumno = new Set(
          get()
            .agendaReservas.filter(
              (r) => r.alumno_id === alumnoId && ocupaCupo(r) && clasesSemanaIds.has(r.clase_id),
            )
            .map((r) => r.clase_id),
        ).size;

        const validacion = validarAnotacionCoach({
          clase,
          alumno,
          contratacion,
          plan,
          anotadosClaseActual,
          usadasSemanaAlumno,
          ahora: get().testAhora ? new Date(get().testAhora!) : new Date(),
        });

        if (!forzar && validacion.requiereConfirmacion) {
          return {
            ok: false,
            advertencia: validacion.advertencia,
            requiereConfirmacion: true,
          };
        }

        const nuevaReserva: ReservaAgenda = {
          id: `res-coach-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          clase_id: claseId,
          alumno_id: alumnoId,
          alumno_nombre: alumno.nombre_completo,
          estado: "ANOTADO",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        const nuevaAgenda = [...get().agendaReservas, nuevaReserva];
        set({
          agendaReservas: nuevaAgenda,
          sinCupo: recalcularSinCupoClase(get().sinCupo, clase, nuevaAgenda),
          error: null,
          aviso: validacion.requiereConfirmacion
            ? `Alumno anotado por excepción (${validacion.tipoAviso}).`
            : "Alumno anotado correctamente.",
        });

        return {
          ok: true,
          advertencia: validacion.advertencia,
          requiereConfirmacion: false,
        };
      },

      quitarAnotadoCoach: async (reservaId) => {
        const isOnline = useOfflineQueueStore.getState().isOnline;
        if (!isOnline) {
          set({ error: MENSAJE_SIN_SENAL });
          return false;
        }

        const reserva = get().agendaReservas.find((r) => r.id === reservaId);
        if (!reserva) return false;

        const userId = await getAuthenticatedUserId();
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (userId && UUID_RE.test(reservaId)) {
          const { error } = await supabase.rpc("quitar_reserva_coach", {
            p_reserva_id: reservaId,
          });
          if (error) {
            set({ error: extraerMensajeRpcError(error, "No pudimos quitar al alumno.") });
            return false;
          }
        }

        const nuevaAgenda = get().agendaReservas.filter((r) => r.id !== reservaId);
        const clase = get().clases.find((c) => c.id === reserva.clase_id);

        invalidarCacheAgenda();
        set({
          agendaReservas: nuevaAgenda,
          misReservas: get().misReservas.filter((r) => r.id !== reservaId),
          sinCupo: recalcularSinCupoClase(get().sinCupo, clase, nuevaAgenda),
          aviso: "Alumno quitado de la clase.",
          error: null,
        });
        return true;
      },

      asignarClasesFijas: async (horarioIds, alumnoId) => {
        const ids = [...new Set(horarioIds.filter(Boolean))];
        if (ids.length === 0 || !alumnoId) return { asignadas: [], fallidas: [] };
        if (!UUID_RE.test(alumnoId) || !ids.every((id) => UUID_RE.test(id))) {
          // Modo demo: sin base, se reusa la acción de a una.
          const asignadas: string[] = [];
          const fallidas: Array<{ horario_id: string; message: string }> = [];
          for (const id of ids) {
            if (await get().asignarClaseFija(id, alumnoId)) asignadas.push(id);
            else fallidas.push({ horario_id: id, message: get().error ?? "No pudimos fijar la clase." });
          }
          return { asignadas, fallidas };
        }
        try {
          const r = await asignarClasesFijasRpc(alumnoId, ids);
          invalidarCacheClasesFijas();
          const nuevas = new Set(r.asignadas.map((a) => a.horario_id));
          set((state) => ({
            clasesFijas: [
              ...state.clasesFijas.filter((f) => !(f.alumno_id === alumnoId && nuevas.has(f.horario_id))),
              ...r.asignadas.map((a) => ({
                id: a.id,
                alumno_id: a.alumno_id,
                horario_id: a.horario_id,
                created_at: a.created_at,
              })),
            ],
            error: r.fallidas[0]?.message ?? null,
          }));
          return {
            asignadas: r.asignadas.map((a) => a.horario_id),
            fallidas: r.fallidas.map((f) => ({ horario_id: f.horario_id, message: f.message })),
          };
        } catch (e) {
          const message = e instanceof Error ? e.message : "No pudimos fijar las clases.";
          set({ error: message });
          return { asignadas: [], fallidas: ids.map((horario_id) => ({ horario_id, message })) };
        }
      },

      asignarClaseFija: async (horarioId, alumnoId) => {
        if (!horarioId || !alumnoId) return false;
        if (UUID_RE.test(horarioId) && UUID_RE.test(alumnoId)) {
          try {
            const id = await asignarClaseFijaRpc(horarioId, alumnoId);
            invalidarCacheClasesFijas();
            set((state) => ({
              clasesFijas: [
                ...state.clasesFijas.filter((f) => !(f.alumno_id === alumnoId && f.horario_id === horarioId)),
                { id, alumno_id: alumnoId, horario_id: horarioId, created_at: new Date().toISOString() },
              ],
              error: null,
            }));
            return true;
          } catch (e) {
            set({ error: e instanceof Error ? e.message : "No pudimos fijar la clase." });
            return false;
          }
        }
        const nuevaFija: ClaseFijaItem = {
          id: `demo-fija-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          alumno_id: alumnoId,
          horario_id: horarioId,
          created_at: new Date().toISOString(),
        };

        set((state) => ({
          clasesFijas: [
            ...state.clasesFijas.filter((f) => !(f.alumno_id === alumnoId && f.horario_id === horarioId)),
            nuevaFija,
          ],
        }));
        return true;
      },

      quitarClaseFija: async (claseFijaId) => {
        if (UUID_RE.test(claseFijaId)) {
          try {
            await quitarClaseFijaRpc(claseFijaId);
            invalidarCacheClasesFijas();
          } catch (e) {
            set({ error: e instanceof Error ? e.message : "No pudimos quitar la clase fija." });
            return false;
          }
        }
        set((state) => ({
          clasesFijas: state.clasesFijas.filter((f) => f.id !== claseFijaId),
        }));
        return true;
      },

      obtenerClasesFijasAlumno: (alumnoId) => {
        return get().clasesFijas.filter((f) => f.alumno_id === alumnoId);
      },

      limpiarMensajes: () => set({ error: null, aviso: null, errorCargaClases: false }),
    }),
    {
      name: "gozster-clases",
      version: 3,
      storage: createJSONStorage(() => safeStorage),
      migrate: (persistedState: any, version: number) => {
        const state = persistedState as Partial<ClasesState>;
        if (!version || version < 3) {
          return {
            ...state,
            clases: (state.clases ?? []).filter((c) => !c.id.startsWith("demo-")),
            agendaReservas: (state.agendaReservas ?? []).filter((r) => !r.id.startsWith("demo-")),
            profesoresPorClase: {},
            sinCupo: [],
          };
        }
        return state;
      },
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<ClasesState>;
        // Si ya tenemos una carga fresca en memoria del mismo usuario (p. ej. tras boot concurrente),
        // no la pisamos con el snapshot persistido más viejo para conservar la frescura entre vistas.
        const current = currentState as ClasesState;
        const storageUser = getStorageUser();
        if (
          ultimaCargaClases &&
          storageUser &&
          ultimaCargaClases.userId === storageUser &&
          ultimaCargaClases.actualizadoAt === current.actualizadoAt &&
          Date.now() - ultimaCargaClases.ms < CLASES_FRESCURA_MS
        ) {
          return current;
        }
        // GOZS-1589: la agenda siempre abre en la vista semanal; se ignora la vista de snapshots viejos.
        return { ...current, ...persisted, vista: current.vista };
      },
      partialize: (s) => ({
        semanaInicio: s.semanaInicio,
        clases: s.clases,
        misReservas: s.misReservas,
        clasesFijas: s.clasesFijas,
        membresia: s.membresia,
        plan: s.plan,
        contratacionesAlumno: s.contratacionesAlumno,
        actividadesAlumno: s.actividadesAlumno,
        actividadesHabilitadas: s.actividadesHabilitadas,
        sinCupo: s.sinCupo,
        agendaReservas: s.agendaReservas,
        resumenClases: s.resumenClases,
        feedbacksPorReserva: s.feedbacksPorReserva,
        actualizadoAt: s.actualizadoAt,
        versionSyncClases: s.versionSyncClases,
      }),
    },
  ),
);

// GOZS-1442: versión del bloque `clases` (solo si es del mismo usuario) y el rango que pide la app.
registrarProveedorVersionesSync("clases", (userId) => {
  const { versionSyncClases: v, actualizadoAt, testAhora } = useClasesStore.getState();
  const { desde, hasta } = rangoClasesAlumno(testAhora ? new Date(testAhora) : new Date());
  return {
    versiones: { clases: v && v.usuario === userId && actualizadoAt ? v.version : null },
    rango: { desde: desde.toISOString(), hasta: hasta.toISOString() },
  };
});

registerScopedStore({
  id: "clases",
  reset: () => {
    resetCachesClasesStore();
    useClasesStore.setState(useClasesStore.getInitialState(), true);
  },
  rehydrate: () => useClasesStore.persist.rehydrate(),
});

/**
 * GOZS-1560 (OPT-02): las clases de hoy que trajo `sync_studio` (bloque `clases_hoy`, también en el
 * snapshot local) entran al store como si fueran la lectura del día: «Clases de hoy» se pinta sin
 * esqueleto y `cargarClasesHoyStudio` no repite la consulta mientras siga fresca. Si el bloque es de
 * otro día (dispositivo en otra fecha que Buenos Aires), no se usa y devuelve false.
 */
export function recibirClasesHoyStudio(
  userId: string,
  bloque: {
    dia: string;
    clases: unknown[];
    reservas: Array<Omit<ReservaAgenda, "alumno_nombre">>;
  },
  ahora: Date = new Date(),
): boolean {
  const testAhora = useClasesStore.getState().testAhora;
  const hoyClave = claveDia(testAhora ? new Date(testAhora) : ahora);
  if (bloque.dia !== hoyClave) return false;
  const clasesHoy = (bloque.clases as Clase[]).filter((c) => claveDia(c.inicio) === hoyClave);
  const idsHoy = new Set(clasesHoy.map((c) => c.id));
  const reservasHoy: ReservaAgenda[] = bloque.reservas
    .filter((r) => idsHoy.has(r.clase_id) && r.estado !== "CANCELADO")
    .map((r) => ({ ...r, alumno_nombre: resolverNombreAlumno(r.alumno_id) }));
  useClasesStore.setState((state) => fusionarClasesHoy(state, hoyClave, clasesHoy, reservasHoy));
  ultimaCargaClasesHoy = { userId, clave: hoyClave, ms: Date.now() };
  return true;
}
