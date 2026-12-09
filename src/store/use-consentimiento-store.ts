import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { userScopedStorage } from "@/lib/user-storage";
import { supabase } from "@/lib/supabase/client";
import { CONSENT_VERSION, filaVigente, type ConsentimientoFila } from "@/lib/consentimiento";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

/**
 * Consentimiento de datos (GOZS-1117). Offline-first: la aceptación se guarda local con su
 * `aceptado_at` original y `pendiente` hasta que el insert llega al servidor
 * (mismo patrón que `onboardingCompletadoPendiente`).
 */
interface ConsentimientoState {
  /** Versión aceptada localmente (null = no aceptó nada en este dispositivo). */
  version: string | null;
  aceptaTratamiento: boolean;
  aceptaDatosSalud: boolean;
  aceptadoAt: string | null;
  pendiente: boolean;
  /** true cuando ya se consultó al servidor (o no hay red y se confía en lo local). */
  verificado: boolean;
  aceptar: (opts: { datosSalud: boolean }) => Promise<void>;
  sincronizar: () => Promise<boolean>;
  /** Vuelve a mostrar el gate (p. ej. para habilitar datos de salud); la nueva aceptación es una fila nueva. */
  reabrir: () => void;
  verificarServidor: () => Promise<void>;
}

let sincronizando: Promise<boolean> | null = null;

const estadoInicial = {
  version: null,
  aceptaTratamiento: false,
  aceptaDatosSalud: false,
  aceptadoAt: null,
  pendiente: false,
  verificado: false,
};

export const useConsentimientoStore = create<ConsentimientoState>()(
  persist(
    (set, get) => ({
      ...estadoInicial,
      aceptar: async ({ datosSalud }) => {
        set({
          version: CONSENT_VERSION,
          aceptaTratamiento: true,
          aceptaDatosSalud: datosSalud,
          aceptadoAt: new Date().toISOString(),
          pendiente: true,
          verificado: true,
        });
        await get().sincronizar();
      },
      reabrir: () => set({ version: null, aceptaTratamiento: false, aceptaDatosSalud: false, verificado: true }),
      sincronizar: async () => {
        if (sincronizando) return sincronizando;
        const s = get();
        if (!s.pendiente || !s.aceptadoAt || !useOfflineQueueStore.getState().isOnline) return false;
        sincronizando = (async () => {
          try {
            const { data } = await supabase.auth.getUser();
            const userId = data.user?.id;
            if (!userId) return false;
            const cur = get();
            const { error } = await supabase.from("consentimientos_datos").insert({
              user_id: userId,
              version: cur.version ?? CONSENT_VERSION,
              acepta_tratamiento: cur.aceptaTratamiento,
              acepta_datos_salud: cur.aceptaDatosSalud,
              aceptado_at: cur.aceptadoAt ?? undefined,
              user_agent: typeof navigator !== "undefined" ? navigator.userAgent : null,
            });
            if (error) return false;
            set({ pendiente: false });
            return true;
          } catch {
            return false;
          }
        })().finally(() => {
          sincronizando = null;
        });
        return sincronizando;
      },
      verificarServidor: async () => {
        if (get().pendiente || !useOfflineQueueStore.getState().isOnline) {
          // Pendiente: lo local manda. Sin red: se confía en lo local (si no hay nada, el gate se muestra).
          set({ verificado: true });
          return;
        }
        try {
          const { data: auth } = await supabase.auth.getUser();
          if (!auth.user) {
            set({ verificado: true });
            return;
          }
          const { data, error } = await supabase
            .from("consentimientos_datos")
            .select("version, acepta_tratamiento, acepta_datos_salud, aceptado_at, revocado_at")
            .eq("user_id", auth.user.id)
            .order("aceptado_at", { ascending: false });
          if (error) {
            set({ verificado: true });
            return;
          }
          const fila = filaVigente((data ?? []) as ConsentimientoFila[]);
          set(
            fila
              ? {
                  version: fila.version,
                  aceptaTratamiento: true,
                  aceptaDatosSalud: fila.acepta_datos_salud,
                  aceptadoAt: fila.aceptado_at,
                  verificado: true,
                }
              : { ...estadoInicial, verificado: true },
          );
        } catch {
          set({ verificado: true });
        }
      },
    }),
    {
      name: "gozster-consentimiento",
      storage: createJSONStorage(() => userScopedStorage),
      partialize: (s) => ({
        version: s.version,
        aceptaTratamiento: s.aceptaTratamiento,
        aceptaDatosSalud: s.aceptaDatosSalud,
        aceptadoAt: s.aceptadoAt,
        pendiente: s.pendiente,
      }),
    },
  ),
);

/** true si el alumno aceptó la versión vigente (localmente o ya sincronizado). */
export function consentimientoVigente(s: Pick<ConsentimientoState, "version" | "aceptaTratamiento">): boolean {
  return s.aceptaTratamiento && s.version === CONSENT_VERSION;
}
