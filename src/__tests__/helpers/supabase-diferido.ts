import { vi } from "vitest";

/**
 * ADR-007 T07 (GOZS-1545): los canales Realtime se abren en `requestIdleCallback` y piden el SDK
 * con `import()` (`programarRealtimeResync`). Los specs que verifican el canal en sí (filtros,
 * eventos, cleanup) llaman a esto después de suscribirse: corre los callbacks idle pendientes y
 * espera a que el cliente diferido resuelva, sin depender del reloj.
 */
const pendientes = new Map<number, () => void>();
let siguienteId = 1;

type GlobalIdle = Record<"requestIdleCallback" | "cancelIdleCallback", unknown>;
let originales: { ric: unknown; cic: unknown } | null = null;

/** Reemplaza `requestIdleCallback` por una cola manual (llamar en `beforeEach` o en el test). */
export function instalarIdleManual(): void {
  pendientes.clear();
  const g = globalThis as unknown as GlobalIdle;
  originales ??= { ric: g.requestIdleCallback, cic: g.cancelIdleCallback };
  g.requestIdleCallback = (cb: () => void) => {
    const id = siguienteId++;
    pendientes.set(id, cb);
    return id;
  };
  g.cancelIdleCallback = (id: number) => {
    pendientes.delete(id);
  };
}

/** Devuelve `requestIdleCallback` a como estaba (para no filtrar la cola manual a otros tests). */
export function desinstalarIdleManual(): void {
  if (!originales) return;
  const g = globalThis as unknown as GlobalIdle;
  g.requestIdleCallback = originales.ric;
  g.cancelIdleCallback = originales.cic;
  originales = null;
  pendientes.clear();
}

/** Ejecuta los callbacks idle pendientes y espera a que los canales queden abiertos. */
export async function abrirRealtimeDiferido(): Promise<void> {
  for (let vuelta = 0; vuelta < 3; vuelta++) {
    const cbs = [...pendientes.values()];
    pendientes.clear();
    cbs.forEach((cb) => cb());
    await vi.dynamicImportSettled();
    for (let i = 0; i < 10; i++) await Promise.resolve();
  }
}

/**
 * Carga una vez los módulos del cliente diferido (`@/lib/supabase/client` y `browser`, mockeados o
 * no). Los specs con relojes falsos lo llaman en `beforeAll`: la primera carga de un módulo necesita
 * E/S real; después, `obtenerSupabase()` resuelve en microtareas como cualquier promesa.
 */
export async function precargarSupabaseDiferido(): Promise<void> {
  const { obtenerSupabase, obtenerClienteNavegador } = await import("@/lib/supabase/perezoso");
  await Promise.allSettled([obtenerSupabase(), obtenerClienteNavegador()]);
}

/** Alias para lo que no es Realtime (p. ej. la precarga del catálogo en idle). */
export const correrIdlePendientes = abrirRealtimeDiferido;
