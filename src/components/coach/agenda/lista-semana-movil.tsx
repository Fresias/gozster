"use client";

import * as React from "react";
import { ListRow } from "@/components/ui/list-row";
import { NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import { claveDia, horaLocal } from "@/lib/clases";
import type { Clase } from "@/types/database.types";
import type { Agenda } from "./use-agenda";

type DiaSemana = Agenda["diasSemana"][number];

/** «LUN» + 21 → «Lun 21». */
export function rotuloDia(d: Pick<DiaSemana, "etiqueta" | "numero">): string {
  const e = d.etiqueta.toLowerCase();
  return `${e.charAt(0).toUpperCase()}${e.slice(1)} ${d.numero}`;
}

const contarClases = (n: number) => `${n} ${n === 1 ? "clase" : "clases"}`;

export type GrupoSemana =
  | { tipo: "dia"; dia: DiaSemana; clases: Clase[] }
  | { tipo: "vacios"; dias: DiaSemana[] };

/**
 * Agrupa las clases de la semana por día. Los días seguidos sin clases se juntan en una sola línea, salvo hoy
 * y los feriados, que siempre van en su propia línea.
 */
export function agruparSemana(
  diasSemana: readonly DiaSemana[],
  clasesSemana: readonly Clase[],
  hoy: string,
  feriados: Readonly<Record<string, unknown>>,
): GrupoSemana[] {
  const grupos: GrupoSemana[] = [];
  for (const dia of diasSemana) {
    const clases = clasesSemana
      .filter((c) => claveDia(c.inicio) === dia.clave)
      .sort((a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime());
    const suelto = dia.clave === hoy || Boolean(feriados[dia.clave]);
    if (clases.length > 0) {
      grupos.push({ tipo: "dia", dia, clases });
      continue;
    }
    const ultimo = grupos[grupos.length - 1];
    const ultimoSuelto = ultimo?.tipo === "vacios" && ultimo.dias.some((d) => d.clave === hoy || feriados[d.clave]);
    if (!suelto && ultimo?.tipo === "vacios" && !ultimoSuelto) ultimo.dias.push(dia);
    else grupos.push({ tipo: "vacios", dias: [dia] });
  }
  return grupos;
}

function rotuloVacios(dias: readonly DiaSemana[]): string {
  if (dias.length === 1) return rotuloDia(dias[0]!);
  if (dias.length === 2) return `${rotuloDia(dias[0]!)} · ${rotuloDia(dias[1]!)}`;
  return `${rotuloDia(dias[0]!)} – ${rotuloDia(dias[dias.length - 1]!)}`;
}

interface ListaSemanaMovilProps {
  agenda: Agenda;
  /** Primera lectura de la semana en curso: no se dice «sin clases» antes de saberlo. */
  cargando: boolean;
}

/**
 * GOZS-1740 · Agenda opción C (celular): las clases de la semana en una lista agrupada por día. Cada clase en
 * una fila con hora, color de la actividad y nombre completo (sin cortar); los días vacíos ocupan una línea.
 * Tocar una fila abre la hoja de detalle, igual que el bloque de la grilla.
 */
export function ListaSemanaMovil({ agenda, cargando }: ListaSemanaMovilProps) {
  const { diasSemana, clasesSemana, hoy, feriados, ocupacion, elegirClase, setDia } = agenda;
  const grupos = React.useMemo(
    () => agruparSemana(diasSemana, clasesSemana, hoy, feriados),
    [diasSemana, clasesSemana, hoy, feriados],
  );

  if (cargando && clasesSemana.length === 0) {
    return (
      <p role="status" aria-busy="true" className="s-agenda-lista__vacio" data-testid="agenda-lista-cargando">
        Cargando clases de la semana…
      </p>
    );
  }

  return (
    <div className="s-agenda-lista" data-testid="agenda-lista-semana">
      {grupos.map((g) => {
        if (g.tipo === "vacios") {
          const esHoy = g.dias[0]?.clave === hoy;
          const feriado = feriados[g.dias[0]!.clave];
          return (
            <p key={g.dias[0]!.clave} className="s-agenda-lista__vacio" data-testid="agenda-lista-dia-vacio">
              <span className={esHoy ? "s-agenda-lista__hoy" : undefined}>
                {esHoy ? `Hoy · ${rotuloDia(g.dias[0]!)}` : rotuloVacios(g.dias)}
              </span>
              <span className="s-agenda-lista__cuenta"> · sin clases</span>
              {feriado ? <span className="s-agenda-lista__cuenta"> · Feriado: {feriado.nombre}</span> : null}
            </p>
          );
        }
        const esHoy = g.dia.clave === hoy;
        const feriado = feriados[g.dia.clave];
        const idTitulo = `agenda-lista-${g.dia.clave}`;
        return (
          <section key={g.dia.clave} aria-labelledby={idTitulo} data-hoy={esHoy ? "true" : undefined}>
            <h3 id={idTitulo} className="s-agenda-lista__dia">
              <span className={esHoy ? "s-agenda-lista__hoy" : undefined}>
                {esHoy ? `Hoy · ${rotuloDia(g.dia)}` : rotuloDia(g.dia)}
              </span>
              <span className="s-agenda-lista__cuenta"> · {contarClases(g.clases.length)}</span>
              {feriado ? <span className="s-agenda-lista__cuenta"> · Feriado: {feriado.nombre}</span> : null}
            </h3>
            <ul className="s-agenda-lista__filas">
              {g.clases.map((c) => (
                <li key={c.id}>
                  <FilaClase
                    clase={c}
                    ocupados={ocupacion(c.id)}
                    onSelect={() => elegirClase(c.id, "semana", () => setDia(claveDia(c.inicio)))}
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function FilaClase({ clase, ocupados, onSelect }: { clase: Clase; ocupados: number; onSelect: () => void }) {
  const cancelada = clase.estado === "CANCELADA";
  const nombre = NOMBRE_ACTIVIDAD[clase.actividad];
  const hora = horaLocal(clase.inicio);
  const capacidad = clase.capacidad;
  const alumnos =
    capacidad !== null ? `${ocupados}/${capacidad} alumnos` : `${ocupados} ${ocupados === 1 ? "alumno" : "alumnos"}`;
  const nota = !cancelada ? clase.nota?.trim() : "";
  return (
    <ListRow
      onClick={onSelect}
      aria-haspopup="dialog"
      // Mismo nombre accesible que el bloque de la grilla: «Funcional, 18:00, 0 de 12 cupos».
      aria-label={`${nombre}, ${hora}, ${ocupados} de ${capacidad ?? "sin límite"} cupos${cancelada ? ", Cancelada" : ""}`}
      className="s-agenda-lista__fila"
      data-actividad={clase.actividad === "FUNCIONAL" ? "funcional" : "boxeo"}
      data-estado={cancelada ? "cancelada" : undefined}
      data-testid="class-block-card"
      leading={
        <>
          <span className="s-agenda-lista__hora">{hora}</span>
          <span className="s-agenda-lista__marca" aria-hidden="true" />
        </>
      }
      title={<span className="s-agenda-lista__nombre">{nombre}</span>}
      detail={
        nota ? (
          <span className="s-agenda-lista__nota" data-testid="class-block-note">
            {nota}
          </span>
        ) : undefined
      }
      meta={<span className="s-agenda-lista__alumnos">{cancelada ? "Cancelada" : alumnos}</span>}
      chevron
    />
  );
}
