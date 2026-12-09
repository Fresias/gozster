import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { userScopedStorage } from "@/lib/user-storage";
import { supabase } from "@/lib/supabase/client";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { nuevoUuid } from "@/lib/athlete/uuid";
import { CONSENT_VERSION } from "@/lib/legal/consentimiento";

/**
 * Consentimiento expreso de datos personales (GOZS-1117 · Ley 25.326 arts. 6, 7 y 12).
 * Offline-first: la aceptación se guarda local con su `id` y `aceptado_at` originales
 * y se sincroniza con INSERT al volver la red (tabla append-only; 23505 = ya subida).
 */
const PERMANENT_RPC_CODES = new Set(["22001", "42501", "23514"]);

interface ConsentimientoState {
  id: string | null;
  version: string | null;
  aceptaTratamiento: boolean;
  aceptaDatosSalud: boolean;
  aceptadoAt: string | null;
  pendiente: boolean;
  /** No persistido: true cuando ya se rehidrató el storage del usuario y se consultó el servidor. */
  verificado: boolean;
  /** No persistido: el alumno pidió habilitar datos de salud desde "Tengo una molestia". */
  reabrirSalud: boolean;
  aceptar: (opts: { tratamiento: boolean; salud: boolean }) => Promise<{ success: boolean; offline?: boolean; error?: string }>;
  sincronizarPendiente: () => Promise<boolean>;
  cargarDelServidor: () => Promise<void>;
  pedirHabilitarSalud: () => void;
  cerrarReapertura: () => void;
}

let activeSync: Promise<boolean> | null = null;

async function enviar(s: ConsentimientoState): Promise<{ ok: boolean; permanentError?: string }> {
  try {
    const { error } = await supabase.from("consentimientos_datos").insert({
      id: s.id ?? undefined,
      version: s.version ?? CONSENT_VERSION,
      acepta_tratamiento: s.aceptaTratamiento,
      acepta_datos_salud: s.aceptaDatosSalud,
      aceptado_at: s.aceptadoAt ?? undefined,
      user_agent: typeof navigator !== "undefined" ? navigator.userAgent : null,
    });
    if (!error || error.code === "23505") return { ok: true };
    if (error.code && PERMANENT_RPC_CODES.has(error.code)) return { ok: false, permanentError: error.message };
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

export const useConsentimientoStore = create<ConsentimientoState>()(
  persist(
    (set, get) => ({
      id: null,
      version: null,
      aceptaTratamiento: false,
      aceptaDatosSalud: false,
      aceptadoAt: null,
      pendiente: false,
      verificado: false,
      reabrirSalud: false,

      aceptar: async ({ tratamiento, salud }) => {
        if (!tratamiento) return { success: false, error: "Tenés que aceptar el tratamiento de datos para continuar." };
        set({
          id: nuevoUuid(),
          version: CONSENT_VERSION,
          aceptaTratamiento: true,
          aceptaDatosSalud: salud,
          aceptadoAt: new Date().toISOString(),
          pendiente: true,
          reabrirSalud: false,
        });
        if (!useOfflineQueueStore.getState().isOnline) return { success: true, offline: true };
        const res = await enviar(get());
        if (res.ok) {
          set({ pendiente: false });
          return { success: true };
        }
        if (res.permanentError) {
          set({ pendiente: false });
          return { success: false, error: res.permanentError };
        }
        return { success: true, offline: true };
      },

      sincronizarPendiente: async () => {
        if (activeSync) return activeSync;
        if (!get().pendiente || !useOfflineQueueStore.getState().isOnline) return false;
        activeSync = (async () => {
          const res = await enviar(get());
          if (res.ok || res.permanentError) set({ pendiente: false });
          return res.ok;
        })().finally(() => {
          activeSync = null;
        });
        return activeSync;
      },

      cargarDelServidor: async () => {
        try {
          if (!get().pendiente && useOfflineQueueStore.getState().isOnline) {
            const { data: auth } = await supabase.auth.getUser();
            const userId = auth?.user?.id;
            if (userId) {
              const { data } = await supabase
                .from("consentimientos_datos")
                .select("id, version, acepta_tratamiento, acepta_datos_salud, aceptado_at, revocado_at")
                .eq("user_id", userId)
                .eq("version", CONSENT_VERSION)
                .order("aceptado_at", { ascending: false })
                .limit(1)
                .maybeSingle();
              if (data) {
                const vigente = data.acepta_tratamiento && !data.revocado_at;
                set({
                  id: data.id,
                  version: data.version,
                  aceptaTratamiento: vigente,
                  aceptaDatosSalud: vigente && data.acepta_datos_salud,
                  aceptadoAt: data.aceptado_at,
                });
              }
            }
          }
        } catch {
          // Sin red o sin sesión: se decide con lo guardado localmente.
        }
        set({ verificado: true });
      },

      pedirHabilitarSalud: () => set({ reabrirSalud: true }),
      cerrarReapertura: () => set({ reabrirSalud: false }),
    }),
    {
      name: "gozster-consentimiento",
      version: 1,
      storage: createJSONStorage(() => userScopedStorage),
      partialize: (s) => ({
        id: s.id,
        version: s.version,
        aceptaTratamiento: s.aceptaTratamiento,
        aceptaDatosSalud: s.aceptaDatosSalud,
        aceptadoAt: s.aceptadoAt,
        pendiente: s.pendiente,
      }),
    },
  ),
);
