"use client";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import { horaLocal } from "@/lib/clases";
import { fechaLarga } from "@/lib/fechas-ar";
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
  // GOZS-1748: en el Día del celular una clase programada se abre en `HojaClaseDia`; acá quedan las canceladas.
  const deOtraHoja = esMovil && vista === "dia" && seleccionada?.estado === "PROGRAMADA";

  return (
    <Sheet open={sheetDetalleAbierto && !deOtraHoja} onOpenChange={setSheetDetalleAbierto}>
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
            <DetalleClase seleccionada={seleccionada} {...detalle} plano />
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
