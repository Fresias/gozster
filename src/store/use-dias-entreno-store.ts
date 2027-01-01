// Días y hora en que el alumno eligió entrenar (hoja «¿Qué días vas a entrenar?»).
//
// - Llegan dentro de `sync_alumno` (bloque opcional `diasEntreno`): no hay un pedido propio al abrir.
// - Se guardan por la cola offline (`GUARDAR_DIAS_ENTRENO`): sin señal quedan en el teléfono y viajan
//   al volver. Mientras hay un guardado en la cola manda lo del teléfono y no se pisa con el servidor.
// - Persisten por usuario (`userScopedStorage`) y se purgan al salir, junto con el identificador del
//   evento del calendario exportado.
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { registrarProveedorVersionesSync, type BloqueDiasEntrenoSync, type BloqueSync } from "@/lib/athlete/sync-alumno";
import { nuevoUuid } from "@/lib/athlete/uuid";
import { mismosDiasEntreno, normalizarDiasEntreno, type DiasEntreno } from "@/lib/dias-entreno";
import { registerScopedStore } from "@/lib/session-store-registry";
import { userScopedStorage } from "@/lib/user-storage";
import { haySenal, useOfflineQueueStore } from "./use-offline-queue";

/** Acción de la cola offline. El envío vive en `src/lib/dias-entreno-cola.ts`. */
export const GUARDAR_DIAS_ENTRENO_ACTION = "GUARDAR_DIAS_ENTRENO";

/** Cómo terminó un guardado: llegó al servidor, quedó en el teléfono para después o el servidor lo rechazó. */
export type ResultadoGuardarDias = "guardado" | "en_cola" | "rechazado";

export interface DiasEntrenoState {
  /** Alumno dueño de lo guardado acá. Solo se llena cuando el servidor mandó su bloque o él guardó. */
  usuario: string | null;
  /** Lo que muestra la app (puede estar todavía en la cola). */
  elegidos: DiasEntreno | null;
  /** Lo último que confirmó el servidor: a esto se vuelve si rechaza un guardado. */
  confirmados: DiasEntreno | null;
  /** Versión del bloque `diasEntreno` de `sync_alumno` para `usuario`. */
  version: string | null;
  /** Identificador del evento del calendario exportado: uno por alumno y teléfono, no es su id. */
  uidCalendario: string | null;
  /** Efímero: la hoja está abierta y desde cuándo (fija la fecha del archivo de calendario). */
  hojaAbierta: boolean;
  hojaAbiertaEn: string | null;
  /** Efímero: cómo terminó cada envío de la cola, por id de evento. */
  resultados: Record<string, "guardado" | "rechazado">;
  abrirHoja: () => void;
  cerrarHoja: () => void;
  aplicarBloque: (alumnoId: string, bloque: BloqueSync<BloqueDiasEntrenoSync>) => void;
  /** Guarda (o quita, con `null`) los días. Nunca rechaza: devuelve cómo terminó. */
  guardar: (alumnoId: string, valor: DiasEntreno | null) => Promise<ResultadoGuardarDias>;
  /** Lo llama el envío de la cola al terminar. */
  registrarEnvio: (eventoId: string, alumnoId: string, valor: DiasEntreno | null, resultado: "guardado" | "rechazado") => void;
}

/** Hay un guardado de días esperando en la cola: lo del teléfono manda sobre lo del servidor. */
export function hayGuardadoDiasPendiente(): boolean {
  return useOfflineQueueStore.getState().pendingEvents.some((e) => e.action === GUARDAR_DIAS_ENTRENO_ACTION);
}

export const useDiasEntrenoStore = create<DiasEntrenoState>()(
  persist(
    (set, get) => ({
      usuario: null,
      elegidos: null,
      confirmados: null,
      version: null,
      uidCalendario: null,
      hojaAbierta: false,
      hojaAbiertaEn: null,
      resultados: {},

      abrirHoja: () =>
        set((s) => ({
          hojaAbierta: true,
          hojaAbiertaEn: new Date().toISOString(),
          uidCalendario: s.uidCalendario ?? nuevoUuid(),
        })),
      cerrarHoja: () => set({ hojaAbierta: false }),

      aplicarBloque: (alumnoId, bloque) => {
        // Con un guardado en la cola no se toma nada del servidor ni se anota su versión: el próximo
        // pedido, ya enviado lo pendiente, trae el bloque entero.
        if (hayGuardadoDiasPendiente()) return;
        if (bloque.sinCambios) {
          // «Sin cambios» solo vale sobre lo guardado para este alumno y esa versión: si no coincide,
          // se olvida la versión y el próximo pedido trae el bloque entero.
          const { usuario, version } = get();
          if (usuario !== alumnoId || version !== bloque.version) set({ version: null });
          return;
        }
        const elegidos = normalizarDiasEntreno(bloque.elegidos);
        set({ usuario: alumnoId, elegidos, confirmados: elegidos, version: bloque.version });
      },

      guardar: async (alumnoId, valor) => {
        const limpio = valor ? normalizarDiasEntreno(valor) : null;
        if (valor && !limpio) return "rechazado";
        const cola = useOfflineQueueStore.getState();
        // El último guardado reemplaza a los anteriores que sigan en la cola: viaja uno solo.
        cola.removeEvents(cola.pendingEvents.filter((e) => e.action === GUARDAR_DIAS_ENTRENO_ACTION).map((e) => e.id));
        const eventoId = nuevoUuid();
        set((s) => ({
          usuario: alumnoId,
          elegidos: limpio,
          confirmados: s.usuario === alumnoId ? s.confirmados : null,
          version: null,
        }));
        cola.enqueueEvent({
          id: eventoId,
          action: GUARDAR_DIAS_ENTRENO_ACTION,
          payload: { alumnoId, dias: limpio?.dias ?? [], hora: limpio?.hora ?? null },
        });
        if (!haySenal()) return "en_cola";
        try {
          await useOfflineQueueStore.getState().flushQueue();
        } catch {
          return "en_cola";
        }
        const resultado = get().resultados[eventoId];
        if (resultado) {
          set((s) => {
            const { [eventoId]: _visto, ...resto } = s.resultados;
            return { resultados: resto };
          });
          return resultado;
        }
        return "en_cola";
      },

      registrarEnvio: (eventoId, alumnoId, valor, resultado) => {
        const s = get();
        const resultados = { ...s.resultados, [eventoId]: resultado };
        if (s.usuario !== alumnoId) {
          set({ resultados });
          return;
        }
        if (resultado === "guardado") {
          set({ resultados, confirmados: valor });
          return;
        }
        // Rechazado: se vuelve a lo último confirmado, salvo que ya haya otro guardado más nuevo en la cola.
        const hayOtro = useOfflineQueueStore
          .getState()
          .pendingEvents.some((e) => e.action === GUARDAR_DIAS_ENTRENO_ACTION && e.id !== eventoId);
        set(hayOtro ? { resultados } : { resultados, elegidos: s.confirmados, version: null });
      },
    }),
    {
      name: "gozster-dias-entreno",
      storage: createJSONStorage(() => userScopedStorage),
      // La hoja abierta y los resultados de envío son del momento: no se guardan.
      partialize: ({ usuario, elegidos, confirmados, version, uidCalendario }) => ({
        usuario,
        elegidos,
        confirmados,
        version,
        uidCalendario,
      }),
    },
  ),
);

/** Los días del alumno, solo si lo guardado es suyo. */
export function diasEntrenoDe(estado: Pick<DiasEntrenoState, "usuario" | "elegidos">, alumnoId: string | null | undefined) {
  return alumnoId && estado.usuario === alumnoId ? estado.elegidos : null;
}

/** Lo elegido todavía no llegó al servidor (quedó en la cola). */
export function diasEntrenoSinEnviar(estado: Pick<DiasEntrenoState, "elegidos" | "confirmados">): boolean {
  return !mismosDiasEntreno(estado.elegidos, estado.confirmados);
}

// El alumno pide el bloque `diasEntreno` de `sync_alumno`; la versión, solo si es suya y no hay un
// guardado en la cola (con uno pendiente se pide el bloque entero).
registrarProveedorVersionesSync("diasEntreno", (userId) => {
  const { usuario, version } = useDiasEntrenoStore.getState();
  return { versiones: { diasEntreno: usuario === userId && !hayGuardadoDiasPendiente() ? version : null } };
});

registerScopedStore({
  id: "dias-entreno",
  reset: () => {
    useDiasEntrenoStore.setState(useDiasEntrenoStore.getInitialState(), true);
  },
  rehydrate: () => useDiasEntrenoStore.persist.rehydrate(),
});
