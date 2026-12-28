"use client";

import * as React from "react";
import { Select } from "@/components/ui/select";
import { useModuloVidrio } from "./contexto";
import type { StudioSelectProps } from "./tipos";

/**
 * Lista desplegable de Studio. Con el vidrio apagado es el `<select>` de siempre (`Select`). Con el
 * vidrio prendido es `GlassSelect`, del mismo alto que sus vecinos. Va en barras y filtros: en los formularios
 * y las ventanas el campo es `Select` dentro de `Field`, sin vidrio. Ojo en las pruebas: el de vidrio no es un
 * `<select>` nativo, así que `selectOption` no aplica.
 */
export function StudioSelect(props: StudioSelectProps) {
  const vidrio = useModuloVidrio();
  if (vidrio) return <vidrio.SelectorVidrio {...props} />;
  const { value, onValueChange, options, placeholder, size = "lg", ...resto } = props;
  return (
    <Select
      {...resto}
      size={size}
      value={value ?? ""}
      onChange={(e) => onValueChange(e.target.value)}
      options={options}
      placeholder={placeholder}
    />
  );
}
