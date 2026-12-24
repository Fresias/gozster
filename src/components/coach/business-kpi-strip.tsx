import * as React from "react";
import { esCobroVencido, useCobrosStore } from "@/store/use-cobros-store";
import { claveDia } from "@/lib/hora-gimnasio";
import { mesCortoAr } from "@/lib/fechas-ar";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertCircle, ArrowRight } from "@/components/ui/icons-iniciales";
import { StudioButton, StudioKpi } from "@/components/coach/glass";
import { cn } from "@/lib/utils";
import {
  crearKpisNegocioVacios,
  type KpisNegocio,
  type KpisNegocioDatos,
  type TipoRangoPeriodo,
} from "@/lib/kpis-negocio";
import { MontoOculto } from "@/components/coach/monto-oculto";
import { formatearDinero, formatearPorcentaje, iniciales } from "@/lib/formato";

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
  /** Alumnos activos sin rutina. */
  sinRutina?: number;
  /** Faltan alumnos por leer: `sinRutina` es un mínimo («3+»), no el total. */
  sinRutinaParcial?: boolean;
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
  /** false: la base no informa cuotas a este usuario; ninguna cuenta de cuotas se calcula con esa falta. */
  veCuotas?: boolean;
  /**
   * GOZS-1389: todavía no hay KPIs (primera carga de la sesión). Las cifras que dependen de `kpis` se
   * muestran como hueco en vez de un 0 que se confunda con el cero real.
   */
  cargando?: boolean;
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
        No pudimos cargar los datos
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
      ) : null}
    </div>
  );
}

/** Franja de 4 KPIs de negocio según PDF Página 4: Cobrado, Alumnos al día, Sin rutina y Sin entrenar +7 días. */
export function BusinessKpiStrip({
  kpis: propKpis,
  sinEntrenarNombres: propSinEntrenarNombres = [],
  sinEntrenarAlDia,
  alumnosAlDia,
  sinRutina = 0,
  sinRutinaParcial = false,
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
  veCuotas = true,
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
  // Los ids vienen todos del servidor; los nombres, solo de los alumnos ya leídos.
  const sinEntrenarTotal = Math.max(sinEntrenarNombres.length, kpis.sin_entrenar_7d_ids?.length ?? 0);

  const storeCobros = useCobrosStore((s) => s.cobros);
  const storeCuotasFrescas = useCobrosStore((s) => s.cuotasFrescas);

  const cobradoMonto = kpis.ingresos_mes ?? kpis.cobrado ?? 0;
  const ingresosPresencial = kpis.ingresos_presencial ?? Math.round(cobradoMonto * 0.65);
  const ingresosOnline = kpis.ingresos_online ?? cobradoMonto - ingresosPresencial;
  // GOZS-1423: misma cuenta que el sidebar, el directorio y Cobros, sobre cuotas reales de esta carga:
  // la que pasa Inicio (dataset del layout o store hidratado) o el store si ya trae cuotas del servidor.
  // El RPC queda solo como respaldo sin cuotas a la vista.
  // Las de alumnos activos, como el monto. Sin permiso el store está vacío por RLS: vale la cuenta del RPC.
  const hoyIso = claveDia(new Date());
  const vencidas =
    storeCuotasFrescas && veCuotas
      ? storeCobros.filter((c) => c.alumnoActivo !== false && esCobroVencido(c, hoyIso))
      : null;
  // Nunca menos que las vencidas que se cuentan al lado.
  const totalACobrar = Math.max(
    kpis.a_cobrar ?? (kpis.porCobrar ?? 0) + (kpis.vencido ?? 0),
    vencidas?.reduce((n, c) => n + c.monto, 0) ?? 0,
  );
  const cuotasRojasCant: number =
    (veCuotas ? cuotasEnMora : undefined) ??
    vencidas?.length ??
    kpis.cobranza_vencidas ??
    0;
  const alumnosEnMora = veCuotas && cuotasEnMora !== undefined ? 0 : vencidas ? new Set(vencidas.map((c) => c.alumnoId)).size : kpis.alumnos_morosos;
  const textoVencidas =
    `${cuotasRojasCant} ${cuotasRojasCant === 1 ? "cuota vencida" : "cuotas vencidas"}` +
    // «Para revisar hoy» cuenta personas: acá van las dos cuentas para que no parezcan distintas.
    (alumnosEnMora ? ` de ${alumnosEnMora} ${alumnosEnMora === 1 ? "alumno" : "alumnos"}` : "");

  const visibles = sinEntrenarNombres.slice(0, 3);
  const extra = sinEntrenarNombres.length - visibles.length;
  const variacion = kpis.ingresos_variacion_pct;
  const sube = variacion !== null && variacion >= 0;

  const altas = kpis.altas_mes ?? 0;
  const bajas = kpis.bajas_mes ?? 0;
  const activosCount = kpis.alumnos_activos ?? 0;

  const alDiaCount = alumnosAlDia ?? activosCount;
  // Sin permiso de montos la base no informa la cuota: «0 de N» al día sería falso, así que van los activos.
  const displayActivos = !veCuotas
    ? `${totalAlumnos || activosCount}`
    : totalAlumnos && totalAlumnos > 0 ? `${alDiaCount} de ${totalAlumnos}` : `${alDiaCount}`;

  const mesBadge = periodo === "semana" ? "semana" : periodo === "trimestre" ? "trimestre" : mesCortoAr();

  return (
    <div
      data-testid="business-kpi-strip"
      className={cn("s-grilla-kpi grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4", className)}
    >
      {/* 1. Tarjeta 'Cobrado' (con por cobrar y cuotas) */}
      <StudioKpi
        testId="kpi-ingresos"
        destacado
        label="Cobrado"
        periodo={mesBadge}
        valueTestId="kpi-cobrado"
        value={
          cargando && puedeVer ? (
            <CifraCargando />
          ) : (
            <span data-testid="kpi-ingresos-total">
              {error ? "—" : !puedeVer ? <MontoOculto testId="kpi-cobrado-oculto" /> : formatearDinero(cobradoMonto)}
            </span>
          )
        }
        tone={error ? "muted" : "default"}
        // P04: en error la tarjeta deja de ser control; «Reintentar» queda fuera de cualquier control.
        onClick={error ? undefined : onIngresosClick}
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
                  {formatearDinero(ingresosPresencial)} presencial
                </span>
                <span>(funcional + boxeo)</span>
                <span>·</span>
                <span data-testid="kpi-ingresos-online">
                  {formatearDinero(ingresosOnline)} online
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
                    <span className="tabular-nums">{formatearDinero(totalACobrar)}</span> por cobrar
                    {cuotasRojasCant > 0 && (
                      <> · {textoVencidas}</>
                    )}
                  </span>
                ) : (
                  <span>
                    <MontoOculto testId="kpi-por-cobrar-oculto" /> por cobrar
                    {" · "}
                    {cuotasRojasCant > 0 ? textoVencidas : "Sin cuotas vencidas"}
                  </span>
                )}
              </div>

              {puedeVer && (
                <span className="sr-only" data-testid="kpi-ingresos-variacion">
                  {variacion === null
                    ? "—"
                    : `${sube ? "sube" : "baja"} ${formatearPorcentaje(Math.abs(variacion))} vs ${kpis.ingresos_mes_anterior_label}`}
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
      </StudioKpi>

      {/* 2. Tarjeta 'Alumnos al día' (con altas/bajas del período) */}
      <StudioKpi
        testId="kpi-activos"
        label={veCuotas ? "Alumnos al día" : "Alumnos activos"}
        periodo="hoy"
        valueTestId="kpi-alumnos-al-dia"
        value={error ? "—" : displayActivos}
        tone={error ? "muted" : "default"}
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
      </StudioKpi>

      {/* 3. Tarjeta 'Sin rutina' */}
      <StudioKpi
        testId="kpi-sin-rutina"
        label="Sin rutina"
        periodo="hoy"
        value={error || (sinRutinaParcial && !sinRutina) ? "—" : `${sinRutina}${sinRutinaParcial ? "+" : ""}`}
        tone={error ? "muted" : "default"}
      >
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
              <span>{sinRutinaParcial ? "Falta revisar alumnos" : "Todos los alumnos con rutina asignada"}</span>
            )}
          </div>
        )}
      </StudioKpi>

      {/* 4. Tarjeta 'Sin entrenar +7 días' */}
      <StudioKpi
        testId="kpi-sin-entrenar"
        label="Sin entrenar"
        periodo="+7 días"
        value={error ? "—" : cargando ? <CifraCargando /> : sinEntrenarTotal}
        tone={error ? "muted" : "default"}
        onClick={error ? undefined : onSinEntrenarClick}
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
      </StudioKpi>
    </div>
  );
}
