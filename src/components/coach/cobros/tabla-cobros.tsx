import * as React from "react";
import { Card } from "@/components/ui/card";
import { DataTable, type ColumnDef } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { FilterBar, Toolbar } from "@/components/ui/toolbar";
import { CargarMas } from "@/components/coach/cargar-mas";
import { tieneDescuentoCobro } from "@/lib/descuento-cobro";
import { StudioButton, StudioInput } from "@/components/coach/glass";
import { esCobroPorVencer } from "@/lib/cobros-formato";
import {
  esCobroVencido,
  filasCobrosPorContrato,
  useCobrosStore,
  type CobroItem,
  type FiltroCobros,
} from "@/store/use-cobros-store";

export interface TablaCobrosProps {
  /** GOZS-1412: sin permiso financiero la base no devuelve cuotas; se dice eso en vez de «Todos 0». */
  sinPermiso?: boolean;
  cobros: CobroItem[];
  columns: ColumnDef<CobroItem>[];
  hoyIso: string;
  filtroEstado: FiltroCobros;
  onFiltroEstadoChange: (filtro: FiltroCobros) => void;
  /** «Registrar pago» de la cabecera lleva el foco al buscador. */
  cobrosSearchRef: React.RefObject<HTMLInputElement | null>;
}

/**
 * Tabla de Cobros con su barra (búsqueda y fichas de estado) y las páginas de cuotas pagadas.
 * El esqueleto va acá adentro, no en quien la monta: `useDeferredValue` tiene que estar montado antes de que
 * lleguen los datos para que la tabla entre en un render aparte.
 */
export function TablaCobros({
  sinPermiso = false,
  cobros,
  columns,
  hoyIso,
  filtroEstado,
  onFiltroEstadoChange,
  cobrosSearchRef,
}: TablaCobrosProps): React.JSX.Element {
  const busqueda = useCobrosStore((s) => s.busqueda);
  const setBusqueda = useCobrosStore((s) => s.setBusqueda);
  const cargando = useCobrosStore((s) => s.cargando);
  const cuotasImpagasAlTope = useCobrosStore((s) => s.cuotasImpagasAlTope);
  const cursorCuotasPagadas = useCobrosStore((s) => s.cursorCuotasPagadas);
  const cargandoMasCuotas = useCobrosStore((s) => s.cargandoMasCuotas);
  const cargarMasCuotasPagadas = useCobrosStore((s) => s.cargarMasCuotasPagadas);

  // Filas de la tabla: cada cuota impaga y, por contrato al día, su última cuota pagada (GOZS-1423).
  const filasCobros = React.useMemo(() => filasCobrosPorContrato(cobros), [cobros]);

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

  if (sinPermiso) {
    return (
      <Card data-testid="cobros-sin-permiso">
        <EmptyState
          bordered={false}
          title="Sin permiso para ver las cuotas"
          description="Lo habilita el administrador."
        />
      </Card>
    );
  }

  if (cargando && cobros.length === 0) {
    return (
      <Card aria-busy="true" className="s-card__cuerpo space-y-3">
        <span className="sr-only">Cargando cobros…</span>
        <Skeleton shape="title" />
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} shape="text" />
        ))}
      </Card>
    );
  }

  return (
    <Card>
      {/* Barra dentro de la tabla (K19): búsqueda + fichas de estado */}
      <Toolbar
        className="border-b border-border"
        search={
          <StudioInput
          busqueda
          inputRef={cobrosSearchRef}
          value={busqueda}
          onValueChange={setBusqueda}
          placeholder="Buscar alumno o servicio"
          aria-label="Buscar alumno o servicio"
          className="w-full"
          data-testid="cobros-search-input"
        />
        }
      >
        <FilterBar<FiltroCobros>
          aria-label="Filtro de estados"
          className="flex-wrap"
          value={filtroEstado}
          // «Con descuento» se quita al volver a tocarla; las demás se reemplazan entre sí.
          onChange={(v) => onFiltroEstadoChange(v === "DESCUENTOS" && filtroEstado === v ? "TODOS" : v)}
          options={[
            { value: "TODOS", label: "Todos", count: filasBuscadas.length, "data-testid": "filtro-todos-btn" },
            {
              value: "VENCIDOS",
              label: "Vencidas",
              count: filasBuscadas.filter((c) => esCobroVencido(c, hoyIso)).length,
              "data-testid": "filtro-vencidos-btn",
            },
            {
              value: "PENDIENTES",
              label: "Por vencer",
              count: filasBuscadas.filter((c) => esCobroPorVencer(c, hoyIso)).length,
              "data-testid": "filtro-pendientes-btn",
            },
            {
              value: "PAGADOS",
              label: "Pagadas",
              count: filasBuscadas.filter((c) => c.estado === "PAGADO").length,
              "data-testid": "filtro-pagados-btn",
            },
            {
              value: "DESCUENTOS",
              label: "Con descuento",
              count: filasBuscadas.filter(tieneDescuentoCobro).length,
              "data-testid": "filtro-descuentos-btn",
            },
          ]}
        />
      </Toolbar>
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
        emptyAction={
          busqueda || filtroEstado !== "TODOS" ? (
            <StudioButton
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setBusqueda("");
                onFiltroEstadoChange("TODOS");
              }}
            >
              Quitar filtros
            </StudioButton>
          ) : undefined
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
        <CargarMas
          que="cuotas pagadas"
          onCargar={() => void cargarMasCuotasPagadas()}
          cargando={cargandoMasCuotas}
          testIdBoton="cobros-ver-mas-pagadas"
        />
      ) : null}
    </Card>
  );
}
