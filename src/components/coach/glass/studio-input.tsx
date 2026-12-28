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
  const { inputRef, ...propias } = props;
  if (vidrio) return <vidrio.CampoVidrio {...propias} ref={inputRef} />;
  const { value, onValueChange, busqueda, clearLabel, ...resto } = propias;
  if (busqueda) {
    return (
      <SearchInput
        ref={inputRef}
        {...resto}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        onClear={() => onValueChange("")}
        clearLabel={clearLabel}
      />
    );
  }
  return <Input ref={inputRef} {...resto} value={value} onChange={(e) => onValueChange(e.target.value)} />;
}
