"use client";

import * as React from "react";
import { useVidrio } from "@/components/coach/glass";
import { claveDia, diasDeLaSemana, diasDelMes, ocupaCupo } from "@/lib/clases";
import { cambiarPanel, PANEL_AL_LADO } from "@/lib/transicion-panel";
import { useCargaAgenda } from "./use-carga-agenda";
import type { DatosAgenda } from "./use-datos-agenda";
import { useFeriadosAgenda } from "./use-feriados-agenda";
import { useReloj } from "./use-reloj";

interface OpcionesAgenda {
  testAhora?: string | Date;
  initialClaseId?: string;
  initialSheetOpen?: boolean;
}

export type Agenda = ReturnType<typeof useAgenda>;

/** Fecha y rango a la vista, clases de ese rango y clase elegida. Cada diálogo tiene su propio hook. */
export function useAgenda(
  datos: DatosAgenda,
  { testAhora: testAhoraProp, initialClaseId, initialSheetOpen }: OpcionesAgenda,
) {
  // Sin compilador: guardaría el primer `Date.now()`. La hora que se muestra llega por `useReloj`: acá solo
  // cambia el día, así que este hook (y la grilla) se vuelve a dibujar a medianoche y no cada minuto.
  "use no memo";
  const vidrio = useVidrio();
  const { store, clases, agendaReservas } = datos;
  const { vista, setVista, testAhora: testAhoraStore } = store;
  const testAhora = testAhoraProp ?? testAhoraStore;

  const ahoraFijoMs = React.useMemo(() => {
    if (!testAhora) return null;
    const ms = new Date(testAhora).getTime();
    return Number.isFinite(ms) ? ms : null;
  }, [testAhora]);
  const hoy = useReloj((ahoraMs) => claveDia(new Date(ahoraMs)), ahoraFijoMs);

  const [fechaBase, setFechaBase] = React.useState<Date>(() => new Date(ahoraFijoMs ?? Date.now()));
  const [dia, setDia] = React.useState(hoy);
  const [claseId, setClaseId] = React.useState<string | null>(initialClaseId ?? null);
  const [sheetDetalleAbierto, setSheetDetalleAbierto] = React.useState<boolean>(
    initialSheetOpen ?? false
  );

  const diasSemana = React.useMemo(() => diasDeLaSemana(fechaBase), [fechaBase]);
  const diasMes = React.useMemo(() => diasDelMes(fechaBase), [fechaBase]);

  const { isOnline, clasesMes } = useCargaAgenda(datos, diasSemana, diasMes);
  const feriados = useFeriadosAgenda(vista, diasSemana, diasMes, dia);

  // Navegación de período (Hoy, Flechas unidas y atajos)
  const navegarFecha = React.useCallback(
    (delta: number) => {
      // Con el vidrio prendido el detalle es de la clase elegida: al cambiar de semana, día o mes se cierra.
      if (vidrio) setClaseId(null);
      setFechaBase((prev) => {
        const d = new Date(prev);
        if (vista === "dia") {
          d.setDate(d.getDate() + delta);
          setDia(claveDia(d));
        } else if (vista === "semana") {
          d.setDate(d.getDate() + delta * 7);
          const diasNuevos = diasDeLaSemana(d);
          if (!diasNuevos.some((item) => item.clave === dia)) {
            setDia(diasNuevos[0]?.clave ?? claveDia(d));
          }
        } else if (vista === "mes") {
          d.setMonth(d.getMonth() + delta);
          setDia(claveDia(d));
        }
        return d;
      });
    },
    [vista, dia, vidrio]
  );

  const irAHoy = React.useCallback(() => {
    const instante = ahoraFijoMs !== null ? new Date(ahoraFijoMs) : new Date();
    if (vidrio) setClaseId(null);
    setFechaBase(instante);
    setDia(claveDia(instante));
  }, [ahoraFijoMs, vidrio]);

  /** GOZS-1748: va al día `clave` (deslizar en la vista Día del celular); la semana a la vista lo sigue. */
  const irADia = React.useCallback(
    (clave: string) => {
      if (vidrio) setClaseId(null);
      setFechaBase(new Date(`${clave}T12:00:00-03:00`));
      setDia(clave);
    },
    [vidrio]
  );

  // Clases relevantes para la semana y para el día
  const setClavesSemana = React.useMemo(
    () => new Set(diasSemana.map((d) => d.clave)),
    [diasSemana]
  );
  const clasesSemana = React.useMemo(
    () => clases.filter((c) => setClavesSemana.has(claveDia(c.inicio))),
    [clases, setClavesSemana]
  );

  const delDia = React.useMemo(
    () => clases.filter((c) => claveDia(c.inicio) === dia),
    [clases, dia]
  );

  const seleccionada = React.useMemo(() => {
    if (claseId) {
      const encontrada = clases.find((c) => c.id === claseId);
      if (encontrada) return encontrada;
    }
    // Con el vidrio prendido el detalle se abre solo al elegir una clase: sin elección no hay panel.
    if (vidrio) return null;
    return delDia[0] ?? clasesSemana[0] ?? null;
  }, [claseId, clases, delDia, clasesSemana, vidrio]);

  const anotados = seleccionada ? agendaReservas.filter((r) => r.clase_id === seleccionada.id) : [];
  const inscriptosClase = seleccionada
    ? agendaReservas.filter((r) => r.clase_id === seleccionada.id && ocupaCupo(r))
    : [];

  const ocupacion = React.useCallback(
    (id: string) => agendaReservas.filter((r) => r.clase_id === id && ocupaCupo(r)).length,
    [agendaReservas]
  );

  // GOZS-1378 (fila 16): si el panel de detalle ya está al lado de la grilla, elegir otra clase lo cambia en
  // su lugar con la transición `panel` (ficha 07). Si no se ve al lado (pantalla angosta), abre la hoja.
  const elegirClase = (id: string, vistaPanel: "semana" | "dia", aplicarExtra?: () => void) => {
    if (vidrio && !sheetDetalleAbierto && window.matchMedia?.(PANEL_AL_LADO[vistaPanel])?.matches) {
      // Hay lugar al lado de la grilla: el panel aparece ahí. Elegir de nuevo la misma clase lo cierra.
      cambiarPanel(() => {
        setClaseId(seleccionada?.id === id ? null : id);
        aplicarExtra?.();
      });
      return;
    }
    const panelAlLado =
      !sheetDetalleAbierto && seleccionada !== null && window.matchMedia?.(PANEL_AL_LADO[vistaPanel])?.matches;
    if (panelAlLado) {
      cambiarPanel(() => {
        setClaseId(id);
        aplicarExtra?.();
      });
      return;
    }
    setClaseId(id);
    aplicarExtra?.();
    setSheetDetalleAbierto(true);
  };

  /** Solo con el vidrio prendido: el panel al lado de la grilla lleva un botón para cerrarlo. */
  const cerrarDetalle = vidrio ? () => cambiarPanel(() => setClaseId(null)) : undefined;

  return {
    vista,
    setVista,
    isOnline,
    ahoraFijoMs,
    hoy,
    fechaBase,
    dia,
    setDia,
    diasSemana,
    diasMes,
    feriados,
    navegarFecha,
    irAHoy,
    irADia,
    clasesMes,
    clasesSemana,
    delDia,
    ocupacion,
    seleccionada,
    setClaseId,
    anotados,
    inscriptosClase,
    elegirClase,
    cerrarDetalle,
    sheetDetalleAbierto,
    setSheetDetalleAbierto,
  };
}
