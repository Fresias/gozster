"use client";

import * as React from "react";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
// GOZS-1698: import directo, no por el índice: el índice va en el JS inicial de /studio (ADR-007 T03).
import { StudioAccordion } from "@/components/coach/glass/studio-accordion";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import {
  agruparPorEjercicio,
  agruparSeriesDeSesion,
  textoSerie,
  type EjercicioAgrupado,
  type SerieRegistro,
} from "@/lib/registro-agrupado";
import { formatearNumero } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { HistoricalLoadEntry } from "@/types/historial";
import { diaSemanaCorto, fechaCorta } from "@/lib/fechas-ar";

/**
 * GOZS-1698 · Registro de la ficha agrupado (diseño B de GOZS-1697, acordeón por ejercicio).
 * Agrupa en el cliente lo que la ficha ya tiene: sin consultas nuevas (ADR-007).
 */
export interface RegistroAgrupadoProps {
  /** Sesiones ya filtradas por rutina. */
  entries: HistoricalLoadEntry[];
  /** Sesiones sin filtrar: distingue «todavía no hay registros» de «el filtro no trae nada». */
  totalSinFiltro: number;
  /** Quita el filtro de rutina («Ver todas»). */
  onVerTodas?: () => void;
}

type Vista = "EJERCICIO" | "SESION";

/** Sesiones visibles por ejercicio antes de «Ver N más»: 5 en notebook, 3 en móvil. */
const SESIONES_ESCRITORIO = 5;
const SESIONES_MOVIL = 3;
/** Con 30 ejercicios o más se muestran los 10 primeros y «Ver todos». */
const UMBRAL_EJERCICIOS = 30;
const EJERCICIOS_INICIALES = 10;

const kg = (n: number) => `${formatearNumero(n)} kg`;

const TACTIL = "[touch-action:manipulation] [-webkit-tap-highlight-color:transparent]";

function ChipSerie({ serie }: { serie: SerieRegistro }) {
  return (
    <Chip variant="outline" className="font-mono text-xs font-semibold tabular-nums">
      {textoSerie(serie)}
      {serie.rpe_real ? <span className="num text-[var(--s-fg-2)]">@{formatearNumero(Number(serie.rpe_real))}</span> : null}
    </Chip>
  );
}

/** Mini-línea del peso máximo por sesión (SVG inline, sin librería de gráficos). */
function MiniLinea({ valores, ancho, className }: { valores: number[]; ancho: number; className?: string }) {
  if (valores.length === 0) return null;
  const alto = 28;
  const pad = 4;
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  const rango = max - min || 1;
  const pts = valores.map((v, i) => {
    const x = valores.length === 1 ? ancho - pad : pad + (i * (ancho - 2 * pad)) / (valores.length - 1);
    const y = max === min ? alto / 2 : alto - pad - ((v - min) * (alto - 2 * pad)) / rango;
    return [x, y] as const;
  });
  const ultimo = pts[pts.length - 1]!;
  return (
    <svg
      role="img"
      aria-label="Evolución del peso máximo"
      width={ancho}
      height={alto}
      viewBox={`0 0 ${ancho} ${alto}`}
      className={cn("shrink-0", className)}
    >
      {pts.length > 1 ? (
        <polyline
          points={pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}
          fill="none"
          stroke="var(--s-fg)"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ) : null}
      <circle cx={ultimo[0]} cy={ultimo[1]} r={4} fill="var(--s-fg)" />
    </svg>
  );
}

function EncabezadoEjercicio({ ej }: { ej: EjercicioAgrupado }) {
  const n = ej.sesiones.length;
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-bold text-[var(--s-fg)]">{ej.nombre}</span>
        <span className="block text-xs text-[var(--s-fg-3)]">
          {n} {n === 1 ? "sesión" : "sesiones"}
          {ej.mejorPeso !== null ? ` · mejor ${kg(ej.mejorPeso)}` : ""}
          <span className="max-sm:hidden"> · última {fechaCorta(ej.ultimaFecha)}</span>
        </span>
      </span>
      {/* En celular el renglón no da para la línea: queda la cifra. */}
      <MiniLinea valores={ej.evolucion} ancho={110} className="max-sm:hidden" />
      {ej.ultimoPeso !== null ? (
        <span className="shrink-0 font-mono text-base font-bold tabular-nums text-[var(--s-fg)]">{kg(ej.ultimoPeso)}</span>
      ) : null}
    </span>
  );
}

function SesionesDeEjercicio({ ej }: { ej: EjercicioAgrupado }) {
  const [todas, setTodas] = React.useState(false);
  const total = ej.sesiones.length;
  const visibles = todas ? ej.sesiones : ej.sesiones.slice(0, SESIONES_ESCRITORIO);
  const restoEscritorio = total - SESIONES_ESCRITORIO;
  const restoMovil = total - SESIONES_MOVIL;
  return (
    <div className="divide-y divide-[var(--s-line)]">
      {visibles.map((s, i) => (
        <div
          key={s.sesionId}
          data-testid="registro-sesion-fila"
          className={cn(
            "flex items-start gap-3 px-3 py-2",
            // En móvil se ven 3 sesiones hasta pulsar «Ver N más».
            !todas && i >= SESIONES_MOVIL && "max-sm:hidden",
          )}
        >
          <span className="w-[78px] shrink-0 pt-0.5 font-mono text-xs tabular-nums text-[var(--s-fg-2)] sm:w-[110px]">
            {fechaCorta(s.fecha)}
          </span>
          <span className="flex flex-wrap gap-1.5">
            {s.series.map((serie, k) => (
              <ChipSerie key={serie.id || k} serie={serie} />
            ))}
          </span>
        </div>
      ))}
      {!todas && restoMovil > 0 ? (
        <div className={cn("px-3 py-1", restoEscritorio <= 0 && "sm:hidden")}>
          <StudioButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setTodas(true)}
            className={cn("min-h-11 [@media(pointer:coarse)]:min-h-12", TACTIL)}
          >
            <span className="sm:hidden">Ver {restoMovil} más</span>
            {restoEscritorio > 0 ? <span className="max-sm:hidden">Ver {restoEscritorio} más</span> : null}
          </StudioButton>
        </div>
      ) : null}
    </div>
  );
}

function PorEjercicio({ entries }: { entries: HistoricalLoadEntry[] }) {
  const ejercicios = React.useMemo(() => agruparPorEjercicio(entries), [entries]);
  const [verTodos, setVerTodos] = React.useState(false);
  const recortar = ejercicios.length >= UMBRAL_EJERCICIOS && !verTodos;
  const visibles = recortar ? ejercicios.slice(0, EJERCICIOS_INICIALES) : ejercicios;
  const primero = ejercicios[0]?.id;
  return (
    <div className="space-y-2">
      <StudioAccordion
        // Con vidrio la caja se ajusta al contenido: sin ancho propio, el ejercicio abierto quedaba en blanco.
        className="w-full"
        // Si el filtro cambia el primer ejercicio, el acordeón vuelve a abrir el nuevo primero.
        key={primero ?? "vacio"}
        aria-label="Registros por ejercicio"
        defaultValue={primero ? [primero] : []}
        items={visibles.map((ej) => ({
          value: ej.id,
          "data-testid": `registro-ejercicio-${ej.id}`,
          trigger: <EncabezadoEjercicio ej={ej} />,
          content: <SesionesDeEjercicio ej={ej} />,
        }))}
      />
      {recortar ? (
        <StudioButton type="button" variant="outline" size="sm" onClick={() => setVerTodos(true)}>
          Ver todos ({ejercicios.length})
        </StudioButton>
      ) : null}
    </div>
  );
}

/** «Por sesión»: la tarjeta de siempre, con un renglón por ejercicio para que no se intercalen. */
function PorSesion({ entries }: { entries: HistoricalLoadEntry[] }) {
  return (
    <div className="space-y-3">
      {entries.map((entry, idx) => {
        const fechaStr = `${diaSemanaCorto(entry.sesion.fecha)} ${fechaCorta(entry.sesion.fecha)}`;
        const filas = agruparSeriesDeSesion(entry.series);
        return (
          <Card key={entry.sesion.id || `ses-${idx}`} className="border-border" data-testid="registro-sesion-tarjeta">
            <CardHeader className="py-3 px-4 border-b border-border bg-muted">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-foreground">{fechaStr}</span>
                  {entry.plan?.nombre && (
                    <Badge variant="outline" className="text-xs font-normal">
                      {entry.plan.nombre}
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-3 text-xs text-muted-foreground font-mono">
                  {Boolean(entry.sesion.duracion_minutos && entry.sesion.duracion_minutos > 0) && (
                    <span>{entry.sesion.duracion_minutos} min</span>
                  )}
                  <span className="font-semibold text-foreground">{entry.series.length} series registradas</span>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0 divide-y divide-[var(--s-line)]">
              {filas.map((fila) => (
                <div key={fila.id} data-testid="registro-sesion-ejercicio" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2">
                  <span className="w-full truncate text-sm font-semibold text-foreground sm:w-48" title={fila.nombre}>
                    {fila.nombre}
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {fila.series.map((serie, k) => (
                      <ChipSerie key={serie.id || k} serie={serie} />
                    ))}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

export function RegistroAgrupado({ entries, totalSinFiltro, onVerTodas }: RegistroAgrupadoProps) {
  const [vista, setVista] = React.useState<Vista>("EJERCICIO");

  if (totalSinFiltro === 0) {
    return (
      <div
        data-testid="registro-vacio"
        className="rounded-lg border border-dashed border-[var(--s-line-strong)] px-4 py-10 text-center"
      >
        <p className="text-sm font-bold text-[var(--s-fg)]">Todavía no hay registros</p>
        <p className="mt-1 text-xs text-[var(--s-fg-3)]">
          Cuando el alumno complete su primera sesión, vas a ver acá cada ejercicio con su evolución.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <StudioTabs
        value={vista}
        onChange={setVista}
        aria-label="Agrupar registros"
        data-testid="registro-vista"
        options={[
          { value: "EJERCICIO", label: "Por ejercicio" },
          { value: "SESION", label: "Por sesión" },
        ]}
      />
      {entries.length === 0 ? (
        <div
          data-testid="registro-filtro-vacio"
          className="rounded-lg border border-dashed border-[var(--s-line-strong)] px-4 py-10 text-center"
        >
          <p className="text-sm text-[var(--s-fg-3)]">No hay sesiones registradas para este filtro de rutina.</p>
          {onVerTodas ? (
            <StudioButton type="button" variant="outline" size="sm" className="mt-3" onClick={onVerTodas}>
              Ver todas
            </StudioButton>
          ) : null}
        </div>
      ) : vista === "EJERCICIO" ? (
        <PorEjercicio entries={entries} />
      ) : (
        <PorSesion entries={entries} />
      )}
    </div>
  );
}
