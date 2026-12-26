"use client";

import * as React from "react";
import { Calendar, Check, CloudOff, Plus } from "@/components/ui/icons";
import { AgendaHueco } from "@/components/ui/agenda";
import { Chip, ChipButton } from "@/components/ui/chip";
import { NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import { ListRow } from "@/components/ui/list-row";
import { Skeleton } from "@/components/ui/skeleton";
import { TiraDias } from "@/components/ui/tira-dias";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import { claveDia, horaLocal } from "@/lib/clases";
import type { ProfesorClaseInfo, ReservaAgenda, VistaAgenda } from "@/store/use-clases-store";
import type { Clase } from "@/types/database.types";
import { rotuloDiaMes } from "./cabecera-agenda";
import { parseHoraMinutoLocal } from "./fechas-agenda";
import type { Agenda } from "./use-agenda";
import { useDeslizar } from "./use-deslizar";
import { useReloj } from "./use-reloj";

/** Spec GOZS-1750 §1: 1,2 px por minuto (60 min = 72 px); ningún bloque baja de 72 px. */
export const PX_POR_MIN = 1.2;
export const ALTO_MINIMO_CLASE = 72;
/** Tramo plegado: fila de 36 px con 6 de aire arriba y abajo. */
export const ALTO_PLEGADO = 48;
/** Se pliega cualquier hueco de 2 h o más sin clases. */
export const HUECO_PLEGABLE_MIN = 120;
const MIN_VISUAL = ALTO_MINIMO_CLASE / PX_POR_MIN; // 60 min

export type Segmento =
  | { tipo: "horas"; desde: number; hasta: number; y: number }
  | { tipo: "plegado"; desde: number; hasta: number; y: number };

export interface BloqueLinea {
  clase: Clase;
  inicioMin: number;
  finMin: number;
  top: number;
  alto: number;
  /** 0 o 1; `columnas` es 1 o 2 (solape por alto dibujado, no por minutos). */
  columna: number;
  columnas: number;
  /** Clases del mismo grupo que no entran en las 2 columnas (van en el chip «+N»). */
  ocultas: Clase[];
}

export interface LineaTiempo {
  segmentos: Segmento[];
  bloques: BloqueLinea[];
  horas: Array<{ min: number; y: number }>;
  alto: number;
  yDe: (min: number) => number;
}

const minutosDelDia = (iso: string) => {
  const { hora, minuto } = parseHoraMinutoLocal(iso);
  return hora * 60 + minuto;
};

/**
 * Arma la línea de tiempo: tramo visible de la hora de la primera clase a la hora (hacia arriba) del fin de la
 * última (incluye «ahora» si es hoy), huecos de 2 h o más plegados salvo los `expandidos`, posición vertical de
 * cada clase y columnas para las que se pisan en pantalla (máximo 2; el resto va al chip «+N»).
 */
export function armarLinea(
  clases: readonly Clase[],
  { expandidos = new Set<number>(), ahoraMin = null }: { expandidos?: ReadonlySet<number>; ahoraMin?: number | null } = {},
): LineaTiempo {
  const orden = [...clases]
    .map((clase) => {
      const inicioMin = minutosDelDia(clase.inicio);
      const dur = clase.duracion_minutos || 60;
      return { clase, inicioMin, finMin: inicioMin + dur, finVisual: inicioMin + Math.max(dur, MIN_VISUAL) };
    })
    .sort((a, b) => a.inicioMin - b.inicioMin || a.finMin - b.finMin);
  if (orden.length === 0) return { segmentos: [], bloques: [], horas: [], alto: 0, yDe: () => 0 };

  const conAhora = ahoraMin !== null && ahoraMin >= 0;
  const desde = Math.floor(Math.min(orden[0]!.inicioMin, conAhora ? ahoraMin! : Infinity) / 60) * 60;
  const ultimo = Math.max(...orden.map((o) => o.finVisual), conAhora ? ahoraMin! + 1 : 0);
  const hasta = Math.max(desde + 60, Math.ceil(ultimo / 60) * 60);

  // Tramos ocupados (por alto dibujado) y huecos plegables entre ellos, alineados a la hora.
  const ocupados: Array<[number, number]> = [];
  for (const o of orden) {
    const u = ocupados[ocupados.length - 1];
    if (u && o.inicioMin < u[1]) u[1] = Math.max(u[1], o.finVisual);
    else ocupados.push([o.inicioMin, o.finVisual]);
  }
  const libres: Array<[number, number]> = [];
  let cursor = desde;
  for (const [a, b] of ocupados) {
    if (a > cursor) libres.push([cursor, a]);
    cursor = Math.max(cursor, b);
  }
  if (hasta > cursor) libres.push([cursor, hasta]);

  const segmentos: Segmento[] = [];
  let y = 0;
  let c = desde;
  const empujar = (tipo: Segmento["tipo"], d: number, h: number) => {
    if (h <= d) return;
    segmentos.push({ tipo, desde: d, hasta: h, y });
    y += tipo === "horas" ? (h - d) * PX_POR_MIN : ALTO_PLEGADO;
  };
  for (const [a, b] of libres) {
    const fa = Math.ceil(a / 60) * 60;
    const fb = Math.floor(b / 60) * 60;
    if (fb - fa < HUECO_PLEGABLE_MIN || expandidos.has(fa)) continue;
    empujar("horas", c, fa);
    empujar("plegado", fa, fb);
    c = fb;
  }
  empujar("horas", c, hasta);

  const yDe = (min: number) => {
    for (const s of segmentos) {
      if (s.tipo === "horas" && min <= s.hasta) return s.y + Math.max(0, min - s.desde) * PX_POR_MIN;
      if (s.tipo === "plegado" && min < s.hasta) return s.y + ALTO_PLEGADO / 2;
    }
    return y;
  };

  const horas: LineaTiempo["horas"] = [];
  for (const s of segmentos) {
    if (s.tipo !== "horas") continue;
    for (let h = Math.ceil(s.desde / 60) * 60; h <= s.hasta; h += 60) {
      if (!horas.some((x) => x.min === h)) horas.push({ min: h, y: yDe(h) });
    }
  }

  // Grupos que se pisan en pantalla: columnas 0/1; desde la tercera simultánea, al chip «+N».
  const bloques: BloqueLinea[] = [];
  let grupo: typeof orden = [];
  let finGrupo = -1;
  const cerrarGrupo = () => {
    const finCol: number[] = [];
    const ocultas: Clase[] = [];
    const delGrupo: BloqueLinea[] = [];
    for (const o of grupo) {
      let col = finCol.findIndex((f) => f <= o.inicioMin);
      if (col === -1) col = finCol.length;
      if (col >= 2) {
        ocultas.push(o.clase);
        continue;
      }
      finCol[col] = o.finVisual;
      const dur = o.finMin - o.inicioMin;
      delGrupo.push({
        clase: o.clase,
        inicioMin: o.inicioMin,
        finMin: o.finMin,
        top: Math.round(yDe(o.inicioMin)),
        alto: Math.round(Math.max(ALTO_MINIMO_CLASE, dur * PX_POR_MIN)),
        columna: col,
        columnas: 1,
        ocultas: [],
      });
    }
    const columnas = Math.min(2, finCol.length);
    delGrupo.forEach((b) => (b.columnas = columnas));
    if (ocultas.length > 0) delGrupo[delGrupo.length - 1]!.ocultas = ocultas;
    bloques.push(...delGrupo);
    grupo = [];
  };
  for (const o of orden) {
    if (grupo.length > 0 && o.inicioMin >= finGrupo) cerrarGrupo();
    grupo.push(o);
    finGrupo = Math.max(grupo.length === 1 ? 0 : finGrupo, o.finVisual);
  }
  cerrarGrupo();

  return { segmentos, bloques, horas, alto: Math.round(y), yDe };
}

/** «8 h sin clases». */
export function textoHueco(minutos: number): string {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return `${[h > 0 ? `${h} h` : "", m > 0 ? `${m} min` : ""].filter(Boolean).join(" ")} sin clases`;
}

const aHora = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

function sumarDias(clave: string, n: number): string {
  return claveDia(new Date(new Date(`${clave}T12:00:00-03:00`).getTime() + n * 86_400_000));
}

const VISTAS: Array<{ value: VistaAgenda; label: string; testId: string }> = [
  { value: "dia", label: "Día", testId: "view-day-btn" },
  { value: "semana", label: "Semana", testId: "view-week-btn" },
  { value: "mes", label: "Mes", testId: "view-month-btn" },
];

interface LineaTiempoDiaProps {
  agenda: Agenda;
  /** Primera lectura del rango: no se dice «sin clases» antes de saberlo. */
  cargando: boolean;
  reservas: readonly ReservaAgenda[];
  profesoresPorClase: Readonly<Record<string, ProfesorClaseInfo[]>>;
  abrirCrearClase: (dia: string) => void;
}

/**
 * GOZS-1748 · Vista Día en el celular (spec GOZS-1750 §1 y §3): cabecera, Día/Semana/Mes y tira de 7 días fijas,
 * línea de tiempo posicional (1,2 px/min, mínimo 72 px), horas vacías de 2 h o más plegadas, línea de «ahora»
 * detrás de los bloques y scroll a la próxima clase. Se cambia de día deslizando de lado. Tocar una clase abre
 * la hoja inferior (`HojaClaseDia`).
 */
export function LineaTiempoDia({ agenda, cargando, reservas, profesoresPorClase, abrirCrearClase }: LineaTiempoDiaProps) {
  const {
    vista,
    setVista,
    dia,
    hoy,
    ahoraFijoMs,
    diasSemana,
    clasesSemana,
    feriados,
    delDia,
    ocupacion,
    elegirClase,
    irADia,
    irAHoy,
    isOnline,
    seleccionada,
    sheetDetalleAbierto,
  } = agenda;
  const esHoy = dia === hoy;
  const ahoraMin = useReloj((ms) => (esHoy ? minutosDelDia(new Date(ms).toISOString()) : -1), ahoraFijoMs);

  // Los tramos expandidos quedan así hasta cambiar de día.
  const [expandidos, setExpandidos] = React.useState<{ dia: string; inicios: Set<number> }>({ dia, inicios: new Set() });
  const inicios = expandidos.dia === dia ? expandidos.inicios : null;
  const linea = React.useMemo(
    () => armarLinea(delDia, { expandidos: inicios ?? undefined, ahoraMin: esHoy ? ahoraMin : null }),
    [delDia, inicios, esHoy, ahoraMin],
  );

  const deslizar = useDeslizar((direccion) => {
    if (direccion === "izquierda") irADia(sumarDias(dia, 1));
    else if (direccion === "derecha") irADia(sumarDias(dia, -1));
  });

  // Puntos de la tira: una marca por disciplina con clases (no canceladas) ese día.
  const puntos = React.useMemo(() => {
    const r: Record<string, Array<"funcional" | "boxeo">> = {};
    for (const c of clasesSemana) {
      if (c.estado === "CANCELADA") continue;
      const k = claveDia(c.inicio);
      const act = c.actividad === "FUNCIONAL" ? "funcional" : "boxeo";
      if (!(r[k] ??= []).includes(act)) r[k]!.push(act);
    }
    for (const k of Object.keys(r)) r[k]!.sort();
    return r;
  }, [clasesSemana]);

  // Próxima clase (o la que está en curso): la vista arranca ahí, una sola vez por día abierto.
  const proxima = esHoy
    ? linea.bloques.find((b) => b.clase.estado !== "CANCELADA" && b.finMin > ahoraMin)?.clase.id ?? null
    : null;
  const tarjetas = React.useRef(new Map<string, HTMLElement>());
  const diaDesplazado = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!proxima || diaDesplazado.current === dia) return;
    diaDesplazado.current = dia;
    tarjetas.current.get(proxima)?.scrollIntoView?.({ block: "center" });
  }, [dia, proxima]);

  const canceladas = delDia.filter((c) => c.estado === "CANCELADA").length;
  const subtitulo =
    cargando && delDia.length === 0
      ? "Cargando…"
      : delDia.length === 0
        ? "Sin clases"
        : [
            plural(delDia.length, "clase", "clases"),
            canceladas > 0 ? plural(canceladas, "cancelada", "canceladas") : "",
            !isOnline ? "guardadas" : "",
          ]
            .filter(Boolean)
            .join(" · ");
  const feriado = feriados[dia];
  const abierta = sheetDetalleAbierto ? seleccionada?.id : null;

  return (
    <div className="s-agenda-linea" data-testid="agenda-linea-dia">
      <div className="s-agenda-linea__cab">
        <div className="s-agenda-linea__titulos">
          <h2 className="s-agenda-linea__titulo">{rotuloDiaMes(dia, diasSemana)}</h2>
          <p className="s-agenda-linea__sub" data-testid="agenda-linea-subtitulo">
            {subtitulo}
          </p>
        </div>
        {!esHoy && (
          <StudioButton type="button" variant="outline" className="s-agenda-linea__hoy" onClick={irAHoy} data-testid="today-btn" aria-label="Ir a la fecha de hoy">
            Hoy
          </StudioButton>
        )}
      </div>

      <div className="s-agenda-linea__fija">
        <StudioTabs<VistaAgenda> value={vista} onChange={setVista} aria-label="Vistas de agenda" options={VISTAS} />
        <TiraDias dias={diasSemana} seleccionado={dia} hoy={hoy} feriados={feriados} puntos={puntos} onSeleccionar={irADia} />
      </div>

      {!isOnline && (
        <p role="status" className="s-agenda-linea__offline" data-testid="agenda-offline-banner">
          <CloudOff className="s-ic s-ic-16" aria-hidden="true" />
          Sin conexión · datos guardados
        </p>
      )}
      {feriado && (
        <p role="note" className="s-agenda-linea__feriado" data-testid="feriado-banner">
          <Calendar className="s-ic s-ic-16" aria-hidden="true" />
          Feriado: {feriado.nombre}. Sin clases por defecto; podés agregar una clase manual.
        </p>
      )}

      <div className="s-agenda-linea__lista" key={dia} aria-busy={cargando && delDia.length === 0 ? "true" : undefined} {...deslizar}>
        {cargando && delDia.length === 0 ? (
          <div className="s-agenda-linea__esqueleto" data-testid="agenda-linea-cargando">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="s-agenda-linea__esq" />
            ))}
          </div>
        ) : delDia.length === 0 ? (
          <div className="s-agenda-linea__vacio" data-testid="agenda-linea-vacia">
            <span className="s-agenda-linea__vacio-ic" aria-hidden="true">
              <Calendar className="s-ic s-ic-24" />
            </span>
            <p className="s-agenda-linea__vacio-tit">Sin clases este día</p>
            <p className="s-agenda-linea__vacio-txt">Agendá una clase o mirá otro día de la semana.</p>
            <StudioButton type="button" onClick={() => abrirCrearClase(dia)} disabled={!isOnline} data-testid="agenda-linea-vacia-crear">
              <Plus className="s-ic s-ic-16" aria-hidden="true" />
              Nueva clase
            </StudioButton>
          </div>
        ) : (
          <div className="s-agenda-linea__lienzo" style={{ height: `${linea.alto}px` }} data-testid="agenda-linea-lienzo">
            {linea.horas.map((h) => (
              <div key={h.min} className="s-agenda-linea__hora" style={{ top: `${Math.round(h.y)}px` }} aria-hidden="true">
                <span>{aHora(h.min)}</span>
              </div>
            ))}
            {linea.segmentos.map((s) =>
              s.tipo === "plegado" ? (
                <AgendaHueco
                  key={`plegado-${s.desde}`}
                  className="s-agenda-linea__plegado"
                  style={{ top: `${Math.round(s.y)}px` }}
                  aria-expanded={false}
                  onClick={() => setExpandidos({ dia, inicios: new Set([...(inicios ?? []), s.desde]) })}
                  data-testid="agenda-linea-hueco"
                >
                  <Calendar className="s-ic s-ic-16" aria-hidden="true" />
                  <span>{textoHueco(s.hasta - s.desde)} · tocar para ver</span>
                </AgendaHueco>
              ) : null,
            )}
            {esHoy && (
              <div
                className="s-agenda-linea__ahora"
                style={{ top: `${Math.round(linea.yDe(ahoraMin))}px` }}
                data-testid="agenda-linea-ahora"
                role="img"
                aria-label={`Ahora, ${aHora(ahoraMin)}`}
              >
                <span className="s-agenda-linea__ahora-hora" aria-hidden="true">
                  {aHora(ahoraMin)}
                </span>
              </div>
            )}
            {linea.bloques.map((b) => (
              <BloqueClase
                key={b.clase.id}
                bloque={b}
                ocupados={ocupacion(b.clase.id)}
                enEspera={reservas.filter((r) => r.clase_id === b.clase.id && r.estado === "EN_ESPERA").length}
                profesor={profesoresPorClase[b.clase.id]?.[0]?.nombre_completo?.split(" ")[0] ?? null}
                ahoraMin={esHoy ? ahoraMin : null}
                seleccionada={abierta === b.clase.id}
                onSelect={(id) => elegirClase(id, "dia")}
                refTarjeta={(el) => {
                  if (el) tarjetas.current.set(b.clase.id, el);
                  else tarjetas.current.delete(b.clase.id);
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface BloqueClaseProps {
  bloque: BloqueLinea;
  ocupados: number;
  enEspera: number;
  profesor: string | null;
  ahoraMin: number | null;
  seleccionada: boolean;
  onSelect: (id: string) => void;
  refTarjeta: (el: HTMLElement | null) => void;
}

/** Estado del bloque (spec §1 y §3), en orden de prioridad. */
export function estadoBloque(
  clase: Clase,
  inicioMin: number,
  finMin: number,
  ahoraMin: number | null,
): "cancelada" | "en-curso" | "finalizada" | undefined {
  if (clase.estado === "CANCELADA") return "cancelada";
  if (ahoraMin === null) return undefined;
  if (ahoraMin >= finMin) return "finalizada";
  if (ahoraMin >= inicioMin) return "en-curso";
  return undefined;
}

function BloqueClase({ bloque, ocupados, enEspera, profesor, ahoraMin, seleccionada, onSelect, refTarjeta }: BloqueClaseProps) {
  const { clase, inicioMin, finMin, top, alto, columna, columnas, ocultas } = bloque;
  const estado = estadoBloque(clase, inicioMin, finMin, ahoraMin);
  const nombre = NOMBRE_ACTIVIDAD[clase.actividad];
  const capacidad = clase.capacidad;
  const horario = `${aHora(inicioMin)}–${aHora(finMin)}`;

  let meta: React.ReactNode;
  if (estado === "cancelada") meta = <Chip>Cancelada</Chip>;
  else if (estado === "en-curso") meta = <Chip variant="success">En curso</Chip>;
  else if (estado === "finalizada") meta = <Chip icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}>Finalizada</Chip>;
  else if (capacidad !== null && ocupados > capacidad) meta = <Chip variant="error">Sobrecupo {ocupados}/{capacidad}</Chip>;
  else if (capacidad !== null && ocupados === capacidad)
    meta = <Chip variant="warning">{enEspera > 0 ? `Llena · ${enEspera} espera` : "Llena"}</Chip>;
  else meta = <span className="s-agenda-linea__cupos">{capacidad !== null ? `${ocupados}/${capacidad}` : plural(ocupados, "anotado", "anotados")}</span>;

  const sufijo = estado === "cancelada" ? ", Cancelada" : estado === "en-curso" ? ", en curso" : estado === "finalizada" ? ", finalizada" : "";
  return (
    <>
      <ListRow
        ref={refTarjeta}
        onClick={() => onSelect(clase.id)}
        aria-haspopup="dialog"
        aria-pressed={seleccionada}
        // Mismo comienzo que el bloque de la grilla y la fila de la Semana (lo usan los E2E).
        aria-label={`${nombre}, ${horaLocal(clase.inicio)}, ${ocupados} de ${capacidad ?? "sin límite"} cupos${sufijo}`}
        className="s-agenda-linea__bloque"
        style={{ top: `${top}px`, height: `${alto}px` }}
        data-actividad={clase.actividad === "FUNCIONAL" ? "funcional" : "boxeo"}
        data-estado={estado}
        data-columnas={columnas > 1 ? String(columnas) : undefined}
        data-columna={columnas > 1 ? String(columna) : undefined}
        data-testid="class-block-card"
        title={<span className="s-agenda-linea__nombre">{nombre}</span>}
        detail={
          <span className="s-agenda-linea__hora-clase">
            {columnas > 1 || !profesor ? horario : `${horario} · ${profesor}`}
          </span>
        }
        meta={meta}
      />
      {ocultas.length > 0 && (
        <ChipButton
          className="s-agenda-linea__mas"
          style={{ top: `${top + alto - 30}px` }}
          onClick={() => onSelect(ocultas[0]!.id)}
          aria-label={`${ocultas.length} clase${ocultas.length === 1 ? "" : "s"} más a la misma hora`}
          data-testid="agenda-linea-mas"
        >
          +{ocultas.length}
        </ChipButton>
      )}
    </>
  );
}
