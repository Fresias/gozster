import type { SupabaseClient } from "@supabase/supabase-js";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type {
  ActividadAlumno,
  AlumnoActividad,
  Cobro,
  Contratacion,
  Database,
  MedioPago,
  Pago,
  PlanMembresia,
} from "@/types/database.types";
import type { IngresosMensuales } from "@/lib/kpi-anual";
import { rangoPeriodoCobros } from "@/lib/kpis-negocio";

export interface CobrosSupabaseDataset {
  cobros: Cobro[];
  contrataciones: Contratacion[];
  planesMembresia: PlanMembresia[];
  pagos: Pago[];
  alumnoActividades: AlumnoActividad[];
}

export interface AsignarSuscripcionYCobroParams {
  alumnoId: string;
  planId?: string | null;
  actividad?: ActividadAlumno | null;
  monto?: number | null;
  pagado?: boolean;
  medioPago?: MedioPago | "MERCADO_PAGO";
  esAdicional?: boolean;
  concepto?: string | null;
  nota?: string | null;
  vecesPorSemana?: number | null;
  paseLibre?: boolean;
  /** GOZS-1493: fecha del pago (`YYYY-MM-DD`, hoy o pasada); el ciclo arranca ese día. Sin ella, hoy. */
  fechaPago?: string | null;
}

export interface AsignarSuscripcionYCobroResultado {
  contratacion_id: string;
  cobro_id: string;
  pago_id: string | null;
  estado_cobro: "PENDIENTE" | "PAGADO" | "VENCIDO";
  monto: number;
  concepto: string | null;
}

export interface RegistrarPagoParams {
  cobroId: string;
  monto: number;
  metodo: MedioPago | "MERCADO_PAGO";
  nota?: string | null;
}

/**
 * Carga cobros, contrataciones, planes de membresía, pagos y actividades desde Supabase
 * bajo RLS del usuario autenticado.
 */
/** Pagos que lee Cobros desde el 1 de enero del año anterior (GOZS-1408): alcanza para el último pago de
 * cada cuota y para el gráfico anual, sin bajar toda la historia del gimnasio. */
export function desdePagosCobros(ahora: Date = new Date()): string {
  return `${ahora.getUTCFullYear() - 1}-01-01T00:00:00Z`;
}

/** GOZS-1446 (T-21b): período de pagos de Cobros, `[1/1 del año anterior, 1/1 del año siguiente)`. */
export interface PeriodoPagos {
  desde: string;
  hasta: string;
}

export function periodoPagosCobros(ahora: Date = new Date()): PeriodoPagos {
  return { desde: desdePagosCobros(ahora), hasta: `${ahora.getUTCFullYear() + 1}-01-01T00:00:00Z` };
}

/** Cursor keyset de `vista_pagos`: el último pago de la página anterior. */
export interface CursorPagos {
  created_at: string;
  id: string;
}

export interface PaginaPagos {
  filas: Pago[];
  cursor: CursorPagos | null;
}

/** Filas por página: la primera llega con la página de servidor y el resto lo pide el navegador. */
export const PAGOS_POR_PAGINA = 100;

/**
 * GOZS-1446: una página de pagos del período por `vista_pagos` (keyset por `(created_at, id)`, RLS del
 * usuario). Sin cursor trae la primera; con el cursor de la respuesta anterior, la siguiente.
 */
export async function fetchPaginaPagos(
  clientParam?: SupabaseClient<Database>,
  periodo: PeriodoPagos = periodoPagosCobros(),
  cursor: CursorPagos | null = null,
  limite: number = PAGOS_POR_PAGINA,
): Promise<PaginaPagos> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("vista_pagos", {
    p_desde: periodo.desde,
    p_hasta: periodo.hasta,
    p_cursor: cursor ? { created_at: cursor.created_at, id: cursor.id } : undefined,
    p_limite: limite,
  });
  if (error) throw new Error(error.message);
  const pagina = (data ?? {}) as Partial<PaginaPagos>;
  return { filas: Array.isArray(pagina.filas) ? pagina.filas : [], cursor: pagina.cursor ?? null };
}

/**
 * OPT-12: PostgREST corta cada lectura en `max_rows` (1.000, supabase/config.toml) con código 200. Ninguna
 * lectura de Cobros puede llegar a ese tope sin enterarse: va filtrada por ids, con cursor o con aviso.
 */
export const POSTGREST_MAX_ROWS = 1000;
/** Cuotas pagadas por página (las impagas se leen completas, hasta el tope y con aviso). */
export const CUOTAS_PAGADAS_POR_PAGINA = 200;
/** Ids por pedido `in.(...)`, como `ARBOL_RUTINAS_LOTE`: la URL queda por debajo de ~6 KB. */
export const IDS_POR_LOTE = 150;
/**
 * Contrataciones por pedido al buscar el último pago de cada una: 30 contrataciones × 2 años de cuotas
 * mensuales son ~720 pagos, por debajo del tope de 1.000.
 */
export const CONTRATACIONES_POR_LOTE_PAGOS = 30;

const COLUMNAS_COBROS = "id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado, concepto, notas";
const COLUMNAS_CONTRATACIONES =
  "id, alumno_id, tipo_servicio, estado, dia_vencimiento, dias_aviso_previo, fecha_inicio, fecha_fin, plan_membresia_id, actividad, precio_pactado, created_at, updated_at";
const COLUMNAS_PLANES =
  "id, nombre, precio, limite_semanal, cantidad_actividades, duracion_meses, activo, notas, created_at, updated_at";
const COLUMNAS_ACTIVIDADES = "id, alumno_id, actividad, veces_por_semana, pase_libre, sin_dias_fijos, created_at, updated_at";
const COLUMNAS_PAGOS =
  "id, contratacion_id, alumno_id, cobro_id, estado, monto, monto_cobrado, monto_lista, medio_pago, nota, confirmado_at, created_at";

/** Cursor keyset de las cuotas pagadas: la última de la página anterior, por `(fecha_vencimiento, id)` desc. */
export interface CursorCuotas {
  fecha_vencimiento: string;
  id: string;
}

export interface PaginaCuotas {
  filas: Cobro[];
  cursor: CursorCuotas | null;
}

/** OPT-12: lo que lee Cobros sin recorrer tablas enteras. `pagos` siempre llega vacío. */
export interface CobrosDatasetAcotado extends CobrosSupabaseDataset {
  /** Cursor de la página siguiente de cuotas pagadas (null = no hay más). */
  cursorCuotasPagadas: CursorCuotas | null;
  /** true si las cuotas impagas llegaron al tope de PostgREST: puede haber más que no se ven. */
  cuotasImpagasAlTope: boolean;
}

export function enLotes<T>(items: readonly T[], tamano: number): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < items.length; i += tamano) lotes.push(items.slice(i, i + tamano));
  return lotes;
}

function unicos(ids: Iterable<string | null | undefined>): string[] {
  return [...new Set([...ids].filter((id): id is string => Boolean(id)))];
}

/** Lee por lotes de ids en paralelo y junta las filas. Sin ids, no viaja. */
async function porLotes<T>(
  ids: string[],
  tamano: number,
  leer: (lote: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  queLee: string,
): Promise<T[]> {
  if (ids.length === 0) return [];
  const respuestas = await Promise.all(enLotes(ids, tamano).map((lote) => leer(lote)));
  const filas: T[] = [];
  for (const r of respuestas) {
    if (r.error) throw new Error(`No se pudieron cargar ${queLee}: ${r.error.message}`);
    filas.push(...((r.data as T[] | null) ?? []));
  }
  return filas;
}

/**
 * OPT-12: una página de cuotas pagadas, de la más nueva a la más vieja por `(fecha_vencimiento, id)`.
 * Con página llena devuelve el cursor de la siguiente; se pide a demanda.
 */
export async function fetchPaginaCuotasPagadas(
  clientParam?: SupabaseClient<Database>,
  cursor: CursorCuotas | null = null,
  limite: number = CUOTAS_PAGADAS_POR_PAGINA,
): Promise<PaginaCuotas> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  let consulta = client.from("cobros").select(COLUMNAS_COBROS).eq("estado", "PAGADO");
  if (cursor) {
    consulta = consulta.or(
      `fecha_vencimiento.lt.${cursor.fecha_vencimiento},and(fecha_vencimiento.eq.${cursor.fecha_vencimiento},id.lt.${cursor.id})`,
    );
  }
  const { data, error } = await consulta
    .order("fecha_vencimiento", { ascending: false })
    .order("id", { ascending: false })
    .limit(limite);
  if (error) throw new Error(`No se pudieron cargar los cobros: ${error.message}`);
  const filas = (data as unknown as Cobro[] | null) ?? [];
  const ultima = filas[filas.length - 1];
  return {
    filas,
    cursor: filas.length >= limite && ultima ? { fecha_vencimiento: ultima.fecha_vencimiento, id: ultima.id } : null,
  };
}

/** OPT-12: contrataciones y actividades de las cuotas ya cargadas (por ids, en lotes). */
export async function fetchRelacionadasDeCuotas(
  client: SupabaseClient<Database>,
  cobros: Cobro[],
): Promise<Pick<CobrosSupabaseDataset, "contrataciones" | "alumnoActividades">> {
  const contratacionIds = unicos(cobros.map((c) => c.contratacion_id));
  const alumnoIds = unicos(cobros.map((c) => c.alumno_id));
  const [contrataciones, alumnoActividades] = await Promise.all([
    porLotes<Contratacion>(
      contratacionIds,
      IDS_POR_LOTE,
      (lote) => client.from("contrataciones").select(COLUMNAS_CONTRATACIONES).in("id", lote),
      "las contrataciones",
    ),
    porLotes<AlumnoActividad>(
      alumnoIds,
      IDS_POR_LOTE,
      (lote) => client.from("alumno_actividades").select(COLUMNAS_ACTIVIDADES).in("alumno_id", lote),
      "las actividades",
    ),
  ]);
  return { contrataciones, alumnoActividades };
}

/**
 * OPT-12: cuotas, contrataciones, planes y actividades de Cobros sin `select("*")` ni lecturas sin tope.
 * Impagas completas (hasta 1.000, con aviso si llegan), pagadas por página, y el resto filtrado por los
 * ids de esas cuotas. Los pagos no se leen acá: primera página de `vista_pagos` y `kpi_ingresos_mensuales`.
 */
export async function fetchCobrosDatasetFromSupabase(
  clientParam?: SupabaseClient<Database>,
): Promise<CobrosDatasetAcotado> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const [impagasRes, pagadas, planesMembresiaRes] = await Promise.all([
    client
      .from("cobros")
      .select(COLUMNAS_COBROS)
      .neq("estado", "PAGADO")
      .order("fecha_vencimiento", { ascending: false })
      .order("id", { ascending: false })
      .limit(POSTGREST_MAX_ROWS),
    fetchPaginaCuotasPagadas(client),
    client.from("planes_membresia").select(COLUMNAS_PLANES).order("precio", { ascending: true }).limit(200),
  ]);

  if (impagasRes.error) {
    throw new Error(`No se pudieron cargar los cobros: ${impagasRes.error.message}`);
  }
  if (planesMembresiaRes.error) {
    throw new Error(`No se pudieron cargar los planes de membresía: ${planesMembresiaRes.error.message}`);
  }
  const impagas = (impagasRes.data as unknown as Cobro[] | null) ?? [];
  const cobros = [...impagas, ...pagadas.filas];
  const relacionadas = await fetchRelacionadasDeCuotas(client, cobros);

  return {
    cobros,
    contrataciones: relacionadas.contrataciones,
    planesMembresia: (planesMembresiaRes.data as unknown as PlanMembresia[] | null) ?? [],
    pagos: [],
    alumnoActividades: relacionadas.alumnoActividades,
    cursorCuotasPagadas: pagadas.cursor,
    cuotasImpagasAlTope: impagas.length >= POSTGREST_MAX_ROWS,
  };
}

/**
 * OPT-12: pagos confirmados del período de las contrataciones pedidas, para el "último pago" de sus
 * cuotas pagadas (misma regla de siempre: el pago confirmado más nuevo de la contratación), sin recorrer
 * todas las páginas de `vista_pagos`.
 */
export async function fetchPagosDeContrataciones(
  client: SupabaseClient<Database>,
  contratacionIds: string[],
  periodo: PeriodoPagos = periodoPagosCobros(),
): Promise<Pago[]> {
  return porLotes<Pago>(
    unicos(contratacionIds),
    CONTRATACIONES_POR_LOTE_PAGOS,
    (lote) =>
      client
        .from("pagos")
        .select(COLUMNAS_PAGOS)
        .in("contratacion_id", lote)
        .eq("estado", "CONFIRMADO")
        .gte("created_at", periodo.desde)
        .lt("created_at", periodo.hasta)
        .order("created_at", { ascending: false })
        .limit(POSTGREST_MAX_ROWS),
    "los pagos",
  );
}

/** OPT-12: nombre y contacto de los alumnos de las cuotas cargadas (por ids, en lotes). */
export async function fetchPerfilesPorIds(
  client: SupabaseClient<Database>,
  ids: string[],
): Promise<Array<{ id: string; nombre_completo: string; email: string | null; telefono: string | null }>> {
  return porLotes(
    unicos(ids),
    IDS_POR_LOTE,
    (lote) => client.from("perfiles").select("id, nombre_completo, email, telefono").in("id", lote),
    "los perfiles de alumnos",
  );
}

/** OPT-12: período del agregado de ingresos, en días civiles AR (los dos extremos incluidos). */
export interface PeriodoIngresos {
  desde: string;
  hasta: string;
  /** Lunes de la semana en curso: desde ahí llega el detalle por día (total de "semana"). */
  detalleDiasDesde: string;
}

/** OPT-12: del 1 de enero del año anterior al 31 de diciembre de este año, como el período de pagos. */
export function periodoIngresosCobros(ahora: Date = new Date()): PeriodoIngresos {
  const anio = ahora.getUTCFullYear();
  return {
    desde: `${anio - 1}-01-01`,
    hasta: `${anio}-12-31`,
    detalleDiasDesde: rangoPeriodoCobros("semana", ahora).desde,
  };
}

/** OPT-12: clave del agregado en el store: usuario y período. */
export function claveIngresosMensuales(userId: string | null, periodo: PeriodoIngresos): string {
  return `${userId ?? "anon"}|${periodo.desde}|${periodo.hasta}|${periodo.detalleDiasDesde}`;
}

/** OPT-12: ingresos confirmados por (mes, categoría) y por día en 1 viaje (`kpi_ingresos_mensuales`, RLS). */
export async function fetchIngresosMensuales(
  clientParam?: SupabaseClient<Database>,
  periodo: PeriodoIngresos = periodoIngresosCobros(),
): Promise<IngresosMensuales> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("kpi_ingresos_mensuales", {
    p_desde: periodo.desde,
    p_hasta: periodo.hasta,
    p_detalle_dias_desde: periodo.detalleDiasDesde,
  });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Partial<IngresosMensuales>;
  return {
    desde: r.desde ?? periodo.desde,
    hasta: r.hasta ?? periodo.hasta,
    anio_ultimo_pago: r.anio_ultimo_pago ?? null,
    meses: Array.isArray(r.meses) ? r.meses.map((m) => ({ ...m, total: Number(m.total) })) : [],
    dias: Array.isArray(r.dias) ? r.dias.map((d) => ({ ...d, total: Number(d.total) })) : [],
  };
}

/**
 * Invoca la RPC transaccional `asignar_suscripcion_y_cobro` en Supabase.
 */
export async function asignarSuscripcionYCobro(
  params: AsignarSuscripcionYCobroParams,
  clientParam?: SupabaseClient<Database>,
): Promise<AsignarSuscripcionYCobroResultado> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("asignar_suscripcion_y_cobro", {
    p_alumno_id: params.alumnoId,
    p_plan_id: params.planId ?? null,
    p_actividad: params.actividad ?? null,
    p_monto: params.monto ?? null,
    p_pagado: params.pagado ?? false,
    p_medio_pago: params.medioPago ?? "TRANSFERENCIA",
    p_es_adicional: params.esAdicional ?? true,
    p_concepto: params.concepto ?? null,
    p_nota: params.nota ?? null,
    p_veces_por_semana: params.vecesPorSemana ?? null,
    p_pase_libre: params.paseLibre ?? false,
    ...(params.fechaPago ? { p_fecha_pago: params.fechaPago } : {}),
  });

  if (error) {
    throw new Error(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    throw new Error("La RPC asignar_suscripcion_y_cobro no devolvió resultado.");
  }
  return row as AsignarSuscripcionYCobroResultado;
}

/**
 * Invoca la RPC `registrar_pago` en Supabase permitiendo monto ajustado y nota opcional.
 */
export async function registrarPagoReal(
  params: RegistrarPagoParams,
  clientParam?: SupabaseClient<Database>,
): Promise<Cobro> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("registrar_pago", {
    p_cobro_id: params.cobroId,
    p_monto: params.monto,
    p_metodo: params.metodo,
    p_nota: params.nota ?? null,
  });

  if (error) {
    throw new Error(error.message);
  }
  if (!data) {
    throw new Error("La RPC registrar_pago no devolvió el cobro actualizado.");
  }
  return data as Cobro;
}
