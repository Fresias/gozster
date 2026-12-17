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

export async function fetchCobrosDatasetFromSupabase(
  clientParam?: SupabaseClient<Database>,
  options?: { omitirPagos?: boolean },
): Promise<CobrosSupabaseDataset> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const [
    cobrosRes,
    contratacionesRes,
    planesMembresiaRes,
    pagosRes,
    alumnoActividadesRes,
  ] = await Promise.all([
    client.from("cobros").select("*").order("fecha_vencimiento", { ascending: false }),
    client.from("contrataciones").select("*").order("created_at", { ascending: false }),
    client.from("planes_membresia").select("*").order("precio", { ascending: true }),
    options?.omitirPagos
      ? Promise.resolve({ data: [], error: null })
      : client.from("pagos").select("*").order("created_at", { ascending: false }),
    client.from("alumno_actividades").select("*").order("created_at", { ascending: true }),
  ]);

  if (cobrosRes.error) {
    throw new Error(`No se pudieron cargar los cobros: ${cobrosRes.error.message}`);
  }
  if (contratacionesRes.error) {
    throw new Error(`No se pudieron cargar las contrataciones: ${contratacionesRes.error.message}`);
  }
  if (planesMembresiaRes.error) {
    throw new Error(`No se pudieron cargar los planes de membresía: ${planesMembresiaRes.error.message}`);
  }
  if (pagosRes.error) {
    throw new Error(`No se pudieron cargar los pagos: ${pagosRes.error.message}`);
  }
  if (alumnoActividadesRes.error) {
    throw new Error(`No se pudieron cargar las actividades: ${alumnoActividadesRes.error.message}`);
  }

  return {
    cobros: (cobrosRes.data as Cobro[]) ?? [],
    contrataciones: (contratacionesRes.data as Contratacion[]) ?? [],
    planesMembresia: (planesMembresiaRes.data as PlanMembresia[]) ?? [],
    pagos: (pagosRes.data as Pago[]) ?? [],
    alumnoActividades: (alumnoActividadesRes.data as AlumnoActividad[]) ?? [],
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
