"use client";

import * as React from "react";
import { validarRutina } from "@/lib/validar-rutina";
import type { BuilderDay } from "./constructor-tipos";

/** Errores y avisos de la rutina, y cuáles se muestran. */
export function useValidacionRutina(planName: string, days: BuilderDay[]) {
  // Errores visibles: por campo al salir de él (blur) y todos tras intentar guardar
  const [tocados, setTocados] = React.useState<Set<string>>(new Set());
  const [verErrores, setVerErrores] = React.useState(false);
  const daysParaValidar = React.useMemo(() => {
    return days.map((d) => ({
      ...d,
      ejercicios: d.ejercicios.map((e, idx, arr) => {
        const esSuperserie = e.grupo_superserie !== null;
        const esUltimo =
          esSuperserie &&
          !arr
            .slice(idx + 1)
            .some((other) => other.grupo_superserie !== null && other.grupo_superserie === e.grupo_superserie);
        const esIntermedio = esSuperserie && !esUltimo;
        return esIntermedio || e.tipo_serie === "DROPSET"
          ? { ...e, descanso_segundos: 0, descanso_max_segundos: null }
          : e;
      }),
    }));
  }, [days]);
  const { errores, avisos } = validarRutina({ nombre: planName, days: daysParaValidar });
  const errorDe = (clave: string) => (verErrores || tocados.has(clave) ? errores[clave] : undefined);
  const tocar = (clave: string) => setTocados((prev) => (prev.has(clave) ? prev : new Set(prev).add(clave)));
  // Studio v3: `Field` pone `id`, `aria-describedby` y `aria-invalid` (K3); acá solo queda lo propio del campo
  const propsCampo = (clave: string) => ({
    required: true,
    onBlur: () => tocar(clave),
  });

  const reiniciar = () => {
    setTocados(new Set());
    setVerErrores(false);
  };

  return { errores, avisos, errorDe, propsCampo, setVerErrores, reiniciar };
}

export type ValidacionRutina = ReturnType<typeof useValidacionRutina>;
