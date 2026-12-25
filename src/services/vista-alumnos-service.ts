import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Perfil } from "@/types/database.types";

/**
 * GOZS-1445 (T-21a): el directorio de Alumnos por páginas (`vista_alumnos`) y sus contadores
 * (`contar_alumnos`). Los filtros corren en la base; el cliente no filtra lo cargado.
 * Las filas tienen las mismas columnas que los alumnos del dataset de Studio, más el plan activo.
 */
export type AlumnoVista = Perfil & {
  plan_activo: { id: string; nombre: string } | null;
  /** GOZS-1502: estado de cuota (null sin acceso financiero) y modalidades del alumno. */
  cuota?: "AL_DIA" | "PENDIENTE" | "VENCIDA" | "EN_PAUSA" | "SIN_PLAN" | null;
  actividades?: string[];
};

/** Posición después de la última fila entregada. Lleva su orden: no sirve para la otra pestaña. */
export type CursorVistaAlumnos =
  | { orden: "nombre"; nombre: string; id: string }
  | { orden: "baja"; fecha_baja: string; id: string };

export interface PaginaVistaAlumnos {
  filas: AlumnoVista[];
  siguiente: CursorVistaAlumnos | null;
}

export interface FiltroDirectorio {
  q?: string | null;
  /** GOZS-1502: `inactivos` = no dados de baja con membresía no activa o sin entrenar 7+ días. */
  pestana: "activos" | "baja" | "inactivos";
  /** GOZS-1502: `debe` = solo cuota vencida. */
  cuota?: "al_dia" | "pendiente" | "nuevos" | "debe" | null;
  actividad?: "FUNCIONAL" | "BOXEO" | "RUTINAS" | null;
  sin_entrenar?: boolean;
}

/**
 * Chips (respetan pestaña, búsqueda, actividad y «sin entrenar») y pestañas (búsqueda, actividad y
 * «sin entrenar»). Ninguno depende del chip de cuota elegido (GOZS-1672).
 */
export interface ConteoDirectorio {
  todos: number;
  al_dia: number;
  pendiente: number;
  nuevos: number;
  activos: number;
  baja: number;
  /** GOZS-1502 (opcionales: stubs y semillas previas no los traen). */
  debe?: number;
  inactivos?: number;
  /** Membresía activa sin rutina activa (20261231241000); falta hasta que se aplica la migración. */
  sin_rutina?: number;
}

export const VISTA_ALUMNOS_LIMITE = 50;

/** Filtro con el que abre el directorio (pestaña Activos, sin chips ni búsqueda). */
export const FILTRO_INICIAL_DIRECTORIO: FiltroDirectorio = { pestana: "activos" };

/** Primera página del directorio leída por `sync_studio` o snapshot local, para sembrar el store sin repetir el pedido. */
export interface SemillaDirectorio {
  userId: string;
  filtro: FiltroDirectorio;
  pagina: PaginaVistaAlumnos;
  conteo: ConteoDirectorio;
}

/**
 * ADR-007 (GOZS-1543 / GOZS-1544): ensambla `SemillaDirectorio` a partir de `directorio_p1` y
 * `contadores` consolidados por `sync_studio` o por el snapshot local de Studio.
 * Devuelve `null` si falta alguno de los bloques (p. ej. rol `ALUMNO` o respuesta incompleta).
 */
export function armarSemillaDirectorio(
  userId: string | null,
  pagina: PaginaVistaAlumnos | null | undefined,
  conteo: ConteoDirectorio | null | undefined,
  filtro: FiltroDirectorio = FILTRO_INICIAL_DIRECTORIO,
): SemillaDirectorio | null {
  if (!userId || !pagina || !Array.isArray(pagina.filas) || !conteo || typeof conteo.todos !== "number") {
    return null;
  }
  return {
    userId,
    filtro,
    pagina: { filas: pagina.filas, siguiente: pagina.siguiente ?? null },
    conteo,
  };
}

/** Búsqueda normalizada: sin espacios en los bordes; vacía es "sin filtro". */
export const normalizarBusquedaAlumnos = (q: string | null | undefined): string => (q ?? "").trim();

/** Filtro tal como viaja: sin claves vacías, para que dos filtros iguales den la misma clave. */
export function filtroRpc(filtro: FiltroDirectorio): Record<string, string | boolean> {
  const salida: Record<string, string | boolean> = { pestana: filtro.pestana };
  const q = normalizarBusquedaAlumnos(filtro.q);
  if (q) salida.q = q;
  if (filtro.cuota) salida.cuota = filtro.cuota;
  if (filtro.actividad) salida.actividad = filtro.actividad;
  if (filtro.sin_entrenar) salida.sin_entrenar = true;
  return salida;
}

/** Llama a una RPC del directorio; un error o una respuesta con otra forma se lanza. */
async function leerDirectorio<T>(
  client: SupabaseClient<Database>,
  rpc: "vista_alumnos" | "contar_alumnos",
  args: { p_filtro: Json; p_cursor?: Json; p_limite?: number },
  esValida: (data: T) => boolean,
): Promise<T> {
  const { data, error } = await client.rpc(rpc, args);
  if (error) throw new Error(error.message || "No pudimos leer los alumnos.");
  if (!data || !esValida(data as unknown as T)) throw new Error(`Respuesta inválida de ${rpc}.`);
  return data as unknown as T;
}

export async function fetchVistaAlumnos(
  client: SupabaseClient<Database>,
  params: { filtro: FiltroDirectorio; cursor?: CursorVistaAlumnos | null; limite?: number },
): Promise<PaginaVistaAlumnos> {
  const pagina = await leerDirectorio<PaginaVistaAlumnos>(
    client,
    "vista_alumnos",
    {
      p_cursor: (params.cursor ?? null) as unknown as Json,
      p_limite: params.limite ?? VISTA_ALUMNOS_LIMITE,
      p_filtro: filtroRpc(params.filtro) as unknown as Json,
    },
    (p) => Array.isArray(p.filas),
  );
  return { filas: pagina.filas, siguiente: pagina.siguiente ?? null };
}

export const fetchConteoAlumnos = (client: SupabaseClient<Database>, filtro: FiltroDirectorio): Promise<ConteoDirectorio> =>
  leerDirectorio<ConteoDirectorio>(
    client,
    "contar_alumnos",
    { p_filtro: filtroRpc(filtro) as unknown as Json },
    (c) => typeof c.todos === "number",
  );
