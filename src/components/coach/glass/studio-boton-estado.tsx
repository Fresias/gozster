"use client";

import * as React from "react";
import { BotonEstado } from "@/components/ui/boton-estado";
import { StudioButton } from "./studio-button";
import type { StudioBotonEstadoProps } from "./tipos";

/**
 * Botón con estado de Studio (K1): reposo, en curso, hecho o error en el mismo botón. Es `BotonEstado` dibujado
 * con `StudioButton`, así que sigue al vidrio como cualquier otro botón; con `plano` (lo que se repite por fila
 * o tarjeta) es `Button` siempre.
 * No va donde la acción pide datos antes (un pago pasa por su hoja) ni donde hay que confirmar (`ConfirmacionStudio`).
 */
export const StudioBotonEstado = React.forwardRef<HTMLButtonElement, StudioBotonEstadoProps>(
  ({ plano = false, ...props }, ref) => <BotonEstado ref={ref} {...props} boton={plano ? undefined : StudioButton} />,
);

StudioBotonEstado.displayName = "StudioBotonEstado";
