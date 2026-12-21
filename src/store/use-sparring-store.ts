import { create } from "zustand";
import { registerScopedStore } from "@/lib/session-store-registry";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import {
  esSensacionSparring,
  guardarSparring,
  listarSparringsAlumno,
  type SensacionSparring,
  type SparringRegistro,
} from "@/lib/sparring";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

/**
 * GOZS-1705: sparrings del alumno autenticado (Athlete). No se pide en el arranque (ADR-007): se lee al
 * abrir el historial. Las escrituras son optimistas; sin señal van a la cola offline (`SPARRING_BOX`)
 * y se reenvían al volver la conexión.
 */
interface SparringState {
  porReserva: Record<string, SparringRegistro>;
  cargarMisSparrings: () => Promise<void>;
  registrarSparring: (params: {
    reservaId: string;
    fecha: string;
    rounds: number;
    sensacion: SensacionSparring;
  }) => Promise<{ ok: true; queued?: boolean } | { ok: false; error: string }>;
  reset: () => void;
}

const ACCION = "SPARRING_BOX";
const eventoId = (reservaId: string) => `sparring-${reservaId}`;
// CHECK (23514), FK (23503) y RLS (42501): reintentar no sirve.
const ERRORES_PERMANENTES = new Set(["23514", "23503", "42501"]);

async function userIdActual(): Promise<string | null> {
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  return (await obtenerIdentidadAlumno(supabase)).userId;
}

/** Lo que sigue en la cola pisa lo leído del servidor: es más nuevo. */
function pendientesDeLaCola(): Record<string, SparringRegistro> {
  const out: Record<string, SparringRegistro> = {};
  for (const ev of useOfflineQueueStore.getState().pendingEvents) {
    if (ev.action !== ACCION) continue;
    const p = ev.payload as Partial<{ reservaId: string; fecha: string; rounds: number; sensacion: number }>;
    if (!p.reservaId || !p.fecha || typeof p.rounds !== "number" || !esSensacionSparring(p.sensacion)) continue;
    out[p.reservaId] = { reserva_id: p.reservaId, fecha: p.fecha, rounds: p.rounds, sensacion: p.sensacion };
  }
  return out;
}

export const useSparringStore = create<SparringState>()((set, get) => ({
  porReserva: {},

  cargarMisSparrings: async () => {
    const pendientes = pendientesDeLaCola();
    if (!useOfflineQueueStore.getState().isOnline) {
      set((s) => ({ porReserva: { ...s.porReserva, ...pendientes } }));
      return;
    }
    const userId = await userIdActual();
    if (!userId) return;
    try {
      const filas = await listarSparringsAlumno(userId);
      const porReserva: Record<string, SparringRegistro> = {};
      for (const f of filas) porReserva[f.reserva_id] = f;
      set({ porReserva: { ...porReserva, ...pendientes } });
    } catch {
      // Sin red estable: se conserva lo que ya había y lo pendiente.
      set((s) => ({ porReserva: { ...s.porReserva, ...pendientes } }));
    }
  },

  registrarSparring: async ({ reservaId, fecha, rounds, sensacion }) => {
    const previo = get().porReserva[reservaId];
    const nuevo: SparringRegistro = { reserva_id: reservaId, fecha, rounds, sensacion };
    set((s) => ({ porReserva: { ...s.porReserva, [reservaId]: nuevo } }));

    const revertir = () =>
      set((s) => {
        const next = { ...s.porReserva };
        if (previo) next[reservaId] = previo;
        else delete next[reservaId];
        return { porReserva: next };
      });

    const userId = await userIdActual();
    if (!userId) {
      revertir();
      return { ok: false, error: "Iniciá sesión para guardar tu sparring." };
    }

    const queue = useOfflineQueueStore.getState();
    const encolar = () => {
      queue.removeEvent(eventoId(reservaId));
      queue.enqueueEvent({
        id: eventoId(reservaId),
        action: ACCION,
        payload: { reservaId, alumnoId: userId, fecha, rounds, sensacion },
      });
      return { ok: true as const, queued: true };
    };

    if (!queue.isOnline) return encolar();

    try {
      await guardarSparring({ reservaId, alumnoId: userId, fecha, rounds, sensacion });
      queue.removeEvent(eventoId(reservaId));
      return { ok: true };
    } catch (err) {
      const code = typeof (err as { code?: unknown })?.code === "string" ? (err as { code: string }).code : "";
      if (ERRORES_PERMANENTES.has(code)) {
        revertir();
        return { ok: false, error: "No pudimos guardar tu sparring." };
      }
      return encolar();
    }
  },

  reset: () => set({ porReserva: {} }),
}));

registerScopedStore({
  id: "sparring",
  reset: () => useSparringStore.getState().reset(),
});
