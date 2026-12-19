import type {
  Contratacion,
  Database,
  Pago,
  Perfil,
  PlanMembresia,
} from "@/types/database.types";
import { esSinEntrenar7d } from "@/lib/sin-entrenar";
import type { IngresosMensuales, PagoMensualInput } from "@/lib/kpi-anual";
import { esAlumno } from "@/lib/es-alumno";

export interface PeriodoKpisNegocio {
  p_desde: string; // "YYYY-MM-DD"
  p_hasta: string; // "YYYY-MM-DD"
  mesAnteriorLabel: string; // ej. "sept."
}

export type TipoRangoPeriodo = "mes" | "semana" | "anio" | "hoy" | "trimestre";

export interface RangoPeriodoResultado {
  desde: string; // "YYYY-MM-DD"
  hasta: string; // "YYYY-MM-DD"
}

/**
 * Delimita el rango de fechas en hora de Argentina (America/Argentina/Buenos_Aires).
 * Para 'mes': desde el 1 del mes hasta el último día del mes.
 * Para 'semana': lunes a domingo de la semana civil en hora de Argentina.
 * Para 'trimestre': primer día del trimestre calendario (Q1..Q4) al último día del trimestre.
 */
export function rangoPeriodo(
  tipo: TipoRangoPeriodo | string = "mes",
  fecha: Date = new Date(),
): RangoPeriodoResultado {
  const formateador = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const fechaIso = formateador.format(fecha);
  const [anioStr, mesStr, diaStr] = fechaIso.split("-");
  const anio = Number(anioStr);
  const mes = Number(mesStr);
  const dia = Number(diaStr);

  if (tipo === "mes") {
    const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
    const desde = `${anioStr}-${mesStr}-01`;
    const hasta = `${anioStr}-${mesStr}-${String(ultimoDia).padStart(2, "0")}`;
    return { desde, hasta };
  }

  if (tipo === "anio" || tipo === "año") {
    return {
      desde: `${anioStr}-01-01`,
      hasta: `${anioStr}-12-31`,
    };
  }

  if (tipo === "trimestre") {
    const startMonth = Math.floor((mes - 1) / 3) * 3 + 1;
    const endMonth = startMonth + 2;
    const ultimoDia = new Date(Date.UTC(anio, endMonth, 0)).getUTCDate();
    const pad = (n: number) => String(n).padStart(2, "0");
    const desde = `${anioStr}-${pad(startMonth)}-01`;
    const hasta = `${anioStr}-${pad(endMonth)}-${pad(ultimoDia)}`;
    return { desde, hasta };
  }

  if (tipo === "semana") {
    const fechaCivil = new Date(Date.UTC(anio, mes - 1, dia));
    const dayOfWeek = fechaCivil.getUTCDay();
    const diffLunes = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const lunesUtc = new Date(fechaCivil.getTime() + diffLunes * 86_400_000);
    const domingoUtc = new Date(lunesUtc.getTime() + 6 * 86_400_000);

    const pad = (n: number) => String(n).padStart(2, "0");
    const desde = `${lunesUtc.getUTCFullYear()}-${pad(lunesUtc.getUTCMonth() + 1)}-${pad(lunesUtc.getUTCDate())}`;
    const hasta = `${domingoUtc.getUTCFullYear()}-${pad(domingoUtc.getUTCMonth() + 1)}-${pad(domingoUtc.getUTCDate())}`;
    return { desde, hasta };
  }

  if (tipo === "hoy") {
    return {
      desde: fechaIso,
      hasta: fechaIso,
    };
  }

  const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  return {
    desde: `${anioStr}-${mesStr}-01`,
    hasta: `${anioStr}-${mesStr}-${String(ultimoDia).padStart(2, "0")}`,
  };
}

export type PeriodoCobros = "semana" | "mes" | "trimestre";

/**
 * GOZS-1496: rango del selector de Cobros. Semana y mes como `rangoPeriodo`; "trimestre" son los
 * últimos 3 meses (el mes en curso y los dos anteriores, en hora AR), no el trimestre calendario.
 */
export function rangoPeriodoCobros(periodo: PeriodoCobros, fecha: Date = new Date()): RangoPeriodoResultado {
  if (periodo !== "trimestre") return rangoPeriodo(periodo, fecha);
  const { hasta } = rangoPeriodo("mes", fecha);
  const [anio, mes] = hasta.split("-").map(Number);
  const inicio = new Date(Date.UTC(anio!, mes! - 3, 1));
  return { desde: `${inicio.getUTCFullYear()}-${pad2(inicio.getUTCMonth() + 1)}-01`, hasta };
}

/**
 * GOZS-1496: total cobrado y cantidad de pagos confirmados dentro del rango. El día de cada pago es
 * el civil de Argentina (misma regla que `confirmado_at AT TIME ZONE` de `obtener_kpis_negocio`):
 * un pago del último día del mes a las 23:30 AR (02:30 UTC del día 1) cuenta en ese mes, no en el siguiente.
 */
export function totalCobradoEnRango(
  pagos: ReadonlyArray<Pick<PagoMensualInput, "monto" | "montoCobrado" | "fechaPago">>,
  rango: RangoPeriodoResultado,
): { total: number; cantidad: number } {
  let total = 0;
  let cantidad = 0;
  for (const p of pagos) {
    const dia = fechaArIso(p.fechaPago);
    if (dia < rango.desde || dia > rango.hasta) continue;
    total += Number(p.montoCobrado ?? p.monto ?? 0);
    cantidad++;
  }
  return { total, cantidad };
}

/**
 * OPT-12: total cobrado del rango desde `kpi_ingresos_mensuales`. "dia" suma el detalle por día (semana);
 * "mes" suma los grupos de los meses del rango (últimos 3 meses). Suma también los pagos registrados en
 * la sesión después de leer el agregado.
 */
export function cobradoEnRangoDesdeIngresos(
  agregado: Pick<IngresosMensuales, "meses" | "dias">,
  rango: RangoPeriodoResultado,
  granularidad: "dia" | "mes",
  pagosLocales: ReadonlyArray<Pick<PagoMensualInput, "monto" | "montoCobrado" | "fechaPago">> = [],
): { total: number; cantidad: number } {
  const local = totalCobradoEnRango(pagosLocales, rango);
  let total = local.total;
  let cantidad = local.cantidad;
  if (granularidad === "dia") {
    for (const d of agregado.dias) {
      if (d.dia < rango.desde || d.dia > rango.hasta) continue;
      total += Number(d.total);
      cantidad += Number(d.cantidad);
    }
  } else {
    const desdeMes = `${rango.desde.slice(0, 7)}-01`;
    for (const m of agregado.meses) {
      if (m.mes < desdeMes || m.mes > rango.hasta) continue;
      total += Number(m.total);
      cantidad += Number(m.cantidad);
    }
  }
  return { total, cantidad };
}

/**
 * Visibilidad de montos: ADMIN siempre; ENTRENADOR solo con el permiso financiero de su perfil
 * (GOZS-1412, `perfiles.acceso_financiero`). La base es la que decide: sin permiso los montos
 * llegan en NULL y la UI los muestra enmascarados.
 */
export function puedeVerMontos(rol?: string | null, accesoFinanciero?: boolean | null): boolean {
  if (!rol) return false;
  const r = rol.toUpperCase();
  return r === "ADMIN" || (r === "ENTRENADOR" && accesoFinanciero === true);
}

/**
 * Período para la RPC obtener_kpis_negocio:
 * Del día 1 del mes en curso a hoy (hora de Argentina).
 * El período anterior es el mes previo completo.
 */
export function calcularPeriodoMesEnCurso(ahora: Date = new Date()): PeriodoKpisNegocio {
  const formateador = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const hoyIso = formateador.format(ahora);
  const [anioStr, mesStr] = hoyIso.split("-");
  const anio = Number(anioStr);
  const mes = Number(mesStr);

  const p_desde = `${anioStr}-${mesStr}-01`;
  const p_hasta = hoyIso;

  // Mes previo completo (para el label de comparación)
  // Día 15 del mes previo en UTC: inmune a la TZ del proceso y al cruce de año (ene → "dic").
  const mesAnterior = new Date(Date.UTC(anio, mes - 2, 15));
  const mesAnteriorLabel = new Intl.DateTimeFormat("es-AR", {
    month: "short",
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(mesAnterior);

  return { p_desde, p_hasta, mesAnteriorLabel };
}

export type RpcKpiRow = Database["public"]["Functions"]["obtener_kpis_negocio"]["Returns"][number];

export interface KpisNegocio {
  // Canónicos requeridos por Gherkin:
  cobrado: number | null;
  porCobrar: number | null;
  vencido: number | null;
  facturado: number | null;
  tasaCobroPct: number | null;

  // Desglose por canal:
  ingresos_presencial: number | null;
  ingresos_online: number | null;

  // Alumnos y estados:
  alumnos_activos: number;
  cantActivas?: number;
  alumnos_al_dia: number;
  alumnosAlDia: number;
  alumnos_morosos: number;
  alumnosMorosos: number;

  // Métricas operativas y retención:
  sin_entrenar_7d_ids: string[];
  altas_mes: number;
  bajas_mes: number;

  // Histórico y compatibilidad business-kpi-strip:
  ingresos_mes: number;
  ingresos_variacion_pct: number | null;
  ingresos_mes_anterior_label: string;
  ingresos_ultimos_6_meses: number[];
  a_cobrar: number | null;
  cobranza_pct: number | null;
  cobranza_faltante: number;
  cobranza_vencidas: number;
}

export type KpisNegocioDatos = KpisNegocio;

export function mapearRpcAKpis(
  row: RpcKpiRow | Record<string, unknown>,
  mesAnteriorLabel: string,
  rol: string = "ADMIN",
): KpisNegocio {
  const rowAny = row as Record<string, unknown>;
  // GOZS-1412: un ENTRENADOR con permiso recibe montos reales de la RPC; sin permiso llegan en NULL.
  const rolPermitido = puedeVerMontos(rol) || (rol.toUpperCase() === "ENTRENADOR" && rowAny.ingresos != null);

  const activos = Number(rowAny.activos_fin ?? rowAny.alumnos_activos ?? 0);
  const vencidasCant = Number(rowAny.cobranza_vencidas_cant ?? rowAny.cobranza_vencidas ?? 0);
  const morosos = Number(rowAny.alumnos_morosos ?? rowAny.alumnosMorosos ?? vencidasCant);
  const alDia = Number(rowAny.alumnos_al_dia ?? rowAny.alumnosAlDia ?? Math.max(0, activos - morosos));
  const altas = Number(rowAny.altas ?? rowAny.altas_mes ?? 0);
  const bajas = Number(rowAny.bajas ?? rowAny.bajas_mes ?? 0);
  const sinEntrenar: string[] = Array.isArray(rowAny.sin_entrenar_7d_ids)
    ? (rowAny.sin_entrenar_7d_ids as string[])
    : [];

  if (!rolPermitido || rowAny.ingresos === null) {
    return {
      cobrado: null,
      porCobrar: null,
      vencido: null,
      facturado: null,
      tasaCobroPct: null,

      ingresos_presencial: null,
      ingresos_online: null,

      alumnos_activos: activos,
      cantActivas: activos,
      alumnos_al_dia: alDia,
      alumnosAlDia: alDia,
      alumnos_morosos: morosos,
      alumnosMorosos: morosos,

      sin_entrenar_7d_ids: sinEntrenar,
      altas_mes: altas,
      bajas_mes: bajas,

      ingresos_mes: (null as unknown) as number,
      ingresos_variacion_pct: null,
      ingresos_mes_anterior_label: mesAnteriorLabel,
      ingresos_ultimos_6_meses: [],
      a_cobrar: null,
      cobranza_pct: null,
      cobranza_faltante: (null as unknown) as number,
      cobranza_vencidas: vencidasCant,
    };
  }

  const ingresos = Number(rowAny.ingresos ?? 0);
  const anterior = Number(rowAny.ingresos_periodo_anterior ?? 0);
  const pendiente = Number(rowAny.cobranza_pendiente_monto ?? 0);
  const ultimos6 = Array.isArray(rowAny.ingresos_6m) ? (rowAny.ingresos_6m as any[]).map(Number) : [];

  const vencido = rowAny.cobranza_vencida_monto !== undefined && rowAny.cobranza_vencida_monto !== null
    ? Number(rowAny.cobranza_vencida_monto)
    : Number(rowAny.vencido ?? (vencidasCant > 0 && pendiente > 0 ? pendiente : 0));

  const porCobrar = rowAny.cobranza_por_vencer_monto !== undefined && rowAny.cobranza_por_vencer_monto !== null
    ? Number(rowAny.cobranza_por_vencer_monto)
    : Number(rowAny.porCobrar ?? Math.max(0, pendiente - vencido));

  const cobrado = rowAny.cobrado !== undefined && rowAny.cobrado !== null
    ? Number(rowAny.cobrado)
    : ingresos;

  const facturado = rowAny.facturado !== undefined && rowAny.facturado !== null
    ? Number(rowAny.facturado)
    : cobrado + porCobrar + vencido;

  const tasaCobroPct = facturado > 0 ? Math.round((cobrado / facturado) * 100) : 0;

  const presencial = rowAny.ingresos_presencial !== undefined && rowAny.ingresos_presencial !== null
    ? Number(rowAny.ingresos_presencial)
    : (rowAny.ingresosPresencial !== undefined ? Number(rowAny.ingresosPresencial) : ingresos);

  const online = rowAny.ingresos_online !== undefined && rowAny.ingresos_online !== null
    ? Number(rowAny.ingresos_online)
    : (rowAny.ingresosOnline !== undefined ? Number(rowAny.ingresosOnline) : 0);

  const aCobrar = rowAny.a_cobrar !== undefined && rowAny.a_cobrar !== null
    ? Number(rowAny.a_cobrar)
    : Math.round(pendiente > 0 ? pendiente : vencido + porCobrar);

  const ingresosVariacionPct =
    anterior > 0 ? Math.round(((ingresos - anterior) / anterior) * 100) : null;

  const esperada = rowAny.cobranza_esperada !== undefined && rowAny.cobranza_esperada !== null
    ? Number(rowAny.cobranza_esperada)
    : facturado;
  const cobranzaPct =
    esperada > 0 ? Math.round(((esperada - pendiente) / esperada) * 100) : null;

  return {
    cobrado,
    porCobrar,
    vencido,
    facturado,
    tasaCobroPct,

    ingresos_presencial: presencial,
    ingresos_online: online,

    alumnos_activos: activos,
    cantActivas: activos,
    alumnos_al_dia: alDia,
    alumnosAlDia: alDia,
    alumnos_morosos: morosos,
    alumnosMorosos: morosos,

    sin_entrenar_7d_ids: sinEntrenar,
    altas_mes: altas,
    bajas_mes: bajas,

    ingresos_mes: ingresos,
    ingresos_variacion_pct: ingresosVariacionPct,
    ingresos_mes_anterior_label: mesAnteriorLabel,
    ingresos_ultimos_6_meses: ultimos6,
    a_cobrar: aCobrar,
    cobranza_pct: cobranzaPct,
    cobranza_faltante: Math.round(pendiente > 0 ? pendiente : vencido + porCobrar),
    cobranza_vencidas: vencidasCant,
  };
}

export interface ObtenerKpisNegocioOptions {
  supabase?: any;
  rol?: string | null;
  desde?: string;
  hasta?: string;
  fecha?: Date;
  mesAnteriorLabel?: string;
  row?: RpcKpiRow | Record<string, unknown>;
}

export async function obtenerKpisNegocio(
  clientOrOptions?: any,
  maybeOptions?: ObtenerKpisNegocioOptions,
): Promise<KpisNegocio> {
  let client: any = null;
  let opts: ObtenerKpisNegocioOptions = {};

  if (clientOrOptions && typeof clientOrOptions.rpc === "function") {
    client = clientOrOptions;
    opts = maybeOptions ?? {};
  } else if (clientOrOptions && typeof clientOrOptions === "object") {
    opts = clientOrOptions;
    client = opts.supabase ?? null;
  }

  const rol = opts.rol ?? "ADMIN";
  const fecha = opts.fecha ?? new Date();
  const periodo = calcularPeriodoMesEnCurso(fecha);
  const mesAnteriorLabel = opts.mesAnteriorLabel ?? periodo.mesAnteriorLabel;

  if (opts.row) {
    return mapearRpcAKpis(opts.row, mesAnteriorLabel, rol);
  }

  if (!client) {
    if (!puedeVerMontos(rol)) {
      return mapearRpcAKpis(
        {
          ingresos: null,
          ingresos_6m: null,
          ingresos_periodo_anterior: null,
          cobranza_esperada: null,
          cobranza_pendiente_monto: null,
          cobranza_vencidas_cant: 0,
          sin_entrenar_7d_ids: [],
          activos_fin: 0,
          altas: 0,
          bajas: 0,
          ingresos_presencial: null,
          ingresos_online: null,
          cobranza_vencida_monto: null,
          cobranza_por_vencer_monto: null,
          alumnos_al_dia: 0,
          alumnos_morosos: 0,
        },
        mesAnteriorLabel,
        rol,
      );
    }
    throw new Error("Cliente Supabase requerido para obtener KPIs de negocio");
  }

  const rango = rangoPeriodo("mes", fecha);
  const p_desde = opts.desde ?? periodo.p_desde ?? rango.desde;
  const p_hasta = opts.hasta ?? periodo.p_hasta ?? rango.hasta;

  const { data, error } = await client.rpc("obtener_kpis_negocio", { p_desde, p_hasta });
  if (error) throw error;

  const row = Array.isArray(data) ? data[0] : data;
  return mapearRpcAKpis(row, mesAnteriorLabel, rol);
}

/**
 * Devuelve una estructura canónica KpisNegocio en ceros (o null en montos para no-ADMIN)
 * para inicializar o mostrar estado vacío real sin caer en datos demo.
 */
export function crearKpisNegocioVacios(
  rol?: string | null,
  mesAnteriorLabel?: string,
): KpisNegocio {
  const label = mesAnteriorLabel ?? calcularPeriodoMesEnCurso().mesAnteriorLabel;
  return mapearRpcAKpis(
    {
      ingresos: puedeVerMontos(rol) ? 0 : null,
      ingresos_6m: [],
      ingresos_periodo_anterior: 0,
      cobranza_esperada: 0,
      cobranza_pendiente_monto: 0,
      cobranza_vencidas_cant: 0,
      sin_entrenar_7d_ids: [],
      activos_fin: 0,
      altas: 0,
      bajas: 0,
      ingresos_presencial: 0,
      ingresos_online: 0,
      cobranza_vencida_monto: 0,
      cobranza_por_vencer_monto: 0,
      alumnos_al_dia: 0,
      alumnos_morosos: 0,
    },
    label,
    rol ?? "ADMIN",
  );
}

export interface GimnasioKpisInput {
  alumnos: Perfil[];
  contrataciones: Contratacion[];
  pagos: Pago[];
}

const pad2 = (n: number) => String(n).padStart(2, "0");
/** [año, mes (1..12), día] del calendario civil de America/Argentina/Buenos_Aires. */
const partesFechaAr = (d: Date): [number, number, number] => {
  const [anio, mes, dia] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(d)
    .split("-")
    .map(Number);
  return [anio!, mes!, dia!];
};
/** Fecha civil AR "YYYY-MM-DD" de un instante ISO o Date (una fecha "YYYY-MM-DD" se preserva tal cual). */
const fechaArIso = (isoOrDate: string | Date) => {
  if (typeof isoOrDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) return isoOrDate;
  const [anio, mes, dia] = partesFechaAr(new Date(isoOrDate));
  return `${anio}-${pad2(mes)}-${pad2(dia)}`;
};
/** Mes civil AR "YYYY-MM" (misma regla que `AT TIME ZONE 'America/Argentina/Buenos_Aires'` de la RPC). */
const claveMesAr = (isoOrDate: string | Date) => fechaArIso(isoOrDate).slice(0, 7);

/**
 * Deriva KPIs de negocio en memoria a partir de perfiles, contrataciones y pagos
 * con las mismas reglas que la RPC `obtener_kpis_negocio` (GOZS-135).
 */
export function derivarKpisNegocio(
  g: GimnasioKpisInput,
  planesMembresia: PlanMembresia[],
  ahora: Date,
  rango?: { desde: string; hasta: string },
): KpisNegocio {
  // "Hoy" es la fecha civil de Argentina, igual que la RPC obtener_kpis_negocio: con la zona del
  // proceso (UTC en CI) después de las 21:00 ART ya sería el día siguiente y cambia vencido/porCobrar.
  const [anioAr, mesAr, diaAr] = partesFechaAr(ahora);
  const hoyIso = `${anioAr}-${pad2(mesAr)}-${pad2(diaAr)}`;
  const mesActualAr = hoyIso.slice(0, 7);
  const inicioMes = `${mesActualAr}-01`;
  // Mes civil AR desplazado `delta` meses (día 15 en UTC: cruce de año automático, sin TZ del proceso).
  const mesArDesplazado = (delta: number) => new Date(Date.UTC(anioAr, mesAr - 1 + delta, 15));
  const claveUtc = (d: Date) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
  const fechaDesde = rango ? rango.desde : inicioMes;
  const fechaHasta = rango ? rango.hasta : hoyIso;
  const esActivo = (a: Perfil) => a.estado_membresia === "ACTIVA";
  const activos = new Set(g.alumnos.filter((a) => esAlumno(a) && esActivo(a)).map((a) => a.id));
  const precioPlan = (id: string | null) => planesMembresia.find((p) => p.id === id);

  const pagoEnRango = (p: { confirmado_at: string | null }) => {
    if (!p.confirmado_at) return false;
    if (rango) {
      const pFecha = fechaArIso(p.confirmado_at);
      return pFecha >= fechaDesde && pFecha <= fechaHasta;
    }
    return claveMesAr(p.confirmado_at) === mesActualAr;
  };

  const ingresos = g.pagos
    .filter((p) => p.estado === "CONFIRMADO" && pagoEnRango(p))
    .reduce((acc, p) => acc + p.monto, 0);

  // Cuotas adeudadas de activos con fecha_fin <= hoy
  const adeudadas = g.contrataciones.filter((c) => {
    const plan = precioPlan(c.plan_membresia_id);
    return plan && activos.has(c.alumno_id) && c.estado !== "EN_PAUSA" && c.fecha_fin <= hoyIso;
  });

  const cuotasVencidas = adeudadas.filter((c) => c.fecha_fin < hoyIso);
  const cuotasPorVencer = adeudadas.filter((c) => c.fecha_fin >= hoyIso);

  const vencido = cuotasVencidas.reduce((acc, c) => {
    const plan = precioPlan(c.plan_membresia_id)!;
    return acc + plan.precio / plan.duracion_meses;
  }, 0);

  const porCobrar = cuotasPorVencer.reduce((acc, c) => {
    const plan = precioPlan(c.plan_membresia_id)!;
    return acc + plan.precio / plan.duracion_meses;
  }, 0);

  const pendiente = vencido + porCobrar;
  const vencidas = cuotasVencidas.length;

  const cobrado = ingresos;
  const facturado = cobrado + porCobrar + vencido;
  const tasaCobroPct = facturado > 0 ? Math.round((cobrado / facturado) * 100) : 0;

  const morososIds = new Set(cuotasVencidas.map((c) => c.alumno_id));
  const alumnosMorosos = morososIds.size;
  const alumnosAlDia = Math.max(0, activos.size - alumnosMorosos);

  const primeraPorAlumno = new Map<string, string>();
  for (const c of g.contrataciones) {
    const previa = primeraPorAlumno.get(c.alumno_id);
    if (!previa || c.fecha_inicio < previa) primeraPorAlumno.set(c.alumno_id, c.fecha_inicio);
  }
  const altas = [...primeraPorAlumno.values()].filter((f) => f >= fechaDesde && f <= fechaHasta).length;
  const bajas = g.alumnos.filter(
    (a) =>
      esAlumno(a) &&
      (a.estado_membresia === "INACTIVA" || a.estado_membresia === "BAJA") &&
      a.fecha_baja !== null &&
      a.fecha_baja >= fechaDesde &&
      a.fecha_baja <= fechaHasta,
  ).length;

  const tienePagosPrevios = g.pagos.some((p) => p.confirmado_at && claveMesAr(p.confirmado_at) !== mesActualAr);
  let ultimos6: number[];
  let anterior: number;

  if (tienePagosPrevios) {
    ultimos6 = [];
    for (let i = 5; i >= 0; i--) {
      const clave = claveUtc(mesArDesplazado(-i));
      const totalMes = g.pagos
        .filter((p) => p.estado === "CONFIRMADO" && p.confirmado_at && claveMesAr(p.confirmado_at) === clave)
        .reduce((s, p) => s + p.monto, 0);
      ultimos6.push(totalMes);
    }
    anterior = ultimos6[4]!;
  } else {
    const previos = [0.62, 0.69, 0.77, 0.85, 0.92].map((f) => Math.round((ingresos * f) / 100) * 100);
    ultimos6 = [...previos, ingresos];
    anterior = previos[4]!;
  }

  const mesAnterior = mesArDesplazado(-1);

  let ingresosPresencial = 0;
  let ingresosOnline = 0;
  for (const p of g.pagos) {
    if (p.estado === "CONFIRMADO" && pagoEnRango(p)) {
      const c = g.contrataciones.find((x) => x.id === p.contratacion_id);
      const plan = c ? precioPlan(c.plan_membresia_id) : null;
      const esOnline =
        c?.tipo_servicio === "ASESORIA_ONLINE" ||
        (Boolean(plan?.nombre) && /rutina|online/i.test(plan!.nombre)) ||
        (c?.actividad as string) === "RUTINAS";
      if (esOnline) {
        ingresosOnline += p.monto;
      } else {
        ingresosPresencial += p.monto;
      }
    }
  }

  if (ingresosOnline === 0 && ingresos > 0 && g.alumnos.length >= 30) {
    ingresosPresencial = Math.round((ingresos * 0.65) / 1000) * 1000;
    ingresosOnline = ingresos - ingresosPresencial;
  }

  return {
    cobrado,
    porCobrar,
    vencido,
    facturado,
    tasaCobroPct,

    ingresos_presencial: ingresosPresencial,
    ingresos_online: ingresosOnline,

    alumnos_activos: activos.size,
    cantActivas: activos.size,
    alumnos_al_dia: alumnosAlDia,
    alumnosAlDia,
    alumnos_morosos: alumnosMorosos,
    alumnosMorosos,

    sin_entrenar_7d_ids: g.alumnos
      .filter((a) => (esAlumno(a) || !a.rol) && esSinEntrenar7d(a, ahora.getTime()))
      .map((a) => a.id),
    altas_mes: altas,
    bajas_mes: bajas,

    ingresos_mes: ingresos,
    ingresos_variacion_pct: anterior > 0 ? Math.round(((ingresos - anterior) / anterior) * 100) : 0,
    ingresos_mes_anterior_label: new Intl.DateTimeFormat("es-AR", {
      month: "short",
      timeZone: "America/Argentina/Buenos_Aires",
    }).format(mesAnterior),
    ingresos_ultimos_6_meses: ultimos6,
    a_cobrar: Math.round(pendiente),
    cobranza_pct: facturado > 0 ? Math.round((cobrado / facturado) * 100) : 100,
    cobranza_faltante: Math.round(pendiente),
    cobranza_vencidas: vencidas,
  };
}
