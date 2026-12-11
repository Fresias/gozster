"use client";

import * as React from "react";
import { Select } from "@/components/ui/select";
import { useModuloVidrio } from "./contexto";
import type { StudioSelectProps } from "./tipos";

/**
 * Lista desplegable de Studio. Con el vidrio apagado es el `<select>` de siempre (`Select`). Con el
 * vidrio prendido es `GlassSelect` en fila de 40 px. Ojo en las pruebas: el de vidrio no es un
 * `<select>` nativo, así que `selectOption` no aplica.
 */
export function StudioSelect(props: StudioSelectProps) {
  const vidrio = useModuloVidrio();
  const { children, ...propias } = props;
  if (vidrio) return <vidrio.SelectorVidrio {...propias} />;
  if (children !== undefined) return <>{children}</>;
  const { value, onValueChange, options, placeholder, ...resto } = propias;
  return (
    <Select
      {...resto}
      size="lg"
      value={value ?? ""}
      onChange={(e) => onValueChange(e.target.value)}
      options={options}
      placeholder={placeholder}
    />
  );
}
