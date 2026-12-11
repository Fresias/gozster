import { create } from "zustand";
import type { KpisNegocio } from "@/lib/kpis-negocio";

// GOZS-1389: último valor conocido de los KPIs de negocio en esta sesión de la pestaña (sin persistir).
// Al volver a Inicio se pinta este valor al instante en lugar de un 0 inicial; la recarga en segundo
// plano solo lo reemplaza si cambió. La clave incluye usuario, rol y período para no mezclar datos.

export const claveKpisNegocio = (userId: string | null, rol: string, periodo: string) =>
  `${userId ?? ""}|${rol}|${periodo}`;

interface KpisNegocioCacheState {
  porClave: Record<string, KpisNegocio>;
  guardar: (clave: string, kpis: KpisNegocio) => void;
}

export const useKpisNegocioCache = create<KpisNegocioCacheState>((set, get) => ({
  porClave: {},
  guardar: (clave, kpis) => {
    const previo = get().porClave[clave];
    if (previo && JSON.stringify(previo) === JSON.stringify(kpis)) return;
    set((s) => ({ porClave: { ...s.porClave, [clave]: kpis } }));
  },
}));
