"use client";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import { claveDia, horaLocal } from "@/lib/clases";
import { AvisoCancelacion } from "./aviso-cancelacion";
import { DetalleClase, type AccionesDetalleClase } from "./detalle-clase";
import type { Agenda } from "./use-agenda";
import type { AlumnosAgenda } from "./use-alumnos-agenda";
import type { CancelarClase } from "./use-cancelar-clase";
import type { DatosAgenda } from "./use-datos-agenda";

interface HojaDetalleClaseProps {
  agenda: Agenda;
  profesoresPorClase: DatosAgenda["profesoresPorClase"];
  detalle: AccionesDetalleClase;
  alumnos: AlumnosAgenda;
  cancelacion: CancelarClase;
}

/** Hoja lateral con el detalle de la clase (GOZS-399). */
export function HojaDetalleClase({ agenda, profesoresPorClase, detalle, alumnos, cancelacion }: HojaDetalleClaseProps) {
  const { seleccionada, sheetDetalleAbierto, setSheetDetalleAbierto } = agenda;

  return (
    <Sheet open={sheetDetalleAbierto} onOpenChange={setSheetDetalleAbierto}>
      <SheetContent
        side="right"
        data-testid="class-detail-sheet"
        aria-labelledby="sheet-detalle-clase-titulo"
      >
        {seleccionada && (
          <div className="space-y-4">
            <SheetHeader>
              <SheetTitle id="sheet-detalle-clase-titulo" className="s-t-title">
                Detalle de sesión · {NOMBRE_ACTIVIDAD[seleccionada.actividad]} ({horaLocal(seleccionada.inicio)})
              </SheetTitle>
              <SheetDescription>
                Entrenador a cargo:{" "}
                {(profesoresPorClase[seleccionada.id]?.length ?? 0) > 0
                  ? (profesoresPorClase[seleccionada.id] ?? [])
                      .map((p) => p.nombre_completo || "Entrenador asignado")
                      .join(", ")
                  : "Sin asignar"}{" "}
                · {seleccionada.duracion_minutos} min · {claveDia(seleccionada.inicio)}
              </SheetDescription>
            </SheetHeader>
            <DetalleClase
              seleccionada={seleccionada}
              {...detalle}
              plano
              entrenadorNombre={
                (profesoresPorClase[seleccionada.id]?.length ?? 0) > 0
                  ? (profesoresPorClase[seleccionada.id] ?? [])
                      .map((p) => p.nombre_completo || "Entrenador asignado")
                      .join(", ")
                  : "Sin asignar"
              }
            />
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
