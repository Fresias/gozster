import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { userScopedStorage } from "@/lib/user-storage";
import { registerScopedStore } from "@/lib/session-store-registry";
import { supabase } from "@/lib/supabase/client";
import { esUuid } from "@/lib/athlete/uuid";
import { prsDeClasesDesdeVista, RANKING_PAGINA, type ReservaRanking, type VistaRanking } from "@/lib/ranking-prs";
export { RANKING_PAGINA, type ReservaRanking, type VistaRanking };
import type { RankingFuncionalFila } from "@/lib/mi-progreso";
import type { Perfil, PrView, RankingPR, Reserva } from "@/types/database.types";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { crearCacheFresca } from "@/lib/frescura";
import { mensajeDeError } from "@/lib/mensaje-error";

export interface RankingCalculadoItem {
  alumno_id: string;
  nombre_completo: string;
  sexo: "M" | "F" | null;
  peso_corporal_kg: number | null;
  pr_id: string;
  peso_kg: number;
  reps: number;
  fecha: string;
  ratio: number | null; // PR (kg) / Peso Corporal (kg)
  posicion?: number;
  motivo_exclusion?: "SIN_PESO_CORPORAL" | "SIN_SEXO" | "SIN_PESO_Y_SEXO" | null;
}

export interface ResultadoRanking {
  hombres: RankingCalculadoItem[];
  mujeres: RankingCalculadoItem[];
  sinClasificar: RankingCalculadoItem[];
}

// Marca que no llegó al servidor (sin red o error): se reintenta al reconectar.
export interface MarcaPendiente {
  alumno_id: string;
  ejercicio_id: string;
  peso_kg: number;
  reps: number;
  fecha: string;
  clase_id?: string;
  peso_corporal_kg?: number;
  sexo?: "M" | "F";
  /** GOZS-1588: récord del ranking de una actividad (`registrar_marca_ranking`, inscribe si falta). */
  actividad?: ActividadRanking;
}

/** GOZS-1588: actividades del ranking móvil ("Plan" = rutinas online). */
export type ActividadRanking = "FUNCIONAL" | "BOXEO" | "RUTINAS";

const hayRed = () => typeof navigator === "undefined" || navigator.onLine !== false;

/**
 * OPT-23 (23.4): volver a Progreso dentro de esta ventana no repite `obtener_ranking_funcional_alumno`
 * (el ranking de todo el gimnasio). Una marca enviada con éxito o el reintento la invalidan.
 */
export const RANKING_ALUMNO_FRESCURA_MS = 60_000;
let ultimaCargaRankingAlumno: { ms: number; fecha: string } | null = null;

type MarcaLocal = Pick<RankingPR, "clase_id" | "alumno_id" | "ejercicio_id" | "peso_kg" | "reps" | "fecha">;

/** Suma la marca a las de la pantalla; reemplaza la que ese alumno tenía en esa clase y ejercicio. */
function conMarca(prs: RankingPR[], m: MarcaLocal): RankingPR[] {
  const ahora = new Date().toISOString();
  return [
    ...prs.filter((p) => !(p.clase_id === m.clase_id && p.alumno_id === m.alumno_id && p.ejercicio_id === m.ejercicio_id)),
    {
      id: `pr-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      clase_id: m.clase_id,
      alumno_id: m.alumno_id,
      ejercicio_id: m.ejercicio_id,
      peso_kg: m.peso_kg,
      reps: m.reps,
      fecha: m.fecha,
      registrado_por: "coach-actual",
      created_at: ahora,
      updated_at: ahora,
    },
  ];
}

/** El ranking general muestra la mejor de cada alumno: una marca más baja no lo cambia. */
function conMejorMarcaGeneral(prs: RankingPR[], m: Omit<MarcaLocal, "clase_id">): RankingPR[] {
  const previa = prs.find(
    (p) => p.clase_id === RANKING_GENERAL_ID && p.alumno_id === m.alumno_id && p.ejercicio_id === m.ejercicio_id,
  );
  if (m.peso_kg <= 0 || (previa && previa.peso_kg > m.peso_kg)) return prs;
  return conMarca(prs, { ...m, clase_id: RANKING_GENERAL_ID });
}

/** OPT-23 (23.5): grupos (alumno, ejercicio) de la cola que se envían a la vez. */
const MARCAS_GRUPOS_EN_PARALELO = 4;

// Persiste una marca con registrar_marca_funcional (GOZS-824) o, con actividad, registrar_marca_ranking (GOZS-1588).
async function enviarMarca(m: MarcaPendiente): Promise<{ ok: boolean; error?: string; inscripto?: boolean }> {
  if (typeof supabase?.rpc !== "function") return { ok: false, error: "Cliente no disponible" };
  try {
    if (m.actividad) {
      const { data, error } = await supabase.rpc("registrar_marca_ranking", {
        p_alumno_id: m.alumno_id,
        p_ejercicio_id: m.ejercicio_id,
        p_actividad: m.actividad,
        p_peso_kg: m.peso_kg,
        p_reps: m.reps,
        p_fecha: m.fecha,
        p_clase_id: m.clase_id && esUuid(m.clase_id) ? m.clase_id : undefined,
        p_peso_corporal_kg: m.peso_corporal_kg,
        p_sexo: m.sexo,
      });
      if (error) return { ok: false, error: mensajeDeError(error, "No pudimos guardar la marca.", "coach.ranking.registrar") };
      ultimaCargaRankingAlumno = null;
      return { ok: true, inscripto: Boolean((data as { inscripto?: boolean } | null)?.inscripto) };
    }
    const { error } = await supabase.rpc("registrar_marca_funcional", {
      p_alumno_id: m.alumno_id,
      p_ejercicio_id: m.ejercicio_id,
      p_peso_kg: m.peso_kg,
      p_reps: m.reps,
      p_fecha: m.fecha,
      p_clase_id: m.clase_id && esUuid(m.clase_id) ? m.clase_id : undefined,
      p_peso_corporal_kg: m.peso_corporal_kg,
      p_sexo: m.sexo,
    });
    if (error) return { ok: false, error: mensajeDeError(error, "No pudimos guardar la marca.", "coach.ranking.registrar") };
    ultimaCargaRankingAlumno = null;
    return { ok: true };
  } catch (e) {
    return { ok: false, error: mensajeDeError(e, "No pudimos guardar la marca. Revisá tu conexión.", "coach.ranking.registrar") };
  }
}

export type EstadoSincronizacionRanking =
  | { tipo: "sin-conexion"; ultimaSincronizacionAt: string | null }
  | { tipo: "sincronizando" }
  | { tipo: "error"; mensaje: string }
  | { tipo: "al-dia"; ultimaSincronizacionAt: string | null };

export const RANKING_SYNC_ERROR_MSG = "No pudimos actualizar el ranking.";

/**
 * GOZS-1408: «clase» virtual del ranking general. Cuando la clase elegida no tiene inscriptos, el
 * ranking muestra las mejores marcas (v_prs) de los alumnos del coach para el ejercicio.
 */
export const RANKING_GENERAL_ID = "general";
export const RANKING_ALUMNO_ERROR_MSG = "No se pudo cargar tu ranking de Funcional";

/** Tope de páginas por ejercicio (100 × 20 marcas): corta un cursor que no avanza. */
const RANKING_MAX_PAGINAS = 20;
/** GOZS-1448: volver a una clase o ejercicio ya visto dentro de esta ventana no repite la lectura. */
export const RANKING_FRESCURA_MS = 30_000;
const vistasFrescas = crearCacheFresca<true>(RANKING_FRESCURA_MS);
/** Lecturas en curso por clave: dos pedidos iguales seguidos comparten la misma. */
const vistasEnCurso = new Map<string, Promise<void>>();
const claveVista = (claseId: string | null, ejercicioId: string | null) => `${claseId ?? "-"}|${ejercicioId ?? "-"}`;
/** Clave de `ejercicioSugerido`: la clase o, sin clase, el ranking general. */
export const claveSugerido = (claseId: string | null) => claseId ?? RANKING_GENERAL_ID;

function esVistaRanking(v: unknown): v is VistaRanking {
  const o = v as VistaRanking | null;
  return !!o && Array.isArray(o.filas) && Array.isArray(o.reservas) && (o.modo === "clase" || o.modo === "general");
}

/**
 * Señal de frescura del ranking (GOZS-885). Pura: la reutilizan Coach Studio y
 * la vista de ranking del alumno. Prioridad: sin señal > error > sincronizando.
 */
export function resolverEstadoSincronizacionRanking(p: {
  isOnline: boolean;
  isFlushing: boolean;
  hasPendingSeries: boolean;
  syncingSessionId: string | null;
  syncError: string | null;
  ultimaSincronizacionAt: string | null;
}): EstadoSincronizacionRanking {
  if (!p.isOnline) return { tipo: "sin-conexion", ultimaSincronizacionAt: p.ultimaSincronizacionAt };
  if (p.syncError) return { tipo: "error", mensaje: p.syncError };
  if (p.isFlushing || p.hasPendingSeries || p.syncingSessionId) return { tipo: "sincronizando" };
  return { tipo: "al-dia", ultimaSincronizacionAt: p.ultimaSincronizacionAt };
}

export interface RankingState {
  claseIdSeleccionada: string | null;
  ejercicioIdSeleccionado: string | null;
  prs: RankingPR[];
  perfilesActualizados: Record<string, { peso_corporal_kg?: number; sexo?: "M" | "F" }>;
  pendientesMarcas: MarcaPendiente[];
  rankingAlumno: RankingFuncionalFila[];
  rankingAlumnoFecha: string | null;
  /** Efímero: la última descarga online del ranking del alumno falló. */
  rankingAlumnoError: string | null;
  cargandoRankingAlumno: boolean;
  cargando: boolean;
  guardandoPrId: string | null;
  error: string | null;
  aviso: string | null;
  /** Última carga online exitosa de `cargarPrsClase` (persistido). */
  ultimaSincronizacionAt: string | null;
  /** Efímero: la última carga online falló. */
  syncError: string | null;

  setClaseId: (id: string | null) => void;
  setEjercicioId: (id: string | null) => void;
  /** GOZS-1448: inscriptos por clase según la última `vista_ranking` (efímero). */
  inscriptosPorClase: Record<string, ReservaRanking[]>;
  /** GOZS-1448: ejercicio con más marcas por clase (o `general`) que eligió el servidor (efímero). */
  ejercicioSugerido: Record<string, string | null>;
  /**
   * GOZS-1448 (T-21d): ranking de una clase o, sin clase o con la clase vacía, el general, en una sola
   * RPC (`vista_ranking`). Sin ejercicio, el servidor sugiere uno. Las páginas siguientes se piden
   * enseguida: el orden del ranking (carga / peso corporal, por sexo) necesita todas las marcas del
   * ejercicio, que son a lo sumo una por alumno. `inicial` es la primera página que ya trajo el servidor:
   * se vuelca al store y se sigue desde su cursor. Dentro de `RANKING_FRESCURA_MS` no se repite.
   */
  cargarVistaRanking: (
    claseId: string | null,
    ejercicioId: string | null,
    opciones?: { forzar?: boolean; inicial?: VistaRanking },
  ) => Promise<void>;
  /** OPT-23: dentro de `RANKING_ALUMNO_FRESCURA_MS` no repite la lectura salvo `forzar`. */
  cargarRankingAlumno: (opciones?: { forzar?: boolean }) => Promise<void>;
  sincronizarMarcasPendientes: () => Promise<void>;
  registrarPr: (datos: {
    clase_id: string;
    alumno_id: string;
    ejercicio_id: string;
    peso_kg: number;
    reps?: number;
    fecha?: string;
  }) => Promise<{ ok: boolean; pr?: RankingPR; error?: string }>;
  guardarFilaRegistro: (datos: {
    clase_id: string;
    alumno_id: string;
    ejercicio_id: string;
    peso_corporal_kg?: number;
    sexo?: "M" | "F";
    peso_kg: number;
    reps?: number;
    fecha?: string;
  }) => Promise<{ ok: boolean; pr?: RankingPR; error?: string }>;
  /**
   * GOZS-1588 (Ranking móvil): récord del ranking de una actividad. Con red espera al servidor (que inscribe
   * al alumno si no tiene la actividad) y un rechazo no se encola; sin red queda en la cola y se ve ya.
   */
  registrarMarcaRanking: (datos: {
    alumno_id: string;
    ejercicio_id: string;
    actividad: ActividadRanking;
    peso_kg: number;
    reps: number;
    clase_id?: string | null;
    peso_corporal_kg?: number;
    sexo?: "M" | "F";
  }) => Promise<{ ok: boolean; inscripto?: boolean; encolado?: boolean; error?: string }>;
  actualizarPerfilAlumno: (
    alumnoId: string,
    peso_corporal_kg: number,
    sexo: "M" | "F",
  ) => Promise<{ ok: boolean; error?: string }>;
  calcularRanking: (params: {
    claseId: string;
    ejercicioId: string;
    alumnos: Perfil[];
    reservas?: Reserva[];
    /** Marcas y perfiles de la pantalla. Van como dato: React Compiler no ve lo que se lee del store acá adentro. */
    prs: RankingPR[];
    perfiles: RankingState["perfilesActualizados"];
  }) => ResultadoRanking;
  limpiarAviso: () => void;
}

/**
 * Función pura de cálculo de ranking relativo.
 * Ordena por ratio (PR / peso corporal) DESC en tablas separadas por sexo.
 */
export function calcularRankingRelativo(params: {
  prs: RankingPR[];
  claseId: string;
  ejercicioId: string;
  alumnos: Perfil[];
  reservas?: Reserva[];
}): ResultadoRanking {
  const { prs, claseId, ejercicioId, alumnos } = params;

  // Filtrar PRs correspondientes a esta clase y este ejercicio
  const prsFiltrados = prs.filter(
    (p) => p.clase_id === claseId && p.ejercicio_id === ejercicioId,
  );

  // Mapear por alumno_id tomando su mejor PR en esta clase (mayor peso_kg)
  const mejorPrPorAlumno = new Map<string, RankingPR>();
  for (const pr of prsFiltrados) {
    const actual = mejorPrPorAlumno.get(pr.alumno_id);
    if (!actual || pr.peso_kg > actual.peso_kg) {
      mejorPrPorAlumno.set(pr.alumno_id, pr);
    }
  }

  const alumnosMap = new Map(alumnos.map((a) => [a.id, a]));

  const hombres: RankingCalculadoItem[] = [];
  const mujeres: RankingCalculadoItem[] = [];
  const sinClasificar: RankingCalculadoItem[] = [];

  mejorPrPorAlumno.forEach((pr, alumnoId) => {
    const alumno = alumnosMap.get(alumnoId);
    const nombre = alumno?.nombre_completo ?? "Alumno Desconocido";
    const pesoCorporal = alumno?.peso_corporal_kg ?? null;
    const sexo = alumno?.sexo ?? null;

    if (pesoCorporal && pesoCorporal > 0 && (sexo === "M" || sexo === "F")) {
      const ratio = Math.round((pr.peso_kg / pesoCorporal) * 100) / 100;
      const item: RankingCalculadoItem = {
        alumno_id: alumnoId,
        nombre_completo: nombre,
        sexo,
        peso_corporal_kg: pesoCorporal,
        pr_id: pr.id,
        peso_kg: pr.peso_kg,
        reps: pr.reps,
        fecha: pr.fecha,
        ratio,
        motivo_exclusion: null,
      };

      if (sexo === "M") {
        hombres.push(item);
      } else {
        mujeres.push(item);
      }
    } else {
      let motivo: RankingCalculadoItem["motivo_exclusion"] = "SIN_PESO_Y_SEXO";
      if (!pesoCorporal && sexo) motivo = "SIN_PESO_CORPORAL";
      else if (pesoCorporal && !sexo) motivo = "SIN_SEXO";

      sinClasificar.push({
        alumno_id: alumnoId,
        nombre_completo: nombre,
        sexo,
        peso_corporal_kg: pesoCorporal,
        pr_id: pr.id,
        peso_kg: pr.peso_kg,
        reps: pr.reps,
        fecha: pr.fecha,
        ratio: null,
        motivo_exclusion: motivo,
      });
    }
  });

  // Ordenar hombres por ratio DESC, luego peso_kg DESC, luego nombre
  hombres.sort((a, b) => {
    if ((b.ratio ?? 0) !== (a.ratio ?? 0)) return (b.ratio ?? 0) - (a.ratio ?? 0);
    if (b.peso_kg !== a.peso_kg) return b.peso_kg - a.peso_kg;
    return a.nombre_completo.localeCompare(b.nombre_completo);
  });
  hombres.forEach((item, idx) => {
    item.posicion = idx + 1;
  });

  // Ordenar mujeres por ratio DESC, luego peso_kg DESC, luego nombre
  mujeres.sort((a, b) => {
    if ((b.ratio ?? 0) !== (a.ratio ?? 0)) return (b.ratio ?? 0) - (a.ratio ?? 0);
    if (b.peso_kg !== a.peso_kg) return b.peso_kg - a.peso_kg;
    return a.nombre_completo.localeCompare(b.nombre_completo);
  });
  mujeres.forEach((item, idx) => {
    item.posicion = idx + 1;
  });

  // Ordenar sin clasificar por peso_kg DESC
  sinClasificar.sort((a, b) => b.peso_kg - a.peso_kg);

  return { hombres, mujeres, sinClasificar };
}

export const useRankingStore = create<RankingState>()(
  persist(
    (set, get) => {
      // Envía la marca; sin red o con error la deja en cola y devuelve el aviso a mostrar.
      // Ids que no son UUID (datos locales) no se persisten en el servidor.
      const persistirMarca = async (m: MarcaPendiente): Promise<Partial<RankingState> | null> => {
        if (!esUuid(m.alumno_id) || !esUuid(m.ejercicio_id) || m.peso_kg <= 0) return null;
        const conRed = hayRed();
        const r = conRed ? await enviarMarca(m) : { ok: false, error: "Sin conexión" };
        if (r.ok) return null;
        set((state) => ({ pendientesMarcas: [...state.pendientesMarcas, m] }));
        return conRed
          ? { error: `${(r.error ?? "No pudimos guardar la marca").replace(/\.$/, "")}. Se reintenta al reconectar.` }
          : { aviso: "Sin conexión: la marca se sincroniza al reconectar." };
      };
      return {
      claseIdSeleccionada: null,
      ejercicioIdSeleccionado: null,
      prs: [],
      perfilesActualizados: {},
      pendientesMarcas: [],
      rankingAlumno: [],
      rankingAlumnoFecha: null,
      rankingAlumnoError: null,
      cargandoRankingAlumno: false,
      cargando: false,
      guardandoPrId: null,
      error: null,
      aviso: null,
      ultimaSincronizacionAt: null,
      syncError: null,

      setClaseId: (id) => set({ claseIdSeleccionada: id }),
      setEjercicioId: (id) => set({ ejercicioIdSeleccionado: id }),

      limpiarAviso: () => set({ aviso: null, error: null, rankingAlumnoError: null }),

      inscriptosPorClase: {},
      ejercicioSugerido: {},

      cargarVistaRanking: async (claseIdPedida, ejercicioPedido, opciones = {}) => {
        const claseId = claseIdPedida && esUuid(claseIdPedida) ? claseIdPedida : null;
        const ejercicio = ejercicioPedido && esUuid(ejercicioPedido) ? ejercicioPedido : null;
        const clave = claveVista(claseId, ejercicio);
        const { inicial } = opciones;
        if (!inicial && !opciones.forzar && vistasFrescas.faltaParaVencer(clave) > 0) return;
        const enCurso = vistasEnCurso.get(clave);
        if (!inicial && enCurso) return enCurso;

        // Primera página: aplica reservas, ejercicio sugerido y marcas (reemplaza las de esa clase y ese
        // ejercicio). Las siguientes solo suman marcas.
        const aplicar = (vista: VistaRanking, primera: boolean) => {
          const destino = vista.modo === "clase" && claseId ? claseId : RANKING_GENERAL_ID;
          const reservas: ReservaRanking[] = vista.modo === "clase" ? vista.reservas : [];
          const filas = vista.filas.map((f) => ({ ...f, peso_kg: Number(f.peso_kg), reps: Number(f.reps) }));
          const alumnosDe = vista.modo === "clase"
            ? vista.reservas.map((r) => ({ clase_id: destino, alumno_id: r.alumno_id }))
            : [...new Set(filas.map((f) => f.alumno_id))].map((alumno_id) => ({ clase_id: destino, alumno_id }));
          const nuevas = prsDeClasesDesdeVista(filas, alumnosDe);
          set((state) => ({
            prs: [
              ...(primera
                ? state.prs.filter(
                    (p) =>
                      !p.id.startsWith("demo-") &&
                      !(p.clase_id === destino && (vista.ejercicio_id === null || p.ejercicio_id === vista.ejercicio_id)),
                  )
                : state.prs),
              ...nuevas,
            ],
            ...(primera && claseId
              ? { inscriptosPorClase: { ...state.inscriptosPorClase, [claseId]: reservas } }
              : {}),
            ...(primera && !ejercicio
              ? { ejercicioSugerido: { ...state.ejercicioSugerido, [claveSugerido(claseId)]: vista.ejercicio_id } }
              : {}),
          }));
        };

        const fallar = (error: unknown) =>
          set({ cargando: false, syncError: mensajeDeError(error, RANKING_SYNC_ERROR_MSG, "coach.ranking.leer") });

        const marcarFresca = (v: VistaRanking | null) => {
          vistasFrescas.guardar(clave, true);
          if (!ejercicio && v?.ejercicio_id) vistasFrescas.guardar(claveVista(claseId, v.ejercicio_id), true);
        };

        // Pide desde `desde` (null: la primera página) hasta que no haya cursor.
        const leer = async (desde: VistaRanking | null): Promise<void> => {
          let vista = desde;
          try {
            // GOZS-1408: la identidad publicada por el layout evita otro GET /auth/v1/user.
            const { userId } = await obtenerIdentidadAlumno(supabase);
            if (!userId) return;
            set({ cargando: true });
            for (let pagina = vista ? 1 : 0; pagina < RANKING_MAX_PAGINAS && (!vista || vista.cursor); pagina++) {
              const { data, error } = await supabase.rpc("vista_ranking", {
                // Las páginas siguientes van con el ejercicio que resolvió la primera.
                p_ejercicio_id: (vista ? vista.ejercicio_id : ejercicio) ?? undefined,
                p_clase_id: claseId ?? undefined,
                p_cursor: vista?.cursor ?? undefined,
                p_limite: RANKING_PAGINA,
              });
              if (error || !esVistaRanking(data)) {
                fallar(error ?? new Error("vista_ranking devolvió una respuesta inválida"));
                return;
              }
              // Fresca antes de aplicar: aplicar re-renderiza y la pantalla pide enseguida la vista resuelta
              // (la clase con el ejercicio sugerido), que es esta misma.
              if (!vista) marcarFresca(data);
              aplicar(data, !vista);
              vista = data;
            }
            set({ cargando: false, ultimaSincronizacionAt: new Date().toISOString(), syncError: null });
          } catch (e) {
            fallar(e);
          }
        };

        let desde: VistaRanking | null = null;
        if (inicial) {
          if (!esVistaRanking(inicial)) return;
          marcarFresca(inicial);
          aplicar(inicial, true);
          set({ ultimaSincronizacionAt: new Date().toISOString(), syncError: null });
          if (!inicial.cursor) return;
          desde = inicial;
        }
        if (typeof supabase?.rpc !== "function") return;
        // Sin señal se conservan los datos previos y no se gasta red.
        if (!useOfflineQueueStore.getState().isOnline) return;
        const lectura = leer(desde);
        vistasEnCurso.set(clave, lectura);
        try {
          await lectura;
        } finally {
          if (vistasEnCurso.get(clave) === lectura) vistasEnCurso.delete(clave);
        }
      },

      cargarRankingAlumno: async (opciones) => {
        if (typeof supabase?.rpc !== "function" || !hayRed()) return;
        const previa = ultimaCargaRankingAlumno;
        if (
          opciones?.forzar !== true &&
          previa &&
          previa.fecha === get().rankingAlumnoFecha &&
          Date.now() - previa.ms >= 0 &&
          Date.now() - previa.ms < RANKING_ALUMNO_FRESCURA_MS
        ) {
          return;
        }
        set({ cargandoRankingAlumno: true, rankingAlumnoError: null });
        try {
          const { data, error } = await supabase.rpc("obtener_ranking_funcional_alumno", {});
          if (!error && Array.isArray(data)) {
            const fecha = new Date().toISOString();
            ultimaCargaRankingAlumno = { ms: Date.now(), fecha };
            set({
              rankingAlumno: (data as RankingFuncionalFila[]).map((f) => ({
                ...f,
                peso_kg: Number(f.peso_kg),
                ratio: f.ratio === null ? null : Number(f.ratio),
                posicion: f.posicion === null ? null : Number(f.posicion),
              })),
              rankingAlumnoFecha: fecha,
              rankingAlumnoError: null,
              cargandoRankingAlumno: false,
            });
          } else {
            set({
              cargandoRankingAlumno: false,
              rankingAlumnoError: `${RANKING_ALUMNO_ERROR_MSG}: ${error?.message ?? "respuesta inválida del servidor"}.`,
            });
          }
        } catch (e) {
          set({
            cargandoRankingAlumno: false,
            rankingAlumnoError: `${RANKING_ALUMNO_ERROR_MSG}: ${e instanceof Error ? e.message : "error de red"}.`,
          });
        }
      },

      sincronizarMarcasPendientes: async () => {
        const cola = get().pendientesMarcas;
        if (cola.length === 0 || !hayRed()) return;
        // OPT-23 (23.5): por par (alumno, ejercicio) se envía en orden, porque la mejor marca depende de
        // él; hasta MARCAS_GRUPOS_EN_PARALELO pares a la vez. Si una falla, las siguientes del par no se
        // envían y quedan en la cola en su orden.
        const grupos = new Map<string, MarcaPendiente[]>();
        for (const m of cola) {
          const clave = `${m.alumno_id}|${m.ejercicio_id}`;
          grupos.set(clave, [...(grupos.get(clave) ?? []), m]);
        }
        const fallidasSet = new Set<MarcaPendiente>();
        const pendientesGrupos = [...grupos.values()];
        const trabajador = async () => {
          for (let grupo = pendientesGrupos.shift(); grupo; grupo = pendientesGrupos.shift()) {
            for (const [i, m] of grupo.entries()) {
              if (!(await enviarMarca(m)).ok) {
                grupo.slice(i).forEach((m) => fallidasSet.add(m));
                break;
              }
            }
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(MARCAS_GRUPOS_EN_PARALELO, pendientesGrupos.length) }, trabajador),
        );
        const fallidas = cola.filter((m) => fallidasSet.has(m));
        // Se conserva lo que se agregó mientras se sincronizaba.
        set((state) => ({
          pendientesMarcas: [...fallidas, ...state.pendientesMarcas.filter((p) => !cola.includes(p))],
          aviso: fallidas.length < cola.length ? "Marcas sincronizadas." : state.aviso,
        }));
      },

      registrarPr: async (datos) => {
        const reps = datos.reps ?? 1;
        const fecha = datos.fecha ?? new Date().toISOString().substring(0, 10);
        const nuevoId = `pr-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

        set({ guardandoPrId: datos.alumno_id, error: null });

        const nuevoPr: RankingPR = {
          id: nuevoId,
          clase_id: datos.clase_id,
          alumno_id: datos.alumno_id,
          ejercicio_id: datos.ejercicio_id,
          peso_kg: datos.peso_kg,
          reps,
          fecha,
          registrado_por: "coach-actual",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        // Actualización optimista local
        const prsActuales = get().prs.filter(
          (p) =>
            !(
              p.clase_id === datos.clase_id &&
              p.alumno_id === datos.alumno_id &&
              p.ejercicio_id === datos.ejercicio_id
            ),
        );
        set({
          prs: conMejorMarcaGeneral([...prsActuales, nuevoPr], nuevoPr),
          guardandoPrId: null,
          aviso: "PR guardado con éxito.",
        });
        const resultado = await persistirMarca({
          alumno_id: datos.alumno_id,
          ejercicio_id: datos.ejercicio_id,
          peso_kg: datos.peso_kg,
          reps,
          fecha,
          clase_id: datos.clase_id,
        });
        if (resultado) set(resultado);
        return { ok: true, pr: nuevoPr };
      },

      guardarFilaRegistro: async (datos) => {
        const reps = datos.reps ?? 1;
        const fecha = datos.fecha ?? new Date().toISOString().substring(0, 10);
        const nuevoId = `pr-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

        set({ guardandoPrId: datos.alumno_id, error: null });

        if (datos.peso_kg < 0 || isNaN(datos.peso_kg)) {
          set({ guardandoPrId: null, error: "La carga debe ser mayor o igual a 0 kg." });
          return { ok: false, error: "La carga debe ser mayor o igual a 0 kg." };
        }

        if (datos.peso_corporal_kg !== undefined) {
          if (datos.peso_corporal_kg <= 0 || datos.peso_corporal_kg > 500 || isNaN(datos.peso_corporal_kg)) {
            set({ guardandoPrId: null, error: "El peso corporal debe ser mayor a 0 y hasta 500 kg." });
            return { ok: false, error: "El peso corporal debe ser mayor a 0 y hasta 500 kg." };
          }
        }

        if (datos.sexo !== undefined && datos.sexo !== "M" && datos.sexo !== "F") {
          set({ guardandoPrId: null, error: "El sexo debe ser 'M' o 'F'." });
          return { ok: false, error: "El sexo debe ser 'M' o 'F'." };
        }

        const nuevoPr: RankingPR = {
          id: nuevoId,
          clase_id: datos.clase_id,
          alumno_id: datos.alumno_id,
          ejercicio_id: datos.ejercicio_id,
          peso_kg: datos.peso_kg,
          reps,
          fecha,
          registrado_por: "coach-actual",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        const prsActuales = get().prs.filter(
          (p) =>
            !(
              p.clase_id === datos.clase_id &&
              p.alumno_id === datos.alumno_id &&
              p.ejercicio_id === datos.ejercicio_id
            ),
        );

        const prevPerfiles = get().perfilesActualizados;
        const perfilesActualizados = {
          ...prevPerfiles,
          [datos.alumno_id]: {
            ...prevPerfiles[datos.alumno_id],
            ...(datos.peso_corporal_kg !== undefined ? { peso_corporal_kg: datos.peso_corporal_kg } : {}),
            ...(datos.sexo !== undefined ? { sexo: datos.sexo } : {}),
          },
        };

        set({
          prs: conMejorMarcaGeneral([...prsActuales, nuevoPr], nuevoPr),
          perfilesActualizados,
          guardandoPrId: null,
          aviso: "Registro guardado con éxito.",
        });

        const resultado = await persistirMarca({
          alumno_id: datos.alumno_id,
          ejercicio_id: datos.ejercicio_id,
          peso_kg: datos.peso_kg,
          reps,
          fecha,
          clase_id: datos.clase_id,
          peso_corporal_kg: datos.peso_corporal_kg,
          sexo: datos.sexo,
        });
        if (resultado) set(resultado);

        return { ok: true, pr: nuevoPr };
      },

      registrarMarcaRanking: async (datos) => {
        if (!(datos.peso_kg > 0 && datos.peso_kg <= 1000)) {
          return { ok: false, error: "La carga tiene que ser mayor a 0 kg." };
        }
        if (!Number.isInteger(datos.reps) || datos.reps < 1 || datos.reps > 100) {
          return { ok: false, error: "Las repeticiones van de 1 a 100." };
        }
        const fecha = new Date().toISOString().substring(0, 10);
        const m: MarcaPendiente = {
          alumno_id: datos.alumno_id,
          ejercicio_id: datos.ejercicio_id,
          peso_kg: datos.peso_kg,
          reps: datos.reps,
          fecha,
          clase_id: datos.clase_id ?? undefined,
          peso_corporal_kg: datos.peso_corporal_kg,
          sexo: datos.sexo,
          actividad: datos.actividad,
        };
        // La marca entra al ranking general (la mejor de cada alumno) y, si va en una clase, a esa clase.
        const aplicarLocal = () =>
          set((state) => {
            let prs = conMejorMarcaGeneral(state.prs, { ...datos, fecha });
            if (datos.clase_id) prs = conMarca(prs, { ...datos, fecha, clase_id: datos.clase_id });
            const perfil = {
              ...state.perfilesActualizados[datos.alumno_id],
              ...(datos.peso_corporal_kg !== undefined ? { peso_corporal_kg: datos.peso_corporal_kg } : {}),
              ...(datos.sexo !== undefined ? { sexo: datos.sexo } : {}),
            };
            return { prs, perfilesActualizados: { ...state.perfilesActualizados, [datos.alumno_id]: perfil } };
          });

        if (!hayRed()) {
          aplicarLocal();
          set((state) => ({
            pendientesMarcas: [...state.pendientesMarcas, m],
            aviso: "Sin conexión: el récord se sube al reconectar.",
          }));
          return { ok: true, encolado: true };
        }
        set({ guardandoPrId: datos.alumno_id, error: null });
        const r = await enviarMarca(m);
        if (!r.ok) {
          const error = r.error ?? "No pudimos guardar el récord.";
          set({ guardandoPrId: null, error });
          return { ok: false, error };
        }
        aplicarLocal();
        set({ guardandoPrId: null });
        return { ok: true, inscripto: r.inscripto };
      },

      actualizarPerfilAlumno: async (alumnoId, peso_corporal_kg, sexo) => {
        if (peso_corporal_kg <= 0 || peso_corporal_kg > 500) {
          return { ok: false, error: "El peso corporal debe ser mayor a 0 y hasta 500 kg." };
        }
        if (sexo !== "M" && sexo !== "F") {
          return { ok: false, error: "El sexo debe ser 'M' o 'F'." };
        }

        const prev = get().perfilesActualizados;
        const perfilesActualizados = {
          ...prev,
          [alumnoId]: { ...prev[alumnoId], peso_corporal_kg, sexo },
        };

        set({
          perfilesActualizados,
          aviso: "Datos de peso y sexo guardados en el perfil del alumno.",
        });
        return { ok: true };
      },

      calcularRanking: (params) => {
        const { perfiles, prs } = params;
        const mapaExistentes = new Set(params.alumnos.map((a) => a.id));
        const alumnosCombinados: Perfil[] = params.alumnos.map((a) => {
          const override = perfiles[a.id];
          if (override) {
            return {
              ...a,
              peso_corporal_kg: override.peso_corporal_kg ?? a.peso_corporal_kg,
              sexo: override.sexo ?? a.sexo,
            };
          }
          return a;
        });

        // Completar con stubs si hay alumnos en reservas o en perfilesActualizados no presentes en alumnos
        if (params.reservas) {
          for (const r of params.reservas) {
            if (!mapaExistentes.has(r.alumno_id)) {
              const override = perfiles[r.alumno_id];
              alumnosCombinados.push({
                id: r.alumno_id,
                nombre_completo: (r as any).alumno_nombre ?? "Alumno",
                email: `${r.alumno_id}@gozster.test`,
                rol: "ALUMNO",
                estado_membresia: "ACTIVA",
                peso_corporal_kg: override?.peso_corporal_kg ?? null,
                sexo: override?.sexo ?? null,
                profesor_asignado_id: "",
                fecha_baja: null,
                fecha_vencimiento_cuota: null,
                ultimo_entreno_at: null,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              });
              mapaExistentes.add(r.alumno_id);
            }
          }
        }

        // Asegurar que alumnos con PR registrado tengan su perfil cargado desde perfilesActualizados
        for (const p of prs) {
          if (!mapaExistentes.has(p.alumno_id)) {
            const override = perfiles[p.alumno_id];
            alumnosCombinados.push({
              id: p.alumno_id,
              nombre_completo: "Alumno",
              email: `${p.alumno_id}@gozster.test`,
              rol: "ALUMNO",
              estado_membresia: "ACTIVA",
              peso_corporal_kg: override?.peso_corporal_kg ?? null,
              sexo: override?.sexo ?? null,
              profesor_asignado_id: "",
              fecha_baja: null,
              fecha_vencimiento_cuota: null,
              ultimo_entreno_at: null,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            });
            mapaExistentes.add(p.alumno_id);
          }
        }

        return calcularRankingRelativo({
          prs,
          claseId: params.claseId,
          ejercicioId: params.ejercicioId,
          alumnos: alumnosCombinados,
          reservas: params.reservas,
        });
      },
      };
    },
    {
      name: "gozster-ranking-store",
      version: 3,
      storage: createJSONStorage(() => userScopedStorage),
      migrate: (persistedState: unknown, version: number) => {
        const state = (persistedState as Partial<RankingState>) ?? {};
        if (!version || version < 2) {
          const perfilesLimpios: Record<string, { peso_corporal_kg?: number; sexo?: "M" | "F" }> = {};
          for (const [k, v] of Object.entries(state.perfilesActualizados ?? {})) {
            if (!k.startsWith("demo-")) perfilesLimpios[k] = v;
          }
          return {
            ...state,
            prs: (state.prs ?? []).filter((p) => !p.id.startsWith("demo-")),
            perfilesActualizados: perfilesLimpios,
            claseIdSeleccionada: null,
            ejercicioIdSeleccionado: null,
          };
        }
        if (version < 3) {
          // GOZS-1408: la clase y el ejercicio se guardaban solos con el valor por defecto de la primera
          // visita (una clase vieja fuera del rango, un ejercicio sin marcas) y dejaban el ranking vacío.
          return { ...state, claseIdSeleccionada: null, ejercicioIdSeleccionado: null };
        }
        return state;
      },
      partialize: (state) => ({
        claseIdSeleccionada: state.claseIdSeleccionada,
        ejercicioIdSeleccionado: state.ejercicioIdSeleccionado,
        prs: state.prs,
        perfilesActualizados: state.perfilesActualizados,
        pendientesMarcas: state.pendientesMarcas,
        rankingAlumno: state.rankingAlumno,
        rankingAlumnoFecha: state.rankingAlumnoFecha,
        ultimaSincronizacionAt: state.ultimaSincronizacionAt,
      }),
    },
  ),
);

registerScopedStore({
  id: "ranking",
  reset: () => {
    vistasFrescas.vaciar();
    vistasEnCurso.clear();
    useRankingStore.setState(useRankingStore.getInitialState(), true);
  },
  rehydrate: () => useRankingStore.persist.rehydrate(),
});
