import * as React from "react";
import { contarCuotasVencidas, useCobrosStore } from "@/store/use-cobros-store";
import { claveDia } from "@/lib/hora-gimnasio";
import { mesCortoAr } from "@/lib/fechas-ar";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertCircle, ArrowRight } from "@/components/ui/icons-iniciales";
import { StudioButton, StudioKpi, useVidrio } from "@/components/coach/glass";
import { cn } from "@/lib/utils";
import {
  crearKpisNegocioVacios,
  type KpisNegocio,
  type KpisNegocioDatos,
  type TipoRangoPeriodo,
} from "@/lib/kpis-negocio";
import { MontoOculto } from "@/components/coach/monto-oculto";

/** Leyenda de altas/bajas según el período elegido (GOZS-1423). */
const LEYENDA_PERIODO: Record<TipoRangoPeriodo, string> = {
  hoy: "hoy",
  semana: "esta semana",
  mes: "este mes",
  trimestre: "este trimestre",
  anio: "este año",
};

export interface BusinessKpiStripProps {
  kpis?: KpisNegocio | KpisNegocioDatos;
  /** Nombres de los alumnos sin entrenar +7 días (para la pila de avatares). */
  sinEntrenarNombres?: string[];
  /** Cuántos de los alumnos sin entrenar tienen la cuota al día (subtítulo "{n} con cuota al día"). */
  sinEntrenarAlDia?: number;
  /** Alumnos al día según la misma fuente que la tabla (v_estado_alumno, GOZS-694). */
  alumnosAlDia?: number;
  /** Alumnos activos sin rutina (línea de apoyo o tarjeta Sin rutina). */
  sinRutina?: number;
  /** Cuotas en mora de las cuotas reales (GOZS-1423); si falta, se usan las del store o el RPC. */
  cuotasEnMora?: number;
  onSinEntrenarClick?: () => void;
  onAsignarClick?: () => void;
  onIngresosClick?: () => void;
  className?: string;
  /** Permite forzar estado de error (para tests o fallos) */
  error?: boolean;
  /** Rol del usuario autenticado (para control de montos) */
  rol?: string | null;
  /** Selector de período activo ('semana' | 'mes' | 'trimestre') */
  periodo?: TipoRangoPeriodo;
  onPeriodoChange?: (periodo: TipoRangoPeriodo) => void;
  /** Callback para reintentar la carga en caso de error (FIX-06) */
  onRetry?: () => void;
  /** Total de alumnos para el indicador "X de Y" */
  totalAlumnos?: number;
  /** Control explícito de visibilidad de montos */
  puedeVer?: boolean;
  /**
   * GOZS-1389: todavía no hay KPIs (primera carga de la sesión). Las cifras que dependen de `kpis` se
   * muestran como hueco en vez de un 0 que se confunda con el cero real.
   */
  cargando?: boolean;
}

const pesos = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
const money = (n: number) => `$${pesos.format(n)}`;

/**
 * Studio v3 (K5): cada tarjeta es un indicador `s-kpi`. Las clases base dejan la tarjeta legible fuera del
 * ámbito; dentro, `s-kpi` pone radio 16, relleno 16 y elevación 1.
 */
function KpiCard({
  "data-testid": testId,
  label,
  periodo,
  valueTestId,
  value,
  error,
  onClick,
  destacado,
  children,
}: {
  "data-testid": string;
  label: string;
  periodo: React.ReactNode;
  valueTestId?: string;
  value: React.ReactNode;
  error?: boolean;
  onClick?: () => void;
  /** Con el vidrio prendido, el indicador de tinta de la fila (uno solo). */
  destacado?: boolean;
  children: React.ReactNode;
}) {
  const vidrio = useVidrio();
  // P04: en error la tarjeta deja de ser control; «Reintentar» queda fuera de cualquier control.
  const interactiva = !error && Boolean(onClick);
  if (vidrio) {
    return (
      <StudioKpi
        testId={testId}
        label={label}
        periodo={periodo}
        valueTestId={valueTestId}
        value={value}
        onClick={interactiva ? onClick : undefined}
        destacado={destacado && !error}
      >
        {children}
      </StudioKpi>
    );
  }
  return (
    <div
      role={interactiva ? "button" : undefined}
      tabIndex={interactiva ? 0 : undefined}
      onClick={interactiva ? onClick : undefined}
      onKeyDown={
        interactiva
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick?.();
              }
            }
          : undefined
      }
      data-testid={testId}
      className={cn(
        "s-kpi flex flex-col gap-1 p-4 rounded-2xl border border-border bg-card text-card-foreground text-left min-w-0 lg:p-5",
        interactiva && "s-card--accion cursor-pointer",
      )}
    >
      <div className="s-kpi__cab flex items-center justify-between gap-2">
        <span className="s-kpi__rotulo s-t-body text-sm text-muted-foreground">{label}</span>
        <span className="s-kpi__periodo s-t-sec text-xs text-subtle-foreground">{periodo}</span>
      </div>
      <div
        data-testid={valueTestId}
        className={cn(
          "s-t-metric text-2xl font-semibold tabular-nums md:text-3xl",
          error ? "text-subtle-foreground" : "text-foreground",
        )}
      >
        {value}
      </div>
      {children}
    </div>
  );
}

/** GOZS-1389: hueco de la cifra mientras no hay dato (nunca un número). */
function CifraCargando() {
  return (
    <>
      <Skeleton shape="metric" className="h-8 w-24" data-testid="kpi-cargando" />
      <span className="sr-only">Cargando</span>
    </>
  );
}

/** P04: línea de error con ícono y «Reintentar» como enlace (K1). */
function LineaError({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="s-t-sec flex flex-wrap items-center justify-between gap-1 text-xs text-danger-soft-foreground">
      <span className="inline-flex items-center gap-1">
        <AlertCircle className="s-ic s-ic-16" aria-hidden="true" />
        No se pudieron cargar los datos
      </span>
      {onRetry ? (
        <StudioButton
          type="button"
          variant="link"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            onRetry();
          }}
          data-testid="kpi-retry-btn"
        >
          Reintentar
        </StudioButton>
      ) : (
        <span className="text-foreground">Reintentar</span>
      )}
    </div>
  );
}

const iniciales = (n: string) =>
  n
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

/** Franja de 4 KPIs de negocio según PDF Página 4: Cobrado, Alumnos al día, Sin rutina y Sin entrenar +7 días. */
export function BusinessKpiStrip({
  kpis: propKpis,
  sinEntrenarNombres: propSinEntrenarNombres = [],
  sinEntrenarAlDia,
  alumnosAlDia,
  sinRutina = 0,
  cuotasEnMora,
  onSinEntrenarClick,
  onAsignarClick,
  onIngresosClick,
  className,
  error: propError,
  rol,
  periodo = "mes",
  onRetry,
  totalAlumnos,
  puedeVer: propPuedeVer,
  cargando: propCargando = false,
}: BusinessKpiStripProps) {
  const error = propError;
  const cargando = propCargando && !error;
  const kpis: KpisNegocio | KpisNegocioDatos = propKpis ?? crearKpisNegocioVacios(rol ?? "ADMIN");

  // GOZS-1412: la base decide; sin permiso financiero los montos llegan en NULL.
  // Aunque el cliente crea tener permiso, un NULL de la base se muestra enmascarado (nunca $0).
  const puedeVer =
    (propPuedeVer ?? rol?.toUpperCase() !== "ALUMNO") && (cargando || kpis.cobrado !== null);

  const sinEntrenarNombres = propSinEntrenarNombres;
  const sinEntrenarTotal =
    sinEntrenarNombres.length > 0
      ? sinEntrenarNombres.length
      : kpis.sin_entrenar_7d_ids?.length ?? 0;

  const storeCobros = useCobrosStore((s) => s.cobros);
  const storeCuotasFrescas = useCobrosStore((s) => s.cuotasFrescas);

  let storePresencial = 0;
  let storeOnline = 0;
  let storeVencidosMonto = 0;

  if (Array.isArray(storeCobros) && storeCobros.length > 0) {
    for (const item of storeCobros) {
      const monto = item.ultimoPago?.monto ?? item.monto;
      const esPresencial =
        item.actividad === "FUNCIONAL" ||
        item.actividad === "BOXEO" ||
        (item.servicioNombre && /funcional|boxeo|presencial/i.test(item.servicioNombre));

      if (item.estado === "PAGADO") {
        if (esPresencial) {
          storePresencial += monto;
        } else {
          storeOnline += monto;
        }
      } else if (item.estado === "VENCIDO") {
        storeVencidosMonto += item.monto;
      }
    }
  }

  const kpisAny = kpis as any;
  const isCustomPropKpis = propKpis !== undefined;

  const cobradoMonto =
    isCustomPropKpis && typeof propKpis?.ingresos_mes === "number"
      ? propKpis.ingresos_mes
      : typeof kpis.cobrado === "number"
      ? kpis.cobrado
      : typeof kpis.ingresos_mes === "number"
      ? kpis.ingresos_mes
      : 0;

  const ingresosPresencial =
    typeof kpisAny.ingresos_presencial === "number"
      ? kpisAny.ingresos_presencial
      : !isCustomPropKpis && (storePresencial > 0 || storeOnline > 0)
      ? storePresencial
      : Math.round(cobradoMonto * 0.65);

  const ingresosOnline =
    typeof kpisAny.ingresos_online === "number"
      ? kpisAny.ingresos_online
      : !isCustomPropKpis && (storePresencial > 0 || storeOnline > 0)
      ? storeOnline
      : cobradoMonto - ingresosPresencial;

  const totalACobrar =
    typeof kpisAny.a_cobrar === "number"
      ? kpisAny.a_cobrar
      : typeof kpis.porCobrar === "number" && typeof kpis.vencido === "number"
      ? kpis.porCobrar + kpis.vencido
      : !isCustomPropKpis && storeVencidosMonto > 0
      ? storeVencidosMonto
      : typeof kpis.cobranza_faltante === "number"
      ? kpis.cobranza_faltante
      : 0;

  // GOZS-1423: misma cuenta que el sidebar, el directorio y Cobros, sobre cuotas reales de esta carga:
  // la que pasa Inicio (dataset del layout o store hidratado) o el store si ya trae cuotas del servidor.
  // El RPC queda solo como respaldo sin cuotas a la vista.
  const cuotasRojasCant =
    typeof cuotasEnMora === "number"
      ? cuotasEnMora
      : storeCuotasFrescas
      ? contarCuotasVencidas(storeCobros, claveDia(new Date()))
      : typeof kpisAny.cuotas_en_rojo === "number"
      ? kpisAny.cuotas_en_rojo
      : typeof kpis.cobranza_vencidas === "number"
      ? kpis.cobranza_vencidas
      : 0;

  const visibles = sinEntrenarNombres.slice(0, 3);
  const extra = sinEntrenarNombres.length - visibles.length;
  const nuevos = kpis.alumnos_activos > 0 ? (kpis.altas_mes / kpis.alumnos_activos) * 100 : 0;
  const variacion = kpis.ingresos_variacion_pct;
  const sube = variacion !== null && variacion >= 0;

  const altas = kpis.altas_mes ?? 0;
  const bajas = kpis.bajas_mes ?? 0;
  const activosCount = kpis.alumnos_activos ?? 0;

  const alDiaCount = alumnosAlDia ?? activosCount;
  const displayActivos =
    totalAlumnos && totalAlumnos > 0 ? `${alDiaCount} de ${totalAlumnos}` : `${alDiaCount}`;

  const mesBadge = periodo === "semana" ? "semana" : periodo === "trimestre" ? "trimestre" : mesCortoAr();

  return (
    <div
      data-testid="business-kpi-strip"
      className={cn("s-grilla-kpi grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4", className)}
    >
      {/* 1. Tarjeta 'Cobrado' (con por cobrar y cuotas) */}
      <KpiCard
        data-testid="kpi-ingresos"
        destacado
        label="Cobrado"
        periodo={mesBadge}
        valueTestId="kpi-cobrado"
        value={
          cargando && puedeVer ? (
            <CifraCargando />
          ) : (
            <span data-testid="kpi-ingresos-total">
              {error ? "—" : !puedeVer ? <MontoOculto testId="kpi-cobrado-oculto" /> : money(cobradoMonto)}
            </span>
          )
        }
        error={error}
        onClick={onIngresosClick}
      >
        {error ? (
          <LineaError onRetry={onRetry} />
        ) : cargando ? (
          <Skeleton shape="text" />
        ) : (
          <>
            {puedeVer && (
              <div data-testid="kpi-ingresos-desagregado" className="sr-only">
                <span data-testid="kpi-ingresos-presencial">
                  {money(ingresosPresencial)} presencial
                </span>
                <span>(funcional + boxeo)</span>
                <span>·</span>
                <span data-testid="kpi-ingresos-online">
                  {money(ingresosOnline)} online
                </span>
                <span>(rutinas)</span>
              </div>
            )}

            <div className="s-t-sec flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
              <div
                data-testid="kpi-ingresos-a-cobrar"
                className="inline-flex items-center gap-1"
              >
                {puedeVer ? (
                  <span>
                    <span className="tabular-nums">{money(totalACobrar)}</span> por cobrar
                    {cuotasRojasCant > 0 && (
                      <> · {cuotasRojasCant} {cuotasRojasCant === 1 ? "cuota" : "cuotas"}</>
                    )}
                  </span>
                ) : (
                  <span>
                    <MontoOculto testId="kpi-por-cobrar-oculto" /> por cobrar
                    {" · "}
                    {cuotasRojasCant > 0
                      ? `${cuotasRojasCant} ${cuotasRojasCant === 1 ? "cuota en mora" : "cuotas en mora"}`
                      : "Operativo atletas"}
                  </span>
                )}
              </div>

              {puedeVer && (
                <span className="sr-only" data-testid="kpi-ingresos-variacion">
                  {variacion === null
                    ? "—"
                    : `${sube ? "sube" : "baja"} ${Math.abs(variacion)}% vs ${kpis.ingresos_mes_anterior_label}`}
                </span>
              )}
              <span className="sr-only">Ver flujo de ingresos</span>
            </div>

            {visibles.length > 0 && (
              <span className="sr-only">
                {visibles.map((n) => iniciales(n)).join(" ")}
                {extra > 0 ? ` +${extra}` : ""}
              </span>
            )}
          </>
        )}
      </KpiCard>

      {/* 2. Tarjeta 'Alumnos al día' (con altas/bajas del período) */}
      <KpiCard
        data-testid="kpi-activos"
        label="Alumnos al día"
        periodo="hoy"
        valueTestId="kpi-alumnos-al-dia"
        value={error ? "—" : displayActivos}
        error={error}
      >
        {error ? (
          <LineaError onRetry={onRetry} />
        ) : cargando ? (
          <Skeleton shape="text" />
        ) : (
          <p className="s-t-sec text-xs text-muted-foreground">
            +{altas} altas, −{bajas} {bajas === 1 ? "baja" : "bajas"}{" "}
            {LEYENDA_PERIODO[periodo] ?? "este mes"}
          </p>
        )}
      </KpiCard>

      {/* 3. Tarjeta 'Sin rutina' */}
      <KpiCard data-testid="kpi-sin-rutina" label="Sin rutina" periodo="hoy" value={error ? "—" : sinRutina} error={error}>
        {error ? (
          <LineaError onRetry={onRetry} />
        ) : (
          <div className="s-t-sec text-xs text-muted-foreground">
            {sinRutina > 0 ? (
              <>
                <span className="sr-only">{sinRutina} sin rutina · </span>
                <StudioButton
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={onAsignarClick}
                  aria-label="Asignar rutina a alumnos sin plan"
                >
                  Asignales una desde Rutinas
                </StudioButton>
              </>
            ) : (
              <span>Todos los alumnos con rutina asignada</span>
            )}
          </div>
        )}
      </KpiCard>

      {/* 4. Tarjeta 'Sin entrenar +7 días' */}
      <KpiCard
        data-testid="kpi-sin-entrenar"
        label="Sin entrenar"
        periodo="+7 días"
        value={error ? "—" : cargando ? <CifraCargando /> : sinEntrenarTotal}
        error={error}
        onClick={onSinEntrenarClick}
      >
        {error ? (
          <LineaError onRetry={onRetry} />
        ) : cargando ? (
          <Skeleton shape="text" />
        ) : (
          <p className="s-t-sec inline-flex items-center gap-1 text-xs text-muted-foreground">
            {sinEntrenarAlDia !== undefined ? (
              `${sinEntrenarAlDia} con cuota al día`
            ) : (
              <>
                Ver quiénes
                <ArrowRight className="s-ic s-ic-16" aria-hidden="true" />
              </>
            )}
          </p>
        )}
      </KpiCard>
    </div>
  );
}
