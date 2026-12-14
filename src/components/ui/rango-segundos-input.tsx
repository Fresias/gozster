"use client";

import * as React from "react";
import { formatRangoSegundos, leerRangoSegundos, type RangoSegundosLeido } from "@/lib/rango-segundos";

const aTexto = (v: RangoSegundosLeido) =>
  v.min === null || Number.isNaN(v.min) ? "" : formatRangoSegundos(v.min, v.max);

const mismoValor = (a: RangoSegundosLeido, b: RangoSegundosLeido) =>
  Object.is(a.min, b.min) && Object.is(a.max ?? null, b.max ?? null);

/**
 * GOZS-1499 · Control de `NumberField` (como `DraftNumberInput`) que acepta segundos fijos ("90") o un rango ("60/90").
 * Conserva lo tipeado mientras se edita ("60/" sigue en pantalla) y entrega la lectura sin validar junto al texto:
 * la validación del constructor explica el error junto al campo y bloquea el guardado.
 */
export function RangoSegundosInput({
  value,
  onValue,
  ...props
}: {
  value: RangoSegundosLeido;
  onValue: (v: RangoSegundosLeido, texto: string) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type">) {
  const [draft, setDraft] = React.useState(() => aTexto(value));
  React.useEffect(() => {
    // Un cambio externo (superserie, drop set, cambio de día) reemplaza el borrador; el propio tipeo no.
    setDraft((d) => (mismoValor(leerRangoSegundos(d), value) ? d : aTexto(value)));
  }, [value.min, value.max]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      autoComplete="off"
      maxLength={9}
      {...props}
      type="text"
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        onValue(leerRangoSegundos(e.target.value), e.target.value);
      }}
    />
  );
}
