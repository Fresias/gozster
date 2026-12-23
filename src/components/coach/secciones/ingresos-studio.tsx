"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CobrosVistas } from "@/components/coach/cobros-vistas";
import { IngresosPanel, type DetalleIngresos } from "@/components/coach/ingresos-panel";
import { useKpisNegocioCliente } from "@/components/coach/use-kpis-negocio-cliente";
import { puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore, type PedidoCuotas } from "@/store/use-cobros-store";
import { ArmazonCargando } from "./armazon-cargando";
import { ConDatos, useDatos } from "./base";

const ERROR_INGRESOS = "No pudimos cargar los ingresos y la cobranza.";
const VISTAS = <CobrosVistas vista="ingresos" />;

/**
 * Lo que la vista Cuotas ya lee y deja en su store: cobrado por mes y actividad, y las cuotas impagas. Si
 * está fresco no se vuelve a pedir. Sin permiso financiero no se pide nada.
 */
function useDetalleIngresos(veFinanzas: boolean): DetalleIngresos {
  const ingresosMensuales = useCobrosStore((s) => s.ingresosMensuales);
  const pagosHistorial = useCobrosStore((s) => s.pagosHistorial);
  const cobros = useCobrosStore((s) => s.cobros);
  const cuotasFrescas = useCobrosStore((s) => s.cuotasFrescas);
  const error = useCobrosStore((s) => s.error);
  const alumnos = useCoachStudioStore((s) => s.alumnos);
  React.useEffect(() => {
    if (veFinanzas) void useCobrosStore.getState().cargarCobros({ reusarSiFresco: true });
  }, [veFinanzas]);
  const inactivos = React.useMemo(
    () => new Set((alumnos ?? []).filter((a) => a.estado_membresia !== "ACTIVA").map((a) => a.id)),
    [alumnos],
  );
  const listo = veFinanzas && cuotasFrescas;
  return React.useMemo(
    () => ({
      ingresos: listo ? (ingresosMensuales?.datos ?? null) : null,
      pagosDeLaSesion: pagosHistorial,
      cuotas: listo ? cobros : [],
      fallo: Boolean(error),
      onReintentar: () => void useCobrosStore.getState().cargarCobros(),
      esActivo: (id: string) => !inactivos.has(id),
    }),
    [listo, ingresosMensuales, pagosHistorial, cobros, error, inactivos],
  );
}

function Ingresos() {
  const { userId, userRole, dataset } = useDatos();
  const router = useRouter();
  // GOZS-1408: los totales salen de los KPIs leídos en el navegador; sin dato todavía, esqueleto (no ceros).
  const { kpis, error, reintentar } = useKpisNegocioCliente(userId, userRole, ERROR_INGRESOS);
  const veFinanzas = puedeVerFinanzas({ userId, rol: userRole, accesoFinanciero: dataset.accesoFinanciero ?? null });
  const detalle = useDetalleIngresos(veFinanzas);
  if (!kpis && !error) return <ArmazonCargando titulo="Cobros" />;
  // Cobrar una cuota y editar planes viven en la vista Cuotas: se pasa a ella con el pedido hecho.
  const enCuotas = (pedidoCuotas: PedidoCuotas) => () => {
    useCobrosStore.setState({ pedidoCuotas });
    router.push("/studio/cobros");
  };
  return (
    <IngresosPanel
      kpis={kpis ?? crearKpisNegocioVacios(userRole)}
      detalle={detalle}
      errorCarga={error}
      onReintentar={reintentar}
      vistas={VISTAS}
      onRenovar={(cuota) => enCuotas({ tipo: "cobrar", cobroId: cuota.id })()}
      onVerVencidas={enCuotas({ tipo: "vencidas" })}
      onRegistrarPago={enCuotas({ tipo: "vencidas" })}
      onPlanes={enCuotas({ tipo: "planes" })}
    />
  );
}

export function IngresosStudio() {
  return (
    <ConDatos titulo="Cobros">
      <Ingresos />
    </ConDatos>
  );
}
