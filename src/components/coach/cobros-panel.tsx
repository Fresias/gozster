"use client";

import * as React from "react";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import {
  mapearCobrosDataset,
  useCobrosStore,
  type CobroItem,
  type FiltroCobros,
  esCobroVencido,
} from "@/store/use-cobros-store";
import type { CobrosSupabaseDataset, CursorPagos, PeriodoPagos } from "@/services/cobros-service";
import type { Perfil } from "@/types/database.types";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { type ActividadKpi } from "@/lib/kpi-anual";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { columnasCobros } from "@/components/coach/cobros/columnas-cobros";
import { GestionPlanes } from "@/components/coach/cobros/gestion-planes";
import { KpiAnualDialog } from "@/components/coach/cobros/kpi-anual-dialog";
import { KpisCobros } from "@/components/coach/cobros/kpis-cobros";
import { TablaCobros } from "@/components/coach/cobros/tabla-cobros";
import { useKpisCobros } from "@/components/coach/cobros/use-kpis-cobros";
import { HistorialCobrosDrawer } from "@/components/coach/historial-cobros-drawer";
import { ModalAsignarPlan } from "@/components/coach/modal-asignar-plan";
import { DescriptionItem, DescriptionList, DescriptionTotal } from "@/components/ui/description-list";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Check, ChevronDown, ChevronUp, CloudOff, Tag } from "@/components/ui/icons";
import { fechaCorta, fechaHora, mesAnio } from "@/lib/fechas-ar";
import { formatearDinero as dinero } from "@/lib/formato";
import { descuentoDeCobro, tieneDescuentoCobro } from "@/lib/descuento-cobro";
import { mensajeDeError } from "@/lib/mensaje-error";
import { PageHeader } from "@/components/ui/page-header";
import { useAlCambiarVisibilidad, useEstaVisible } from "@/lib/seccion-visible";
import { RegistrarPagoHoja, type ValoresPago } from "@/components/coach/registrar-pago-hoja";
import { cuotasImpagas } from "@/lib/cuota-a-pagar";
import { StatusBadge } from "@/components/ui/status-badge";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { ETIQUETA_TRIMESTRE, rangoPeriodo, type KpisNegocio, type PeriodoCobros } from "@/lib/kpis-negocio";
import type { IngresosMensuales } from "@/lib/kpi-anual";
import { puedeOperarFinanzas, puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import { useAvisoPasajero } from "@/components/coach/avisos-studio";
import { MONTO_OCULTO } from "@/components/coach/monto-oculto";
import { claveDia } from "@/lib/clases";
import { CobrosPorConfirmar } from "@/components/coach/cobros/cobros-por-confirmar";
import { usePermisosStudio } from "@/store/use-organizacion";

const TEST_IDS_PAGO = {
  monto: "input-pago-monto",
  transferencia: "medio-transferencia-btn",
  efectivo: "medio-efectivo-btn",
  nota: "input-pago-notas",
  cancelar: "cancelar-pago-btn",
  confirmar: "confirmar-pago-submit-btn",
} as const;

export { esCobroVencido };

export { sumarUnDiaIso } from "@/components/coach/cobros/fecha-vigencia";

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
  /** Selector «Cuotas / Ingresos». Lo pone la sección: usa el router, y el panel no lo lee (GOZS-1572). */
  vistas?: React.ReactNode;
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
  vistas,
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
    cargando,
    accionEnCurso,
    error,
    aviso,
    comprobanteActivo,
    setFiltroEstado: storeSetFiltroEstado,
    setComprobanteActivo,
    limpiarMensajes,
    cargarCobros,
    pagosIncompletos,
    pagosHistorial,
    ingresosMensuales,
    guardarIngresosMensuales,
    registrarPago,
    pedidoCuotas,
    obtenerComprobante,
  } = useCobrosStore();
  useAvisoPasajero(aviso, () => useCobrosStore.setState({ aviso: null }), { testId: "cobros-aviso-alert" });

  const mappedInitial = React.useMemo(
    () => (initialDataset ? mapearCobrosDataset(initialDataset, initialPerfiles ?? []) : null),
    [initialDataset, initialPerfiles],
  );
  // GOZS-1412: sin permiso financiero la base no devuelve cobros ni montos; la pantalla sigue
  // operable y cada monto se muestra como ***.
  const ocultarMontos = !puedeVerFinanzas({ userId: currentUserId, rol: userRole, accesoFinanciero });
  // GOZS-1768: el coach con finanzas habilitadas ve montos en solo lectura; cobrar y planes son del head coach.
  const puedeOperar = !ocultarMontos && puedeOperarFinanzas(userRole);
  // GOZS-1885: confirmar o rechazar un pago informado es del head coach de la organización activa.
  const { finanzas: finanzasOrg } = usePermisosStudio();
  const verPorConfirmar = isLiveMode && puedeOperar && finanzasOrg === "completo";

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

  const isOnline = useOfflineQueueStore((s) => s.isOnline);

  const planesActivos = React.useMemo(() => planes.filter((p) => p.activo !== false), [planes]);

  // Diálogos K9 (el retorno de foco lo resuelve la ventana); los de cada plan viven en `GestionPlanes`
  const [planesAbierto, setPlanesAbierto] = React.useState(false);
  const [reciboAbierto, setReciboAbierto] = React.useState(false);


  const cambiarRecibo = (abierto: boolean) => {
    setReciboAbierto(abierto);
    if (!abierto) {
      setComprobanteActivo(null);
    }
  };

  // Modal rápido de asignación / cambio de plan desde la tabla de cobros
  const [alumnoParaAsignar, setAlumnoParaAsignar] = React.useState<CobroItem | null>(null);

  const abrirAsignarPlan = (row: CobroItem) => {
    setAlumnoParaAsignar(row);
  };

  const cerrarAsignarPlan = () => {
    setAlumnoParaAsignar(null);
  };

  const hoyIso = React.useMemo(() => claveDia(new Date()), []);

  const abrirModalGestionPlanes = () => {
    setPlanesAbierto(true);
  };

  // Sheet lateral registrar pago (GOZS-398)
  const [sheetPagoAbierto, setSheetPagoAbierto] = React.useState<boolean>(
    initialSheetPagoOpen ?? false
  );
  const [cobroSeleccionado, setCobroSeleccionado] = React.useState<CobroItem | null>(() => {
    if (initialCobroSeleccionado) return initialCobroSeleccionado;
    return cobros.find((c) => c.estado === "VENCIDO" || c.estado === "PENDIENTE") ?? cobros[0] ?? null;
  });
  const [errorPago, setErrorPago] = React.useState<string | null>(null);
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

  // GOZS-1496: el selector de período vive en Cobros. "Mes" conserva el KPI de siempre; semana y
  // últimos 3 meses suman los pagos confirmados del historial con el día civil AR de cada pago.
  const [periodo, setPeriodo] = React.useState<PeriodoCobros>(initialPeriodo);
  const indicadores = useKpisCobros({
    cobros,
    hoyIso,
    periodo,
    kpisServidor: propKpis,
    deltas: {
      cobrado: optimisticCobradoDelta,
      vencido: optimisticVencidoDelta,
      porCobrar: optimisticPorCobrarDelta,
      alumnosAlDia: optimisticAlumnosAlDiaDelta,
    },
    pagosHistorial,
    ingresosMensuales,
    pagosIncompletos,
  });

  const cobrosConDescuento = React.useMemo(() => cobros.filter(tieneDescuentoCobro), [cobros]);
  const cuotaParaCabecera = React.useMemo(() => cuotasImpagas(cobros)[0] ?? null, [cobros]);

  const abrirModalPago = (item: CobroItem, triggerEl?: HTMLElement | null) => {
    if (triggerEl) {
      ultimoTriggerRef.current = triggerEl;
    }
    setCobroSeleccionado(item);
    setErrorPago(null);
    setSheetPagoAbierto(true);
  };

  // Inicio («Renovar») y la vista Ingresos («Planes y precios», «Registrar pago») mandan acá con un pedido.
  React.useEffect(() => {
    if (!pedidoCuotas || !estaVisible() || cargando) return;
    useCobrosStore.setState({ pedidoCuotas: null });
    if (pedidoCuotas.tipo === "planes") abrirModalGestionPlanes();
    else if (pedidoCuotas.tipo === "vencidas") setFiltroEstado("VENCIDOS");
    else {
      const cuota = cobros.find((c) => c.id === pedidoCuotas.cobroId);
      if (cuota) abrirModalPago(cuota);
    }
    // Se atiende una vez, cuando hay un pedido y las cuotas ya están.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedidoCuotas, cargando]);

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

  const enviandoPagoRef = React.useRef(false);
  const handleConfirmarPago = async (valores: ValoresPago) => {
    if (!cobroSeleccionado || enviandoPagoRef.current) return;
    enviandoPagoRef.current = true;
    const montoNum = valores.monto;
    setErrorPago(null);

    try {
      const contratacionId = cobroSeleccionado.contratacionId;
      const estadoAnterior = cobroSeleccionado.estado;

      const comprobante = await registrarPago({
        contratacionId,
        cobroId: cobroSeleccionado.id,
        monto: montoNum,
        montoLista: cobroSeleccionado.montoLista ?? cobroSeleccionado.monto,
        medioPago: valores.medio,
        notas: valores.nota,
        fechaPago: valores.fecha,
      });

      // Mutación optimista reactiva de KPIs
      // Solo se descuenta lo que el total del servidor contaba: activos y, por cobrar, hasta fin de mes.
      const contaba = cobroSeleccionado.alumnoActivo !== false;
      if (estadoAnterior === "VENCIDO") {
        if (contaba) setOptimisticVencidoDelta((prev) => prev + montoNum);
        setOptimisticAlumnosAlDiaDelta((prev) => prev + 1);
      } else if (contaba && cobroSeleccionado.fechaVencimiento.slice(0, 10) <= rangoPeriodo("mes").hasta) {
        setOptimisticPorCobrarDelta((prev) => prev + montoNum);
      }
      // Un pago de otro mes no suma a lo cobrado en este.
      if (valores.fecha.slice(0, 7) === hoyIso.slice(0, 7)) setOptimisticCobradoDelta((prev) => prev + montoNum);

      setSheetPagoAbierto(false);
      setComprobanteActivo(comprobante);
      retornarFocoAFila(contratacionId);
      setReciboAbierto(true);
    } catch (e) {
      // El store ya lo dejó escrito para el coach (y reportó el detalle técnico).
      setErrorPago(mensajeDeError(e, "No pudimos registrar el pago.", "coach.cobros.registrar_pago"));
    } finally {
      enviandoPagoRef.current = false;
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

  const abrirComprobante = (cobroId: string) => {
    const rec = obtenerComprobante(cobroId);
    if (rec) {
      setComprobanteActivo(rec);
      setReciboAbierto(true);
    } else {
      useCobrosStore.setState({ aviso: "No tenemos el detalle de ese pago." });
    }
  };

  // GOZS-1412: sin permiso financiero ningún monto de esta pantalla se pinta (***).
  const formatearDinero = (monto: number) =>
    ocultarMontos ? MONTO_OCULTO : dinero(monto);

  const columns = React.useMemo(
    () =>
      columnasCobros({
        hoyIso,
        accionEnCurso,
        menuInicialAbierto: initialRowMenuOpen,
        formatearDinero,
        onRegistrarPago: puedeOperar ? abrirModalPago : undefined,
        onVerComprobante: abrirComprobante,
        onVerHistorial: verHistorial,
        onAsignarPlan: puedeOperar ? abrirAsignarPlan : undefined,
      }),
    [accionEnCurso, hoyIso, puedeOperar],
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
            {mesAnio()}{" "}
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
            {/* GOZS-1639/1768: crear planes y cambiar precios es del head coach (no basta con ver montos). */}
            {puedeOperar && (
              <StudioButton
                type="button"
                variant="outline"
                onClick={abrirModalGestionPlanes}
                data-testid="btn-gestionar-planes"
              >
                Planes y precios
              </StudioButton>
            )}
            {puedeOperar && (
              <StudioButton
                type="button"
                // GOZS-1724 C-2: abre la hoja con la cuota impaga más vieja (la misma regla que la ficha); la hoja
                // dice de quién es. Antes solo filtraba «Vencidas» y, sin vencidas, no pasaba nada visible.
                onClick={(e) => cuotaParaCabecera && abrirModalPago(cuotaParaCabecera, e.currentTarget)}
                disabled={!cuotaParaCabecera}
                title={cuotaParaCabecera ? undefined : "No hay cuotas por cobrar"}
                data-testid="btn-registrar-pago-cabecera"
              >
                Registrar pago
              </StudioButton>
            )}
          </>
        }
      />

      {/* Avisos y Errores */}
      {errorVisible && (
        <ErrorSeccion
          titulo={errorVisible}
          detalle={null}
          onReintentar={reintentarCarga}
          reintentando={cargando}
          onCerrar={cerrarError}
          data-testid="cobros-error-alert"
          testIdReintentar="cobros-error-reintentar"
        />
      )}

      {verPorConfirmar && <CobrosPorConfirmar userId={currentUserId} onResuelto={() => void cargarCobros()} />}

      {/* GOZS-1496: el selector semana/mes/trimestre se mudó del Inicio a Cobros. */}
      <div className="flex flex-wrap items-center justify-between gap-3" data-testid="periodo-selector-container">
        {vistas}
        <StudioTabs<PeriodoCobros>
          data-testid="selector-periodo"
          value={periodo}
          onChange={setPeriodo}
          options={[
            { value: "semana", label: "Semana" },
            { value: "mes", label: "Mes" },
            { value: "trimestre", label: ETIQUETA_TRIMESTRE },
          ]}
          aria-label="Selector de período"
          size="sm"
        />
      </div>

      <KpisCobros
        indicadores={indicadores}
        ocultarMontos={ocultarMontos}
        yaPintados={kpisYaPintados}
        formatearDinero={formatearDinero}
        onVerAnio={() => setKpiAnualAbierto(true)}
      />

      {/* DESCUENTOS: MONTOS MENORES A LA SUB (solo visible bajo filtro DESCUENTOS) */}
      {filtroEstado === "DESCUENTOS" && cobrosConDescuento.length > 0 && (
        <Card data-testid="vista-recuperar-descuentos">
          <div className="s-card__cab flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Tag className="s-ic s-ic-20 text-muted-foreground shrink-0" />
              <div className="min-w-0">
                <h2 className="s-t-bs text-foreground">
                  Descuentos y montos menores a la suscripción
                </h2>
                <p className="s-t-sec text-muted-foreground">
                  Cuotas cobradas por debajo del precio de lista.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="s-bloque flex items-center gap-2">
                <span className="s-t-sec text-muted-foreground">Total descuentos:</span>
                <span className="s-t-num text-foreground">
                  {formatearDinero(indicadores.totalDescuentos)}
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
                const diferencia = descuentoDeCobro(itemDesc);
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
                  </Card>
                );
              })}
            </div>
          )}
        </Card>
      )}

      <TablaCobros
        sinPermiso={ocultarMontos}
        cobros={cobros}
        columns={columns}
        hoyIso={hoyIso}
        filtroEstado={filtroEstado}
        onFiltroEstadoChange={setFiltroEstado}
        cobrosSearchRef={cobrosSearchRef}
      />

      {/* PANEL LATERAL: REGISTRAR PAGO (GOZS-398) */}
      <RegistrarPagoHoja
        open={sheetPagoAbierto}
        onOpenChange={handleSheetPagoOpenChange}
        pago={
          cobroSeleccionado && {
            alumnoNombre: cobroSeleccionado.alumnoNombre,
            concepto: cobroSeleccionado.servicioNombre,
            vence: cobroSeleccionado.fechaVencimiento,
            diaVencimiento: cobroSeleccionado.diaVencimiento,
            monto: cobroSeleccionado.monto,
            montoLista: cobroSeleccionado.montoLista,
            nota: cobroSeleccionado.notaDescuento,
          }
        }
        guardando={cobroSeleccionado !== null && accionEnCurso === cobroSeleccionado.contratacionId}
        error={errorPago}
        onConfirmar={handleConfirmarPago}
        formatearDinero={formatearDinero}
        conFecha
        conNota
        tituloId="registrar-pago-titulo"
        testIds={TEST_IDS_PAGO}
        data-testid="registrar-pago-dialog"
      />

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
                  <DialogTitle id="recibo-titulo">Recibo interno de pago</DialogTitle>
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
                    <DescriptionItem label="Medio de pago:">{comprobanteActivo.medioPago}</DescriptionItem>
                    <DescriptionItem label={comprobanteActivo.fechaPago.includes("T") ? "Fecha y hora:" : "Fecha:"} numeric>
                      {fechaHora(comprobanteActivo.fechaPago)}
                    </DescriptionItem>
                    <DescriptionItem label="Confirmado por:">{comprobanteActivo.confirmadoPor}</DescriptionItem>
                    {comprobanteActivo.proximoVencimiento && (
                      <DescriptionItem label="Próximo vencimiento:" numeric>
                        {fechaCorta(comprobanteActivo.proximoVencimiento)}
                      </DescriptionItem>
                    )}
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

                <DescriptionTotal label="Total abonado:">
                  {formatearDinero(comprobanteActivo.monto)}
                </DescriptionTotal>

                <p className="s-t-sec text-subtle-foreground text-center">
                  * Documento interno de control administrativo. No tiene validez fiscal.
                </p>
              </DialogBody>

              <DialogFooter>
                <StudioButton type="button" variant="outline" onClick={() => cambiarRecibo(false)}>
                  Cerrar
                </StudioButton>
                <StudioButton
                  type="button"
                  onClick={() => {
                    if (typeof window !== "undefined") window.print();
                  }}
                >
                  Imprimir recibo
                </StudioButton>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <GestionPlanes
        abierto={planesAbierto}
        onAbiertoChange={setPlanesAbierto}
        planes={planesActivos}
        hoyIso={hoyIso}
        formatearDinero={formatearDinero}
      />

      <KpiAnualDialog
        abierto={kpiAnualAbierto}
        onAbiertoChange={cambiarKpiAnual}
        resultado={kpiAnualResultado}
        filtroActividad={filtroActividad}
        onFiltroActividadChange={handleCambiarFiltroActividad}
        pagosIncompletos={pagosIncompletos}
        formatearDinero={formatearDinero}
      />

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
