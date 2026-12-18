import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { computeAnchoredRenewalDate, derivarEstadoContratacion } from "@/lib/contrataciones";
import { safeStorage } from "@/store/use-offline-queue";
import { registerScopedStore } from "@/lib/session-store-registry";
import { claveDia } from "@/lib/hora-gimnasio";
import type { Cobro, Contratacion, MedioPago, Pago, Perfil, PlanMembresia } from "@/types/database.types";
import {
  type ActividadPlanOpcion,
  type PlanMembresiaConVigencia,
  validarVigenciaFutura,
} from "@/lib/planes";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import { esUuid } from "@/lib/athlete/uuid";
import { actualizarSnapshotStudioLocal } from "@/lib/studio-snapshot-cache";
import { crearCacheFresca, SECCION_STUDIO_FRESCURA_MS } from "@/lib/frescura";
import { comoVolcado } from "@/lib/volcado-stores";
import {
  fetchCobrosDatasetFromSupabase,
  fetchPaginaPagos,
  registrarPagoReal,
  type CobrosSupabaseDataset,
  type CursorPagos,
  type PeriodoPagos,
} from "@/services/cobros-service";
import {
  type ActividadKpi,
  type PagoMensualInput,
  type KpiAnualResultado,
  calcularKpiAnualIngresos,
} from "@/lib/kpi-anual";

/** GOZS-1559: hora de la última lectura completa de Cobros, por usuario (solo en memoria). */
const lecturasCobros = crearCacheFresca<true>(SECCION_STUDIO_FRESCURA_MS);

/** Para pruebas y cierre de sesión: la próxima entrada a Cobros vuelve a leer. */
export function olvidarLecturaCobros(): void {
  lecturasCobros.vaciar();
}

// Store de Cobros y Pagos en Coach Studio (GOZS-184 / GOZS-181).
// Gestiona cobros pendientes, vencidos, registro manual de pagos (Transferencia/Efectivo)
// y comprobantes internos no fiscales, con persistencia y soporte Offline-First.

export type EstadoCobro = "PENDIENTE" | "VENCIDO" | "PAGADO";
export type FiltroCobros = "TODOS" | "PENDIENTES" | "VENCIDOS" | "PAGADOS" | "DESCUENTOS";

export interface CobroItem {
  id: string; // id de la contratación / cobro
  alumnoId: string;
  alumnoNombre: string;
  alumnoEmail: string;
  alumnoTelefono: string | null;
  contratacionId: string;
  planId?: string;
  servicioNombre: string;
  actividad: string | null;
  monto: number;
  montoLista?: number;
  descuento?: number;
  notaDescuento?: string;
  diaVencimiento: number;
  fechaVencimiento: string;
  /** fecha_fin persistida de la contratación: hasta cuándo cubre lo pagado (GOZS-1423). */
  vigenciaHasta?: string;
  estado: EstadoCobro;
  ultimoPago?: {
    id: string;
    monto: number;
    montoLista?: number;
    descuento?: number;
    medioPago: "TRANSFERENCIA" | "EFECTIVO";
    fechaPago: string;
    confirmadoPor: string;
    notas?: string;
  };
  pagos?: Array<PagoMensualInput>;
}

/** Una sola fila por alumno: su suscripción más reciente (mayor vencimiento). */
export function ultimaSuscripcionPorAlumno(items: CobroItem[]): CobroItem[] {
  const porAlumno = new Map<string, CobroItem>();
  for (const item of items) {
    const actual = porAlumno.get(item.alumnoId);
    if (!actual || item.fechaVencimiento > actual.fechaVencimiento) {
      porAlumno.set(item.alumnoId, item);
    }
  }
  return [...porAlumno.values()];
}

/** Una fila por contratación (último vencimiento), conservando adicionales del mismo alumno. */
export function ultimaSuscripcionPorContrato(items: CobroItem[]): CobroItem[] {
  const porContrato = new Map<string, CobroItem>();
  for (const item of items) {
    const clave = item.contratacionId || item.id;
    const actual = porContrato.get(clave);
    if (!actual || item.fechaVencimiento > actual.fechaVencimiento) {
      porContrato.set(clave, item);
    }
  }
  return [...porContrato.values()];
}

/** Cuota impaga con vencimiento pasado: la única regla de «en mora» de Inicio, sidebar y Cobros. */
export function esCobroVencido(
  c: Pick<CobroItem, "estado" | "fechaVencimiento">,
  hoyIso: string,
): boolean {
  return (
    c.estado === "VENCIDO" ||
    (Boolean(c.fechaVencimiento) && c.fechaVencimiento.slice(0, 10) < hoyIso && c.estado !== "PAGADO")
  );
}

/** Cantidad de cuotas en mora (GOZS-1423: misma cifra en Inicio, sidebar y Cobros). */
export function contarCuotasVencidas(
  items: Array<Pick<CobroItem, "estado" | "fechaVencimiento">>,
  hoyIso: string,
): number {
  return items.filter((c) => esCobroVencido(c, hoyIso)).length;
}

/** Misma cuenta sobre las filas crudas de `cobros` (dataset del layout, antes de hidratar el store). */
export function contarCuotasVencidasDataset(cobros: Cobro[], hoyIso: string): number {
  return contarCuotasVencidas(
    cobros.map((c) => ({ estado: c.estado as EstadoCobro, fechaVencimiento: c.fecha_vencimiento ?? "" })),
    hoyIso,
  );
}

/**
 * Filas de la tabla de Cobros (GOZS-1423): cada cuota impaga de cada contrato y, si el
 * contrato no debe nada, su última cuota pagada. Una cuota vencida nunca queda escondida
 * detrás de una pagada más reciente del mismo contrato.
 */
export function filasCobrosPorContrato(items: CobroItem[]): CobroItem[] {
  const impagas = items.filter((c) => c.estado !== "PAGADO");
  const conDeuda = new Set(impagas.map((c) => c.contratacionId || c.id));
  const pagadasAlDia = ultimaSuscripcionPorContrato(
    items.filter((c) => c.estado === "PAGADO" && !conDeuda.has(c.contratacionId || c.id)),
  );
  return [...impagas, ...pagadasAlDia];
}

/** Vencimiento que se muestra: una cuota pagada vence cuando termina la vigencia de su contratación. */
export function vencimientoVisible(c: Pick<CobroItem, "estado" | "fechaVencimiento" | "vigenciaHasta">): string {
  return c.estado === "PAGADO" && c.vigenciaHasta ? c.vigenciaHasta : c.fechaVencimiento;
}

/**
 * GOZS-1485: vigencia del contrato después de pagar esta cuota (mismo criterio que registrar_pago).
 * Solo la cuota del ciclo vigente (vence en o después de la vigencia) la corre un mes, anclada al
 * día de vencimiento y contada desde la fecha que vencía; una cuota anterior no la mueve.
 */
export function vigenciaTrasPagar(
  c: Pick<CobroItem, "fechaVencimiento" | "vigenciaHasta" | "diaVencimiento">,
): string | null {
  if (!c.vigenciaHasta || !c.fechaVencimiento) return null;
  const vence = c.fechaVencimiento.slice(0, 10);
  const vigencia = c.vigenciaHasta.slice(0, 10);
  if (vence < vigencia) return null;
  return computeAnchoredRenewalDate(vence, c.diaVencimiento);
}

function isDemoCobro(c: CobroItem): boolean {
  return (
    c.id.startsWith("demo-") ||
    c.id.startsWith("cobro-demo-") ||
    c.alumnoId.startsWith("demo-") ||
    c.contratacionId.startsWith("demo-")
  );
}

/**
 * `planes_membresia` no guarda la actividad: se deduce del nombre. GOZS-1584: "libre" solo marca
 * el combo si el nombre no nombra una actividad ("Funcional pase libre" es el pase libre de Funcional).
 */
export function inferirActividadPlan(p: Pick<PlanMembresia, "nombre" | "cantidad_actividades">): ActividadPlanOpcion {
  const nombre = p.nombre.toLowerCase();
  const funcional = nombre.includes("funcional");
  const boxeo = nombre.includes("boxeo");
  if (p.cantidad_actividades === 2 || (funcional && boxeo)) return "FUNCIONAL_BOXEO";
  if (boxeo) return "BOXEO";
  if (nombre.includes("rutina") || nombre.includes("online") || nombre.includes("asesor")) return "RUTINAS";
  if (funcional) return "FUNCIONAL";
  if (nombre.includes("libre")) return "FUNCIONAL_BOXEO";
  return "FUNCIONAL";
}

const ETIQUETA_ACTIVIDAD_PLAN: Record<ActividadPlanOpcion, string> = {
  FUNCIONAL: "Funcional",
  BOXEO: "Boxeo",
  RUTINAS: "Rutinas",
  FUNCIONAL_BOXEO: "Funcional + Boxeo",
};

/**
 * GOZS-1584: como la actividad se deduce del nombre, el nombre guardado tiene que nombrarla.
 * Si el elegido no la deduce (p. ej. "x2" para Boxeo), se antepone la actividad: "Boxeo x2".
 */
export function nombrePlanConActividad(
  nombre: string,
  actividad: ActividadPlanOpcion,
  cantidadActividades: number,
): string {
  const limpio = nombre.trim();
  if (inferirActividadPlan({ nombre: limpio, cantidad_actividades: cantidadActividades }) === actividad) {
    return limpio;
  }
  return `${ETIQUETA_ACTIVIDAD_PLAN[actividad]} ${limpio}`.trim();
}

export function mapearPlanesMembresia(planes: PlanMembresia[]): PlanMembresiaConVigencia[] {
  return planes.map((p) => ({
    ...p,
    actividad_tipo: inferirActividadPlan(p),
  }));
}

/** GOZS-1446: una sola recorrida de páginas a la vez (dos montajes seguidos no duplican pedidos). */
let paginasPagosEnCurso = false;

/** GOZS-1446: clave del período de pagos (`desde|hasta`) para saber si ya se recorrió entero. */
export function clavePeriodoPagos(periodo: PeriodoPagos): string {
  return `${periodo.desde}|${periodo.hasta}`;
}

export function mapearCobrosDataset(
  dataset: CobrosSupabaseDataset,
  perfiles: Array<Pick<Perfil, "id" | "nombre_completo" | "email" | "telefono">> = [],
): {
  cobros: CobroItem[];
  planes: PlanMembresiaConVigencia[];
  pagosHistorial: PagoMensualInput[];
} {
  const perfilesMap = new Map(perfiles.map((p) => [p.id, p]));
  const contratacionesMap = new Map(dataset.contrataciones.map((c) => [c.id, c]));
  const planesMapped = mapearPlanesMembresia(dataset.planesMembresia);
  const planesMap = new Map(planesMapped.map((p) => [p.id, p]));

  const pagosConfirmados = dataset.pagos.filter((p) => p.estado === "CONFIRMADO");
  const pagosPorContratacion = new Map<string, Pago[]>();
  for (const p of pagosConfirmados) {
    const arr = pagosPorContratacion.get(p.contratacion_id) ?? [];
    arr.push(p);
    pagosPorContratacion.set(p.contratacion_id, arr);
  }

  // Mismo criterio que v_estado_alumno (GOZS-694): impago con vencimiento pasado = VENCIDO.
  const hoyGimnasio = claveDia(new Date());

  const cobros: CobroItem[] = dataset.cobros.map((c: Cobro) => {
    const perfil = perfilesMap.get(c.alumno_id);
    const contratacion = contratacionesMap.get(c.contratacion_id);
    const plan = contratacion?.plan_membresia_id ? planesMap.get(contratacion.plan_membresia_id) : undefined;
    const pagosContrato = (pagosPorContratacion.get(c.contratacion_id) ?? []).sort((a, b) =>
      (b.confirmado_at ?? b.created_at).localeCompare(a.confirmado_at ?? a.created_at),
    );
    const pagoConfirmado = c.estado === "PAGADO" ? pagosContrato[0] : undefined;

    const actividad =
      contratacion?.actividad ??
      (plan?.actividad_tipo && plan.actividad_tipo !== "FUNCIONAL_BOXEO" ? plan.actividad_tipo : null) ??
      (contratacion?.tipo_servicio === "ASESORIA_ONLINE" ? "RUTINAS" : null);

    const servicioNombre =
      c.concepto ||
      plan?.nombre ||
      (actividad === "FUNCIONAL"
        ? "Funcional"
        : actividad === "BOXEO"
        ? "Boxeo"
        : actividad === "RUTINAS" || contratacion?.tipo_servicio === "ASESORIA_ONLINE"
        ? "Rutinas Online"
        : "Membresía");

    const monto = Number(c.monto);
    const pagoMontoLista =
      pagoConfirmado?.monto_lista != null ? Number(pagoConfirmado.monto_lista) : null;
    // GOZS-1584: una cuota becada se paga $0 con monto_lista 0; su lista es el precio pactado (−100 %).
    const montoLista =
      (pagoMontoLista ? pagoMontoLista : null) ??
      (contratacion?.precio_pactado
        ? Number(contratacion.precio_pactado)
        : plan?.precio
        ? Number(plan.precio)
        : monto);
    const descuento = montoLista > monto ? montoLista - monto : undefined;
    const pagoCobrado = pagoConfirmado
      ? Number(pagoConfirmado.monto_cobrado ?? pagoConfirmado.monto)
      : 0;
    const pagoLista = pagoConfirmado
      ? Number(pagoConfirmado.monto_lista ?? pagoConfirmado.monto)
      : 0;
    const pagoDescuento = pagoLista > pagoCobrado ? pagoLista - pagoCobrado : undefined;
    const diaVencimiento =
      contratacion?.dia_vencimiento ??
      (Number.isNaN(new Date(`${c.fecha_vencimiento}T12:00:00Z`).getUTCDate())
        ? 10
        : new Date(`${c.fecha_vencimiento}T12:00:00Z`).getUTCDate());

    return {
      id: c.id,
      alumnoId: c.alumno_id,
      alumnoNombre: perfil?.nombre_completo ?? "Alumno",
      alumnoEmail: perfil?.email ?? "",
      alumnoTelefono: perfil?.telefono ?? null,
      contratacionId: c.contratacion_id,
      planId: contratacion?.plan_membresia_id ?? plan?.id,
      servicioNombre,
      actividad,
      monto,
      montoLista,
      descuento,
      notaDescuento: c.notas ?? pagoConfirmado?.nota ?? undefined,
      diaVencimiento,
      fechaVencimiento: c.fecha_vencimiento,
      vigenciaHasta: contratacion?.fecha_fin ?? undefined,
      estado: c.estado !== "PAGADO" && c.fecha_vencimiento < hoyGimnasio ? "VENCIDO" : c.estado,
      ultimoPago: pagoConfirmado
        ? {
            id: pagoConfirmado.id,
            monto: pagoCobrado,
            montoLista: pagoLista,
            descuento: pagoDescuento,
            medioPago: pagoConfirmado.medio_pago === "EFECTIVO" ? "EFECTIVO" : "TRANSFERENCIA",
            fechaPago: pagoConfirmado.confirmado_at ?? pagoConfirmado.created_at,
            confirmadoPor: "Coach",
            notas: pagoConfirmado.nota ?? c.notas ?? undefined,
          }
        : undefined,
    };
  });

  const pagosHistorial: PagoMensualInput[] = pagosConfirmados.map((p) => {
    const contratacion = contratacionesMap.get(p.contratacion_id);
    const plan = contratacion?.plan_membresia_id ? planesMap.get(contratacion.plan_membresia_id) : undefined;
    const montoCobrado = Number(p.monto_cobrado ?? p.monto);
    const montoListaPago = Number(p.monto_lista ?? p.monto);
    return {
      id: p.id,
      monto: montoListaPago,
      montoCobrado,
      fechaPago: p.confirmado_at ?? p.created_at,
      actividad: contratacion?.actividad ?? (contratacion?.tipo_servicio === "ASESORIA_ONLINE" ? "RUTINAS" : null),
      servicioNombre: plan?.nombre ?? "Membresía",
      tipoServicio: contratacion?.tipo_servicio ?? "PRESENCIAL",
      notas: p.nota ?? undefined,
    };
  });

  return { cobros, planes: planesMapped, pagosHistorial };
}

export interface CobrosMetricas {
  ingresosMes: number;
  ingresosPresencial?: number;
  ingresosOnline?: number;
  cobranzaPendiente: number;
  cobranzaVencida: number;
  alumnosMorosos: number;
  alumnosAlDia: number;
  totalCobros: number;
  tasaCobranzaPct: number;
  totalDescuentos: number;
  cobrosConDescuento: number;
}

export interface ComprobanteInterno {
  reciboNumero: string;
  fechaEmision: string;
  alumnoNombre: string;
  alumnoEmail: string;
  servicio: string;
  monto: number;
  montoLista?: number;
  descuento?: number;
  medioPago: "TRANSFERENCIA" | "EFECTIVO";
  fechaPago: string;
  confirmadoPor: string;
  proximoVencimiento: string;
  notas?: string;
}

interface CobrosState {
  cobros: CobroItem[];
  planes: PlanMembresiaConVigencia[];
  pagosHistorial?: PagoMensualInput[];
  filtroEstado: FiltroCobros;
  filtroActividadKpiAnual: ActividadKpi;
  kpiAnualAbierto: boolean;
  busqueda: string;
  cargando: boolean;
  isLiveMode: boolean;
  /**
   * true cuando las cuotas vienen del servidor en esta carga (dataset del layout o cargarCobros).
   * No se persiste: lo que quedó en localStorage de otra visita no alimenta contadores (GOZS-1423).
   */
  cuotasFrescas: boolean;
  accionEnCurso: string | null;
  error: string | null;
  aviso: string | null;
  comprobanteActivo: ComprobanteInterno | null;
  /**
   * GOZS-1446 (T-21b): período de pagos ya recorrido entero por `vista_pagos` (`desde|hasta`). Al volver a
   * Cobros con el período completo no se piden de nuevo las páginas siguientes: la primera llega con la
   * página de servidor y trae lo nuevo. No se persiste.
   */
  pagosPeriodoCompleto: string | null;
  /**
   * true desde que el navegador empieza a pedir las páginas siguientes hasta que termina el período.
   * Si una página falla queda en true: el KPI anual no muestra un total parcial (R-06) y Reintentar
   * (`cargarCobros`, que trae todos los pagos) lo limpia.
   */
  pagosIncompletos: boolean;

  setFiltroEstado: (filtro: FiltroCobros) => void;
  setFiltroActividadKpiAnual: (filtro: ActividadKpi) => void;
  setKpiAnualAbierto: (abierto: boolean) => void;
  setBusqueda: (busqueda: string) => void;
  setComprobanteActivo: (comprobante: ComprobanteInterno | null) => void;
  limpiarMensajes: () => void;
  syncWithLiveAlumnos: (alumnos: { id: string }[]) => void;
  hidratarDesdeSyncStudio: (dataset: {
    alumnos?: Perfil[];
    cobros?: Cobro[];
    contrataciones?: Contratacion[];
    planesMembresia?: PlanMembresia[];
  }) => void;
  /** Fusiona los cobros lazy de un único alumno (ficha) sin pisar el resto ni marcar carga global. */
  fusionarCobrosAlumno: (params: {
    alumnoId: string;
    cobros: Cobro[];
    contrataciones: Contratacion[];
    planesMembresia?: PlanMembresia[];
    perfiles?: Array<Pick<Perfil, "id" | "nombre_completo" | "email" | "telefono">>;
  }) => void;

  cargarCobros: (opciones?: {
    pagosIniciales?: Pago[];
    periodoPagos?: PeriodoPagos;
    cursorPagos?: CursorPagos | null;
    /**
     * GOZS-1559: al volver a Cobros, no relee cuotas, contrataciones ni perfiles si la última lectura
     * de este usuario sigue fresca (`SECCION_STUDIO_FRESCURA_MS`). Las mutaciones ya viven en el store.
     */
    reusarSiFresco?: boolean;
  }) => Promise<void>;
  /**
   * GOZS-1446: pide con keyset las páginas siguientes de pagos del período y las suma a las ya vistas;
   * completa el último pago de las cuotas pagadas que la primera página no traía.
   */
  cargarPaginasPagos: (params: {
    periodo: PeriodoPagos;
    cursor: CursorPagos;
    dataset: Omit<CobrosSupabaseDataset, "pagos">;
    perfiles?: Array<Pick<Perfil, "id" | "nombre_completo" | "email" | "telefono">>;
  }) => Promise<void>;
  registrarPago: (params: {
    contratacionId: string;
    /** Cuota exacta a pagar (un contrato puede tener varias impagas, GOZS-1423). */
    cobroId?: string;
    monto: number;
    montoLista?: number;
    medioPago: "TRANSFERENCIA" | "EFECTIVO";
    notas?: string;
    fechaPago?: string;
  }) => Promise<ComprobanteInterno>;
  registrarCobroInicial: (params: {
    alumnoId: string;
    alumnoNombre: string;
    alumnoEmail: string;
    alumnoTelefono?: string | null;
    monto: number;
    pagado: boolean;
    medioPago?: "TRANSFERENCIA" | "EFECTIVO";
    notas?: string;
    actividad?: string;
  }) => Promise<CobroItem>;
  recuperarMontoOriginal: (contratacionId: string) => void;
  obtenerDescuentos: () => CobroItem[];
  obtenerComprobante: (contratacionId: string) => ComprobanteInterno | null;
  obtenerPagosAnuales: () => PagoMensualInput[];
  kpiIngresosAnual: (anio?: number, actividad?: ActividadKpi) => KpiAnualResultado;
  metricas: () => CobrosMetricas;

  crearPlan: (params: {
    nombre: string;
    actividad: ActividadPlanOpcion;
    duracionMeses: 1 | 3 | 6 | 12;
    limiteSemanal: number | null;
    precio: number;
    fechaVigencia: string;
    notas?: string | null;
  }) => Promise<PlanMembresiaConVigencia>;

  modificarPlan: (params: {
    planId: string;
    nombre?: string;
    precio: number;
    fechaVigencia: string;
    duracionMeses?: 1 | 3 | 6 | 12;
    limiteSemanal?: number | null;
    notas?: string | null;
  }) => Promise<PlanMembresiaConVigencia>;

  eliminarPlan: (planId: string) => Promise<void>;
  tieneContratacionesActivas: (
    planId: string,
    contratacionesExternas?: Array<{ plan_membresia_id?: string | null; estado?: string }>
  ) => boolean;
  obtenerPlanesActivos: () => PlanMembresiaConVigencia[];

  vincularCobroPlan: (params: {
    cobroId?: string;
    contratacionId: string;
    alumnoId: string;
    alumnoNombre: string;
    alumnoEmail: string;
    alumnoTelefono?: string | null;
    servicioNombre: string;
    actividad?: string | null;
    monto: number;
    pagado?: boolean;
    medioPago?: "TRANSFERENCIA" | "EFECTIVO";
    diaVencimiento: number;
    fechaVencimiento: string;
    esAdicional?: boolean;
    notas?: string | null;
    planId?: string;
  }) => void;
}

export const useCobrosStore = create<CobrosState>()(
  persist(
    (set, get) => ({
      cobros: [],
      planes: [],
      pagosHistorial: [],
      filtroEstado: "TODOS",
      filtroActividadKpiAnual: "TODAS",
      kpiAnualAbierto: false,
      busqueda: "",
      cargando: false,
      isLiveMode: false,
      cuotasFrescas: false,
      accionEnCurso: null,
      error: null,
      aviso: null,
      comprobanteActivo: null,
      pagosPeriodoCompleto: null,
      pagosIncompletos: false,

      setFiltroEstado: (filtroEstado) => set({ filtroEstado }),
      setFiltroActividadKpiAnual: (filtroActividadKpiAnual) => set({ filtroActividadKpiAnual }),
      setKpiAnualAbierto: (kpiAnualAbierto) => set({ kpiAnualAbierto }),
      setBusqueda: (busqueda) => set({ busqueda }),
      setComprobanteActivo: (comprobanteActivo) => set({ comprobanteActivo }),
      limpiarMensajes: () => set({ error: null, aviso: null }),
      syncWithLiveAlumnos: (alumnos) => {
        const ids = new Set(alumnos.map((a) => a.id));
        const tieneReales = alumnos.some((a) => !a.id.startsWith("demo-"));
        set((state) => ({
          isLiveMode: tieneReales ? true : state.isLiveMode,
          cobros: state.cobros.filter((c) => {
            if (!isDemoCobro(c)) return true;
            return !tieneReales && ids.has(c.alumnoId);
          }),
        }));
      },

      hidratarDesdeSyncStudio: (dataset) => {
        const alumnos = dataset.alumnos ?? [];
        const hasLiveCobros = Array.isArray(dataset.cobros);
        const hasLivePlanes = Array.isArray(dataset.planesMembresia);
        if (!hasLiveCobros && !hasLivePlanes) {
          set((state) => ({
            isLiveMode: true,
            cobros: state.cobros.filter((c) => !isDemoCobro(c)),
            planes: state.planes.filter((p) => !p.id.startsWith("demo-")),
          }));
          return;
        }
        const mapped = mapearCobrosDataset(
          {
            cobros: dataset.cobros ?? [],
            contrataciones: dataset.contrataciones ?? [],
            planesMembresia: dataset.planesMembresia ?? [],
            pagos: [],
            alumnoActividades: [],
          },
          alumnos,
        );
        set((state) => ({
          isLiveMode: true,
          cobros: hasLiveCobros ? mapped.cobros : state.cobros.filter((c) => !isDemoCobro(c)),
          cuotasFrescas: state.cuotasFrescas || hasLiveCobros,
          planes: hasLivePlanes
            ? mapped.planes
            : state.planes.filter((p) => !p.id.startsWith("demo-")),
          ...(hasLiveCobros ? { pagosHistorial: [], pagosPeriodoCompleto: null } : {}),
        }));
      },

      fusionarCobrosAlumno: ({ alumnoId, cobros, contrataciones, planesMembresia, perfiles = [] }) => {
        if (!alumnoId) return;
        const planesActuales = planesMembresia ?? get().planes;
        const mapped = mapearCobrosDataset(
          {
            cobros,
            contrataciones,
            planesMembresia: planesActuales,
            pagos: [],
            alumnoActividades: [],
          },
          perfiles,
        );
        set((state) => ({
          isLiveMode: true,
          cobros: [
            ...state.cobros.filter((c) => !isDemoCobro(c) && c.alumnoId !== alumnoId),
            ...mapped.cobros,
          ],
        }));
      },

      cargarCobros: async (opciones) => {
        let userId: string | null = null;
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        try {
          const identidad = await obtenerIdentidadAlumno(supabase);
          userId = identidad.userId;
        } catch {
          userId = null;
        }
        if (!userId && typeof supabase.auth?.getUser === "function") {
          try {
            const authRes = await supabase.auth.getUser();
            userId = authRes.data?.user?.id ?? null;
          } catch {
            userId = null;
          }
        }

        if (!userId) {
          set({ cargando: false });
          return;
        }

        if (opciones?.reusarSiFresco) {
          const actual = get();
          if (actual.cuotasFrescas && !actual.error && lecturasCobros.faltaParaVencer(userId) > 0) {
            // GOZS-1572: al volver a Cobros ya está así; escribirlo igual re-renderiza la sección en el clic.
            if (actual.cargando || !actual.isLiveMode) set({ cargando: false, isLiveMode: true });
            return;
          }
        }

        const usaPagosIniciales = Array.isArray(opciones?.pagosIniciales);
        set({ cargando: true, error: null, isLiveMode: true });
        try {
          const [datasetBase, perfilesRes] = await Promise.all([
            fetchCobrosDatasetFromSupabase(supabase, { omitirPagos: usaPagosIniciales }),
            supabase.from("perfiles").select("id, nombre_completo, email, telefono"),
          ]);
          if (perfilesRes.error) {
            throw new Error(`No se pudieron cargar los perfiles de alumnos: ${perfilesRes.error.message}`);
          }
          const dataset: CobrosSupabaseDataset = usaPagosIniciales
            ? { ...datasetBase, pagos: opciones!.pagosIniciales! }
            : datasetBase;
          const perfiles = (perfilesRes.data as Array<Pick<Perfil, "id" | "nombre_completo" | "email" | "telefono">>) ?? [];
          const mapped = mapearCobrosDataset(dataset, perfiles);
          const clave = opciones?.periodoPagos ? clavePeriodoPagos(opciones.periodoPagos) : null;
          const tieneMasPagos = Boolean(usaPagosIniciales && opciones?.cursorPagos && opciones?.periodoPagos);

          // Sincronizar contrataciones y actividades en el store de Studio (sin dependencia circular)
          // para acciones dependientes en CobrosPanel (ej. validar eliminación de plan).
          const studioStore = (globalThis as { __coachStudioStore?: { setState: (p: Record<string, unknown>) => void } })
            .__coachStudioStore;
          // GOZS-1559: es una lectura, no un cambio del entrenador. Sin `comoVolcado`, entrar a Cobros
          // daba por viejos el directorio y los KPIs de Inicio y al volver se releían.
          comoVolcado(() => {
            if (studioStore) {
              studioStore.setState({
                contrataciones: dataset.contrataciones,
                alumnoActividades: dataset.alumnoActividades,
              });
            }

            set({
              cobros: mapped.cobros,
              planes: mapped.planes,
              pagosHistorial: mapped.pagosHistorial,
              pagosPeriodoCompleto: tieneMasPagos ? null : clave,
              pagosIncompletos: false,
              cargando: false,
              isLiveMode: true,
              cuotasFrescas: true,
              error: null,
            });
          });
          lecturasCobros.guardar(userId, true);

          if (tieneMasPagos) {
            void get().cargarPaginasPagos({
              periodo: opciones!.periodoPagos!,
              cursor: opciones!.cursorPagos!,
              dataset: {
                cobros: dataset.cobros,
                contrataciones: dataset.contrataciones,
                planesMembresia: dataset.planesMembresia,
                alumnoActividades: dataset.alumnoActividades,
              },
              perfiles,
            });
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "No se pudieron cargar los cobros desde Supabase.";
          set({ cargando: false, error: msg, isLiveMode: true });
        }
      },

      cargarPaginasPagos: async ({ periodo, cursor, dataset, perfiles = [] }) => {
        const clave = clavePeriodoPagos(periodo);
        if (paginasPagosEnCurso) return;
        paginasPagosEnCurso = true;
        set({ pagosIncompletos: true });
        let siguiente: CursorPagos | null = cursor;
        try {
          const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
          while (siguiente) {
            const pagina = await fetchPaginaPagos(supabase, periodo, siguiente);
            const mapped = mapearCobrosDataset({ ...dataset, pagos: pagina.filas }, perfiles);
            const ultimoPorCobro = new Map(mapped.cobros.map((c) => [c.id, c.ultimoPago]));
            set((state) => {
              const vistos = new Set((state.pagosHistorial ?? []).map((p) => p.id));
              return {
                pagosHistorial: [
                  ...(state.pagosHistorial ?? []),
                  ...mapped.pagosHistorial.filter((p) => !vistos.has(p.id)),
                ],
                // Las páginas van de la más nueva a la más vieja: el primer pago que aparece es el último.
                cobros: state.cobros.map((c) =>
                  c.ultimoPago || c.estado !== "PAGADO" || !ultimoPorCobro.get(c.id)
                    ? c
                    : { ...c, ultimoPago: ultimoPorCobro.get(c.id) },
                ),
              };
            });
            siguiente = pagina.cursor;
          }
          set({ pagosIncompletos: false, pagosPeriodoCompleto: clave });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "error de red";
          set({ error: `No se pudieron cargar todos los pagos: ${msg}` });
        } finally {
          paginasPagosEnCurso = false;
        }
      },

      registrarPago: async ({ contratacionId, cobroId, monto, montoLista, medioPago, notas, fechaPago }) => {
        const prevCobros = get().cobros;
        const prevAviso = get().aviso;

        const item =
          (cobroId ? prevCobros.find((c) => c.id === cobroId) : undefined) ??
          prevCobros.find((c) => c.contratacionId === contratacionId || c.id === contratacionId);
        if (!item) {
          throw new Error("Contratación no encontrada");
        }

        const precioLista = montoLista ?? item.montoLista ?? item.monto;
        const descuento = precioLista > monto ? precioLista - monto : undefined;
        // Regla ADR-001: anclaje de fecha (vence 10/10, paga 18/10 -> vence 10/11)
        const fechaFinOptimista = computeAnchoredRenewalDate(item.fechaVencimiento, item.diaVencimiento);
        const pagoId = `pago-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const ahoraIso = fechaPago
          ? (fechaPago.includes("T") ? fechaPago : `${fechaPago}T12:00:00.000Z`)
          : new Date().toISOString();
        const reciboNumero = `REC-${pagoId.slice(-6).toUpperCase()}`;
        const vigenciaNueva = vigenciaTrasPagar(item);

        const construirCobrosActualizados = (
          lista: CobroItem[],
          estadoFinal: EstadoCobro,
          montoFinal: number,
          fechaFinal: string,
          confirmadoPor: string,
          notaFinal: string | undefined,
        ) =>
          lista.map((c) => {
            if (vigenciaNueva && c.id !== item.id && (c.contratacionId || c.id) === (item.contratacionId || item.id)) {
              return { ...c, vigenciaHasta: vigenciaNueva };
            }
            if (c.id === item.id) {
              return {
                ...c,
                estado: estadoFinal,
                monto: montoFinal,
                montoLista: precioLista,
                descuento,
                notaDescuento: notaFinal,
                fechaVencimiento: fechaFinal,
                ...(vigenciaNueva ? { vigenciaHasta: vigenciaNueva } : {}),
                ultimoPago: {
                  id: pagoId,
                  monto,
                  montoLista: precioLista,
                  descuento,
                  medioPago,
                  fechaPago: ahoraIso,
                  confirmadoPor,
                  notas,
                },
              };
            }
            return c;
          });

        const nuevoPagoRegistro: PagoMensualInput = {
          id: pagoId,
          monto,
          montoCobrado: monto,
          fechaPago: ahoraIso,
          actividad: item.actividad,
          servicioNombre: item.servicioNombre,
          tipoServicio: item.actividad ? "PRESENCIAL" : "ASESORIA_ONLINE",
          notas,
        };

        // ADR-007 T06: actualización optimista inmediata antes de la RPC; ante error revierte exactamente.
        // Se aplica sobre el estado vigente (`set((s) => …)`): otra fila puede tener un cobro en vuelo.
        set((s) => ({
          cobros: construirCobrosActualizados(s.cobros, "PAGADO", monto, fechaFinOptimista, "Coach", notas),
          pagosHistorial: [...(s.pagosHistorial ?? []), nuevoPagoRegistro],
          accionEnCurso: contratacionId,
          error: null,
          aviso: null,
        }));

        // GOZS-1438: identidad ya publicada por el layout de Studio, sin viaje a `GET /auth/v1/user`.
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        const { userId } = await obtenerIdentidadAlumno(supabase);
        const user: { id: string } | null = userId ? { id: userId } : null;

        let cobroRemoto: Cobro | null = null;
        if (user && esUuid(item.id)) {
          try {
            cobroRemoto = await registrarPagoReal(
              {
                cobroId: item.id,
                monto,
                metodo: medioPago,
                nota: notas?.trim() || null,
              },
              supabase,
            );
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : "No se pudo registrar el pago en Supabase.";
            // Rollback determinista al estado exacto previo al click + aviso claro.
            // Solo se revierten las filas que tocó este pago, contra el estado vigente: un cobro
            // concurrente de otra fila (o un cambio de Realtime) no se pisa.
            const previoPorId = new Map(prevCobros.map((c) => [c.id, c] as const));
            const idsTocados = new Set(
              construirCobrosActualizados(prevCobros, "PAGADO", monto, fechaFinOptimista, "Coach", notas)
                .filter((c, i) => c !== prevCobros[i])
                .map((c) => c.id),
            );
            set((s) => ({
              cobros: s.cobros.map((c) => (idsTocados.has(c.id) ? (previoPorId.get(c.id) ?? c) : c)),
              pagosHistorial: (s.pagosHistorial ?? []).filter((p) => p.id !== pagoId),
              accionEnCurso: s.accionEnCurso === contratacionId ? null : s.accionEnCurso,
              error: msg,
              aviso: prevAviso,
            }));
            throw err;
          }
        }

        const nuevaFechaFin = cobroRemoto?.fecha_vencimiento ?? fechaFinOptimista;
        const confirmadoPor = user ? "Coach" : "Lucía Ferraro";
        const comprobante: ComprobanteInterno = {
          reciboNumero,
          fechaEmision: ahoraIso,
          alumnoNombre: item.alumnoNombre,
          alumnoEmail: item.alumnoEmail,
          servicio: item.servicioNombre,
          monto,
          montoLista: precioLista,
          descuento,
          medioPago,
          fechaPago: ahoraIso,
          confirmadoPor,
          proximoVencimiento: nuevaFechaFin,
          notas,
        };

        const cobrosActualizados = construirCobrosActualizados(
          get().cobros,
          (cobroRemoto?.estado ?? "PAGADO") as EstadoCobro,
          cobroRemoto ? Number(cobroRemoto.monto) : monto,
          nuevaFechaFin,
          confirmadoPor,
          notas ?? cobroRemoto?.notas ?? undefined,
        );

        set((s) => ({
          cobros: cobrosActualizados,
          pagosHistorial: (s.pagosHistorial ?? []).some((p) => p.id === pagoId)
            ? s.pagosHistorial
            : [...(s.pagosHistorial ?? []), nuevoPagoRegistro],
          accionEnCurso: s.accionEnCurso === contratacionId ? null : s.accionEnCurso,
          comprobanteActivo: comprobante,
          aviso: `Pago de $${monto.toLocaleString("es-AR")} (${medioPago}) confirmado exitosamente.`,
        }));

        // ADR-007 T06: actualiza el snapshot local en `gozs-studio-snapshot-v1` tras confirmar el cobro.
        if (userId) {
          const quedanImpagosAlumno = cobrosActualizados.some(
            (c) => c.alumnoId === item.alumnoId && c.estado !== "PAGADO",
          );
          void actualizarSnapshotStudioLocal(userId, (actual) => {
            let cuotaPrevia: string | null = null;
            const filas = actual.directorio_p1.filas.map((f) => {
              const fila = f as Record<string, unknown>;
              if (fila.id !== item.alumnoId) return f;
              cuotaPrevia = typeof fila.cuota === "string" ? fila.cuota : null;
              return quedanImpagosAlumno ? f : { ...fila, cuota: "AL_DIA" };
            });
            const contadores = { ...actual.contadores };
            if (!quedanImpagosAlumno && cuotaPrevia && cuotaPrevia !== "AL_DIA") {
              if (typeof contadores.al_dia === "number") contadores.al_dia += 1;
              if (cuotaPrevia === "VENCIDA" && typeof contadores.debe === "number") {
                contadores.debe = Math.max(0, contadores.debe - 1);
              }
              if (cuotaPrevia === "PENDIENTE" && typeof contadores.pendiente === "number") {
                contadores.pendiente = Math.max(0, contadores.pendiente - 1);
              }
            }
            return {
              ...actual,
              contadores,
              directorio_p1: { ...actual.directorio_p1, filas },
            };
          });
        }

        return comprobante;
      },

      registrarCobroInicial: async ({
        alumnoId,
        alumnoNombre,
        alumnoEmail,
        alumnoTelefono,
        monto,
        pagado,
        medioPago = "TRANSFERENCIA",
        notas,
        actividad,
      }) => {
        const contratacionId = `cont-alta-${alumnoId}`;
        const cobroId = `cobro-alta-${alumnoId}`;
        const ahoraIso = new Date().toISOString();
        const diaVencimiento = new Date().getDate();
        const fechaVencimiento = computeAnchoredRenewalDate(ahoraIso, diaVencimiento);
        const pagoId = `pago-alta-${Date.now()}`;

        const nuevoItem: CobroItem = {
          id: cobroId,
          alumnoId,
          alumnoNombre,
          alumnoEmail,
          alumnoTelefono: alumnoTelefono ?? null,
          contratacionId,
          servicioNombre: actividad ? `Pase ${actividad}` : "Asesoría Online / Rutina",
          actividad: actividad ?? null,
          monto,
          montoLista: monto,
          diaVencimiento,
          fechaVencimiento,
          estado: pagado ? "PAGADO" : "PENDIENTE",
          ...(pagado
            ? {
                ultimoPago: {
                  id: pagoId,
                  monto,
                  montoLista: monto,
                  medioPago,
                  fechaPago: ahoraIso,
                  confirmadoPor: "Coach",
                  notas,
                },
              }
            : {}),
        };

        const nuevoPago: PagoMensualInput | undefined = pagado
          ? {
              id: pagoId,
              monto,
              montoCobrado: monto,
              fechaPago: ahoraIso,
              actividad: actividad ?? null,
              servicioNombre: nuevoItem.servicioNombre,
              tipoServicio: actividad ? "PRESENCIAL" : "ASESORIA_ONLINE",
              notas,
            }
          : undefined;

        set((state) => ({
          cobros: [nuevoItem, ...state.cobros.filter((c) => c.alumnoId !== alumnoId)],
          pagosHistorial: nuevoPago
            ? [...(state.pagosHistorial ?? []), nuevoPago]
            : state.pagosHistorial,
          aviso: `Cobro inicial de $${monto.toLocaleString("es-AR")} (${pagado ? "Liquidado" : "Pendiente"}) registrado para ${alumnoNombre}.`,
        }));

        return nuevoItem;
      },

      recuperarMontoOriginal: (contratacionId: string) => {
        const item = get().cobros.find((c) => c.contratacionId === contratacionId);
        if (!item) return;

        const precioLista = item.montoLista ?? item.monto;
        const cobrosActualizados = get().cobros.map((c) => {
          if (c.contratacionId === contratacionId) {
            return {
              ...c,
              monto: precioLista,
              descuento: 0,
              notaDescuento: undefined,
              ultimoPago: c.ultimoPago
                ? {
                    ...c.ultimoPago,
                    monto: precioLista,
                    descuento: 0,
                  }
                : undefined,
            };
          }
          return c;
        });

        set({
          cobros: cobrosActualizados,
          aviso: `Monto de suscripción ($${precioLista.toLocaleString("es-AR")}) recuperado para ${item.alumnoNombre}.`,
        });
      },

      obtenerDescuentos: () => {
        return get().cobros.filter(
          (c) =>
            (c.montoLista && c.monto < c.montoLista) ||
            (c.ultimoPago?.montoLista && c.ultimoPago.monto < c.ultimoPago.montoLista) ||
            Boolean(c.descuento && c.descuento > 0) ||
            Boolean(c.ultimoPago?.descuento && c.ultimoPago.descuento > 0),
        );
      },

      obtenerComprobante: (contratacionId) => {
        const item = get().cobros.find((c) => c.contratacionId === contratacionId);
        if (!item || !item.ultimoPago) return null;

        return {
          reciboNumero: `REC-${item.ultimoPago.id.slice(-6).toUpperCase()}`,
          fechaEmision: item.ultimoPago.fechaPago,
          alumnoNombre: item.alumnoNombre,
          alumnoEmail: item.alumnoEmail,
          servicio: item.servicioNombre,
          monto: item.ultimoPago.monto,
          montoLista: item.ultimoPago.montoLista ?? item.montoLista,
          descuento: item.ultimoPago.descuento ?? item.descuento,
          medioPago: item.ultimoPago.medioPago,
          fechaPago: item.ultimoPago.fechaPago,
          confirmadoPor: item.ultimoPago.confirmadoPor,
          proximoVencimiento: item.fechaVencimiento,
          notas: item.ultimoPago.notas,
        };
      },

      obtenerPagosAnuales: () => {
        const pagos: PagoMensualInput[] = [];
        const idsVistos = new Set<string>();

        // 1. Pagos del historial
        if (get().pagosHistorial && get().pagosHistorial!.length > 0) {
          for (const p of get().pagosHistorial!) {
            if (p.id) idsVistos.add(p.id);
            pagos.push(p);
          }
        }

        // 2. Pagos anidados en cobros
        for (const cobro of get().cobros) {
          if (cobro.pagos && cobro.pagos.length > 0) {
            for (const p of cobro.pagos) {
              const pid = p.id ?? `pago-${cobro.id}-${p.fechaPago}`;
              if (idsVistos.has(pid)) continue;
              idsVistos.add(pid);
              pagos.push({
                id: pid,
                monto: p.monto,
                montoCobrado: p.montoCobrado ?? p.monto,
                fechaPago: p.fechaPago,
                actividad: p.actividad ?? cobro.actividad,
                servicioNombre: p.servicioNombre ?? cobro.servicioNombre,
                notas: p.notas,
              });
            }
          }

          if (cobro.ultimoPago) {
            const up = cobro.ultimoPago;
            if (!idsVistos.has(up.id)) {
              idsVistos.add(up.id);
              pagos.push({
                id: up.id,
                monto: up.monto,
                montoCobrado: up.monto,
                fechaPago: up.fechaPago,
                actividad: cobro.actividad,
                servicioNombre: cobro.servicioNombre,
                notas: up.notas,
              });
            }
          } else if (cobro.estado === "PAGADO") {
            const fauxId = `pago-auto-${cobro.id}`;
            if (!idsVistos.has(fauxId)) {
              idsVistos.add(fauxId);
              pagos.push({
                id: fauxId,
                monto: cobro.monto,
                montoCobrado: cobro.monto,
                fechaPago: cobro.fechaVencimiento,
                actividad: cobro.actividad,
                servicioNombre: cobro.servicioNombre,
              });
            }
          }
        }

        return pagos;
      },

      kpiIngresosAnual: (anio?: number, actividad?: ActividadKpi) => {
        const pagos = get().obtenerPagosAnuales();
        const filtro = actividad ?? get().filtroActividadKpiAnual ?? "TODAS";
        return calcularKpiAnualIngresos(pagos, anio, filtro);
      },

      metricas: () => {
        const lista = get().cobros;
        let ingresosMes = 0;
        let ingresosPresencial = 0;
        let ingresosOnline = 0;
        let cobranzaPendiente = 0;
        let cobranzaVencida = 0;
        const alumnosMorososSet = new Set<string>();
        const alumnosPagadosSet = new Set<string>();
        const alumnosConImpagoSet = new Set<string>();
        let totalDescuentos = 0;
        let cobrosConDescuento = 0;

        for (const item of lista) {
          const monto = item.ultimoPago?.monto ?? item.monto;
          const esPresencial =
            item.actividad === "FUNCIONAL" ||
            item.actividad === "BOXEO" ||
            (item.servicioNombre && /funcional|boxeo|presencial/i.test(item.servicioNombre));
          const tieneDescuento =
            (item.montoLista && item.monto < item.montoLista) ||
            (item.ultimoPago?.montoLista && item.ultimoPago.monto < item.ultimoPago.montoLista) ||
            Boolean(item.descuento && item.descuento > 0) ||
            Boolean(item.ultimoPago?.descuento && item.ultimoPago.descuento > 0);

          if (tieneDescuento) {
            cobrosConDescuento++;
            const desc =
              item.descuento ??
              (item.montoLista && item.montoLista > item.monto
                ? item.montoLista - item.monto
                : (item.ultimoPago?.descuento ?? 0));
            totalDescuentos += desc;
          }

          if (item.estado === "PAGADO") {
            ingresosMes += monto;
            if (esPresencial) {
              ingresosPresencial += monto;
            } else {
              ingresosOnline += monto;
            }
            alumnosPagadosSet.add(item.alumnoId);
          } else if (item.estado === "PENDIENTE") {
            cobranzaPendiente += item.monto;
            alumnosConImpagoSet.add(item.alumnoId);
          } else if (item.estado === "VENCIDO") {
            cobranzaVencida += item.monto;
            alumnosMorososSet.add(item.alumnoId);
            alumnosConImpagoSet.add(item.alumnoId);
          }
        }

        let alumnosAlDia = 0;
        for (const id of alumnosPagadosSet) {
          if (!alumnosConImpagoSet.has(id)) alumnosAlDia++;
        }
        const alumnosMorosos = alumnosMorososSet.size;

        const totalEsperado = ingresosMes + cobranzaPendiente + cobranzaVencida;
        const tasaCobranzaPct = totalEsperado > 0 ? Math.round((ingresosMes / totalEsperado) * 100) : 0;

        return {
          ingresosMes,
          ingresosPresencial,
          ingresosOnline,
          cobranzaPendiente,
          cobranzaVencida,
          alumnosMorosos,
          alumnosAlDia,
          totalCobros: lista.length,
          tasaCobranzaPct,
          totalDescuentos,
          cobrosConDescuento,
        };
      },

      crearPlan: async (params) => {
        const { nombre, actividad, duracionMeses, limiteSemanal, precio, fechaVigencia, notas } = params;
        const validacion = validarVigenciaFutura(fechaVigencia);
        if (!validacion.valida) {
          const errorMsg = validacion.error ?? "La fecha de vigencia debe ser posterior a hoy (fecha futura)";
          set({ error: errorMsg });
          throw new Error(errorMsg);
        }

        const cantidadActividades = actividad === "FUNCIONAL_BOXEO" ? 2 : 1;
        const nuevoPlanId = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `plan-${Date.now()}`;
        const now = new Date().toISOString();

        let nuevoPlan: PlanMembresiaConVigencia = {
          id: nuevoPlanId,
          nombre: nombrePlanConActividad(nombre, actividad, cantidadActividades),
          limite_semanal: actividad === "RUTINAS" ? null : limiteSemanal,
          cantidad_actividades: cantidadActividades,
          duracion_meses: duracionMeses,
          precio,
          notas: notas ? notas.trim() : null,
          activo: true,
          actividad_tipo: actividad,
          vigente_desde: fechaVigencia,
          created_at: now,
          updated_at: now,
        };

        // GOZS-1584: en modo real el plan se guarda en `planes_membresia` (antes solo vivía en memoria
        // y desaparecía con F5). Si la base lo rechaza, no se muestra como creado.
        if (get().isLiveMode) {
          const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
          const { data, error } = await supabase
            .from("planes_membresia")
            .insert({
              id: nuevoPlan.id,
              nombre: nuevoPlan.nombre,
              limite_semanal: nuevoPlan.limite_semanal,
              cantidad_actividades: nuevoPlan.cantidad_actividades,
              duracion_meses: nuevoPlan.duracion_meses,
              precio: nuevoPlan.precio,
              notas: nuevoPlan.notas,
              activo: true,
            })
            .select("*")
            .single();
          if (error || !data) {
            const errorMsg = `No pudimos guardar el plan: ${error?.message ?? "la base no devolvió el plan"}`;
            set({ error: errorMsg });
            throw new Error(errorMsg);
          }
          nuevoPlan = { ...nuevoPlan, ...(data as PlanMembresia), actividad_tipo: actividad, vigente_desde: fechaVigencia };
        }


        const aviso = `Plan '${nuevoPlan.nombre}' creado con éxito con vigencia desde ${fechaVigencia}. No altera cobros realizados ni cuotas vencidas.`;
        set((state) => ({
          planes: [nuevoPlan, ...state.planes],
          aviso,
          error: null,
        }));

        return nuevoPlan;
      },

      modificarPlan: async (params) => {
        const { planId, nombre, precio, fechaVigencia, duracionMeses, limiteSemanal, notas } = params;
        const validacion = validarVigenciaFutura(fechaVigencia);
        if (!validacion.valida) {
          const errorMsg = validacion.error ?? "La fecha de vigencia debe ser posterior a hoy (fecha futura)";
          set({ error: errorMsg });
          throw new Error(errorMsg);
        }

        const planExistente = get().planes.find((p) => p.id === planId);
        if (!planExistente) {
          const errorMsg = `Plan con id ${planId} no encontrado`;
          set({ error: errorMsg });
          throw new Error(errorMsg);
        }

        const precioAnterior = planExistente.precio;
        const actividadPlan = planExistente.actividad_tipo ?? inferirActividadPlan(planExistente);
        const planActualizado: PlanMembresiaConVigencia = {
          ...planExistente,
          nombre: nombre
            ? nombrePlanConActividad(nombre, actividadPlan, planExistente.cantidad_actividades)
            : planExistente.nombre,
          precio,
          vigente_desde: fechaVigencia,
          precio_anterior: precioAnterior,
          duracion_meses: duracionMeses ?? planExistente.duracion_meses,
          limite_semanal:
            planExistente.actividad_tipo === "RUTINAS"
              ? null
              : limiteSemanal !== undefined
                ? limiteSemanal
                : planExistente.limite_semanal,
          notas: notas !== undefined ? (notas ? notas.trim() : null) : planExistente.notas,
          updated_at: new Date().toISOString(),
        };

        // GOZS-1584: en modo real el cambio se guarda en la base. El precio va al historial
        // append-only (`planes_membresia_precios`, vigencia futura); el resto, a `planes_membresia`.
        if (get().isLiveMode) {
          const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
          const fallar = (detalle: string): never => {
            const errorMsg = `No pudimos guardar el plan: ${detalle}`;
            set({ error: errorMsg });
            throw new Error(errorMsg);
          };
          if (precio !== precioAnterior) {
            const { error } = await supabase
              .from("planes_membresia_precios")
              .insert({ plan_membresia_id: planId, precio, vigente_desde: fechaVigencia });
            if (error) fallar(error.message);
          }
          const { error } = await supabase
            .from("planes_membresia")
            .update({
              nombre: planActualizado.nombre,
              duracion_meses: planActualizado.duracion_meses,
              limite_semanal: planActualizado.limite_semanal,
              notas: planActualizado.notas,
              updated_at: planActualizado.updated_at,
            })
            .eq("id", planId);
          if (error) fallar(error.message);
        }

        const aviso = `Plan '${planActualizado.nombre}' modificado ($${precio.toLocaleString("es-AR")}) con vigencia desde ${fechaVigencia}. Los cobros anteriores y cuotas vencidas no se modifican.`;
        set((state) => ({
          planes: state.planes.map((p) => (p.id === planId ? planActualizado : p)),
          aviso,
          error: null,
        }));

        return planActualizado;
      },

      tieneContratacionesActivas: (planId, contratacionesExternas) => {
        const plan = get().planes.find((p) => p.id === planId);
        const nombrePlan = plan?.nombre.toLowerCase().trim();

        // 1. Contrataciones provistas explícitamente (ej. desde useCoachStudioStore)
        if (contratacionesExternas && Array.isArray(contratacionesExternas)) {
          const enExternas = contratacionesExternas.some(
            (c) =>
              c.plan_membresia_id === planId &&
              (c.estado === "VIGENTE" || c.estado === "POR_VENCER")
          );
          if (enExternas) return true;
        }

        // 2. Revisar useCoachStudioStore si está registrado globalmente
        try {
          const globalStudio = (globalThis as any).__coachStudioStore?.getState?.();
          if (globalStudio && Array.isArray(globalStudio.contrataciones)) {
            const enGlobal = globalStudio.contrataciones.some(
              (c: any) =>
                c.plan_membresia_id === planId &&
                (c.estado === "VIGENTE" || c.estado === "POR_VENCER")
            );
            if (enGlobal) return true;
          }
        } catch {}

        // 3. Revisar cobros en el store de cobros
        const enCobros = get().cobros.some((c) => {
          const coincideId = c.planId && c.planId === planId;
          const coincideNombre = Boolean(
            nombrePlan && c.servicioNombre.toLowerCase().trim() === nombrePlan
          );
          return (coincideId || coincideNombre) && c.estado !== "VENCIDO";
        });
        if (enCobros) return true;

        return false;
      },

      obtenerPlanesActivos: () => {
        return get().planes.filter((p) => p.activo !== false);
      },

      eliminarPlan: async (planId: string) => {
        const planExistente = get().planes.find((p) => p.id === planId);
        if (!planExistente) {
          const errorMsg = `Plan con id ${planId} no encontrado`;
          set({ error: errorMsg });
          throw new Error(errorMsg);
        }

        if (get().tieneContratacionesActivas(planId)) {
          const errorMsg = `No se puede eliminar el plan '${planExistente.nombre}' porque tiene alumnos con contrataciones activas.`;
          set({ error: errorMsg });
          throw new Error(errorMsg);
        }

        // Intento de actualización en Supabase (soft delete activo: false)
        try {
          const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
          if (supabase) {
            await supabase
              .from("planes_membresia")
              .update({ activo: false, updated_at: new Date().toISOString() })
              .eq("id", planId);
          }
        } catch (err) {
          console.warn("Aviso al desactivar plan en Supabase:", err);
        }

        const aviso = `Plan '${planExistente.nombre}' eliminado correctamente.`;
        set((state) => ({
          planes: state.planes.map((p) =>
            p.id === planId ? { ...p, activo: false, updated_at: new Date().toISOString() } : p
          ),
          aviso,
          error: null,
        }));
      },

      vincularCobroPlan: (params) => {
        const {
          cobroId,
          contratacionId,
          alumnoId,
          alumnoNombre,
          alumnoEmail,
          alumnoTelefono,
          servicioNombre,
          actividad,
          monto,
          pagado = monto === 0,
          medioPago = "TRANSFERENCIA",
          diaVencimiento,
          fechaVencimiento,
          esAdicional = true,
          notas,
          planId,
        } = params;

        const estaPagado = pagado || monto === 0;
        const ahoraIso = new Date().toISOString();
        const pagoId = `pago-${contratacionId}`;
        const nuevoCobroId = cobroId ?? `cobro-${contratacionId}`;

        const nuevoCobro: CobroItem = {
          id: nuevoCobroId,
          alumnoId,
          alumnoNombre,
          alumnoEmail,
          alumnoTelefono: alumnoTelefono ?? null,
          contratacionId,
          planId: planId ?? undefined,
          servicioNombre,
          actividad: actividad ?? null,
          monto,
          montoLista: monto,
          notaDescuento: notas ?? undefined,
          diaVencimiento,
          fechaVencimiento,
          estado: estaPagado ? "PAGADO" : "PENDIENTE",
          ultimoPago: estaPagado
            ? {
                id: pagoId,
                monto,
                montoLista: monto,
                medioPago,
                fechaPago: ahoraIso,
                confirmadoPor: monto === 0 ? "Convenio $0" : "Coach",
                notas: notas ?? (monto === 0 ? "Plan $0" : undefined),
              }
            : undefined,
        };

        const nuevoPago: PagoMensualInput | undefined = estaPagado
          ? {
              id: pagoId,
              monto,
              montoCobrado: monto,
              fechaPago: ahoraIso,
              actividad: actividad ?? null,
              servicioNombre,
              tipoServicio: actividad === "RUTINAS" ? "ASESORIA_ONLINE" : "PRESENCIAL",
              notas: notas ?? undefined,
            }
          : undefined;

        set((state) => {
          const base = esAdicional
            ? state.cobros.filter((c) => c.id !== nuevoCobroId && c.contratacionId !== contratacionId)
            : state.cobros.filter((c) => c.alumnoId !== alumnoId);
          return {
            cobros: [nuevoCobro, ...base],
            pagosHistorial: nuevoPago
              ? [...(state.pagosHistorial ?? []), nuevoPago]
              : state.pagosHistorial,
          };
        });
      },
    }),
    {
      name: "gozster-cobros",
      version: 2,
      storage: createJSONStorage(() => safeStorage),
      migrate: (persistedState: unknown, version: number) => {
        const state = (persistedState as Partial<CobrosState>) ?? {};
        if (!version || version < 2) {
          return {
            ...state,
            cobros: (state.cobros ?? []).filter((c) => !isDemoCobro(c)),
            planes: (state.planes ?? []).filter((p) => !p.id.startsWith("demo-")),
          };
        }
        return state;
      },
      partialize: (s) => ({
        cobros: s.cobros,
        filtroEstado: s.filtroEstado,
        planes: s.planes,
      }),
    },
  ),
);

registerScopedStore({
  id: "cobros",
  reset: () => {
    lecturasCobros.vaciar();
    useCobrosStore.setState(useCobrosStore.getInitialState(), true);
  },
  rehydrate: () => useCobrosStore.persist.rehydrate(),
});
