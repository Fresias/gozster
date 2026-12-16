import { vi } from "vitest";

/**
 * ADR-007 T07 (GOZS-1545): los canales Realtime se abren en `requestIdleCallback` y piden el SDK
 * con `import()` (`programarRealtimeResync`). Los specs que verifican el canal en sí (filtros,
 * eventos, cleanup) llaman a esto después de suscribirse: corre los callbacks idle pendientes y
 * espera a que el cliente diferido resuelva, sin depender del reloj.
 */
const pendientes = new Map<number, () => void>();
let siguienteId = 1;

/** Reemplaza `requestIdleCallback` por una cola manual (llamar en `beforeEach`). */
export function instalarIdleManual(): void {
  pendientes.clear();
  vi.stubGlobal("requestIdleCallback", (cb: () => void) => {
    const id = siguienteId++;
    pendientes.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelIdleCallback", (id: number) => {
    pendientes.delete(id);
  });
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
