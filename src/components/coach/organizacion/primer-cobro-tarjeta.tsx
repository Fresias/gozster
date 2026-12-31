"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StudioButton } from "@/components/coach/glass";
import { AlertTriangle, Calendar, Check, CloudOff, CreditCard } from "@/components/ui/icons-iniciales";
import { PRECIO_PRIMER_COBRO_ARS, textoPrecioArs } from "@/lib/precio-studio";

export interface PrimerCobroTarjetaProps {
  estado: "cargando" | "error" | "listo";
  sinConexion: boolean;
  onReintentar: () => void;
  /** Monto a mostrar; por defecto, la constante única de `precio-studio`. */
  monto?: number | null;
}

/**
 * GOZS-1865 (v10, Duet «Primer cobro»): tarjeta explicativa con la línea de tiempo del primer cobro.
 * Solo muestra: no calcula alumnos ni cobra. Sin unidad («por alumno al mes»): el diseño no la fija.
 */
export function PrimerCobroTarjeta({ estado, sinConexion, onReintentar, monto = PRECIO_PRIMER_COBRO_ARS }: PrimerCobroTarjetaProps) {
  const precio = textoPrecioArs(monto);

  let cuerpo: React.ReactNode;
  if (estado === "cargando")
    cuerpo = (
      <div className="s-cobro1__esq" aria-busy="true" aria-label="Cargando" data-testid="primer-cobro-cargando">
        <Skeleton shape="title" />
        <Skeleton shape="text" />
        <Skeleton shape="text" className="s-cobro1__esq-corta" />
      </div>
    );
  else if (estado === "error")
    cuerpo = (
      <Alert variant="destructive" icon={<AlertTriangle aria-hidden="true" />} data-testid="primer-cobro-error">
        <p className="s-aviso__titulo">No pudimos cargar el plan</p>
        <StudioButton size="touch" variant="secondary" onClick={onReintentar} data-testid="primer-cobro-reintentar">
          Reintentar
        </StudioButton>
      </Alert>
    );
  else if (!precio)
    cuerpo = (
      <EmptyState
        size="compact"
        icon={<Calendar aria-hidden="true" />}
        title="Todavía no hay fecha de cobro"
        description="Cuando se defina, la ves acá."
        data-testid="primer-cobro-vacio"
      />
    );
  else
    cuerpo = (
      <ol className="s-cobro1__linea" data-testid="primer-cobro-linea">
        <li className="s-cobro1__paso">
          <span className="s-cobro1__marca" aria-hidden="true">
            <Check />
          </span>
          <div className="s-cobro1__texto">
            <span className="s-t-strong">Hasta 3 alumnos</span>
            <span className="s-t-sec">Studio completo, sin costo y sin tarjeta.</span>
          </div>
        </li>
        <li className="s-cobro1__paso s-cobro1__paso--cobro">
          <span className="s-cobro1__marca" aria-hidden="true">
            <Calendar />
          </span>
          <div className="s-cobro1__texto">
            <span className="s-t-strong">Primer cobro, al sumar tu 4.º alumno</span>
            <span className="s-cobro1__monto" data-testid="primer-cobro-monto">
              {precio}
            </span>
            <span className="s-t-sec">Te avisamos en Studio antes de cobrar.</span>
          </div>
        </li>
        <li className="s-cobro1__paso">
          <span className="s-cobro1__marca" aria-hidden="true">
            <CreditCard />
          </span>
          <div className="s-cobro1__texto">
            <span className="s-t-strong">Cobros siguientes</span>
            <span className="s-t-sec">Siempre con aviso previo.</span>
          </div>
        </li>
      </ol>
    );

  return (
    <section className="s-cobro1" aria-labelledby="primer-cobro-titulo" data-testid="primer-cobro">
      <header className="s-cobro1__cab">
        <p className="s-t-label">Plan</p>
        <h2 className="s-cobro1__titulo" id="primer-cobro-titulo">
          Cómo funciona tu primer cobro
        </h2>
      </header>
      {sinConexion ? (
        <Alert variant="warning" icon={<CloudOff aria-hidden="true" />} role="status" data-testid="primer-cobro-sin-conexion">
          Sin conexión. Ves lo último guardado.
        </Alert>
      ) : null}
      {cuerpo}
    </section>
  );
}
