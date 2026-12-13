import { create } from "zustand";

/**
 * GOZS-1449 (T-25) · Id de la sesión del alumno que se está sincronizando, publicado por el store de
 * athlete. Ranking (Studio) solo necesita este dato: leerlo de acá evita que la sección arrastre el
 * store de athlete entero (~60 KB) a su JS inicial. Si el store de athlete no se cargó en esta pestaña,
 * no hay ninguna sesión sincronizándose y el valor queda en `null`, como antes.
 */
export const useSesionSincronizando = create<{ id: string | null }>(() => ({ id: null }));

export function publicarSesionSincronizando(id: string | null): void {
  if (useSesionSincronizando.getState().id !== id) useSesionSincronizando.setState({ id });
}
