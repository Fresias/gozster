import * as React from "react";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import type { PrecioProgramado } from "@/services/planes-membresia-service";
import { useCobrosStore } from "@/store/use-cobros-store";

/**
 * Precios con fecha futura de cada plan y su cancelación. Se leen al abrir «Planes y precios» (un pedido, a
 * demanda): la lista de planes solo trae el precio de hoy, así que sin esto un precio programado no se veía
 * ni se podía sacar.
 */
export function usePreciosProgramados(abierto: boolean, planes: PlanMembresiaConVigencia[], hoyIso: string) {
  const isLiveMode = useCobrosStore((s) => s.isLiveMode);
  const cancelarPrecio = useCobrosStore((s) => s.cancelarPrecioProgramado);
  const [leidos, setLeidos] = React.useState<PrecioProgramado[]>([]);
  const [elegido, setElegido] = React.useState<{ plan: PlanMembresiaConVigencia; precio: PrecioProgramado } | null>(null);
  const [confirmando, setConfirmando] = React.useState(false);
  const [cancelando, setCancelando] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const enVuelo = React.useRef(false);

  // `planes` cambia al guardar un plan: se vuelve a leer para tener el precio recién programado.
  React.useEffect(() => {
    if (!abierto || !isLiveMode) return;
    let vigente = true;
    void import("@/services/planes-membresia-service")
      .then((m) => m.leerPreciosProgramados(hoyIso))
      .then((lista) => {
        if (vigente) setLeidos(lista);
      })
      .catch(() => {
        if (vigente) setLeidos([]);
      });
    return () => {
      vigente = false;
    };
  }, [abierto, isLiveMode, hoyIso, planes]);

  // Sin base (modo demo) el único precio programado es el que quedó en el plan al modificarlo.
  const programados = React.useMemo<PrecioProgramado[]>(
    () =>
      isLiveMode
        ? leidos
        : planes
            .filter((p) => p.vigente_desde && p.vigente_desde > hoyIso && p.precio_anterior != null)
            .map((p) => ({ id: "", plan_membresia_id: p.id, precio: p.precio, vigente_desde: p.vigente_desde as string })),
    [isLiveMode, leidos, planes, hoyIso],
  );

  const abrir = (plan: PlanMembresiaConVigencia, precio: PrecioProgramado) => {
    setElegido({ plan, precio });
    setError(null);
    setConfirmando(true);
  };

  const cerrar = () => {
    if (enVuelo.current) return;
    // `elegido` queda cargado: si se vaciara acá, la pregunta cambiaría durante la animación de salida.
    setConfirmando(false);
  };

  const confirmar = async () => {
    if (!elegido || enVuelo.current) return;
    enVuelo.current = true;
    setCancelando(true);
    setError(null);
    try {
      await cancelarPrecio({
        planId: elegido.plan.id,
        precioId: elegido.precio.id || null,
        vigenteDesde: elegido.precio.vigente_desde,
      });
      setLeidos((lista) => lista.filter((x) => x.id !== elegido.precio.id));
      setConfirmando(false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "No pudimos cancelar el cambio de precio. Intentá de nuevo.");
    } finally {
      enVuelo.current = false;
      setCancelando(false);
    }
  };

  return { programados, elegido, confirmando, cancelando, error, abrir, cerrar, confirmar };
}

export type PreciosProgramados = ReturnType<typeof usePreciosProgramados>;
