"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { useModuloVidrio } from "./contexto";
import type { StudioInputProps } from "./tipos";

/**
 * Campo de texto de Studio para barras y filtros (los formularios siguen con `s-field`, sin vidrio).
 * Con el vidrio apagado es `Input`, o `SearchInput` si es de búsqueda. Con el vidrio prendido es
 * `GlassInput` teñido de superficie.
 */
export function StudioInput(props: StudioInputProps) {
  const vidrio = useModuloVidrio();
  if (vidrio) return <vidrio.CampoVidrio {...props} />;
  const { value, onValueChange, busqueda, clearLabel, ...resto } = props;
  if (busqueda) {
    return (
      <SearchInput
        {...resto}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        onClear={() => onValueChange("")}
        clearLabel={clearLabel}
      />
    );
  }
  return <Input {...resto} value={value} onChange={(e) => onValueChange(e.target.value)} />;
}
