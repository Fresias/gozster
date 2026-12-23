import * as React from "react";
import { fechaDiaMes } from "@/lib/fechas-ar";
import { formatearNumero } from "@/lib/formato";

export interface GraficoUnRMProps {
  /** Una marca por sesión, de la más vieja a la más nueva. */
  puntos: { fecha: string; kg: number }[];
  ejercicio: string;
}

const ANCHO = 340;
const ALTO = 124;
const IZQ = 60;
const DER = 60;
const ARRIBA = 16;
const BASE = 100;

/** 1RM por sesión: la línea con su primera y su última marca escritas, y las dos fechas debajo. */
export function GraficoUnRM({ puntos, ejercicio }: GraficoUnRMProps) {
  const valores = puntos.map((p) => p.kg);
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  const rango = max - min || 1;
  const marcas = puntos.map((p, i) => ({
    x: Math.round((IZQ + (i / Math.max(1, puntos.length - 1)) * (ANCHO - IZQ - DER)) * 10) / 10,
    y: Math.round((BASE - 12 - ((p.kg - min) / rango) * (BASE - 12 - ARRIBA)) * 10) / 10,
  }));
  const primero = puntos[0];
  const ultimo = puntos[puntos.length - 1];
  const a = marcas[0];
  const b = marcas[marcas.length - 1];
  if (!primero || !ultimo || !a || !b) return null;
  const titulo = `1RM Epley por sesión · ${ejercicio}`;

  return (
    <div className="max-w-[340px]" data-testid="grafico-1rm-sesiones">
      <svg
        role="img"
        aria-label={`${titulo}: de ${formatearNumero(primero.kg)} kg a ${formatearNumero(ultimo.kg)} kg en ${puntos.length} sesiones`}
        viewBox={`0 0 ${ANCHO} ${ALTO}`}
        className="block h-auto w-full select-none"
        data-testid="sparkline-1rm-sesiones"
      >
        <title>{titulo}</title>
        <line x1={IZQ} x2={ANCHO - DER} y1={BASE} y2={BASE} className="stroke-border" strokeWidth={1} />
        <polyline
          fill="none"
          points={marcas.map((m) => `${m.x},${m.y}`).join(" ")}
          className="stroke-primary stroke-2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {marcas.map((m, i) => (
          <circle key={i} cx={m.x} cy={m.y} r={4} className="fill-primary stroke-card stroke-2" />
        ))}
        <g className="s-t-code" fontSize={12}>
          <text x={a.x - 10} y={a.y + 4} textAnchor="end" className="fill-subtle-foreground">
            {formatearNumero(primero.kg)} kg
          </text>
          <text x={b.x + 10} y={b.y + 4} className="fill-foreground">
            {formatearNumero(ultimo.kg)} kg
          </text>
          <text x={IZQ} y={ALTO - 6} className="fill-subtle-foreground">
            {fechaDiaMes(primero.fecha)}
          </text>
          <text x={ANCHO - DER} y={ALTO - 6} textAnchor="end" className="fill-subtle-foreground">
            {fechaDiaMes(ultimo.fecha)}
          </text>
        </g>
      </svg>
    </div>
  );
}
