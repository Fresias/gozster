"use client";

import * as React from "react";
import { CloudOff, Plus } from "@/components/ui/icons";
import { Chip } from "@/components/ui/chip";
import { PageHeader } from "@/components/ui/page-header";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import type { VistaAgenda } from "@/store/use-clases-store";
import { MESES, numeroSemanaIso } from "./fechas-agenda";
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
}

/** Cabecera del calendario (Sección 4): período a la vista, vistas y «Nueva clase». */
export function CabeceraAgenda({ agenda, abrirCrearClase }: CabeceraAgendaProps) {
  const { vista, setVista, fechaBase, dia, diasSemana, isOnline } = agenda;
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
      title={<span id="agenda-seccion">Agenda</span>}
      description={
        <>
          <span id="agenda-titulo" className="font-semibold text-foreground">{headerTitulo}</span> · {headerSubtitulo}
        </>
      }
      actions={
        <>
        {/* Segmented Día/Semana/Mes */}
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

        {/* CTA Crear Clase */}
        <StudioButton
          type="button"
          onClick={() => abrirCrearClase(dia)}
          data-testid="create-class-btn"
        >
          <Plus className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
          Nueva clase
        </StudioButton>
        {!isOnline && (
          <Chip variant="warning" icon={<CloudOff className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}>
            Sin conexión · agenda guardada
          </Chip>
        )}
        </>
      }
    />
  );
}
