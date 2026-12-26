"use client";

import * as React from "react";
import { Calendar } from "@/components/ui/icons";
import { Alert } from "@/components/ui/alert";
import { ListRow } from "@/components/ui/list-row";
import { StudioButton } from "@/components/coach/glass";
import { DaysStrip, NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import { claveDia, horaLocal } from "@/lib/clases";
import type { Clase } from "@/types/database.types";
import { parseHoraMinutoLocal } from "./fechas-agenda";
import type { Agenda } from "./use-agenda";
import { useDeslizar } from "./use-deslizar";
import { useReloj } from "./use-reloj";

/** Alto de una hora de clase. Una clase de 30 min daría 48 px: por eso el mínimo de 72. */
export const PX_POR_HORA = 96;
export const ALTO_MINIMO_CLASE = 72;
/** Un hueco más corto que esto entre dos clases no se marca (clases seguidas). */
const HUECO_MINIMO_MIN = 15;

export type TramoLinea =
  | { tipo: "clase"; clase: Clase; inicioMin: number; finMin: number; alto: number }
  | { tipo: "hueco"; inicioMin: number; finMin: number };

const minutosDelDia = (iso: string) => {
  const { hora, minuto } = parseHoraMinutoLocal(iso);
  return hora * 60 + minuto;
};

/**
 * Las clases del día en orden, con su alto proporcional a la duración (mínimo 72 px) y las horas sin clases
 * entre una y otra plegadas en un separador. Las clases que se pisan van una debajo de la otra.
 */
export function armarLineaTiempo(clases: readonly Clase[]): TramoLinea[] {
  const orden = [...clases].sort((a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime());
  const tramos: TramoLinea[] = [];
  let finAnterior: number | null = null;
  for (const clase of orden) {
    const inicioMin = minutosDelDia(clase.inicio);
    const duracion = clase.duracion_minutos || 60;
    const finMin = inicioMin + duracion;
    if (finAnterior !== null && inicioMin - finAnterior >= HUECO_MINIMO_MIN) {
      tramos.push({ tipo: "hueco", inicioMin: finAnterior, finMin: inicioMin });
    }
    tramos.push({
      tipo: "clase",
      clase,
      inicioMin,
      finMin,
      alto: Math.max(ALTO_MINIMO_CLASE, Math.round((duracion / 60) * PX_POR_HORA)),
    });
    finAnterior = Math.max(finAnterior ?? finMin, finMin);
  }
  return tramos;
}

/** 180 → «3 h sin clases»; 90 → «1 h 30 min sin clases»; 45 → «45 min sin clases». */
export function textoHueco(minutos: number): string {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  const partes = [h > 0 ? `${h} h` : "", m > 0 ? `${m} min` : ""].filter(Boolean);
  return `${partes.join(" ")} sin clases`;
}

const aHora = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

function sumarDias(clave: string, n: number): string {
  return claveDia(new Date(new Date(`${clave}T12:00:00-03:00`).getTime() + n * 86_400_000));
}

interface LineaTiempoDiaProps {
  agenda: Agenda;
  /** Primera lectura del rango: no se dice «sin clases» antes de saberlo. */
  cargando: boolean;
}

/**
 * GOZS-1748 · Vista Día en el celular: línea de tiempo (opción B). Tira de 7 días fija arriba, clases con alto
 * proporcional (nunca cortadas), horas vacías plegadas, línea de «ahora» si el día es hoy y scroll a la
 * próxima clase. Se cambia de día deslizando; «Hoy» aparece solo si no se está en hoy. Tocar una clase abre
 * la hoja inferior con los anotados (bottom sheet, opción C).
 */
export function LineaTiempoDia({ agenda, cargando }: LineaTiempoDiaProps) {
  const { dia, hoy, ahoraFijoMs, diasSemana, feriados, delDia, ocupacion, elegirClase, irADia, irAHoy } = agenda;
  const esHoy = dia === hoy;
  const tramos = React.useMemo(() => armarLineaTiempo(delDia), [delDia]);
  const ahoraMin = useReloj((ms) => (esHoy ? minutosDelDia(new Date(ms).toISOString()) : -1), ahoraFijoMs);

  const deslizar = useDeslizar((direccion) => {
    if (direccion === "izquierda") irADia(sumarDias(dia, 1));
    else if (direccion === "derecha") irADia(sumarDias(dia, -1));
  });

  // Próxima clase (o la que está en curso): la vista arranca ahí. Una sola vez por día abierto.
  const proxima = esHoy
    ? tramos.find((t) => t.tipo === "clase" && t.clase.estado !== "CANCELADA" && t.finMin > ahoraMin)
    : undefined;
  const proximaId = proxima?.tipo === "clase" ? proxima.clase.id : null;
  const tarjetas = React.useRef(new Map<string, HTMLElement>());
  const diaDesplazado = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!proximaId || diaDesplazado.current === dia) return;
    diaDesplazado.current = dia;
    tarjetas.current.get(proximaId)?.scrollIntoView?.({ block: "center" });
  }, [dia, proximaId]);

  // La línea de «ahora» va en el primer tramo que todavía no terminó; si todos terminaron, al final.
  const tramoAhora = esHoy ? tramos.findIndex((t) => t.finMin > ahoraMin) : -1;
  const lineaAhora = (
    <div className="s-agenda-linea__ahora" data-testid="agenda-linea-ahora" role="img" aria-label={`Ahora, ${aHora(ahoraMin)}`}>
      <span className="s-agenda-linea__ahora-hora" aria-hidden="true">{aHora(ahoraMin)}</span>
    </div>
  );

  const feriado = feriados[dia];

  return (
    <div className="s-agenda-linea" data-testid="agenda-linea-dia">
      <div className="s-agenda-linea__fija">
        <DaysStrip dias={diasSemana} seleccionado={dia} hoy={hoy} feriados={feriados} onSeleccionar={irADia} />
        {!esHoy && (
          <StudioButton
            type="button"
            variant="outline"
            className="s-agenda-linea__hoy"
            onClick={irAHoy}
            data-testid="today-btn"
            aria-label="Ir a la fecha de hoy"
          >
            Hoy
          </StudioButton>
        )}
      </div>

      {feriado && (
        <Alert role="note" icon={<Calendar className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />} data-testid="feriado-banner">
          Feriado: {feriado.nombre}. Sin clases por defecto; podés agregar una clase manual.
        </Alert>
      )}

      <div className="s-agenda-linea__lista" {...deslizar}>
        {cargando && delDia.length === 0 ? (
          <p role="status" aria-busy="true" className="s-agenda-linea__vacio" data-testid="agenda-linea-cargando">
            Cargando clases del día…
          </p>
        ) : tramos.length === 0 ? (
          <p className="s-agenda-linea__vacio" data-testid="agenda-linea-vacia">
            No hay clases este día.
          </p>
        ) : (
          <ol className="s-agenda-linea__tramos" aria-label="Clases del día">
            {tramos.map((t, i) => {
              const conAhora = i === tramoAhora;
              if (t.tipo === "hueco") {
                return (
                  <li key={`hueco-${t.inicioMin}`} className="s-agenda-linea__hueco" data-testid="agenda-linea-hueco">
                    <span>{textoHueco(t.finMin - t.inicioMin)}</span>
                    {conAhora && lineaAhora}
                  </li>
                );
              }
              const enClase = conAhora && ahoraMin >= t.inicioMin;
              return (
                <li key={t.clase.id} className="s-agenda-linea__item">
                  <span className="s-agenda-linea__inicio" aria-hidden="true">{aHora(t.inicioMin)}</span>
                  <TarjetaClase
                    tramo={t}
                    ocupados={ocupacion(t.clase.id)}
                    terminada={esHoy && t.finMin <= ahoraMin}
                    onSelect={() => elegirClase(t.clase.id, "dia")}
                    refTarjeta={(el) => {
                      if (el) tarjetas.current.set(t.clase.id, el);
                      else tarjetas.current.delete(t.clase.id);
                    }}
                  />
                  {conAhora && (
                    <div
                      className="s-agenda-linea__ahora-capa"
                      style={{ top: `${enClase ? Math.round(((ahoraMin - t.inicioMin) / (t.finMin - t.inicioMin)) * t.alto) : 0}px` }}
                    >
                      {lineaAhora}
                    </div>
                  )}
                </li>
              );
            })}
            {esHoy && tramoAhora === -1 && <li>{lineaAhora}</li>}
          </ol>
        )}
      </div>
    </div>
  );
}

interface TarjetaClaseProps {
  tramo: Extract<TramoLinea, { tipo: "clase" }>;
  ocupados: number;
  terminada: boolean;
  onSelect: () => void;
  refTarjeta: (el: HTMLElement | null) => void;
}

function TarjetaClase({ tramo, ocupados, terminada, onSelect, refTarjeta }: TarjetaClaseProps) {
  const { clase, inicioMin, finMin, alto } = tramo;
  const cancelada = clase.estado === "CANCELADA";
  const nombre = NOMBRE_ACTIVIDAD[clase.actividad];
  const hora = horaLocal(clase.inicio);
  const capacidad = clase.capacidad;
  const cupo = capacidad !== null ? `${ocupados}/${capacidad} alumnos` : `${ocupados} ${ocupados === 1 ? "alumno" : "alumnos"}`;
  const llena = !cancelada && capacidad !== null && ocupados >= capacidad;
  const nota = !cancelada ? clase.nota?.trim() : "";
  return (
    <ListRow
      ref={refTarjeta}
      onClick={onSelect}
      aria-haspopup="dialog"
      // Mismo nombre accesible que el bloque de la grilla y la fila de la Semana (lo usan los E2E).
      aria-label={`${nombre}, ${hora}, ${ocupados} de ${capacidad ?? "sin límite"} cupos${cancelada ? ", Cancelada" : ""}`}
      className="s-agenda-linea__tarjeta"
      style={{ minHeight: `${alto}px` }}
      data-actividad={clase.actividad === "FUNCIONAL" ? "funcional" : "boxeo"}
      data-estado={cancelada ? "cancelada" : terminada ? "pasada" : undefined}
      data-testid="class-block-card"
      title={<span className="s-agenda-linea__nombre">{nombre}</span>}
      detail={
        <>
          <span className="s-agenda-linea__det">
            <span className="s-agenda-linea__hora">
              {aHora(inicioMin)}–{aHora(finMin)}
            </span>
            <span className="s-agenda-linea__cupo">{cancelada ? "Cancelada" : llena ? `${cupo} · Llena` : cupo}</span>
          </span>
          {nota ? (
            <span className="s-agenda-linea__nota" data-testid="class-block-note">
              {nota}
            </span>
          ) : null}
        </>
      }
    />
  );
}
