"use client";

import * as React from "react";
import { useAlCambiarVisibilidad, useEstaVisible } from "@/lib/seccion-visible";
import { tomarPedidoCrearClase } from "./pedido-crear-clase";
import type { Agenda } from "./use-agenda";
import type { CrearClase } from "./use-crear-clase";

/** Abre «Crear clase» en el día de hoy si se llegó con «Nueva clase» desde Inicio (ver `pedirCrearClase`). */
export function useCrearClasePedida(
  { hoy, irAHoy }: Pick<Agenda, "hoy" | "irAHoy">,
  { abrirCrearClase, setCrearAbierto }: Pick<CrearClase, "abrirCrearClase" | "setCrearAbierto">,
) {
  const estaVisible = useEstaVisible();
  const abrirSiSePidio = () => {
    if (!tomarPedidoCrearClase()) return;
    irAHoy();
    abrirCrearClase(hoy);
  };

  useAlCambiarVisibilidad((visible) => {
    if (visible) abrirSiSePidio();
    // Se fue con la ventana abierta («Atrás»): al volver a la Agenda no aparece de nuevo.
    else setCrearAbierto(false);
  });
  // Primera visita: la Agenda recién se monta, ya a la vista.
  const alMontar = React.useRef(abrirSiSePidio);
  React.useEffect(() => {
    if (estaVisible()) alMontar.current();
  }, [estaVisible]);
}
