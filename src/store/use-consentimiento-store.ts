import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { userScopedStorage, getStorageUser } from "@/lib/user-storage";
import { supabase } from "@/lib/supabase/client";
import { nuevoUuid } from "@/lib/athlete/uuid";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import {
  CONSENT_VERSION,
  esConsentimientoVigente,
  registroVigenteDeFilas,
  type FilaConsentimiento,
  type RegistroConsentimiento,
} from "@/lib/legal/consentimiento";

/**
 * GOZS-1117: consentimiento de datos del alumno (offline-first).
 *
 * - `registro` es la última aceptación conocida (persistida por usuario).
 * - `pendiente` marca que esa aceptación todavía no llegó a `consentimientos_datos`;
 *   se reintenta al volver la red conservando `aceptadoAt` original.
 * - `verificado` (solo en memoria) indica que ya se resolvió si hay fila vigente,
 *   para no mostrar la pantalla bloqueante antes de saberlo.
 */
export interface ConsentimientoState {
  registro: RegistroConsentimiento | null;
  pendiente: boolean;
  verificado: boolean;
  /** El alumno pidió volver a ver la pantalla (p. ej. para habilitar datos de salud). */
  reabierto: boolean;
  verificar: (opts?: { online?: boolean }) => Promise<void>;
  aceptar: (opts: { aceptaDatosSalud: boolean }) => Promise<{ offline: boolean }>;
  sincronizarPendiente: () => Promise<boolean>;
  reabrir: () => void;
  cerrar: () => void;
}

/** Códigos que no se arreglan reintentando (RLS o constraint): se deja de reintentar. */
const ERRORES_PERMANENTES = new Set(["42501", "23514", "23503", "22023", "PGRST204", "42P01"]);
const DUPLICADO = "23505";

let syncEnCurso: Promise<boolean> | null = null;

function hayRed(): boolean {
  return useOfflineQueueStore.getState().isOnline;
}

export const useConsentimientoStore = create<ConsentimientoState>()(
  persist(
    (set, get) => ({
      registro: null,
      pendiente: false,
      verificado: false,
      reabierto: false,

      verificar: async (opts) => {
        const online = opts?.online ?? hayRed();
        if (esConsentimientoVigente(get().registro)) {
          set({ verificado: true });
          if (online) await get().sincronizarPendiente();
          return;
        }
        const userId = getStorageUser();
        if (online && userId) {
          try {
            const { data, error } = await supabase
              .from("consentimientos_datos")
              .select("id, version, acepta_tratamiento, acepta_datos_salud, aceptado_at, user_agent, revocado_at")
              .eq("user_id", userId)
              .eq("version", CONSENT_VERSION)
              .order("aceptado_at", { ascending: false })
              .limit(1);
            if (!error && data) {
              const vigente = registroVigenteDeFilas(data as FilaConsentimiento[]);
              if (vigente) set({ registro: vigente, pendiente: false });
            }
          } catch {
            // Sin respuesta: se muestra la pantalla y la aceptación queda encolada.
          }
        }
        set({ verificado: true });
      },

      aceptar: async ({ aceptaDatosSalud }) => {
        const registro: RegistroConsentimiento = {
          id: nuevoUuid(),
          version: CONSENT_VERSION,
          aceptaTratamiento: true,
          aceptaDatosSalud,
          aceptadoAt: new Date().toISOString(),
          userAgent: typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 512) : null,
        };
        set({ registro, pendiente: true, verificado: true, reabierto: false });
        if (!hayRed()) return { offline: true };
        const ok = await get().sincronizarPendiente();
        return { offline: !ok && get().pendiente };
      },

      sincronizarPendiente: async () => {
        if (syncEnCurso) return syncEnCurso;
        const { pendiente, registro } = get();
        const userId = getStorageUser();
        if (!pendiente || !registro || !userId || !hayRed()) return false;

        syncEnCurso = (async () => {
          try {
            const { error } = await supabase.from("consentimientos_datos").insert({
              id: registro.id,
              user_id: userId,
              version: registro.version,
              acepta_tratamiento: registro.aceptaTratamiento,
              acepta_datos_salud: registro.aceptaDatosSalud,
              aceptado_at: registro.aceptadoAt,
              user_agent: registro.userAgent,
            });
            // Duplicado = ya se insertó en un intento anterior cuya respuesta se perdió.
            if (!error || error.code === DUPLICADO) {
              if (get().registro?.id === registro.id) set({ pendiente: false });
              return true;
            }
            if (error.code && ERRORES_PERMANENTES.has(error.code)) {
              console.warn("Consentimiento rechazado por el servidor:", error.message);
              if (get().registro?.id === registro.id) set({ pendiente: false });
              return false;
            }
            return false;
          } catch {
            return false;
          }
        })().finally(() => {
          syncEnCurso = null;
        });
        return syncEnCurso;
      },

      reabrir: () => set({ reabierto: true }),
      cerrar: () => set({ reabierto: false }),
    }),
    {
      name: "gozster-consentimiento",
      storage: createJSONStorage(() => userScopedStorage),
      partialize: (s) => ({ registro: s.registro, pendiente: s.pendiente }),
    },
  ),
);

/** Selector: ¿el alumno habilitó el tratamiento de datos de salud en la versión vigente? */
export const selectAceptaDatosSalud = (s: ConsentimientoState): boolean =>
  esConsentimientoVigente(s.registro) && s.registro!.aceptaDatosSalud;
