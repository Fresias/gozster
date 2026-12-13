import { create } from "zustand";
import { registerScopedStore } from "@/lib/session-store-registry";
import { supabase } from "@/lib/supabase/client";
import {
  pedirPaginaAuditoria,
  type FiltroAuditoria,
  type PaginaAuditoria,
  type RegistroAuditoria,
} from "@/services/auditoria-service";

/**
 * Caché de navegación del «Historial de cambios» (GOZS-1447, ADR-006). La primera página llega con la
 * página del servidor; las siguientes las pide el navegador con el cursor. El store conserva las páginas
 * ya vistas por usuario y filtro: al volver antes de `AUDITORIA_FRESCURA_MS` no se vuelven a pedir.
 * Solo en memoria: no se persiste historial de otros en el dispositivo.
 */
export const AUDITORIA_FRESCURA_MS = 5 * 60_000;

export interface HistorialAuditoria {
  userId: string;
  filas: RegistroAuditoria[];
  siguiente: PaginaAuditoria["siguiente"];
  /** Momento de la carga más vieja que sigue en `filas`: de ahí corre la frescura. */
  ms: number;
}

interface AuditoriaState {
  historiales: Record<string, HistorialAuditoria>;
  cargando: Record<string, boolean>;
  errores: Record<string, string | null>;
  sembrar: (userId: string, filtro: FiltroAuditoria, primera: PaginaAuditoria) => void;
  cargarSiguiente: (userId: string, filtro: FiltroAuditoria) => Promise<void>;
  reset: () => void;
}

export function claveAuditoria(userId: string, filtro: FiltroAuditoria): string {
  return `${userId}|${filtro.entidad ?? ""}|${filtro.accion ?? ""}`;
}

/**
 * Junta la primera página recién traída del servidor con lo que ya estaba en el store.
 * El historial solo crece por arriba (no se editan ni borran registros), así que si la página nueva
 * contiene la fila más reciente de lo guardado, lo guardado sigue sin huecos debajo de ella.
 * Si no la contiene (entraron más cambios que una página) o lo guardado venció, se empieza de nuevo.
 */
export function combinarPrimeraPagina(
  previo: HistorialAuditoria | undefined,
  userId: string,
  primera: PaginaAuditoria,
  ahora: number = Date.now(),
): HistorialAuditoria {
  const nuevo: HistorialAuditoria = { userId, filas: primera.filas, siguiente: primera.siguiente, ms: ahora };
  if (!previo || previo.userId !== userId) return nuevo;
  if (ahora < previo.ms || ahora - previo.ms >= AUDITORIA_FRESCURA_MS) return nuevo;
  if (!primera.siguiente || previo.filas.length === 0) return nuevo;
  const ids = new Set(primera.filas.map((f) => f.id));
  if (!ids.has(previo.filas[0]!.id)) return nuevo;
  return {
    userId,
    filas: [...primera.filas, ...previo.filas.filter((f) => !ids.has(f.id))],
    siguiente: previo.siguiente,
    ms: previo.ms,
  };
}

const estadoInicial = { historiales: {}, cargando: {}, errores: {} };

export const useAuditoriaStore = create<AuditoriaState>()((set, get) => ({
  ...estadoInicial,

  sembrar: (userId, filtro, primera) => {
    const clave = claveAuditoria(userId, filtro);
    const historial = combinarPrimeraPagina(get().historiales[clave], userId, primera);
    set((s) => ({
      historiales: { ...s.historiales, [clave]: historial },
      errores: { ...s.errores, [clave]: null },
    }));
  },

  cargarSiguiente: async (userId, filtro) => {
    const clave = claveAuditoria(userId, filtro);
    const actual = get().historiales[clave];
    if (!actual?.siguiente || get().cargando[clave]) return;
    set((s) => ({ cargando: { ...s.cargando, [clave]: true }, errores: { ...s.errores, [clave]: null } }));
    try {
      const pagina = await pedirPaginaAuditoria(supabase, filtro, actual.siguiente);
      set((s) => {
        const vigente = s.historiales[clave];
        // Un reset o un cambio de usuario en el medio descarta la respuesta.
        if (!vigente || vigente !== actual) return { cargando: { ...s.cargando, [clave]: false } };
        const vistos = new Set(vigente.filas.map((f) => f.id));
        return {
          historiales: {
            ...s.historiales,
            [clave]: {
              ...vigente,
              filas: [...vigente.filas, ...pagina.filas.filter((f) => !vistos.has(f.id))],
              siguiente: pagina.siguiente,
            },
          },
          cargando: { ...s.cargando, [clave]: false },
        };
      });
    } catch {
      set((s) => ({
        cargando: { ...s.cargando, [clave]: false },
        errores: { ...s.errores, [clave]: "No pudimos cargar más cambios. Probá de nuevo." },
      }));
    }
  },

  reset: () => set(estadoInicial),
}));

registerScopedStore({
  id: "auditoria",
  reset: () => useAuditoriaStore.getState().reset(),
});
