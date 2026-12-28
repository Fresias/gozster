"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useAvisoPasajero } from "@/components/coach/avisos-studio";
import { CobrosVistas } from "@/components/coach/cobros-vistas";
import { IngresosPanel, type DetalleIngresos } from "@/components/coach/ingresos-panel";
import { RegistrarPagoHoja, type ValoresPago } from "@/components/coach/registrar-pago-hoja";
import { useKpisNegocioCliente } from "@/components/coach/use-kpis-negocio-cliente";
import { puedeOperarFinanzas, puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import { formatearDinero } from "@/lib/formato";
import { mensajeDeError } from "@/lib/mensaje-error";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore, type CobroItem, type PedidoCuotas } from "@/store/use-cobros-store";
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
    () => new Set((alumnos ?? []).filter((a) => a.estado_membresia === "INACTIVA" || a.estado_membresia === "BAJA").map((a) => a.id)),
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

const TEST_IDS_PAGO = {
  monto: "ingresos-pago-monto",
  transferencia: "ingresos-pago-transferencia",
  efectivo: "ingresos-pago-efectivo",
  nota: "ingresos-pago-nota",
  cancelar: "ingresos-pago-cancelar",
  confirmar: "ingresos-pago-confirmar",
} as const;

/** «Renovar» una vencida: la misma hoja de Cuotas, sobre Ingresos. `cobrar` la abre; `alCobrar` relee los totales. */
function useCobrarCuota(alCobrar: () => void): { cobrar: (cuota: CobroItem) => void; hoja: React.ReactNode } {
  // La cuota se conserva al cerrar: la hoja la sigue mostrando mientras sale.
  const [cuota, setCuota] = React.useState<CobroItem | null>(null);
  const [abierta, setAbierta] = React.useState(false);
  const [guardando, setGuardando] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const enviando = React.useRef(false);
  const aviso = useCobrosStore((s) => s.aviso);
  useAvisoPasajero(aviso, () => useCobrosStore.setState({ aviso: null }), { testId: "ingresos-aviso-pago" });

  const cobrar = (c: CobroItem) => {
    setCuota(c);
    setError(null);
    setAbierta(true);
  };
  const confirmar = async (v: ValoresPago) => {
    if (!cuota || enviando.current) return;
    enviando.current = true;
    setGuardando(true);
    setError(null);
    try {
      await useCobrosStore.getState().registrarPago({
        contratacionId: cuota.contratacionId,
        cobroId: cuota.id,
        monto: v.monto,
        montoLista: cuota.montoLista ?? cuota.monto,
        medioPago: v.medio,
        notas: v.nota,
        fechaPago: v.fecha,
      });
      setAbierta(false);
      alCobrar();
    } catch (e) {
      setError(mensajeDeError(e, "No pudimos registrar el pago.", "coach.ingresos.registrar_pago"));
    }
    enviando.current = false;
    setGuardando(false);
  };

  const hoja = (
    <RegistrarPagoHoja
      open={abierta}
      onOpenChange={setAbierta}
      pago={
        cuota && {
          alumnoNombre: cuota.alumnoNombre,
          concepto: cuota.servicioNombre,
          vence: cuota.fechaVencimiento,
          diaVencimiento: cuota.diaVencimiento,
          monto: cuota.monto,
          montoLista: cuota.montoLista,
          nota: cuota.notaDescuento,
        }
      }
      guardando={guardando}
      error={error}
      onConfirmar={(v) => void confirmar(v)}
      formatearDinero={formatearDinero}
      conFecha
      conNota
      tituloId="ingresos-pago-titulo"
      testIds={TEST_IDS_PAGO}
      data-testid="ingresos-registrar-pago"
    />
  );
  return { cobrar, hoja };
}

function Ingresos() {
  const { userId, userRole, dataset } = useDatos();
  const router = useRouter();
  // GOZS-1408: los totales salen de los KPIs leídos en el navegador; sin dato todavía, esqueleto (no ceros).
  const { kpis, error, reintentar } = useKpisNegocioCliente(userId, userRole, ERROR_INGRESOS);
  const veFinanzas = puedeVerFinanzas({ userId, rol: userRole, accesoFinanciero: dataset.accesoFinanciero ?? null });
  // GOZS-1768: el coach con finanzas habilitadas ve en solo lectura; cobrar, renovar y planes son del head coach.
  const puedeOperar = veFinanzas && puedeOperarFinanzas(userRole);
  const detalle = useDetalleIngresos(veFinanzas);
  const { cobrar, hoja } = useCobrarCuota(reintentar);
  if (!kpis && !error) return <ArmazonCargando titulo="Cobros" />;
  // Elegir otra cuota y editar planes viven en la vista Cuotas: se pasa a ella con el pedido hecho.
  const enCuotas = (pedidoCuotas: PedidoCuotas) => () => {
    useCobrosStore.setState({ pedidoCuotas });
    router.push("/studio/cobros");
  };
  return (
    <>
      <IngresosPanel
        kpis={kpis}
        veMontos={veFinanzas}
        detalle={detalle}
        errorCarga={error}
        onReintentar={reintentar}
        vistas={VISTAS}
        onRenovar={puedeOperar ? cobrar : undefined}
        onVerVencidas={enCuotas({ tipo: "vencidas" })}
        onRegistrarPago={puedeOperar ? enCuotas({ tipo: "vencidas" }) : undefined}
        onPlanes={puedeOperar ? enCuotas({ tipo: "planes" }) : undefined}
      />
      {hoja}
    </>
  );
}

export function IngresosStudio() {
  return (
    <ConDatos titulo="Cobros">
      <Ingresos />
    </ConDatos>
  );
}
