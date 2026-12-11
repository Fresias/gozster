"use client";

import * as React from "react";
import { HOJA_VIDRIO } from "./hoja";

/**
 * La hoja de utilidades del vidrio (Tailwind v4, acotada a `.s-vidrio`), como la de la librería:
 * un `<style>` que React sube al `<head>` una sola vez por página, por más piezas que la pidan.
 * En el servidor sale dentro del HTML, así que el vidrio ya está vestido en la primera pintura.
 */
export function HojaVidrio() {
  return (
    <style href="gozster-vidrio" precedence="vidrio">
      {HOJA_VIDRIO}
    </style>
  );
}
