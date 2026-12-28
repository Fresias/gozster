import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";

/** Cuánto se espera a que Cobros lea las cuotas antes de desistir. */
const ESPERA_MS = 10_000;

let cancelarAnterior: (() => void) | null = null;

/**
 * «Renovar» desde Inicio: Cobros se abre con la hoja de pago de la cuota vencida más vieja de ese alumno.
 * Inicio no lee cuotas (ADR-007), así que si todavía no están se espera la lectura que Cobros hace al
 * abrirse: acá no se pide nada. Si no aparece ninguna, queda el listado de vencidas.
 */
export function pedirCobroDeAlumno(alumnoId: string): void {
  cancelarAnterior?.();
  const atender = (): boolean => {
    const { cobros, cuotasFrescas, cargando, isLiveMode } = useCobrosStore.getState();
    if (cargando || (isLiveMode && !cuotasFrescas)) return false;
    const cuota = cobros
      .filter((c: CobroItem) => c.alumnoId === alumnoId && c.estado === "VENCIDO")
      .sort((a, b) => a.fechaVencimiento.localeCompare(b.fechaVencimiento))[0];
    useCobrosStore.setState({ pedidoCuotas: cuota ? { tipo: "cobrar", cobroId: cuota.id } : { tipo: "vencidas" } });
    return true;
  };
  if (atender()) return;
  const cancelar = () => {
    desuscribir();
    clearTimeout(tope);
    if (cancelarAnterior === cancelar) cancelarAnterior = null;
  };
  const desuscribir = useCobrosStore.subscribe(() => {
    const { cargando, cuotasFrescas } = useCobrosStore.getState();
    if (cargando || !cuotasFrescas) return;
    cancelar();
    atender();
  });
  const tope = setTimeout(cancelar, ESPERA_MS);
  cancelarAnterior = cancelar;
}
