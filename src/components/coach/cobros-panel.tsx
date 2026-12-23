"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip, ChipButton } from "@/components/ui/chip";
import {
  mapearCobrosDataset,
  useCobrosStore,
  type CobroItem,
  type ComprobanteInterno,
  type FiltroCobros,
  esCobroVencido,
  filasCobrosPorContrato,
  vencimientoVisible,
} from "@/store/use-cobros-store";
import type { CobrosSupabaseDataset, CursorPagos, PeriodoPagos } from "@/services/cobros-service";
import type { Perfil } from "@/types/database.types";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { type ActividadKpi } from "@/lib/kpi-anual";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import {
  type ActividadPlanOpcion,
  type PlanMembresiaConVigencia,
  validarVigenciaFutura,
} from "@/lib/planes";
import { AVISO_VIGENCIA_FUTURA, formatearActividadPlan, formatearDuracionPlan } from "@/lib/planes-formato";
import { HistorialCobrosDrawer } from "@/components/coach/historial-cobros-drawer";
import { ModalAsignarPlan } from "@/components/coach/modal-asignar-plan";
import { DataTable, type ColumnDef } from "@/components/ui/data-table";
import { DescriptionItem, DescriptionList, DescriptionTotal } from "@/components/ui/description-list";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  CloudOff,
  CreditCard,
  DollarSign,
  FileText,
  Info,
  MoreHorizontal,
  Pencil,
  Plus,
  Receipt,
  Tag,
  Timer,
  Trash2,
  X,
} from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { OptionCard, OptionCardGroup } from "@/components/ui/option-card";
import { PageHeader } from "@/components/ui/page-header";
import { Progress } from "@/components/ui/progress";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { useAlCambiarVisibilidad, useEstaVisible } from "@/lib/seccion-visible";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { StudioButton, StudioInput, StudioKpi, StudioRowActions, StudioTabs } from "@/components/coach/glass";
import {
  cobradoEnRangoDesdeIngresos,
  rangoPeriodoCobros,
  totalCobradoEnRango,
  type KpisNegocio,
  type PeriodoCobros,
} from "@/lib/kpis-negocio";
import type { IngresosMensuales } from "@/lib/kpi-anual";
import { puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import { MONTO_OCULTO, MontoOculto } from "@/components/coach/monto-oculto";
import { claveDia, ZONA_GIMNASIO } from "@/lib/clases";

function useRetornarFoco() {
  const ref = React.useRef<HTMLElement | null>(null);
  const guardar = React.useCallback(() => {
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
      ref.current = document.activeElement;
    }
  }, []);
  const restaurar = React.useCallback(() => {
    const el = ref.current;
    ref.current = null;
    if (el && typeof document !== "undefined" && document.body.contains(el)) {
      requestAnimationFrame(() => el.focus());
    }
  }, []);
  return { guardar, restaurar };
}

export { esCobroVencido };

function tieneDescuentoCobro(c: CobroItem): boolean {
  return Boolean(
    (c.montoLista && c.monto < c.montoLista) ||
      (c.ultimoPago?.montoLista && c.ultimoPago.monto < c.ultimoPago.montoLista) ||
      (c.descuento && c.descuento > 0) ||
      (c.ultimoPago?.descuento && c.ultimoPago.descuento > 0),
  );
}

export function esCobroPorVencer(
  c: Pick<CobroItem, "estado" | "fechaVencimiento">,
  hoyIso: string,
): boolean {
  return c.estado === "PENDIENTE" && !esCobroVencido(c, hoyIso);
}

export function sumarUnDiaIso(fechaIso: string): string {
  const [anio = 2026, mes = 1, dia = 1] = fechaIso.slice(0, 10).split("-").map(Number);
  const next = new Date(Date.UTC(anio, mes - 1, dia + 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
}

// GOZS-1581: formateadores creados una vez, al cargar el módulo (en ocio, con la precarga de las secciones).
// Crear un `Intl.DateTimeFormat` por celda o por render salía en el perfil de Cobros con la CPU a un cuarto.
const FORMATO_DIA_MES = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", timeZone: ZONA_GIMNASIO });
const FORMATO_FECHA = new Intl.DateTimeFormat("es-AR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: ZONA_GIMNASIO,
});
const FORMATO_FECHA_HORA = new Intl.DateTimeFormat("es-AR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: ZONA_GIMNASIO,
});
export const FORMATO_MONTO = new Intl.NumberFormat("es-AR");
const FORMATO_MES_ANIO = new Intl.DateTimeFormat("es-AR", {
  month: "long",
  year: "numeric",
  timeZone: ZONA_GIMNASIO,
});

export function formatearFechaCortaPagoAr(iso: string): string {
  const valor = iso.trim();
  if (!valor) return iso;
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(valor)
    ? new Date(`${valor}T12:00:00Z`)
    : new Date(valor);
  if (Number.isNaN(fecha.getTime())) return iso;
  const partes = FORMATO_DIA_MES.formatToParts(fecha);
  const dia = partes.find((p) => p.type === "day")?.value ?? "";
  const mes = (partes.find((p) => p.type === "month")?.value ?? "").replace(/\./g, "");
  return `${dia} ${mes}`.trim();
}

export function formatearMesAnioAr(fecha: Date = new Date()): string {
  const t = FORMATO_MES_ANIO.format(fecha);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function formatearFechaHoraPagoAr(iso: string): string {
  const valor = iso.trim();
  if (!valor) return iso;
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return FORMATO_FECHA.format(new Date(`${valor}T12:00:00Z`));
  }
  const f = new Date(valor);
  if (Number.isNaN(f.getTime())) return iso;
  return FORMATO_FECHA_HORA.format(f);
}

export function diasRelativosAr(fechaStr: string, hoyIso: string): string {
  if (!fechaStr) return "";
  const f = new Date(`${fechaStr.slice(0, 10)}T12:00:00Z`);
  const hoy = new Date(`${hoyIso.slice(0, 10)}T12:00:00Z`);
  const dias = Math.round((f.getTime() - hoy.getTime()) / 86_400_000);
  if (dias === 0) return "hoy";
  if (dias > 0) return dias === 1 ? "mañana" : `en ${dias} días`;
  return dias === -1 ? "ayer" : `hace ${Math.abs(dias)} días`;
}

export interface CobrosPanelProps {
  initialKpiAnualAbierto?: boolean;
  initialFiltroActividad?: ActividadKpi;
  initialFiltroEstado?: FiltroCobros;
  initialSheetPagoOpen?: boolean;
  initialCobroSeleccionado?: CobroItem;
  initialRowMenuOpen?: boolean;
  /** GOZS-1496: período inicial del selector de Cobros (por defecto, el mes en curso). */
  initialPeriodo?: PeriodoCobros;
  kpis?: KpisNegocio;
  initialDataset?: CobrosSupabaseDataset;
  initialPerfiles?: Array<
    Pick<Perfil, "id" | "nombre_completo" | "email" | "telefono"> &
      Partial<Pick<Perfil, "profesor_asignado_id" | "profesor_apoyo_id">>
  >;
  isLiveMode?: boolean;
  currentUserId?: string | null;
  userRole?: string | null;
  /** Error de la carga SSR (cobros/perfiles/KPIs); se limpia al reintentar o cerrar. */
  initialError?: string | null;
  /**
   * GOZS-1408: `initialDataset` es la foto del layout más los pagos. Si el store ya tiene los cobros
   * vivos (otra visita, o lo que se registró desde entonces), no se pisan: solo se suman los pagos.
   */
  datasetDelLayout?: boolean;
  /** GOZS-1412: permiso financiero del perfil del usuario (`sync_studio.bloques.perfil.acceso_financiero`). */
  accesoFinanciero?: boolean | null;
  /**
   * GOZS-1446 (T-21b): cursor de la página siguiente de `vista_pagos`. OPT-12: ya no se recorre; el gráfico
   * y los totales salen de `ingresosMensuales`.
   */
  cursorPagos?: CursorPagos | null;
  /** OPT-12: agregado de `kpi_ingresos_mensuales` leído por la sección, con su clave (usuario + período). */
  ingresosMensuales?: { clave: string; datos: IngresosMensuales } | null;
  periodoPagos?: PeriodoPagos;
  /** ADR-007 T05b: primera página de `vista_pagos` cuando `cobros` se carga bajo demanda en cliente. */
  pagosIniciales?: import("@/types/database.types").Pago[];
  /** GOZS-1609: las tarjetas ya estaban a la vista (`CobrosPrevia`); sin repetir su animación de entrada. */
  kpisYaPintados?: boolean;
}

export function CobrosPanel({
  initialKpiAnualAbierto,
  initialFiltroActividad,
  initialFiltroEstado,
  initialSheetPagoOpen,
  initialCobroSeleccionado,
  initialRowMenuOpen,
  initialPeriodo = "mes",
  kpis: propKpis,
  initialDataset,
  initialPerfiles,
  isLiveMode = false,
  currentUserId = null,
  userRole = null,
  initialError = null,
  datasetDelLayout = false,
  accesoFinanciero = null,
  periodoPagos,
  pagosIniciales,
  ingresosMensuales: ingresosDeLaSeccion = null,
  kpisYaPintados = false,
}: CobrosPanelProps = {}): React.JSX.Element {
  const {
    cobros: storeCobros,
    planes: storePlanes,
    isLiveMode: storeIsLiveMode,
    filtroEstado: storeFiltroEstado,
    filtroActividadKpiAnual,
    kpiAnualAbierto: storeKpiAnualAbierto,
    setFiltroActividadKpiAnual,
    setKpiAnualAbierto: storeSetKpiAnualAbierto,
    kpiIngresosAnual,
    busqueda,
    cargando,
    accionEnCurso,
    error,
    aviso,
    comprobanteActivo,
    setFiltroEstado: storeSetFiltroEstado,
    setBusqueda,
    setComprobanteActivo,
    limpiarMensajes,
    cargarCobros,
    pagosIncompletos,
    pagosHistorial,
    ingresosMensuales,
    guardarIngresosMensuales,
    cursorCuotasPagadas,
    cuotasImpagasAlTope,
    cargandoMasCuotas,
    cargarMasCuotasPagadas,
    registrarPago,
    recuperarMontoOriginal,
    obtenerComprobante,
    crearPlan,
    modificarPlan,
    eliminarPlan,
    tieneContratacionesActivas,
  } = useCobrosStore();

  const mappedInitial = React.useMemo(
    () => (initialDataset ? mapearCobrosDataset(initialDataset, initialPerfiles ?? []) : null),
    [initialDataset, initialPerfiles],
  );
  // GOZS-1412: sin permiso financiero la base no devuelve cobros ni montos; la pantalla sigue
  // operable y cada monto se muestra como ***.
  const ocultarMontos = !puedeVerFinanzas({ userId: currentUserId, rol: userRole, accesoFinanciero });

  const cobrosRaw = storeIsLiveMode ? storeCobros : (mappedInitial?.cobros ?? storeCobros);
  const cobros = React.useMemo(() => (ocultarMontos ? [] : cobrosRaw), [cobrosRaw, ocultarMontos]);
  const planes = storeIsLiveMode ? storePlanes : (mappedInitial?.planes ?? storePlanes);

  const cobrosSearchRef = React.useRef<HTMLInputElement>(null);

  const [localFiltroEstado, setLocalFiltroEstado] = React.useState<FiltroCobros | undefined>(
    initialFiltroEstado
  );
  const filtroEstado = localFiltroEstado ?? storeFiltroEstado;
  const setFiltroEstado = (val: FiltroCobros) => {
    setLocalFiltroEstado(val);
    storeSetFiltroEstado(val);
  };

  // GOZS-1572: sin `useRouter()` (no se usaba). En Next 16.5 lee el contexto del segmento, que cambia en
  // cada navegación: re-renderizaba Cobros (visible u oculto) después de cada cambio de pestaña.
  const contratacionesStudio = useCoachStudioStore((s) => s.contrataciones);

  const isOnline = useOfflineQueueStore((s) => s.isOnline);

  const planesActivos = React.useMemo(() => planes.filter((p) => p.activo !== false), [planes]);

  // Modales de planes y diálogos K9 (estado controlado + retorno de foco)
  const [planesAbierto, setPlanesAbierto] = React.useState(false);
  const [planFormAbierto, setPlanFormAbierto] = React.useState(false);
  const [guardandoPlan, setGuardandoPlan] = React.useState(false);
  const [eliminarPlanAbierto, setEliminarPlanAbierto] = React.useState(false);
  const [reciboAbierto, setReciboAbierto] = React.useState(false);

  const focoPlanes = useRetornarFoco();
  const focoPlanForm = useRetornarFoco();
  const focoEliminarPlan = useRetornarFoco();
  const focoRecibo = useRetornarFoco();
  const focoKpiAnual = useRetornarFoco();
  const focoAsignarPlan = useRetornarFoco();

  const cambiarPlanes = (abierto: boolean) => {
    setPlanesAbierto(abierto);
    if (!abierto) focoPlanes.restaurar();
  };

  const cambiarPlanForm = (abierto: boolean) => {
    setPlanFormAbierto(abierto);
    if (!abierto) focoPlanForm.restaurar();
  };

  const cambiarRecibo = (abierto: boolean) => {
    setReciboAbierto(abierto);
    if (!abierto) {
      setComprobanteActivo(null);
      focoRecibo.restaurar();
    }
  };

  // Estado eliminar plan (GOZS-420)
  const [planParaEliminar, setPlanParaEliminar] = React.useState<PlanMembresiaConVigencia | null>(null);
  const [eliminandoPlan, setEliminandoPlan] = React.useState(false);
  const [errorEliminarPlan, setErrorEliminarPlan] = React.useState<string | null>(null);

  const planTieneAlumnosActivos = React.useMemo(() => {
    if (!planParaEliminar) return false;
    return tieneContratacionesActivas(planParaEliminar.id, contratacionesStudio);
  }, [planParaEliminar, tieneContratacionesActivas, contratacionesStudio]);

  const abrirModalEliminarPlan = (plan: PlanMembresiaConVigencia) => {
    focoEliminarPlan.guardar();
    setPlanParaEliminar(plan);
    setErrorEliminarPlan(null);
    setEliminarPlanAbierto(true);
  };

  const cerrarModalEliminarPlan = () => {
    setEliminarPlanAbierto(false);
    setPlanParaEliminar(null);
    setErrorEliminarPlan(null);
    focoEliminarPlan.restaurar();
  };

  const handleConfirmarEliminarPlan = async () => {
    if (!planParaEliminar) return;
    try {
      setEliminandoPlan(true);
      setErrorEliminarPlan(null);
      await eliminarPlan(planParaEliminar.id);
      cerrarModalEliminarPlan();
    } catch (err: unknown) {
      if (err instanceof Error) {
        setErrorEliminarPlan(err.message);
      } else {
        setErrorEliminarPlan("Error al eliminar el plan.");
      }
    } finally {
      setEliminandoPlan(false);
    }
  };

  // Formulario crear/editar plan
  const [planEnEdicion, setPlanEnEdicion] = React.useState<PlanMembresiaConVigencia | null>(null);
  const [planNombre, setPlanNombre] = React.useState("");
  const [planActividad, setPlanActividad] = React.useState<ActividadPlanOpcion>("FUNCIONAL");
  const [planDuracion, setPlanDuracion] = React.useState<1 | 3 | 6 | 12>(1);
  const [planLimiteSemanal, setPlanLimiteSemanal] = React.useState<number | null>(null);
  const [planPrecio, setPlanPrecio] = React.useState<number>(30000);
  const [planNotas, setPlanNotas] = React.useState<string>("");
  const [planFechaVigencia, setPlanFechaVigencia] = React.useState<string>("");
  const [errorFechaVigencia, setErrorFechaVigencia] = React.useState<string | null>(null);

  // Modal rápido de asignación / cambio de plan desde la tabla de cobros
  const [alumnoParaAsignar, setAlumnoParaAsignar] = React.useState<CobroItem | null>(null);

  const abrirAsignarPlan = (row: CobroItem) => {
    focoAsignarPlan.guardar();
    setAlumnoParaAsignar(row);
  };

  const cerrarAsignarPlan = () => {
    setAlumnoParaAsignar(null);
    focoAsignarPlan.restaurar();
  };

  const hoyIso = React.useMemo(() => claveDia(new Date()), []);
  const fechaMinimaManana = React.useMemo(() => sumarUnDiaIso(hoyIso), [hoyIso]);

  const abrirModalGestionPlanes = () => {
    focoPlanes.guardar();
    setPlanesAbierto(true);
  };

  const abrirModalCrearPlan = () => {
    focoPlanForm.guardar();
    setPlanEnEdicion(null);
    setPlanNombre("");
    setPlanActividad("FUNCIONAL");
    setPlanDuracion(1);
    setPlanLimiteSemanal(null);
    setPlanPrecio(30000);
    setPlanNotas("");
    setPlanFechaVigencia(sumarUnDiaIso(claveDia(new Date())));
    setErrorFechaVigencia(null);
    setPlanFormAbierto(true);
  };

  const abrirModalEditarPlan = (plan: PlanMembresiaConVigencia) => {
    focoPlanForm.guardar();
    setPlanEnEdicion(plan);
    setPlanNombre(plan.nombre);
    const act =
      plan.actividad_tipo ?? (plan.cantidad_actividades === 2 ? "FUNCIONAL_BOXEO" : "FUNCIONAL");
    setPlanActividad(act);
    setPlanDuracion((plan.duracion_meses as 1 | 3 | 6 | 12) || 1);
    setPlanLimiteSemanal(act === "RUTINAS" ? null : plan.limite_semanal);
    setPlanPrecio(plan.precio);
    setPlanNotas(plan.notas ?? "");
    setPlanFechaVigencia(sumarUnDiaIso(claveDia(new Date())));
    setErrorFechaVigencia(null);
    setPlanFormAbierto(true);
  };

  const handleGuardarPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardandoPlan) return;
    const validacion = validarVigenciaFutura(planFechaVigencia, hoyIso);
    if (!validacion.valida) {
      setErrorFechaVigencia(validacion.error ?? "La fecha de vigencia debe ser posterior a hoy.");
      return;
    }

    setGuardandoPlan(true);
    try {
      const limite = planActividad === "RUTINAS" ? null : planLimiteSemanal;
      if (planEnEdicion) {
        await modificarPlan({
          planId: planEnEdicion.id,
          nombre: planNombre.trim(),
          precio: Number(planPrecio),
          fechaVigencia: planFechaVigencia,
          duracionMeses: planDuracion,
          limiteSemanal: limite,
          notas: planNotas.trim() || null,
        });
      } else {
        await crearPlan({
          nombre: planNombre.trim(),
          actividad: planActividad,
          duracionMeses: planDuracion,
          limiteSemanal: limite,
          precio: Number(planPrecio),
          fechaVigencia: planFechaVigencia,
          notas: planNotas.trim() || null,
        });
      }
      cambiarPlanForm(false);
    } catch (err: unknown) {
      if (err instanceof Error) {
        setErrorFechaVigencia(err.message);
      }
    } finally {
      setGuardandoPlan(false);
    }
  };

  // Sheet lateral registrar pago (GOZS-398)
  const [sheetPagoAbierto, setSheetPagoAbierto] = React.useState<boolean>(
    initialSheetPagoOpen ?? false
  );
  const [cobroSeleccionado, setCobroSeleccionado] = React.useState<CobroItem | null>(() => {
    if (initialCobroSeleccionado) return initialCobroSeleccionado;
    return cobros.find((c) => c.estado === "VENCIDO" || c.estado === "PENDIENTE") ?? cobros[0] ?? null;
  });
  const [pagoMonto, setPagoMonto] = React.useState<number | "">(() => {
    if (initialCobroSeleccionado) return initialCobroSeleccionado.monto;
    const initialItem = cobros.find((c) => c.estado === "VENCIDO" || c.estado === "PENDIENTE") ?? cobros[0];
    return initialItem?.monto ?? 0;
  });
  const [pagoMedio, setPagoMedio] = React.useState<"TRANSFERENCIA" | "EFECTIVO" | "">("TRANSFERENCIA");
  const [pagoFecha, setPagoFecha] = React.useState<string>(() => hoyIso);
  const [pagoNotas, setPagoNotas] = React.useState("");
  const [formEnviado, setFormEnviado] = React.useState(false);
  const ultimoTriggerRef = React.useRef<HTMLElement | null>(null);

  // Optimistic deltas para actualización reactiva inmediata de KPIs superiores
  const [optimisticCobradoDelta, setOptimisticCobradoDelta] = React.useState(0);
  const [optimisticVencidoDelta, setOptimisticVencidoDelta] = React.useState(0);
  const [optimisticPorCobrarDelta, setOptimisticPorCobrarDelta] = React.useState(0);
  const [optimisticAlumnosAlDiaDelta, setOptimisticAlumnosAlDiaDelta] = React.useState(0);

  // Modal KPI Anual (Enero a Diciembre y desagregado por actividad)
  const [localKpiAnualAbierto, setLocalKpiAnualAbierto] = React.useState<boolean>(
    initialKpiAnualAbierto ?? false
  );
  const kpiAnualAbierto = localKpiAnualAbierto || Boolean(storeKpiAnualAbierto);
  const setKpiAnualAbierto = (val: boolean) => {
    setLocalKpiAnualAbierto(val);
    storeSetKpiAnualAbierto(val);
  };
  const cambiarKpiAnual = (abierto: boolean) => {
    setKpiAnualAbierto(abierto);
    if (!abierto) focoKpiAnual.restaurar();
  };

  const [filtroActividad, setFiltroActividad] = React.useState<ActividadKpi>(
    initialFiltroActividad ?? filtroActividadKpiAnual ?? "TODAS"
  );
  const handleCambiarFiltroActividad = (act: ActividadKpi) => {
    setFiltroActividad(act);
    setFiltroActividadKpiAnual(act);
  };

  // Estado de colapso de descuentos en Cobros & Pagos (persistido en localStorage)
  const [descuentosColapsados, setDescuentosColapsados] = React.useState<boolean>(() => {
    if (typeof window !== "undefined") {
      try {
        return localStorage.getItem("gozster:cobros:descuentos-colapsados") === "true";
      } catch {
        return false;
      }
    }
    return false;
  });

  const toggleColapsarDescuentos = React.useCallback(() => {
    setDescuentosColapsados((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("gozster:cobros:descuentos-colapsados", String(next));
        } catch {}
      }
      return next;
    });
  }, []);

  const kpiAnualResultado = React.useMemo(() => {
    return kpiIngresosAnual(undefined, filtroActividad);
    // OPT-12: el agregado y los pagos de la sesión cambian el gráfico sin tocar las cuotas.
  }, [kpiIngresosAnual, filtroActividad, cobros, pagosHistorial, ingresosMensuales]);

  // GOZS-1581: esto corría cada vez que Cobros se mostraba (el efecto volvía a correr con `<Activity>`). Ahora
  // corre al montar o cambiar sus datos con Cobros a la vista y al volver a mostrarse; oculta no sincroniza.
  const estaVisible = useEstaVisible();
  const sincronizarCobros = React.useCallback(() => {
    // OPT-12: el agregado de ingresos llega con la sección; las páginas siguientes de `vista_pagos` ya no
    // se recorren.
    if (ingresosDeLaSeccion) guardarIngresosMensuales(ingresosDeLaSeccion.clave, ingresosDeLaSeccion.datos);
    if (mappedInitial) {
      const actual = useCobrosStore.getState();
      const conAgregado = Boolean(useCobrosStore.getState().ingresosMensuales);
      if (datasetDelLayout && actual.isLiveMode && actual.cobros.length > 0) {
        const delLayout = new Map(mappedInitial.cobros.map((c) => [c.id, c]));
        const idsHistorial = new Set(mappedInitial.pagosHistorial.map((p) => p.id));
        useCobrosStore.setState({
          cobros: actual.cobros.map((c) =>
            c.ultimoPago || c.estado !== "PAGADO" ? c : { ...c, ultimoPago: delLayout.get(c.id)?.ultimoPago },
          ),
          pagosHistorial: conAgregado
            ? actual.pagosHistorial
            : [
                ...mappedInitial.pagosHistorial,
                ...(actual.pagosHistorial ?? []).filter((p) => !idsHistorial.has(p.id)),
              ],
          cargando: false,
        });
        return;
      }
      useCobrosStore.setState({
        cobros: mappedInitial.cobros,
        planes: mappedInitial.planes,
        pagosHistorial: conAgregado ? [] : mappedInitial.pagosHistorial,
        pagosIncompletos: false,
        isLiveMode: true,
        cargando: false,
      });
    } else {
      // GOZS-1572: este efecto vuelve a correr cada vez que Cobros se muestra (`<Activity>`). Escribir el
      // mismo valor igual avisa a los suscriptores y re-renderizaba Cobros dentro del clic.
      if (isLiveMode && !useCobrosStore.getState().isLiveMode) {
        useCobrosStore.setState({ isLiveMode: true });
      }
      // GOZS-1559: al volver a Cobros dentro de la ventana de frescura no se releen las cuotas.
      if (Array.isArray(pagosIniciales)) {
        void cargarCobros({ pagosIniciales, periodoPagos, reusarSiFresco: true });
      } else {
        void cargarCobros({ reusarSiFresco: true });
      }
    }
  }, [mappedInitial, isLiveMode, cargarCobros, datasetDelLayout, periodoPagos, pagosIniciales, ingresosDeLaSeccion, guardarIngresosMensuales]);
  React.useEffect(() => {
    if (estaVisible()) sincronizarCobros();
  }, [estaVisible, sincronizarCobros]);
  useAlCambiarVisibilidad((visible) => {
    if (visible) sincronizarCobros();
  });

  const [errorInicial, setErrorInicial] = React.useState<string | null>(initialError);
  const errorVisible = error ?? errorInicial;
  const cerrarError = () => {
    setErrorInicial(null);
    limpiarMensajes();
  };
  const reintentarCarga = () => {
    cerrarError();
    void cargarCobros();
  };

  const kpis = React.useMemo(() => {
    let ingresosMes = 0;
    let cobranzaPendiente = 0;
    let cobranzaVencida = 0;
    const alumnosMorososSet = new Set<string>();
    const alumnosPagadosSet = new Set<string>();
    const alumnosConImpagoSet = new Set<string>();
    let totalDescuentos = 0;
    let cobrosConDescuento = 0;
    for (const item of cobros) {
      const monto = item.ultimoPago?.monto ?? item.monto;
      const tieneDescuento =
        (item.montoLista && item.monto < item.montoLista) ||
        (item.ultimoPago?.montoLista && item.ultimoPago.monto < item.ultimoPago.montoLista) ||
        Boolean(item.descuento && item.descuento > 0) ||
        Boolean(item.ultimoPago?.descuento && item.ultimoPago.descuento > 0);
      if (tieneDescuento) {
        cobrosConDescuento++;
        totalDescuentos +=
          item.descuento ??
          (item.montoLista && item.montoLista > item.monto ? item.montoLista - item.monto : (item.ultimoPago?.descuento ?? 0));
      }
      if (item.estado === "PAGADO") {
        ingresosMes += monto;
        alumnosPagadosSet.add(item.alumnoId);
      } else if (esCobroVencido(item, hoyIso)) {
        cobranzaVencida += item.monto;
        alumnosMorososSet.add(item.alumnoId);
        alumnosConImpagoSet.add(item.alumnoId);
      } else if (esCobroPorVencer(item, hoyIso)) {
        cobranzaPendiente += item.monto;
        alumnosConImpagoSet.add(item.alumnoId);
      }
    }
    let alumnosAlDia = 0;
    for (const id of alumnosPagadosSet) {
      if (!alumnosConImpagoSet.has(id)) alumnosAlDia++;
    }
    const alumnosMorosos = alumnosMorososSet.size;
    return {
      ingresosMes,
      cobranzaPendiente,
      cobranzaVencida,
      alumnosMorosos,
      alumnosAlDia,
      totalCobros: cobros.length,
      totalDescuentos,
      cobrosConDescuento,
    };
  }, [cobros, hoyIso]);
  const cantPagosMes = cobros.filter((c) => c.estado === "PAGADO").length;
  // GOZS-1496: el selector de período vive en Cobros. "Mes" conserva el KPI de siempre; semana y
  // últimos 3 meses suman los pagos confirmados del historial con el día civil AR de cada pago.
  const [periodo, setPeriodo] = React.useState<PeriodoCobros>(initialPeriodo);
  // OPT-12: con el agregado del servidor, semana suma sus días y trimestre sus meses, más los pagos de la sesión.
  const cobradoPeriodo = React.useMemo(() => {
    if (periodo === "mes") return null;
    const rango = rangoPeriodoCobros(periodo);
    return ingresosMensuales
      ? cobradoEnRangoDesdeIngresos(ingresosMensuales.datos, rango, periodo === "semana" ? "dia" : "mes", pagosHistorial ?? [])
      : totalCobradoEnRango(pagosHistorial ?? [], rango);
  }, [periodo, pagosHistorial, ingresosMensuales]);
  const cantCuotasPorVencer = cobros.filter((c) => esCobroPorVencer(c, hoyIso)).length;
  const usarPropKpis = propKpis != null && propKpis.cobrado !== null;
  const cobradoMesValor =
    (usarPropKpis ? (propKpis.cobrado ?? 0) : kpis.ingresosMes) +
    (usarPropKpis ? optimisticCobradoDelta : 0);
  const cobradoValor = cobradoPeriodo ? cobradoPeriodo.total : cobradoMesValor;
  // Sin el agregado de ingresos, la suma de semana/trimestre sería parcial (GOZS-1446, OPT-12).
  const cobradoPeriodoCargando = cobradoPeriodo !== null && pagosIncompletos;
  const cantPagosPeriodo = cobradoPeriodo ? cobradoPeriodo.cantidad : cantPagosMes;
  const textoPeriodo =
    periodo === "semana" ? "esta semana" : periodo === "trimestre" ? "en los últimos 3 meses" : "este mes";
  const porCobrarValor = Math.max(
    0,
    (usarPropKpis ? (propKpis.porCobrar ?? 0) : kpis.cobranzaPendiente) -
      (usarPropKpis ? optimisticPorCobrarDelta : 0)
  );
  const vencidoValor = Math.max(
    0,
    (usarPropKpis ? (propKpis.vencido ?? 0) : kpis.cobranzaVencida) -
      (usarPropKpis ? optimisticVencidoDelta : 0)
  );
  // Tasa de cobro en montos: cobrado / (cobrado + por cobrar + vencido). La leyenda dice esos
  // mismos montos (GOZS-1423), no una cuenta de contratos que podía contradecir el porcentaje.
  // GOZS-1496: siempre sobre el mes; por cobrar y vencido son el estado de hoy, no del período.
  const facturadoValor = cobradoMesValor + porCobrarValor + vencidoValor;
  const tasaCobroPctValor = facturadoValor > 0 ? Math.round((cobradoMesValor / facturadoValor) * 100) : 0;
  // Filas de la tabla: cada cuota impaga y, por contrato al día, su última cuota pagada (GOZS-1423).
  const filasCobros = React.useMemo(() => filasCobrosPorContrato(cobros), [cobros]);
  const alumnosAlDiaValor =
    (usarPropKpis ? (propKpis.alumnos_al_dia ?? propKpis.alumnosAlDia ?? 0) : kpis.alumnosAlDia) +
    (usarPropKpis ? optimisticAlumnosAlDiaDelta : 0);
  // Mismos alumnos que las filas «Vencido» de la tabla (GOZS-1423).
  const alumnosMorososValor = kpis.alumnosMorosos;

  const cobrosConDescuento = React.useMemo(() => {
    return cobros.filter(
      (c) =>
        (c.montoLista && c.monto < c.montoLista) ||
        (c.ultimoPago?.montoLista && c.ultimoPago.monto < c.ultimoPago.montoLista) ||
        Boolean(c.descuento && c.descuento > 0) ||
        Boolean(c.ultimoPago?.descuento && c.ultimoPago.descuento > 0),
    );
  }, [cobros]);

  // Filas visibles antes del filtro de estado: las pills cuentan exactamente estas filas (GOZS-1423).
  const filasBuscadas = React.useMemo(() => {
    return filasCobros.filter((c) => {
      if (busqueda.trim()) {
        const query = busqueda.toLowerCase().trim();
        const coincideNombre = c.alumnoNombre.toLowerCase().includes(query);
        const coincideEmail = c.alumnoEmail.toLowerCase().includes(query);
        const coincideServicio = c.servicioNombre.toLowerCase().includes(query);
        const coincideContrato =
          c.contratacionId.toLowerCase().includes(query) || c.id.toLowerCase().includes(query);
        if (!coincideNombre && !coincideEmail && !coincideServicio && !coincideContrato) return false;
      }

      return true;
    });
  }, [filasCobros, busqueda]);

  const cobrosFiltrados = React.useMemo(() => {
    return filasBuscadas.filter((c) => {
      // Filtro de estado (VENCIDOS y PENDIENTES/"Por vencer" estrictamente disjuntos)
      if (filtroEstado === "PENDIENTES" && !esCobroPorVencer(c, hoyIso)) return false;
      if (filtroEstado === "VENCIDOS" && !esCobroVencido(c, hoyIso)) return false;
      if (filtroEstado === "PAGADOS" && c.estado !== "PAGADO") return false;
      if (filtroEstado === "DESCUENTOS" && !tieneDescuentoCobro(c)) return false;
      return true;
    });
  }, [filasBuscadas, filtroEstado, hoyIso]);

  const cobrosOrdenados = React.useMemo(() => {
    return [...cobrosFiltrados].sort((a, b) => {
      const aVencido = esCobroVencido(a, hoyIso);
      const bVencido = esCobroVencido(b, hoyIso);

      // Contratos vencidos al tope (primer orden)
      if (aVencido && !bVencido) return -1;
      if (!aVencido && bVencido) return 1;

      // Si ambos son vencidos, ordenar por vencimiento ascendente
      if (aVencido && bVencido) {
        return a.fechaVencimiento.localeCompare(b.fechaVencimiento);
      }

      // Pendientes antes de pagados
      if (a.estado === "PENDIENTE" && b.estado === "PAGADO") return -1;
      if (a.estado === "PAGADO" && b.estado === "PENDIENTE") return 1;

      return a.fechaVencimiento.localeCompare(b.fechaVencimiento);
    });
  }, [cobrosFiltrados, hoyIso]);
  // GOZS-1581 (ADR-007 T10g): la tabla sigue a las cuotas con prioridad baja. Al llegar los datos, el store
  // (Zustand) obliga a un render síncrono de Cobros; así la tabla entra en un render aparte que React parte en
  // tramos, en vez de sumarse a esa tarea.
  const cobrosTabla = React.useDeferredValue(cobrosOrdenados);

  const abrirModalPago = (item: CobroItem, triggerEl?: HTMLElement | null) => {
    if (triggerEl) {
      ultimoTriggerRef.current = triggerEl;
    }
    setCobroSeleccionado(item);
    setPagoMonto(item.monto);
    setPagoMedio("TRANSFERENCIA");
    setPagoFecha(claveDia(new Date()));
    setPagoNotas(item.notaDescuento || "");
    setFormEnviado(false);
    setSheetPagoAbierto(true);
  };

  const retornarFocoAFila = React.useCallback((contratacionId: string) => {
    if (typeof window === "undefined") return;
    setTimeout(() => {
      if (
        ultimoTriggerRef.current &&
        document.body.contains(ultimoTriggerRef.current) &&
        !ultimoTriggerRef.current.hasAttribute("disabled")
      ) {
        ultimoTriggerRef.current.focus();
        return;
      }
      const contenedorFila = document.querySelector<HTMLElement>(
        `[data-contratacion-id="${contratacionId}"]`
      );
      if (contenedorFila) {
        const botonFila = contenedorFila.querySelector<HTMLElement>("button:not([disabled])");
        if (botonFila) {
          botonFila.focus();
          return;
        }
        contenedorFila.focus();
        return;
      }
      const fila = document.getElementById(`cobro-row-${contratacionId}`);
      fila?.focus();
    }, 50);
  }, []);

  const handleSheetPagoOpenChange = (open: boolean) => {
    setSheetPagoAbierto(open);
    if (!open && cobroSeleccionado) {
      retornarFocoAFila(cobroSeleccionado.contratacionId);
    }
  };

  const handleConfirmarPago = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormEnviado(true);
    if (!cobroSeleccionado) return;

    const montoNum = Number(pagoMonto);
    if (montoNum <= 0 || isNaN(montoNum) || !pagoMedio || !pagoFecha) {
      return;
    }

    try {
      const contratacionId = cobroSeleccionado.contratacionId;
      const estadoAnterior = cobroSeleccionado.estado;

      const comprobante = await registrarPago({
        contratacionId,
        cobroId: cobroSeleccionado.id,
        monto: montoNum,
        montoLista: cobroSeleccionado.montoLista ?? cobroSeleccionado.monto,
        medioPago: pagoMedio,
        notas: pagoNotas.trim() || undefined,
        fechaPago: pagoFecha,
      });

      // Mutación optimista reactiva de KPIs
      if (estadoAnterior === "VENCIDO") {
        setOptimisticVencidoDelta((prev) => prev + montoNum);
        setOptimisticAlumnosAlDiaDelta((prev) => prev + 1);
      } else if (estadoAnterior === "PENDIENTE") {
        setOptimisticPorCobrarDelta((prev) => prev + montoNum);
      }
      setOptimisticCobradoDelta((prev) => prev + montoNum);

      setSheetPagoAbierto(false);
      setComprobanteActivo(comprobante);
      retornarFocoAFila(contratacionId);
      setReciboAbierto(true);
    } catch {
      // Error manejado en store
    }
  };

  // Drawer lateral de Historial de Cobros y Pagos (GOZS-350)
  const [historialAlumnoId, setHistorialAlumnoId] = React.useState<string | null>(null);
  const [historialDrawerOpen, setHistorialDrawerOpen] = React.useState(false);

  const verHistorial = (alumnoId: string) => {
    setHistorialAlumnoId(alumnoId);
    setHistorialDrawerOpen(true);
  };

  const cerrarHistorial = () => {
    setHistorialDrawerOpen(false);
    setHistorialAlumnoId(null);
  };

  const abrirComprobante = (contratacionId: string) => {
    const rec = obtenerComprobante(contratacionId);
    if (rec) {
      focoRecibo.guardar();
      setComprobanteActivo(rec);
      setReciboAbierto(true);
    }
  };

  // GOZS-1412: sin permiso financiero ningún monto de esta pantalla se pinta (***).
  const formatearDinero = (monto: number) =>
    ocultarMontos ? MONTO_OCULTO : `$${FORMATO_MONTO.format(monto)}`;

  const formatearFecha = (fechaStr: string) => {
    if (!fechaStr) return "—";
    const [anio, mes, dia] = fechaStr.split("-");
    return `${dia}/${mes}/${anio}`;
  };

  const diasRelativos = (fechaStr: string) => diasRelativosAr(fechaStr, hoyIso);

  const fechaCortaPago = (iso: string) => formatearFechaCortaPagoAr(iso);

  // Columnas del objetivo Cobros.html: Alumno · Plan · Vence · Monto · Estado · Último pago · acciones
  const columns: ColumnDef<CobroItem>[] = React.useMemo(
    () => [
      {
        id: "alumno",
        accessorKey: "alumnoNombre",
        header: "Alumno",
        sortable: true,
        mobile: "title",
        cell: ({ row }) => (
          <div className="min-w-0">
            <span className="block truncate s-t-strong text-foreground">{row.alumnoNombre}</span>
            <span className="block truncate s-t-sec text-muted-foreground">{row.alumnoEmail}</span>
          </div>
        ),
      },
      {
        id: "servicio",
        accessorKey: "servicioNombre",
        header: "Plan",
        sortable: true,
        mobile: "meta",
        cell: ({ row }) => {
          // P08: el descuento va junto al plan ("Pase libre −20%") y el monto final en una línea
          const pctDescuento =
            row.montoLista && row.montoLista > row.monto
              ? Math.round(((row.montoLista - row.monto) / row.montoLista) * 100)
              : 0;
          const nota = row.ultimoPago?.notas || row.notaDescuento;
          return (
            <span className="s-t-body text-foreground" title={nota ? `Nota: ${nota}` : undefined}>
              {row.servicioNombre}
              {pctDescuento > 0 && <span className="text-muted-foreground tabular-nums"> −{pctDescuento}%</span>}
              {nota && (
                <span className="sr-only" data-testid="cobro-nota-texto">
                  Nota: {nota}
                </span>
              )}
            </span>
          );
        },
      },
      {
        id: "vencimiento",
        accessorKey: "fechaVencimiento",
        header: "Vence",
        sortable: true,
        mobile: "meta",
        cell: ({ row }) => (
          <div title={`Día ${row.diaVencimiento} anclado`}>
            <span className="block s-t-num text-foreground">{formatearFecha(vencimientoVisible(row))}</span>
            <span className="block s-t-sec text-muted-foreground">{diasRelativos(vencimientoVisible(row))}</span>
          </div>
        ),
      },
      {
        id: "monto",
        accessorKey: "monto",
        header: "Monto",
        sortable: true,
        mobile: "meta",
        className: "text-right",
        headerClassName: "text-right",
        cell: ({ row }) => (
          <span className="s-t-num text-foreground" data-testid="cobro-monto">
            {formatearDinero(row.monto)}
          </span>
        ),
      },
      {
        id: "estado",
        accessorKey: "estado",
        header: "Estado",
        sortable: true,
        mobile: "meta",
        cell: ({ row }) => {
          const esPagado = row.estado === "PAGADO";
          const esVencido = esCobroVencido(row, hoyIso);
          return (
            <StatusBadge
              variant={esPagado ? "success" : esVencido ? "destructive" : "warning"}
              size="sm"
              icon={
                esPagado ? (
                  <Check className="s-ic s-ic-16" />
                ) : esVencido ? (
                  <AlertTriangle className="s-ic s-ic-16" />
                ) : (
                  <Timer className="s-ic s-ic-16" />
                )
              }
              data-testid="estado-cobro-badge"
            >
              {esPagado ? "Pagado" : esVencido ? "Vencido" : "Pendiente"}
            </StatusBadge>
          );
        },
      },
      {
        id: "ultimoPago",
        header: "Último pago",
        mobile: "meta",
        cell: ({ row }) =>
          row.ultimoPago ? (
            <span className="s-t-body text-foreground">
              {row.ultimoPago.medioPago === "TRANSFERENCIA" ? "Transferencia" : "Efectivo"} ·{" "}
              {fechaCortaPago(row.ultimoPago.fechaPago)}
            </span>
          ) : (
            <span className="s-t-body text-subtle-foreground">Sin pagos</span>
          ),
      },
      {
        id: "acciones",
        header: <span className="sr-only">Acciones</span>,
        mobile: "action",
        className: "text-right",
        headerClassName: "text-right",
        cell: ({ row }) => {
          const esPagado = row.estado === "PAGADO";
          // GOZS-1696: con la cuota vencida la acción directa es «Renovar» (mismo modal, alumno cargado).
          const esVencido = !esPagado && esCobroVencido(row, hoyIso);
          const etiquetaPago = esVencido ? "Renovar" : "Registrar pago";
          return (
            <div
              className="flex items-center justify-end gap-2"
              data-contratacion-id={row.contratacionId}
              id={`cobro-row-${row.contratacionId}`}
              tabIndex={-1}
            >
              <StudioRowActions
                nombres
                aria-label={`Acciones para ${row.alumnoNombre}`}
                etiquetaMenu={`Más acciones para ${row.alumnoNombre}`}
                acciones={[
                  esPagado
                    ? {
                        id: "recibo",
                        etiqueta: "Ver recibo",
                        icono: <Receipt aria-hidden="true" />,
                        onSelect: () => abrirComprobante(row.contratacionId),
                        "data-testid": "ver-recibo-btn",
                      }
                    : {
                        id: "pago",
                        etiqueta: etiquetaPago,
                        icono: <CreditCard aria-hidden="true" />,
                        deshabilitada: accionEnCurso === row.contratacionId,
                        onSelect: () => abrirModalPago(row),
                        "data-testid": "registrar-pago-btn",
                      },
                ]}
                menu={[
                  {
                    id: "historial",
                    etiqueta: "Historial de cobros",
                    onSelect: () => verHistorial(row.alumnoId),
                    "data-testid": "ver-historial-btn",
                  },
                  {
                    id: "plan",
                    etiqueta: "Cambiar o asignar plan",
                    onSelect: () => abrirAsignarPlan(row),
                    "data-testid": "btn-cambiar-plan-cobros",
                  },
                ]}
              >
              {esPagado ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => abrirComprobante(row.contratacionId)}
                  data-testid="ver-recibo-btn"
                  aria-label="Ver comprobante"
                >
                  Ver recibo
                </Button>
              ) : (
                <Button
                  variant={esVencido ? "default" : "outline"}
                  size="sm"
                  disabled={accionEnCurso === row.contratacionId}
                  onClick={(e) => abrirModalPago(row, e.currentTarget)}
                  data-testid="registrar-pago-btn"
                  data-accion={esVencido ? "renovar" : "registrar"}
                  aria-label={esVencido ? `Renovar cuota de ${row.alumnoNombre}` : undefined}
                >
                  {etiquetaPago}
                </Button>
              )}

              <DropdownMenu open={initialRowMenuOpen}>
                <DropdownMenuTrigger
                  className="s-icon-btn"
                  aria-label={`Más acciones para ${row.alumnoNombre}`}
                  data-testid="cobro-acciones-menu-btn"
                >
                  <MoreHorizontal className="s-ic s-ic-20" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {esPagado ? (
                    <DropdownMenuItem
                      onClick={() => abrirComprobante(row.contratacionId)}
                      data-testid="menu-item-ver-comprobante"
                      aria-label="Ver comprobante"
                    >
                      Ver comprobante
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem
                      onClick={(e) => abrirModalPago(row, e.currentTarget)}
                      disabled={accionEnCurso === row.contratacionId}
                      data-testid="menu-item-registrar-pago"
                    >
                      Registrar pago
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    onClick={() => verHistorial(row.alumnoId)}
                    data-testid="ver-historial-btn"
                  >
                    Historial de cobros
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => abrirAsignarPlan(row)}
                    data-testid="btn-cambiar-plan-cobros"
                  >
                    Cambiar o asignar plan
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              </StudioRowActions>
            </div>
          );
        },
      },
    ],
    [accionEnCurso, hoyIso],
  );

  const reciboTieneDescuento =
    comprobanteActivo?.montoLista != null && comprobanteActivo.montoLista > comprobanteActivo.monto;

  return (
    <section className="space-y-6" aria-labelledby="cobros-titulo" data-testid="cobros-panel" suppressHydrationWarning>
      {/* Cabecera (K18): título, período y dos acciones */}
      <PageHeader
        title={<span id="cobros-titulo">Cobros</span>}
        description={
          <span suppressHydrationWarning>
            {formatearMesAnioAr()}{" "}
            · recibos internos, no fiscales.
          </span>
        }
        actions={
          <>
            {!isOnline && (
              <StatusBadge variant="warning" icon={<CloudOff className="s-ic s-ic-16" />}>
                Sin conexión · cobros guardados
              </StatusBadge>
            )}
            {/* GOZS-1639: crear planes y cambiar precios pide el mismo permiso que ver montos. */}
            {!ocultarMontos && (
              <StudioButton
                type="button"
                variant="outline"
                onClick={abrirModalGestionPlanes}
                data-testid="btn-gestionar-planes"
              >
                Planes y precios
              </StudioButton>
            )}
            <StudioButton
              type="button"
              onClick={() => {
                // Registrar pago: se elige el alumno desde la tabla (vencidos primero)
                setFiltroEstado("VENCIDOS");
                cobrosSearchRef.current?.focus();
              }}
              data-testid="btn-registrar-pago-cabecera"
            >
              Registrar pago
            </StudioButton>
          </>
        }
      />

      {/* Avisos y Errores */}
      {errorVisible && (
        <Alert
          variant="destructive"
          icon={<AlertCircle className="s-ic s-ic-16" />}
          data-testid="cobros-error-alert"
        >
          <div className="flex items-start justify-between gap-3">
            <span className="s-aviso__desc">{errorVisible}</span>
            <div className="s-aviso__acciones">
              <StudioButton
                type="button"
                variant="outline"
                size="sm"
                onClick={reintentarCarga}
                loading={cargando}
                disabled={cargando}
                data-testid="cobros-error-reintentar"
              >
                Reintentar
              </StudioButton>
              <IconButton size="sm" onClick={cerrarError} aria-label="Cerrar aviso">
                <X className="s-ic s-ic-16" />
              </IconButton>
            </div>
          </div>
        </Alert>
      )}

      {aviso && (
        <Alert
          variant="success"
          role="status"
          icon={<CheckCircle className="s-ic s-ic-16" />}
          data-testid="cobros-aviso-alert"
        >
          <div className="flex items-start justify-between gap-3">
            <span className="s-aviso__desc">{aviso}</span>
            <div className="s-aviso__acciones">
              <IconButton size="sm" onClick={limpiarMensajes} aria-label="Cerrar aviso">
                <X className="s-ic s-ic-16" />
              </IconButton>
            </div>
          </div>
        </Alert>
      )}

      {/* GOZS-1496: el selector semana/mes/trimestre se mudó del Inicio a Cobros. */}
      <div className="flex items-center" data-testid="periodo-selector-container">
        <StudioTabs<PeriodoCobros>
          data-testid="selector-periodo"
          value={periodo}
          onChange={setPeriodo}
          options={[
            { value: "semana", label: "Semana" },
            { value: "mes", label: "Mes" },
            { value: "trimestre", label: "Trimestre" },
          ]}
          aria-label="Selector de período"
          size="sm"
        />
      </div>

      {/* KPIs con la misma tarjeta que Inicio (K5): rótulo, cifra y detalle */}
      <div className={kpisYaPintados ? "s-grilla-kpi [&>*]:!animate-none" : "s-grilla-kpi"} data-testid="cobros-kpis" suppressHydrationWarning>
        <StudioKpi
          destacado
          label="Cobrado"
          valueTestId="kpi-ingresos-mes"
          value={
            <span suppressHydrationWarning aria-busy={cobradoPeriodoCargando || undefined}>
              {ocultarMontos ? <MontoOculto testId="cobros-cobrado-oculto" /> : cobradoPeriodoCargando ? "…" : formatearDinero(cobradoValor)}
            </span>
          }
          subtitle={
            // Sin «·» entre el texto y el enlace: al partirse, el separador quedaba colgando (GOZS-1282).
            <span className="flex flex-wrap items-center gap-x-2">
              <span>
                {cobradoPeriodoCargando
                  ? "Cargando pagos…"
                  : `${cantPagosPeriodo} ${cantPagosPeriodo === 1 ? "pago" : "pagos"} ${textoPeriodo}`}
              </span>
              <StudioButton
                type="button"
                variant="link"
                size="sm"
                onClick={() => {
                  focoKpiAnual.guardar();
                  setKpiAnualAbierto(true);
                }}
                data-testid="btn-abrir-kpi-anual"
                aria-label="Ver KPI anual"
              >
                <span data-testid="abrir-kpi-anual">ver año</span>
                <span data-testid="kpi-anual-trigger" className="sr-only"> anual</span>
              </StudioButton>
            </span>
          }
        />

        <StudioKpi
          label="Por cobrar"
          valueTestId="kpi-cobranza-pendiente"
          value={<span suppressHydrationWarning>{ocultarMontos ? <MontoOculto testId="cobros-por-cobrar-oculto" /> : formatearDinero(porCobrarValor)}</span>}
          subtitle={
            <>
              {cantCuotasPorVencer} {cantCuotasPorVencer === 1 ? "cuota próxima" : "cuotas próximas"} a vencer
            </>
          }
        />

        <StudioKpi
          label="Vencido"
          tone="danger"
          valueTestId="kpi-vencido"
          value={<span suppressHydrationWarning>{ocultarMontos ? <MontoOculto testId="cobros-vencido-oculto" /> : formatearDinero(vencidoValor)}</span>}
          subtitle={
            <span data-testid="kpi-alumnos-morosos" suppressHydrationWarning>
              {alumnosMorososValor} {alumnosMorososValor === 1 ? "alumno" : "alumnos"} con cuota vencida
            </span>
          }
        />

        <StudioKpi
          label="Tasa de cobro"
          valueTestId="kpi-tasa-cobranza"
          value={<span suppressHydrationWarning>{ocultarMontos ? <MontoOculto testId="cobros-tasa-oculta" /> : `${tasaCobroPctValor}%`}</span>}
          subtitle={
            <span suppressHydrationWarning>
              {formatearDinero(cobradoMesValor)} de {formatearDinero(facturadoValor)} facturado ·{" "}
              {alumnosAlDiaValor} {alumnosAlDiaValor === 1 ? "alumno" : "alumnos"} al día
            </span>
          }
        />
      </div>

      {/* VISTA PARA RECUPERAR DESCUENTOS / MONTOS MENORES A LA SUB (solo visible bajo filtro DESCUENTOS) */}
      {filtroEstado === "DESCUENTOS" && cobrosConDescuento.length > 0 && (
        <Card data-testid="vista-recuperar-descuentos">
          <div className="s-card__cab flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Tag className="s-ic s-ic-20 text-muted-foreground shrink-0" />
              <div className="min-w-0">
                <h2 className="s-t-bs text-foreground">
                  Descuentos y Montos Menores a la Suscripción
                </h2>
                <p className="s-t-sec text-muted-foreground">
                  Consulta de cuotas con monto menor a la suscripción con opción para recuperar el valor de lista.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="s-bloque flex items-center gap-2">
                <span className="s-t-sec text-muted-foreground">Total descuentos:</span>
                <span className="s-t-num text-foreground">
                  {formatearDinero(kpis.totalDescuentos)}
                </span>
              </div>
              <StudioButton
                variant="ghost"
                size="sm"
                onClick={toggleColapsarDescuentos}
                aria-expanded={!descuentosColapsados}
                data-testid="btn-colapso-descuentos"
              >
                {descuentosColapsados ? <ChevronDown className="s-ic s-ic-16" /> : <ChevronUp className="s-ic s-ic-16" />}
                {descuentosColapsados ? "Expandir" : "Minimizar"}
              </StudioButton>
            </div>
          </div>

          {!descuentosColapsados && (
            <div className="s-card__cuerpo grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {cobrosConDescuento.map((itemDesc) => {
                const lista = itemDesc.montoLista ?? itemDesc.monto;
                const cobrado = itemDesc.monto;
                const diferencia = lista > cobrado ? lista - cobrado : (itemDesc.descuento ?? 0);
                const nota = itemDesc.ultimoPago?.notas ?? itemDesc.notaDescuento ?? "Descuento acordado";

                return (
                  <Card
                    key={itemDesc.id}
                    className="s-card__cuerpo space-y-3"
                    data-testid="item-descuento-recuperable"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="s-t-strong text-foreground">{itemDesc.alumnoNombre}</p>
                        <p className="s-t-sec text-muted-foreground">{itemDesc.servicioNombre}</p>
                      </div>
                      <Chip
                        variant="outline"
                        icon={<Tag className="s-ic s-ic-16" />}
                        title={nota}
                        aria-label={`Descuento: ${nota}`}
                      />
                    </div>

                    <div className="s-bloque space-y-1">
                      <div className="flex justify-between gap-2">
                        <span className="s-t-sec text-muted-foreground">Monto de lista:</span>
                        <span className="s-t-num s-tachado text-subtle-foreground">{formatearDinero(lista)}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="s-t-strong text-foreground">Monto cobrado:</span>
                        <span className="s-t-num text-foreground">
                          {formatearDinero(cobrado)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="s-t-sec text-muted-foreground">Descuento:</span>
                        <span className="s-t-num text-foreground">-{formatearDinero(diferencia)}</span>
                      </div>
                    </div>

                    <p className="s-t-sec text-muted-foreground">
                      <span className="text-foreground">Nota: </span>
                      <span>{nota}</span>
                    </p>

                    <Button
                      variant="outline"
                      size="sm"
                      block
                      onClick={() => recuperarMontoOriginal(itemDesc.contratacionId)}
                      data-testid="recuperar-monto-btn"
                    >
                      Recuperar monto lista ({formatearDinero(lista)})
                    </Button>
                  </Card>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {/* Tabla de Cobros con DataTable paginada */}
      {cargando && cobros.length === 0 ? (
        <Card aria-busy="true" className="s-card__cuerpo space-y-3">
          <span className="sr-only">Cargando cobros…</span>
          <Skeleton shape="title" />
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} shape="text" />
          ))}
        </Card>
      ) : (
        <Card>
          {/* Barra dentro de la tabla (K19): búsqueda + fichas de estado */}
          <div className="s-barra border-b border-border">
            <div className="s-barra__busqueda">
              <StudioInput
                busqueda
                inputRef={cobrosSearchRef}
                value={busqueda}
                onValueChange={setBusqueda}
                placeholder="Buscar alumno o servicio"
                aria-label="Buscar alumno o servicio"
                className="w-full"
                data-testid="cobros-search-input"
              >
              <SearchInput
                ref={cobrosSearchRef}
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar alumno o servicio"
                aria-label="Buscar alumno o servicio"
                data-testid="cobros-search-input"
              />
              </StudioInput>
            </div>

            <div className="s-barra__filtros flex-wrap" role="group" aria-label="Filtro de estados">
              {(
                [
                  { key: "TODOS", label: "Todos", count: filasBuscadas.length, testId: "filtro-todos-btn" },
                  {
                    key: "VENCIDOS",
                    label: "Vencidos",
                    count: filasBuscadas.filter((c) => esCobroVencido(c, hoyIso)).length,
                    testId: "filtro-vencidos-btn",
                  },
                  {
                    key: "PENDIENTES",
                    label: "Por vencer",
                    count: filasBuscadas.filter((c) => esCobroPorVencer(c, hoyIso)).length,
                    testId: "filtro-pendientes-btn",
                  },
                  {
                    key: "PAGADOS",
                    label: "Pagados",
                    count: filasBuscadas.filter((c) => c.estado === "PAGADO").length,
                    testId: "filtro-pagados-btn",
                  },
                  {
                    key: "DESCUENTOS",
                    label: "Con descuento",
                    count: filasBuscadas.filter(tieneDescuentoCobro).length,
                    testId: "filtro-descuentos-btn",
                  },
                ] as const
              ).map((tab) => {
                const activo = filtroEstado === tab.key;
                return (
                  <ChipButton
                    key={tab.key}
                    onClick={() =>
                      setFiltroEstado(tab.key === "DESCUENTOS" && activo ? "TODOS" : tab.key)
                    }
                    pressed={activo}
                    count={tab.count}
                    data-testid={tab.testId}
                    suppressHydrationWarning
                  >
                    {tab.label}
                  </ChipButton>
                );
              })}
            </div>
          </div>
          <DataTable
            columns={columns}
            data={cobrosTabla}
            pageSize={15}
            showPagination={true}
            embedded
            tableTestId="cobros-table"
            rowTestId="cobro-row"
            emptyTitle="No se encontraron cobros"
            emptyDescription={
              busqueda
                ? `No hay coincidencias para "${busqueda}".`
                : "No hay cuotas registradas bajo este filtro."
            }
          />
          {/* OPT-12: las impagas llegan completas hasta el tope de PostgREST; si lo tocan, se avisa. */}
          {cuotasImpagasAlTope ? (
            <p role="status" className="s-t-sec text-muted-foreground px-4 pb-3" data-testid="cobros-aviso-tope-impagas">
              Hay más de 1.000 cuotas sin pagar: se muestran las 1.000 de vencimiento más reciente.
            </p>
          ) : null}
          {/* OPT-12: las cuotas pagadas llegan de a páginas; las anteriores se piden a demanda. */}
          {cursorCuotasPagadas ? (
            <div className="flex justify-center px-4 pb-4">
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => void cargarMasCuotasPagadas()}
                disabled={cargandoMasCuotas}
                aria-busy={cargandoMasCuotas || undefined}
                data-testid="cobros-ver-mas-pagadas"
              >
                {cargandoMasCuotas ? "Cargando cuotas pagadas…" : "Ver cuotas pagadas anteriores"}
              </Button>
            </div>
          ) : null}
        </Card>
      )}

      {/* PANEL LATERAL: REGISTRAR PAGO (GOZS-398) */}
      <Sheet open={sheetPagoAbierto} onOpenChange={handleSheetPagoOpenChange}>
        <SheetContent
          side="right"
          data-testid="registrar-pago-dialog"
          aria-labelledby="registrar-pago-titulo"
        >
          {cobroSeleccionado && (
            <form onSubmit={handleConfirmarPago} className="space-y-4" data-testid="sheet-registrar-pago-form" noValidate>
              <SheetHeader>
                <SheetTitle id="registrar-pago-titulo">
                  Registrar Pago de Cuota
                </SheetTitle>
                <SheetDescription className="s-t-sec">
                  Formulario lateral para registrar cobro y actualizar estado y métricas.
                </SheetDescription>
              </SheetHeader>

              <div className="s-bloque space-y-1" data-testid="pago-alumno-resumen">
                <p className="s-t-body text-foreground">
                  <span className="s-t-sec text-muted-foreground">Alumno:</span>{" "}
                  <span className="s-t-strong">{cobroSeleccionado.alumnoNombre}</span>
                </p>
                <p className="s-t-body text-foreground">
                  <span className="s-t-sec text-muted-foreground">Servicio:</span>{" "}
                  <span className="s-t-strong">{cobroSeleccionado.servicioNombre}</span>
                </p>
                <p className="s-t-sec text-muted-foreground">
                  Ciclo anclado al día {cobroSeleccionado.diaVencimiento} de cada mes.
                </p>
              </div>

              <Field label="Monto a abonar ($ ARS)" htmlFor="input-pago-monto" required>
                {() => (
                  <>
                    <Input
                      id="input-pago-monto"
                      type="number"
                      variant="numeric"
                      required
                      min="1"
                      step="100"
                      value={pagoMonto}
                      onChange={(e) => setPagoMonto(e.target.value === "" ? "" : Number(e.target.value))}
                      invalid={pagoMonto === "" || Number(pagoMonto) <= 0}
                      aria-invalid={pagoMonto === "" || Number(pagoMonto) <= 0}
                      aria-describedby={
                        pagoMonto === "" || Number(pagoMonto) <= 0 ? "error-pago-monto" : undefined
                      }
                      data-testid="input-pago-monto"
                      autoFocus
                    />
                    {(pagoMonto === "" || Number(pagoMonto) <= 0) && (
                      <p
                        id="error-pago-monto"
                        role="alert"
                        aria-live="polite"
                        className="s-field__error"
                        data-testid="error-pago-monto"
                      >
                        <AlertCircle className="s-ic s-ic-16" />
                        <span>El monto debe ser mayor a 0</span>
                      </p>
                    )}
                  </>
                )}
              </Field>

              {Number(pagoMonto) > 0 &&
                Number(pagoMonto) < (cobroSeleccionado.montoLista ?? cobroSeleccionado.monto) && (
                  <Alert
                    variant="default"
                    role="status"
                    icon={<Tag className="s-ic s-ic-16" />}
                    data-testid="aviso-descuento-detectado"
                  >
                    <p className="s-aviso__titulo">
                      Descuento detectado: -{formatearDinero((cobroSeleccionado.montoLista ?? cobroSeleccionado.monto) - Number(pagoMonto))}
                    </p>
                    <p className="s-aviso__desc">
                      El monto a abonar es menor al precio de lista ({formatearDinero(cobroSeleccionado.montoLista ?? cobroSeleccionado.monto)}). Se registrará con indicador &apos;N&apos; y la nota en el listado.
                    </p>
                  </Alert>
                )}

              <div className="s-field">
                <span className="s-field__rotulo" id="pago-medio-rotulo">
                  Medio de Pago{" "}
                  <span className="s-field__req" aria-hidden="true" />
                </span>
                <OptionCardGroup columns={2} aria-labelledby="pago-medio-rotulo">
                  <OptionCard
                    name="pago-medio"
                    checked={pagoMedio === "TRANSFERENCIA"}
                    aria-checked={pagoMedio === "TRANSFERENCIA"}
                    onChange={() => setPagoMedio("TRANSFERENCIA")}
                    onClick={() => {
                      if (pagoMedio === "TRANSFERENCIA") setPagoMedio("");
                    }}
                    data-testid="medio-transferencia-btn"
                    title="Transferencia"
                    description="CBU / Alias / MP"
                  />
                  <OptionCard
                    name="pago-medio"
                    checked={pagoMedio === "EFECTIVO"}
                    aria-checked={pagoMedio === "EFECTIVO"}
                    onChange={() => setPagoMedio("EFECTIVO")}
                    onClick={() => {
                      if (pagoMedio === "EFECTIVO") setPagoMedio("");
                    }}
                    data-testid="medio-efectivo-btn"
                    title="Efectivo"
                    description="En gimnasio"
                  />
                </OptionCardGroup>
                {!pagoMedio && (
                  <p
                    id="error-pago-medio"
                    role="alert"
                    aria-live="polite"
                    className="s-field__error"
                    data-testid="error-pago-medio"
                  >
                    <AlertCircle className="s-ic s-ic-16" />
                    <span>Debe seleccionar un método de pago</span>
                  </p>
                )}
              </div>

              <Field label="Fecha de cobro" htmlFor="input-pago-fecha" required>
                {() => (
                  <>
                    <Input
                      id="input-pago-fecha"
                      type="date"
                      required
                      value={pagoFecha}
                      onChange={(e) => setPagoFecha(e.target.value)}
                      invalid={!pagoFecha}
                      aria-invalid={!pagoFecha}
                      aria-describedby={!pagoFecha ? "error-pago-fecha" : undefined}
                      data-testid="input-pago-fecha"
                    />
                    {!pagoFecha && (
                      <p
                        id="error-pago-fecha"
                        role="alert"
                        aria-live="polite"
                        className="s-field__error"
                        data-testid="error-pago-fecha"
                      >
                        <AlertCircle className="s-ic s-ic-16" />
                        <span>Debe seleccionar la fecha de cobro</span>
                      </p>
                    )}
                  </>
                )}
              </Field>

              <Field label="Notas / Referencia interna" optional>
                <Input
                  type="text"
                  value={pagoNotas}
                  onChange={(e) => setPagoNotas(e.target.value)}
                  placeholder="Ej.: Banco Galicia, comprobante #84912"
                  data-testid="input-pago-notas"
                />
              </Field>

              <p className="s-t-sec text-subtle-foreground flex items-start gap-2">
                <Info className="s-ic s-ic-16 shrink-0" />
                <span>
                  Al confirmar, el entrenador valida manualmente el pago. Se renovará la
                  cuota conservando el día {cobroSeleccionado.diaVencimiento} de corte.
                </span>
              </p>

              <SheetFooter className="border-border">
                <StudioButton
                  variant="ghost"
                  type="button"
                  onClick={() => handleSheetPagoOpenChange(false)}
                  data-testid="cancelar-pago-btn"
                >
                  Cancelar
                </StudioButton>
                <StudioButton
                  type="submit"
                  loading={accionEnCurso === cobroSeleccionado.contratacionId}
                  disabled={
                    pagoMonto === "" ||
                    Number(pagoMonto) <= 0 ||
                    !pagoMedio ||
                    !pagoFecha ||
                    accionEnCurso === cobroSeleccionado.contratacionId
                  }
                  data-testid="confirmar-pago-submit-btn"
                >
                  Confirmar Pago
                </StudioButton>
              </SheetFooter>
            </form>
          )}
        </SheetContent>
      </Sheet>

      {/* DIÁLOGO: COMPROBANTE / RECIBO INTERNO (NO FISCAL) */}
      <Dialog open={reciboAbierto} onOpenChange={cambiarRecibo}>
        <DialogContent
          forceMount
          layout="sections"
          size="md"
          fullOnMobile
          aria-labelledby="recibo-titulo"
          data-testid="comprobante-dialog"
        >
          {comprobanteActivo && (
            <>
              <DialogHeader>
                <span className="s-t-label text-subtle-foreground">GOZSter Studio</span>
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle id="recibo-titulo">Recibo Interno de Pago</DialogTitle>
                  <StatusBadge variant="success" size="sm" icon={<Check className="s-ic s-ic-16" />}>
                    Confirmado
                  </StatusBadge>
                </div>
              </DialogHeader>

              <DialogBody className="space-y-4">
                <div className="s-bloque">
                  <DescriptionList>
                    <DescriptionItem label="N° Recibo:" numeric>
                      {comprobanteActivo.reciboNumero}
                    </DescriptionItem>
                    <DescriptionItem label="Alumno:">{comprobanteActivo.alumnoNombre}</DescriptionItem>
                    <DescriptionItem label="Servicio / Membresía:">{comprobanteActivo.servicio}</DescriptionItem>
                    <DescriptionItem label="Medio de Pago:">{comprobanteActivo.medioPago}</DescriptionItem>
                    <DescriptionItem label="Fecha y Hora:" numeric>
                      {formatearFechaHoraPagoAr(comprobanteActivo.fechaPago)}
                    </DescriptionItem>
                    <DescriptionItem label="Confirmado por:">{comprobanteActivo.confirmadoPor}</DescriptionItem>
                    <DescriptionItem label="Próximo Vencimiento:" numeric>
                      {formatearFecha(comprobanteActivo.proximoVencimiento)}
                    </DescriptionItem>
                    {reciboTieneDescuento && (
                      <DescriptionItem label="Precio de lista:" numeric struck>
                        {formatearDinero(comprobanteActivo.montoLista ?? comprobanteActivo.monto)}
                      </DescriptionItem>
                    )}
                    {comprobanteActivo.descuento && comprobanteActivo.descuento > 0 && (
                      <DescriptionItem label="Descuento aplicado:" numeric>
                        -{formatearDinero(comprobanteActivo.descuento)}
                      </DescriptionItem>
                    )}
                    {comprobanteActivo.notas && (
                      <DescriptionItem label="Notas:">{comprobanteActivo.notas}</DescriptionItem>
                    )}
                  </DescriptionList>
                </div>

                <DescriptionTotal label="Total Abonado:">
                  {formatearDinero(comprobanteActivo.monto)}
                </DescriptionTotal>

                <p className="s-t-sec text-subtle-foreground text-center">
                  * Documento interno de control administrativo. No tiene validez fiscal.
                </p>
              </DialogBody>

              <DialogFooter>
                <StudioButton
                  variant="outline"
                  type="button"
                  onClick={() => {
                    if (typeof window !== "undefined") window.print();
                  }}
                >
                  Imprimir recibo
                </StudioButton>
                <StudioButton
                  type="button"
                  onClick={() => cambiarRecibo(false)}
                >
                  Cerrar
                </StudioButton>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* DIÁLOGO: GESTIÓN DE PLANES */}
      <Dialog open={planesAbierto} onOpenChange={cambiarPlanes}>
        <DialogContent
          forceMount
          layout="sections"
          size="xl"
          fullOnMobile
          aria-labelledby="gestion-planes-titulo"
          data-testid="gestion-planes-dialog"
        >
          <DialogHeader>
            <DialogTitle id="gestion-planes-titulo">Planes de Membresía &amp; Precios</DialogTitle>
            <DialogDescription className="s-t-sec">
              Configuración de aranceles por actividad (Funcional, Boxeo, Rutinas) y períodos (Mensual, Trimestral, Semestral, Anual).
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-4">
            <div className="flex justify-end">
              <StudioButton type="button" onClick={abrirModalCrearPlan} data-testid="btn-crear-plan">
                <Plus className="s-ic s-ic-16" />
                Crear Nuevo Plan
              </StudioButton>
            </div>

            {/* Aviso regla vigencia futura */}
            <Alert
              variant="warning"
              role="note"
              icon={<AlertTriangle className="s-ic s-ic-16" />}
              data-testid="aviso-vigencia-futura-banner"
            >
              <p className="s-aviso__titulo">Regla de vigencia futura</p>
              <p className="s-aviso__desc">{AVISO_VIGENCIA_FUTURA}</p>
            </Alert>

            {/* Tabla de planes (si aun así no entra, se desplaza: nunca se recorta) */}
            <Card className="overflow-x-auto">
              <Table compact stacked embedded data-testid="planes-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Plan</TableHead>
                    <TableHead>Actividad</TableHead>
                    <TableHead>Duración</TableHead>
                    <TableHead>Límite</TableHead>
                    <TableHead>Precio Vigente</TableHead>
                    <TableHead>Vigencia</TableHead>
                    <TableHead className="text-right">Acción</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {planesActivos.map((p) => (
                    <TableRow key={p.id} data-testid={`plan-row-${p.id}`}>
                      <TableCell className="s-tabla__principal">
                        <div className="s-t-strong text-foreground">{p.nombre}</div>
                        {p.notas && (
                          <div className="s-t-sec text-muted-foreground flex items-center gap-1">
                            <FileText className="s-ic s-ic-16 shrink-0" />
                            <span>{p.notas}</span>
                          </div>
                        )}
                      </TableCell>
                      <TableCell data-rot="Actividad">
                        <Badge variant="neutral">{formatearActividadPlan(p.actividad_tipo)}</Badge>
                      </TableCell>
                      <TableCell data-rot="Duración">
                        <Badge variant="outline">{formatearDuracionPlan(p.duracion_meses)}</Badge>
                      </TableCell>
                      <TableCell data-rot="Límite" className="s-t-body text-muted-foreground">
                        {p.limite_semanal ? `${p.limite_semanal}x/sem` : "Pase Libre"}
                      </TableCell>
                      <TableCell data-rot="Precio Vigente" className="s-t-num text-foreground">
                        {formatearDinero(p.precio)}
                      </TableCell>
                      <TableCell data-rot="Vigencia" className="s-t-body text-muted-foreground">
                        {p.vigente_desde ? `Desde ${formatearFecha(p.vigente_desde)}` : "Actual"}
                      </TableCell>
                      {/* Acciones con ícono (mismas variantes de botón): con nombres o vigencias largas la tabla
                          no entraba en el diálogo y «Eliminar» quedaba fuera de la tarjeta. */}
                      <TableCell className="s-tabla__accion w-px whitespace-nowrap text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="px-2"
                            onClick={() => abrirModalEditarPlan(p)}
                            aria-label={`Modificar ${p.nombre}`}
                            title="Modificar"
                            data-testid={`btn-editar-plan-${p.id}`}
                          >
                            <Pencil className="s-ic s-ic-16" aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive-soft"
                            className="px-2"
                            onClick={() => abrirModalEliminarPlan(p)}
                            aria-label={`Eliminar ${p.nombre}`}
                            title="Eliminar"
                            data-testid={`btn-eliminar-plan-${p.id}`}
                          >
                            <Trash2 className="s-ic s-ic-16" aria-hidden="true" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </DialogBody>

          <DialogFooter>
            <StudioButton type="button" variant="outline" onClick={() => cambiarPlanes(false)}>
              Cerrar
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIÁLOGO: CREAR O MODIFICAR PLAN */}
      <Dialog open={planFormAbierto} onOpenChange={(abierto) => !guardandoPlan && cambiarPlanForm(abierto)}>
        <DialogContent
          forceMount
          layout="sections"
          size="md"
          fullOnMobile
          aria-labelledby="plan-form-titulo"
          data-testid="plan-form-dialog"
        >
          <DialogHeader>
            <DialogTitle id="plan-form-titulo">
              {planEnEdicion ? `Modificar Plan: ${planEnEdicion.nombre}` : "Crear Nuevo Plan de Membresía"}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleGuardarPlan} className="contents">
            <DialogBody className="space-y-4">
              {/* Cartel de aviso de vigencia futura */}
              <Alert
                variant="warning"
                role="note"
                icon={<AlertTriangle className="s-ic s-ic-16" />}
                data-testid="aviso-vigencia-futura"
              >
                <p className="s-aviso__titulo">Regla de vigencia futura</p>
                <p className="s-aviso__desc">
                  El nuevo precio solo se aplicará a cuotas generadas a partir de la fecha de vigencia. <strong>No altera pagos ya cobrados ni cuotas vencidas.</strong>
                </p>
              </Alert>

              {/* Nombre */}
              <Field label="Nombre del Plan">
                <Input
                  type="text"
                  required
                  value={planNombre}
                  onChange={(e) => setPlanNombre(e.target.value)}
                  placeholder="Ej: Funcional Trimestral, Boxeo 3x, Rutinas Anual"
                  data-testid="input-plan-nombre"
                />
              </Field>

              {/* Actividad / Disciplina */}
              <Field label="Actividad / Disciplina">
                <Select
                  value={planActividad}
                  onChange={(e) => {
                    const act = e.target.value as ActividadPlanOpcion;
                    setPlanActividad(act);
                    if (act === "RUTINAS") {
                      setPlanLimiteSemanal(null);
                    }
                  }}
                  data-testid="select-plan-actividad"
                  options={[
                    { value: "FUNCIONAL", label: "Funcional" },
                    { value: "BOXEO", label: "Boxeo" },
                    { value: "RUTINAS", label: "Rutinas Online (Asesoría)" },
                    { value: "FUNCIONAL_BOXEO", label: "Funcional + Boxeo (Pase Libre 2 actividades)" },
                  ]}
                />
              </Field>

              {/* Duración (Mensual, Trimestral, Semestral, Anual) */}
              <Field label="Duración del Plan">
                <Select
                  value={String(planDuracion)}
                  onChange={(e) => setPlanDuracion(Number(e.target.value) as 1 | 3 | 6 | 12)}
                  data-testid="select-plan-duracion"
                  options={[
                    { value: "1", label: "Mensual (1 mes)" },
                    { value: "3", label: "Trimestral (3 meses)" },
                    { value: "6", label: "Semestral (6 meses)" },
                    { value: "12", label: "Anual (12 meses)" },
                  ]}
                />
              </Field>

              {/* Límite semanal de clases */}
              {planActividad === "RUTINAS" ? (
                <div className="s-field" data-testid="limite-semanal-no-aplica">
                  <span className="s-field__rotulo">Límite Semanal de Clases</span>
                  <div className="s-bloque flex items-center justify-between gap-2">
                    <span className="s-t-body text-muted-foreground">No aplica (Rutinas Online / Asesoría)</span>
                    <Badge variant="neutral">100% Online</Badge>
                  </div>
                </div>
              ) : (
                <Field label="Límite Semanal de Clases">
                  <Select
                    value={planLimiteSemanal === null ? "LIBRE" : String(planLimiteSemanal)}
                    onChange={(e) => setPlanLimiteSemanal(e.target.value === "LIBRE" ? null : Number(e.target.value))}
                    data-testid="select-plan-limite"
                    options={[
                      { value: "LIBRE", label: "Pase Libre (sin límite semanal)" },
                      { value: "1", label: "1 vez por semana" },
                      { value: "2", label: "2 veces por semana" },
                      { value: "3", label: "3 veces por semana" },
                      { value: "4", label: "4 veces por semana" },
                      { value: "5", label: "5 veces por semana" },
                    ]}
                  />
                </Field>
              )}

              {/* Precio */}
              <Field
                label="Precio de Lista ($ ARS)"
                help="Permite $0 para planes corporativos CORPO, becas o convenios."
              >
                <Input
                  type="number"
                  variant="numeric"
                  required
                  min="0"
                  step="any"
                  value={planPrecio}
                  onChange={(e) => setPlanPrecio(Number(e.target.value))}
                  data-testid="input-plan-precio"
                />
              </Field>

              {/* Notas / Observaciones opcionales */}
              <Field label="Notas / Observaciones (opcional)">
                <Textarea
                  rows={2}
                  value={planNotas}
                  onChange={(e) => setPlanNotas(e.target.value)}
                  placeholder="Ej: Convenio empresa Tech Corp, beca deportiva, acuerdo $0"
                  data-testid="input-plan-notas"
                />
              </Field>

              {/* Fecha de vigencia futura */}
              <Field
                label="Fecha de Vigencia Futura"
                help={`Solo se aceptan fechas posteriores a hoy (mínimo: ${formatearFecha(fechaMinimaManana)}).`}
              >
                <Input
                  type="date"
                  required
                  min={fechaMinimaManana}
                  value={planFechaVigencia}
                  onChange={(e) => {
                    setPlanFechaVigencia(e.target.value);
                    setErrorFechaVigencia(null);
                  }}
                  data-testid="input-plan-fecha-vigencia"
                />
              </Field>

              {errorFechaVigencia && (
                <Alert
                  variant="destructive"
                  icon={<AlertCircle className="s-ic s-ic-16" />}
                  data-testid="error-plan-fecha-vigencia"
                >
                  {errorFechaVigencia}
                </Alert>
              )}
            </DialogBody>

            <DialogFooter>
              <StudioButton
                type="button"
                variant="outline"
                disabled={guardandoPlan}
                onClick={() => cambiarPlanForm(false)}
                data-testid="btn-cancelar-plan"
              >
                Cancelar
              </StudioButton>
              <StudioButton type="submit" loading={guardandoPlan} data-testid="btn-guardar-plan">
                {guardandoPlan ? "Guardando…" : "Guardar Plan"}
              </StudioButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* DIÁLOGO: CONFIRMAR ELIMINACIÓN DE PLAN (GOZS-420) */}
      <Dialog open={eliminarPlanAbierto} onOpenChange={(abierto) => !abierto && cerrarModalEliminarPlan()}>
        <DialogContent
          forceMount
          role="alertdialog"
          layout="sections"
          size="sm"
          aria-labelledby="eliminar-plan-titulo"
          aria-describedby="eliminar-plan-descripcion"
          data-testid="dialog-eliminar-plan"
        >
          <DialogHeader>
            <DialogTitle id="eliminar-plan-titulo">
              {planParaEliminar
                ? `¿Estás seguro de eliminar el plan ${planParaEliminar.nombre}?`
                : "¿Estás seguro de eliminar el plan?"}
            </DialogTitle>
            <DialogDescription id="eliminar-plan-descripcion">
              {planTieneAlumnosActivos
                ? "Este plan no puede ser eliminado mientras tenga alumnos con contrataciones activas."
                : "Esta acción desactivará el plan del catálogo y ya no estará disponible para nuevas asignaciones."}
            </DialogDescription>
          </DialogHeader>

          {(planTieneAlumnosActivos || errorEliminarPlan) && (
            <DialogBody className="space-y-3">
              {planTieneAlumnosActivos && (
                <Alert
                  variant="destructive"
                  icon={<AlertTriangle className="s-ic s-ic-16" />}
                  data-testid="alerta-plan-con-contrataciones"
                >
                  No es posible eliminar el plan porque cuenta con alumnos con contrataciones activas.
                </Alert>
              )}

              {errorEliminarPlan && (
                <Alert
                  variant="destructive"
                  icon={<AlertTriangle className="s-ic s-ic-16" />}
                  data-testid="alerta-error-eliminar-plan"
                >
                  {errorEliminarPlan}
                </Alert>
              )}
            </DialogBody>
          )}

          <DialogFooter>
            <StudioButton
              type="button"
              variant="outline"
              onClick={cerrarModalEliminarPlan}
              data-testid="btn-cancelar-eliminar-plan"
            >
              Cancelar
            </StudioButton>
            <StudioButton
              type="button"
              variant="destructive"
              loading={eliminandoPlan}
              disabled={planTieneAlumnosActivos || eliminandoPlan}
              onClick={handleConfirmarEliminarPlan}
              data-testid="btn-confirmar-eliminar-plan"
            >
              {eliminandoPlan ? "Eliminando..." : "Eliminar"}
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIÁLOGO: KPI ANUAL DE INGRESOS (Enero a Diciembre y desagregado por actividad) */}
      <Dialog open={kpiAnualAbierto} onOpenChange={cambiarKpiAnual}>
        <DialogContent
          layout="sections"
          size="lg"
          fullOnMobile
          aria-labelledby="kpi-anual-titulo"
          data-testid="kpi-anual-dialog"
          closeLabel="Cerrar KPI anual"
          closeTestId="btn-cerrar-kpi-anual"
        >
          {kpiAnualAbierto && (
            <>
              <DialogHeader>
                <div className="flex items-center gap-2">
                  <DollarSign className="s-ic s-ic-24 text-muted-foreground shrink-0" />
                  <DialogTitle id="kpi-anual-titulo" data-testid="kpi-anual-titulo">
                    KPI Ingresos Anuales ({kpiAnualResultado.anio})
                  </DialogTitle>
                </div>
                <DialogDescription className="s-t-sec">
                  Ingresos cobrados de enero a diciembre y desagregado por actividad (funcional, boxeo, rutinas)
                </DialogDescription>
              </DialogHeader>

              {/* GOZS-1446: mientras faltan páginas de pagos del período, no se muestra un total parcial. */}
              {pagosIncompletos ? (
                <DialogBody data-testid="kpi-anual-cargando" aria-busy="true">
                  <p role="status" className="s-t-sec text-muted-foreground">
                    Cargando los pagos del año…
                  </p>
                </DialogBody>
              ) : (
              <DialogBody className="space-y-6" data-testid="kpi-anual-contenedor">
                <div>
                  <span className="s-t-label text-muted-foreground block">Total Facturado</span>
                  <span className="s-t-metric text-foreground" data-testid="kpi-anual-total">
                    {formatearDinero(kpiAnualResultado.totalAnual)}
                  </span>
                </div>

                {/* Selector de Filtro por Actividad */}
                <div className="s-bloque flex flex-wrap items-center gap-3">
                  <span className="s-t-sec text-muted-foreground">Filtrar por actividad:</span>
                  <div className="hidden sm:block max-w-full overflow-x-auto">
                    <StudioTabs<ActividadKpi>
                      aria-label="Filtro de actividades anual"
                      value={filtroActividad}
                      onChange={handleCambiarFiltroActividad}
                      options={[
                        {
                          value: "TODAS",
                          label: `Todas (${formatearDinero(kpiAnualResultado.totalAnual)})`,
                          testId: "filtro-actividad-todas",
                        },
                        {
                          value: "FUNCIONAL",
                          icon: <span className="s-dot s-dot--funcional" aria-hidden="true" />,
                          label: `Funcional (${formatearDinero(kpiAnualResultado.desagregadoAnual.funcional)})`,
                          testId: "filtro-actividad-funcional",
                        },
                        {
                          value: "BOXEO",
                          icon: <span className="s-dot s-dot--boxeo" aria-hidden="true" />,
                          label: (
                            <>
                              <span data-testid="filtro-actividad-box" className="sr-only">Box</span>
                              Boxeo ({formatearDinero(kpiAnualResultado.desagregadoAnual.boxeo)})
                            </>
                          ),
                          testId: "filtro-actividad-boxeo",
                        },
                        {
                          value: "RUTINAS",
                          icon: <span className="s-dot s-dot--rutinas" aria-hidden="true" />,
                          label: (
                            <>
                              <span data-testid="filtro-actividad-rutina" className="sr-only">Rutinas</span>
                              Rutinas ({formatearDinero(kpiAnualResultado.desagregadoAnual.rutinas)})
                            </>
                          ),
                          testId: "filtro-actividad-rutinas",
                        },
                      ]}
                    />
                  </div>

                  {/* Select nativo accesible sincronizado (celular) */}
                  <div className="sm:hidden w-full">
                    <Select
                      size="sm"
                      value={filtroActividad}
                      onChange={(e) => handleCambiarFiltroActividad(e.target.value as ActividadKpi)}
                      data-testid="select-filtro-actividad"
                      aria-label="Seleccionar actividad"
                      options={[
                        { value: "TODAS", label: "Todas las actividades" },
                        { value: "FUNCIONAL", label: "Funcional" },
                        { value: "BOXEO", label: "Boxeo" },
                        { value: "RUTINAS", label: "Rutinas online" },
                      ]}
                    />
                  </div>
                </div>

                {/* Grilla de Enero a Diciembre (12 meses) */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3" data-testid="kpi-anual-meses">
                  {kpiAnualResultado.meses.map((mes) => {
                    const maxIngreso = Math.max(...kpiAnualResultado.meses.map((m) => m.ingresos), 1);
                    const porcentaje = Math.round((mes.ingresos / maxIngreso) * 100);

                    return (
                      <Card
                        key={mes.mesNumero}
                        className="s-card__cuerpo flex flex-col justify-between gap-3"
                        data-testid={`kpi-mes-${mes.mesNumero}`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="s-t-strong text-foreground" data-testid={`kpi-mes-${mes.mesNombre.toLowerCase()}`}>
                              {mes.mesNombre}
                            </span>
                            <span className="s-t-label text-subtle-foreground" data-testid={`kpi-mes-${mes.mesClave}`}>
                              {mes.mesCorto}
                            </span>
                          </div>
                          <p className="mt-2 s-t-num-lg text-foreground" data-testid={`kpi-ingreso-${mes.mesClave}`}>
                            {formatearDinero(mes.ingresos)}
                          </p>
                        </div>

                        <div className="space-y-1 pt-2 border-t border-border" data-testid={`kpi-desagregado-${mes.mesClave}`}>
                          <div className="flex justify-between items-center gap-2 s-t-sec">
                            <span className="flex items-center gap-1 text-muted-foreground">
                              <span className="s-dot s-dot--funcional" aria-hidden="true" />
                              Func:
                            </span>
                            <span className="tabular-nums text-foreground">
                              {formatearDinero(mes.desagregado.funcional)}
                            </span>
                          </div>
                          <div className="flex justify-between items-center gap-2 s-t-sec">
                            <span className="flex items-center gap-1 text-muted-foreground">
                              <span className="s-dot s-dot--boxeo" aria-hidden="true" />
                              Box:
                            </span>
                            <span className="tabular-nums text-foreground">
                              {formatearDinero(mes.desagregado.boxeo)}
                            </span>
                          </div>
                          <div className="flex justify-between items-center gap-2 s-t-sec">
                            <span className="flex items-center gap-1 text-muted-foreground">
                              <span className="s-dot s-dot--rutinas" aria-hidden="true" />
                              Rut:
                            </span>
                            <span className="tabular-nums text-foreground">
                              {formatearDinero(mes.desagregado.rutinas)}
                            </span>
                          </div>

                          {/* Mini barra de progreso relativa */}
                          <Progress
                            value={porcentaje}
                            aria-label={`${mes.mesNombre}: ${porcentaje}% del mes de mayor ingreso`}
                          />
                        </div>
                      </Card>
                    );
                  })}
                </div>

                {/* Desglose resumido por actividad al pie */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Card className="s-card__cuerpo flex items-center justify-between gap-2">
                    <div>
                      <span className="s-t-strong text-foreground flex items-center gap-2">
                        <span className="s-dot s-dot--funcional" aria-hidden="true" />
                        Total Funcional
                      </span>
                      <span className="s-t-sec text-muted-foreground">Clases presenciales</span>
                    </div>
                    <span className="s-t-metric-sm text-foreground" data-testid="total-actividad-funcional">
                      {formatearDinero(kpiAnualResultado.desagregadoAnual.funcional)}
                    </span>
                  </Card>

                  <Card className="s-card__cuerpo flex items-center justify-between gap-2">
                    <div>
                      <span className="s-t-strong text-foreground flex items-center gap-2">
                        <span className="s-dot s-dot--boxeo" aria-hidden="true" />
                        Total Boxeo
                      </span>
                      <span className="s-t-sec text-muted-foreground">Clases presenciales</span>
                    </div>
                    <span className="s-t-metric-sm text-foreground" data-testid="total-actividad-boxeo">
                      <span data-testid="total-actividad-box" className="sr-only">Box</span>
                      {formatearDinero(kpiAnualResultado.desagregadoAnual.boxeo)}
                    </span>
                  </Card>

                  <Card className="s-card__cuerpo flex items-center justify-between gap-2">
                    <div>
                      <span className="s-t-strong text-foreground flex items-center gap-2">
                        <span className="s-dot s-dot--rutinas" aria-hidden="true" />
                        Total Rutinas
                      </span>
                      <span className="s-t-sec text-muted-foreground">Asesoría y entrenamiento online</span>
                    </div>
                    <span className="s-t-metric-sm text-foreground" data-testid="total-actividad-rutinas">
                      <span data-testid="total-actividad-rutina" className="sr-only">Rutina</span>
                      {formatearDinero(kpiAnualResultado.desagregadoAnual.rutinas)}
                    </span>
                  </Card>
                </div>
              </DialogBody>
              )}

              <DialogFooter>
                <StudioButton
                  type="button"
                  onClick={() => cambiarKpiAnual(false)}
                  data-testid="btn-cerrar-modal-kpi-anual"
                >
                  Cerrar
                </StudioButton>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Panel lateral de Historial de Cobros y Pagos del Alumno (GOZS-350) */}
      <HistorialCobrosDrawer
        isOpen={historialDrawerOpen}
        onClose={cerrarHistorial}
        alumnoId={historialAlumnoId}
        cobros={cobros}
        onAbrirComprobante={abrirComprobante}
        onRegistrarPago={(cobro) => {
          abrirModalPago(cobro);
        }}
      />

      {/* Modal Asignar / Cambiar Plan de Membresía */}
      {alumnoParaAsignar && (
        <ModalAsignarPlan
          abierto={Boolean(alumnoParaAsignar)}
          onCerrar={cerrarAsignarPlan}
          alumnoId={alumnoParaAsignar.alumnoId}
          alumnoNombre={alumnoParaAsignar.alumnoNombre}
          planesDisponibles={planesActivos}
          tienePlanesActivos={true}
          onConfirmar={async ({ alumnoId, planId, actividad, esAdicional, monto, pagado, medioPago, concepto, notas }) => {
            await useCoachStudioStore.getState().vincularPlanMembresiaAlumno({
              alumnoId,
              planId: planId || null,
              actividad,
              monto,
              pagado,
              medioPago,
              esAdicional,
              concepto,
              notas,
            });
            setAlumnoParaAsignar(null);
          }}
        />
      )}
    </section>
  );
}
