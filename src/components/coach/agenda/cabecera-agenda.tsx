"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, CloudOff, Lock, Plus } from "@/components/ui/icons";
import { Chip } from "@/components/ui/chip";
import { PageHeader } from "@/components/ui/page-header";
import { StudioButton, StudioIconButton, StudioTabs } from "@/components/coach/glass";
import { usePublicarResumenSeccion } from "@/lib/resumen-cabecera-movil";
import type { VistaAgenda } from "@/store/use-clases-store";
import { MESES, numeroSemanaIso } from "./fechas-agenda";
import { rotuloDia } from "./lista-semana-movil";
import type { Agenda } from "./use-agenda";

/** `data-testid` de las opciones del segmentado de vistas (se conservan literales). */
const VISTA_TESTID = {
  dia: "view-day-btn",
  semana: "view-week-btn",
  mes: "view-month-btn",
} as const;

interface CabeceraAgendaProps {
  agenda: Agenda;
  abrirCrearClase: (dia: string) => void;
  /** GOZS-1740: celular (< 768 px). En Semana las flechas van al lado de Día/Semana/Mes (un solo control). */
  esMovil?: boolean;
}

const mesCorto = (m: number) => (MESES[m] ?? "").slice(0, 3).toLowerCase();
const contarClases = (n: number) => `${n} ${n === 1 ? "clase" : "clases"}`;

/** «Sáb 26 dic» (GOZS-1748: nunca la fecha ISO). */
export function rotuloDiaMes(dia: string, diasSemana: Agenda["diasSemana"]): string {
  const d = diasSemana.find((x) => x.clave === dia);
  return `${d ? rotuloDia(d) : dia} ${mesCorto(Number(dia.slice(5, 7)) - 1)}`;
}

/** Resumen de una línea para la cabecera móvil: «21–27 dic · 6 clases». */
export function resumenAgenda(agenda: Pick<Agenda, "vista" | "fechaBase" | "dia" | "diasSemana" | "clasesSemana" | "clasesMes" | "delDia">): string {
  const { vista, fechaBase, dia, diasSemana, clasesSemana, clasesMes, delDia } = agenda;
  if (vista === "mes") {
    return `${(MESES[fechaBase.getMonth()] ?? "").toLowerCase()} · ${contarClases(clasesMes.length)}`;
  }
  if (vista === "dia") {
    return `${rotuloDiaMes(dia, diasSemana)} · ${contarClases(delDia.length)}`;
  }
  const lunes = diasSemana[0];
  const domingo = diasSemana[6];
  if (!lunes || !domingo) return contarClases(clasesSemana.length);
  const mesL = Number(lunes.clave.slice(5, 7)) - 1;
  const mesD = Number(domingo.clave.slice(5, 7)) - 1;
  const rango =
    mesL === mesD
      ? `${lunes.numero}–${domingo.numero} ${mesCorto(mesL)}`
      : `${lunes.numero} ${mesCorto(mesL)}–${domingo.numero} ${mesCorto(mesD)}`;
  return `${rango} · ${contarClases(clasesSemana.length)}`;
}

/** Cabecera del calendario (Sección 4): período a la vista, vistas y «Nueva clase». */
export function CabeceraAgenda({ agenda, abrirCrearClase, esMovil = false }: CabeceraAgendaProps) {
  const { vista, setVista, fechaBase, dia, diasSemana, isOnline, navegarFecha, delDia, sheetDetalleAbierto } = agenda;
  // GOZS-1748 (spec GOZS-1750): en el Día del celular, Día/Semana/Mes va en la franja fija de la vista; la acción
  // flotante se oculta con la hoja abierta o el día vacío (el vacío trae su botón) y sin conexión se bloquea.
  const diaMovil = esMovil && vista === "dia";
  const ocultarAccion = diaMovil && (sheetDetalleAbierto || delDia.length === 0);
  const bloquearAccion = diaMovil && !isOnline;
  usePublicarResumenSeccion("agenda", resumenAgenda(agenda));
  const segmentado = (
    <StudioTabs<VistaAgenda>
      value={vista}
      onChange={setVista}
      aria-label="Vistas de agenda"
      options={[
        { value: "dia", label: "Día", testId: VISTA_TESTID.dia },
        { value: "semana", label: "Semana", testId: VISTA_TESTID.semana },
        { value: "mes", label: "Mes", testId: VISTA_TESTID.mes },
      ]}
    />
  );
  const lunesDate = React.useMemo(
    () => new Date(diasSemana[0]?.clave + "T12:00:00-03:00"),
    [diasSemana]
  );
  const domingoDate = React.useMemo(
    () => new Date(diasSemana[6]?.clave + "T12:00:00-03:00"),
    [diasSemana]
  );
  const numSemana = React.useMemo(() => numeroSemanaIso(lunesDate), [lunesDate]);

  const headerTitulo = React.useMemo(() => {
    if (vista === "mes") {
      return `${MESES[fechaBase.getMonth()]} de ${fechaBase.getFullYear()}`;
    }
    return `${MESES[lunesDate.getMonth()]} de ${lunesDate.getFullYear()}`;
  }, [vista, fechaBase, lunesDate]);

  const headerSubtitulo = React.useMemo(() => {
    if (vista === "mes") {
      return "todas las clases del mes";
    }
    const mesL = lunesDate.getMonth();
    const mesD = domingoDate.getMonth();
    const mesLargo = (m: number) => (MESES[m] ?? "").toLowerCase();
    const rango =
      mesL === mesD
        ? `${diasSemana[0]?.numero} al ${diasSemana[6]?.numero} de ${mesLargo(mesL)}`
        : `${diasSemana[0]?.numero} de ${mesLargo(mesL)} al ${diasSemana[6]?.numero} de ${mesLargo(mesD)}`;

    return (
      <>
        semana {numSemana} · <span className="tabular-nums">{rango}</span>
      </>
    );
  }, [vista, diasSemana, lunesDate, domingoDate, numSemana]);

  return (
    <PageHeader
      suppressHydrationWarning
      className="s-pag-cab--compacta"
      title={<span id="agenda-seccion">Agenda</span>}
      description={
        <>
          <span id="agenda-titulo" className="font-semibold text-foreground">{headerTitulo}</span> · {headerSubtitulo}
        </>
      }
      actions={
        <>
        {/* Segmented Día/Semana/Mes. GOZS-1740: en la Semana del celular, con las flechas al lado. */}
        {esMovil && vista === "semana" ? (
          <div role="group" aria-label="Navegación temporal y selector de semana" data-testid="week-selector" className="s-agenda-rango">
            {segmentado}
            <StudioIconButton
              variant="outline"
              className="s-agenda-rango__flecha"
              onClick={() => navegarFecha(-1)}
              aria-label="Semana anterior"
              data-testid="prev-week-btn"
            >
              <ChevronLeft className="s-ic s-ic-20" aria-hidden="true" />
            </StudioIconButton>
            <StudioIconButton
              variant="outline"
              className="s-agenda-rango__flecha"
              onClick={() => navegarFecha(1)}
              aria-label="Semana siguiente"
              data-testid="next-week-btn"
            >
              <ChevronRight className="s-ic s-ic-20" aria-hidden="true" />
            </StudioIconButton>
          </div>
        ) : diaMovil ? null : (
          segmentado
        )}

        {/* CTA Crear Clase. GOZS-1740: en el celular, pastilla flotante abajo a la derecha. */}
        {!ocultarAccion && (
        <div className="s-accion-flotante">
          <StudioButton
            type="button"
            onClick={() => abrirCrearClase(dia)}
            disabled={bloquearAccion}
            data-testid="create-class-btn"
          >
            {bloquearAccion ? (
              <Lock className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
            ) : (
              <Plus className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
            )}
            Nueva clase
          </StudioButton>
        </div>
        )}
        {!isOnline && !diaMovil && (
          <Chip variant="warning" icon={<CloudOff className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}>
            Sin conexión · agenda guardada
          </Chip>
        )}
        </>
      }
    />
  );
}
