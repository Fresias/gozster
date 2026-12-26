"use client";

import * as React from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Chip } from "@/components/ui/chip";
import { NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import { ClipboardList, Pencil } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import { horaLocal } from "@/lib/clases";
import { fechaLarga } from "@/lib/fechas-ar";
import type { Clase } from "@/types/database.types";
import { AvisoCancelacion } from "./aviso-cancelacion";
import { DetalleClase, type AccionesDetalleClase } from "./detalle-clase";
import type { Agenda } from "./use-agenda";
import type { AlumnosAgenda } from "./use-alumnos-agenda";
import type { CancelarClase } from "./use-cancelar-clase";
import { useDeslizar } from "./use-deslizar";

interface HojaDetalleClaseProps {
  agenda: Agenda;
  detalle: AccionesDetalleClase;
  alumnos: AlumnosAgenda;
  cancelacion: CancelarClase;
  /** GOZS-1748: celular (< 768 px). La hoja sale de abajo y se cierra deslizando hacia abajo. */
  esMovil?: boolean;
}

/** Hoja lateral con el detalle de la clase (GOZS-399). En el celular es una hoja inferior. */
export function HojaDetalleClase({ agenda, detalle, alumnos, cancelacion, esMovil = false }: HojaDetalleClaseProps) {
  const { seleccionada, sheetDetalleAbierto, setSheetDetalleAbierto, vista } = agenda;
  const deslizar = useDeslizar(
    (direccion) => {
      if (direccion === "abajo") setSheetDetalleAbierto(false);
    },
    { soloDesdeArriba: true },
  );
  // GOZS-1748: desde la línea de tiempo del Día, la hoja abre con los anotados y dos acciones.
  const resumen = esMovil && vista === "dia" && seleccionada?.estado === "PROGRAMADA";

  return (
    <Sheet open={sheetDetalleAbierto} onOpenChange={setSheetDetalleAbierto}>
      <SheetContent
        side="right"
        data-testid="class-detail-sheet"
        aria-labelledby="sheet-detalle-clase-titulo"
        {...(esMovil ? deslizar : {})}
      >
        {seleccionada && (
          <div className="space-y-4">
            <SheetHeader>
              <SheetTitle id="sheet-detalle-clase-titulo" className="s-t-title">
                Detalle de sesión · {NOMBRE_ACTIVIDAD[seleccionada.actividad]} ({horaLocal(seleccionada.inicio)})
              </SheetTitle>
              <SheetDescription>
                Entrenador a cargo: {detalle.entrenadorNombre} · {seleccionada.duracion_minutos} min · {fechaLarga(seleccionada.inicio)}
              </SheetDescription>
            </SheetHeader>
            {resumen ? (
              <ContenidoHojaDia key={seleccionada.id} seleccionada={seleccionada} detalle={detalle} />
            ) : (
              <DetalleClase seleccionada={seleccionada} {...detalle} plano />
            )}
            {seleccionada.estado === "CANCELADA" && (
              <AvisoCancelacion
                seleccionada={seleccionada}
                anotados={detalle.anotados}
                alumnos={alumnos}
                cancelacion={cancelacion}
              />
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

const ESTADO_ANOTADO: Record<string, { texto: string; variante: "success" | "warning" | "error" | "neutral" }> = {
  ANOTADO: { texto: "Confirmado", variante: "success" },
  EN_ESPERA: { texto: "En espera", variante: "warning" },
  AUSENTE: { texto: "Ausente", variante: "error" },
  ANULADO: { texto: "Anulada", variante: "neutral" },
};

/**
 * GOZS-1748: anotados con su estado (confirmado / en espera) y las acciones «Pasar lista» y «Editar».
 * «Pasar lista» abre el detalle completo (presente/ausente, anotar, nota y cancelar) en la misma hoja.
 */
function ContenidoHojaDia({ seleccionada, detalle }: { seleccionada: Clase; detalle: AccionesDetalleClase }) {
  const [pasandoLista, setPasandoLista] = React.useState(false);
  if (pasandoLista) return <DetalleClase seleccionada={seleccionada} {...detalle} plano />;

  const { anotados, abrirDialogoEditar } = detalle;
  const capacidad = seleccionada.capacidad;
  const confirmados = anotados.filter((r) => r.estado === "ANOTADO" || r.estado === "AUSENTE").length;
  return (
    <div className="space-y-4" data-testid="class-sheet-summary">
      <div className="s-agenda-hoja__acciones">
        <StudioButton type="button" onClick={() => setPasandoLista(true)} data-testid="class-sheet-roll-call-btn">
          <ClipboardList className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
          Pasar lista
        </StudioButton>
        <StudioButton
          type="button"
          variant="outline"
          onClick={() => abrirDialogoEditar(seleccionada)}
          data-testid="edit-class-dialog-btn"
        >
          <Pencil className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
          Editar
        </StudioButton>
      </div>
      <section aria-labelledby="hoja-anotados-titulo" className="space-y-2">
        <h3 id="hoja-anotados-titulo" className="s-t-strong m-0">
          Anotados ({capacidad !== null ? `${confirmados}/${capacidad}` : confirmados})
        </h3>
        {anotados.length === 0 ? (
          <p className="s-t-body m-0 text-muted-foreground">Nadie anotado todavía.</p>
        ) : (
          <ul className="s-agenda-hoja__anotados" aria-label="Anotados">
            {anotados.map((r) => {
              const estado = ESTADO_ANOTADO[r.estado] ?? { texto: r.estado, variante: "neutral" as const };
              return (
                <li key={r.id} className="s-agenda-hoja__anotado" data-testid="student-row">
                  <span className="s-t-strong">{r.alumno_nombre}</span>
                  <Chip variant={estado.variante} data-testid="reservation-state-badge">
                    {estado.texto}
                  </Chip>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
