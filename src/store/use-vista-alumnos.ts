import type { SupabaseClient } from "@supabase/supabase-js";
import { create } from "zustand";
import { crearCacheFresca } from "@/lib/frescura";
import { volcandoDatasetStudio } from "@/lib/studio-hidratacion";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import {
  fetchConteoAlumnos,
  fetchVistaAlumnos,
  filtroRpc,
  type AlumnoVista,
  type ConteoDirectorio,
  type CursorVistaAlumnos,
  type FiltroDirectorio,
  type PaginaVistaAlumnos,
} from "@/services/vista-alumnos-service";
import type { Database } from "@/types/database.types";

// GOZS-1445 (T-21a): caché de navegación del directorio de Alumnos. Por usuario y filtro guarda las
// páginas ya vistas y los contadores; al volver antes de que venza la frescura no se pide de nuevo.
// Vive en la memoria de la pestaña (sin persistir), igual que el resto de los stores de Studio.

export const VISTA_ALUMNOS_FRESCURA_MS = 30_000;

export interface ListaVistaAlumnos {
  filas: AlumnoVista[];
  siguiente: CursorVistaAlumnos | null;
  conteo: ConteoDirectorio | null;
  /** Primera página (o recarga) en curso. */
  cargando: boolean;
  /** Página siguiente en curso (scroll). */
  cargandoMas: boolean;
  error: string | null;
}

/** Clave por usuario y filtro; la búsqueda no distingue mayúsculas. */
export const claveVistaAlumnos = (userId: string | null, filtro: FiltroDirectorio) => {
  if (!userId) return null;
  const f = filtroRpc(filtro);
  if (typeof f.q === "string") f.q = f.q.toLowerCase();
  return `${userId}|${JSON.stringify(f)}`;
};

const lecturas = crearCacheFresca<true>(VISTA_ALUMNOS_FRESCURA_MS);

type Cliente = SupabaseClient<Database>;

interface VistaAlumnosState {
  porClave: Record<string, ListaVistaAlumnos>;
  /** Sube con cada alta, edición, baja o cobro: quien muestra la lista la vuelve a pedir. */
  version: number;
  /** Primera página y contadores leídos en el servidor: entran como lectura fresca. */
  sembrar: (userId: string | null, filtro: FiltroDirectorio, pagina: PaginaVistaAlumnos, conteo: ConteoDirectorio | null) => void;
  /** Primera página y contadores; no pide si lo que hay sigue fresco. */
  cargar: (client: Cliente, userId: string | null, filtro: FiltroDirectorio) => Promise<void>;
  /** Página siguiente (scroll); se suma a las ya vistas. Sin cursor o con un pedido en curso, no pide. */
  cargarMas: (client: Cliente, userId: string | null, filtro: FiltroDirectorio) => Promise<void>;
}

const vacia: ListaVistaAlumnos = {
  filas: [],
  siguiente: null,
  conteo: null,
  cargando: false,
  cargandoMas: false,
  error: null,
};

/** Une páginas sin repetir filas (una fila editada entre pedidos llega con sus datos nuevos). */
function sumarFilas(previas: AlumnoVista[], nuevas: AlumnoVista[]): AlumnoVista[] {
  const ids = new Set(nuevas.map((f) => f.id));
  return [...previas.filter((f) => !ids.has(f.id)), ...nuevas];
}

const mensaje = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const useVistaAlumnos = create<VistaAlumnosState>((set, get) => {
  const actualizar = (clave: string, cambio: Partial<ListaVistaAlumnos>) =>
    set((s) => ({ porClave: { ...s.porClave, [clave]: { ...(s.porClave[clave] ?? vacia), ...cambio } } }));

  return {
    porClave: {},
    version: 0,

    sembrar: (userId, filtro, pagina, conteo) => {
      const clave = claveVistaAlumnos(userId, filtro);
      if (!clave) return;
      vigilarCambiosDeAlumnos();
      lecturas.guardar(clave, true);
      actualizar(clave, { filas: pagina.filas, siguiente: pagina.siguiente, conteo, cargando: false, error: null });
    },

    cargar: async (client, userId, filtro) => {
      const clave = claveVistaAlumnos(userId, filtro);
      if (!clave) return;
      vigilarCambiosDeAlumnos();
      const actual = get().porClave[clave];
      if (actual?.cargando) return;
      if (actual && !actual.error && lecturas.faltaParaVencer(clave) > 0) return;
      actualizar(clave, { cargando: true, error: null });
      try {
        const [pagina, conteo] = await Promise.all([fetchVistaAlumnos(client, { filtro }), fetchConteoAlumnos(client, filtro)]);
        lecturas.guardar(clave, true);
        actualizar(clave, { filas: pagina.filas, siguiente: pagina.siguiente, conteo, cargando: false });
      } catch (err) {
        actualizar(clave, { cargando: false, error: mensaje(err) });
      }
    },

    cargarMas: async (client, userId, filtro) => {
      const clave = claveVistaAlumnos(userId, filtro);
      if (!clave) return;
      const actual = get().porClave[clave];
      if (!actual?.siguiente || actual.cargando || actual.cargandoMas) return;
      actualizar(clave, { cargandoMas: true, error: null });
      try {
        const pagina = await fetchVistaAlumnos(client, { filtro, cursor: actual.siguiente });
        const previas = get().porClave[clave]?.filas ?? [];
        actualizar(clave, { filas: sumarFilas(previas, pagina.filas), siguiente: pagina.siguiente, cargandoMas: false });
      } catch (err) {
        actualizar(clave, { cargandoMas: false, error: mensaje(err) });
      }
    },
  };
});

/** Da por viejas las listas guardadas: se siguen mostrando mientras llega la nueva lectura. */
export function invalidarVistaAlumnos(): void {
  lecturas.vaciar();
  useVistaAlumnos.setState((s) => ({ version: s.version + 1 }));
}

let vigilando = false;
/**
 * Un alta, una baja, una edición, un plan, una actividad o un cobro cambian la lista o los
 * contadores: desde ese momento lo guardado deja de contar como fresco. El volcado del dataset del
 * layout no cuenta (es una foto, no un cambio). Se engancha una sola vez por pestaña.
 */
export function vigilarCambiosDeAlumnos(): void {
  if (vigilando) return;
  vigilando = true;
  useCoachStudioStore.subscribe((s, previo) => {
    if (volcandoDatasetStudio()) return;
    if (
      s.alumnos !== previo.alumnos ||
      s.planes !== previo.planes ||
      s.contrataciones !== previo.contrataciones ||
      s.alumnoActividades !== previo.alumnoActividades ||
      s.estadosAlumno !== previo.estadosAlumno
    ) {
      invalidarVistaAlumnos();
    }
  });
  useCobrosStore.subscribe((s, previo) => {
    if (s.cobros !== previo.cobros && !volcandoDatasetStudio()) invalidarVistaAlumnos();
  });
}
