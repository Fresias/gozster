import { vi } from "vitest";
import { RPC_REGISTRAR_ENTRENAMIENTO_LOTE } from "@/lib/athlete/registrar-entrenamiento-lote";

/**
 * GOZS-1651 (OPT-06): simula una base sin `registrar_entrenamiento_lote` (PGRST202). El envío del
 * entrenamiento usa entonces el respaldo de dos `upsert` (`registro_sesiones` y `registro_series`),
 * que es lo que verifican los specs que lo llaman. Las demás RPC siguen yendo al cliente original.
 */
export function simularLoteNoDesplegado(client: { rpc: (...args: any[]) => any }) {
  const original = client.rpc;
  return vi.spyOn(client, "rpc").mockImplementation(((fn: string, ...resto: unknown[]) =>
    fn === RPC_REGISTRAR_ENTRENAMIENTO_LOTE
      ? Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function" } })
      : original.call(client, fn, ...resto)) as any);
}
