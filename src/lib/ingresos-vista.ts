import { categorizarActividad, type IngresosMensuales, type PagoMensualInput } from "@/lib/kpi-anual";
import { totalCobradoEnRango, type RangoPeriodoResultado } from "@/lib/kpis-negocio";
import { esCobroVencido, type CobroItem } from "@/store/use-cobros-store";

/**
 * Vista Ingresos de Cobros. Los totales son los KPIs del negocio (los mismos de Inicio y de Cuotas); el
 * reparto por actividad cruza los datos que Cobros ya lee: `kpi_ingresos_mensuales` (cobrado por mes y
 * actividad) y las cuotas impagas. Nada se estima: si el cruce no cierra con los totales, se dice.
 */
export type ActividadIngresos = "FUNCIONAL" | "BOXEO" | "RUTINAS";

export interface MontosPorEstado {
  cobrado: number;
  porCobrar: number;
  vencido: number;
}

export interface FilaActividad extends MontosPorEstado {
  /** `null`: montos de los totales sin una cuota o un pago con actividad (contratos sin cuotas cargadas). */
  actividad: ActividadIngresos | null;
}

export interface RepartoActividad {
  filas: FilaActividad[];
  /** false: lo impago no cierra con los totales; las filas llevan solo lo cobrado. */
  conEstados: boolean;
}

export const totalDe = (m: MontosPorEstado): number => m.cobrado + m.porCobrar + m.vencido;

const ACTIVIDADES: readonly ActividadIngresos[] = ["FUNCIONAL", "RUTINAS", "BOXEO"];
/** Diferencia que se atribuye al redondeo. */
const TOLERANCIA = 1;

/** Trimestre calendario del día, hasta ese día: «T4 2026». */
export function trimestreDe(hoyIso: string): { etiqueta: string; rango: RangoPeriodoResultado } {
  const anio = hoyIso.slice(0, 4);
  const n = Math.ceil(Number(hoyIso.slice(5, 7)) / 3);
  return {
    etiqueta: `T${n} ${anio}`,
    rango: { desde: `${anio}-${String((n - 1) * 3 + 1).padStart(2, "0")}-01`, hasta: hoyIso },
  };
}

/** Cobrado por actividad dentro del rango (meses enteros), con los pagos registrados en esta sesión. */
export function cobradoPorActividad(
  ingresos: Pick<IngresosMensuales, "meses">,
  rango: RangoPeriodoResultado,
  pagosDeLaSesion: ReadonlyArray<PagoMensualInput> = [],
): { porActividad: Record<ActividadIngresos, number>; total: number; pagos: number } {
  const porActividad: Record<ActividadIngresos, number> = { FUNCIONAL: 0, BOXEO: 0, RUTINAS: 0 };
  let pagos = 0;
  const desdeMes = `${rango.desde.slice(0, 7)}-01`;
  for (const m of ingresos.meses) {
    if (m.mes < desdeMes || m.mes > rango.hasta) continue;
    porActividad[m.categoria] += Number(m.total);
    pagos += Number(m.cantidad);
  }
  for (const p of pagosDeLaSesion) {
    const { total, cantidad } = totalCobradoEnRango([p], rango);
    porActividad[categorizarActividad(p.actividad, p.servicioNombre, p.tipoServicio)] += total;
    pagos += cantidad;
  }
  return { porActividad, total: porActividad.FUNCIONAL + porActividad.BOXEO + porActividad.RUTINAS, pagos };
}

type CuotaDelReparto = Pick<
  CobroItem,
  "estado" | "fechaVencimiento" | "monto" | "actividad" | "servicioNombre" | "alumnoId"
>;

interface DatosReparto {
  totales: MontosPorEstado;
  cobrado: Record<ActividadIngresos, number>;
  cuotas: ReadonlyArray<CuotaDelReparto>;
  hoyIso: string;
  hasta?: string;
}

function repartir({ totales, cobrado, cuotas, hoyIso, hasta = hoyIso }: DatosReparto): RepartoActividad {
  const filas = new Map<ActividadIngresos, FilaActividad>(
    ACTIVIDADES.map((a) => [a, { actividad: a, cobrado: cobrado[a], porCobrar: 0, vencido: 0 }]),
  );
  for (const c of cuotas) {
    if (c.estado === "PAGADO") continue;
    const fila = filas.get(categorizarActividad(c.actividad, c.servicioNombre))!;
    if (esCobroVencido(c, hoyIso)) fila.vencido += c.monto;
    else if (c.fechaVencimiento.slice(0, 10) <= hasta) fila.porCobrar += c.monto;
  }
  const lista = [...filas.values()];
  const falta = (k: keyof MontosPorEstado) => totales[k] - lista.reduce((n, f) => n + f[k], 0);
  const resto: FilaActividad = {
    actividad: null,
    cobrado: Math.max(0, falta("cobrado")),
    porCobrar: Math.max(0, falta("porCobrar")),
    vencido: Math.max(0, falta("vencido")),
  };
  const conEstados = (["cobrado", "porCobrar", "vencido"] as const).every((k) => falta(k) >= -TOLERANCIA);
  const visibles = conEstados
    ? [...lista, ...(totalDe(resto) > TOLERANCIA ? [resto] : [])]
    : lista.map((f) => ({ ...f, porCobrar: 0, vencido: 0 }));
  return { conEstados, filas: visibles.filter((f) => totalDe(f) > 0).sort((a, b) => totalDe(b) - totalDe(a)) };
}

/**
 * Reparto de los totales por actividad y estado. Lo impago se cuenta con la regla de
 * `obtener_kpis_negocio`: vencido lo que venció antes de hoy, por cobrar lo que vence hasta `hasta`. Si con
 * todas las cuotas da de más, se cuentan solo las de alumnos activos (`esActivo`), como hace la función. Lo
 * que falte para llegar a un total va en una fila sin actividad; si igual da de más, no se reparte.
 */
export function repartirPorActividad({
  esActivo = () => true,
  ...datos
}: DatosReparto & { esActivo?: (alumnoId: string) => boolean }): RepartoActividad {
  const conTodas = repartir(datos);
  if (conTodas.conEstados) return conTodas;
  return repartir({ ...datos, cuotas: datos.cuotas.filter((c) => esActivo(c.alumnoId)) });
}
