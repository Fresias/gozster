"use client";

import * as React from "react";
import { StudioIconButton } from "@/components/coach/glass";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Lightbulb } from "@/components/ui/icons";
import {
  NOVEDADES_STUDIO,
  contarNovedadesSinLeer,
  leerNovedadVista,
  marcarNovedadesVistas,
  type NovedadStudio,
} from "@/lib/novedades-studio";

const formatoFecha = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "long", timeZone: "UTC" });

/**
 * Ícono de novedades del encabezado de Studio (GOZS-1699). Muestra un indicador mientras haya
 * novedades sin leer; al abrir el pop-up se marcan todas como leídas.
 */
export function NovedadesStudio({
  novedades = NOVEDADES_STUDIO,
  testIdPrefijo = "topbar-novedades",
}: {
  novedades?: readonly NovedadStudio[];
  /** El encabezado de escritorio y el de celular conviven en el DOM: cada uno con su prefijo. */
  testIdPrefijo?: string;
}) {
  const [abierto, setAbierto] = React.useState(false);
  // Hasta leer el almacenamiento (efecto, solo en el cliente) no hay indicador: el SSR no lo pinta.
  const [sinLeer, setSinLeer] = React.useState(0);

  React.useEffect(() => {
    setSinLeer(contarNovedadesSinLeer(leerNovedadVista(), novedades));
  }, [novedades]);

  const abrir = () => {
    setAbierto(true);
    marcarNovedadesVistas(novedades);
    setSinLeer(0);
  };

  if (novedades.length === 0) return null;

  return (
    <>
      <StudioIconButton
        variant="outline"
        onClick={abrir}
        data-testid={`${testIdPrefijo}-btn`}
        aria-label={sinLeer > 0 ? `Novedades, ${sinLeer} sin leer` : "Novedades"}
        aria-haspopup="dialog"
        title="Novedades"
        className="relative"
      >
        <Lightbulb className="s-ic s-ic-20" aria-hidden="true" />
        {sinLeer > 0 && (
          <span
            data-testid={`${testIdPrefijo}-dot`}
            className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary"
            aria-hidden="true"
          />
        )}
      </StudioIconButton>

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent layout="sections" size="md" fullOnMobile aria-labelledby={`${testIdPrefijo}-titulo`}>
          <DialogHeader>
            <DialogTitle id={`${testIdPrefijo}-titulo`}>Novedades</DialogTitle>
            <DialogDescription>Lo último que sumamos a Studio.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <ol className="flex flex-col gap-4" data-testid={`${testIdPrefijo}-lista`}>
              {novedades.map((n) => (
                <li key={n.id} className="flex flex-col gap-1">
                  <time dateTime={n.fecha} className="text-xs text-muted-foreground">
                    {formatoFecha.format(new Date(`${n.fecha}T00:00:00Z`))}
                  </time>
                  <p className="s-t-strong">{n.titulo}</p>
                  <p className="text-sm text-muted-foreground">{n.detalle}</p>
                </li>
              ))}
            </ol>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
