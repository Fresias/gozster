import type { SupabaseClient } from "@supabase/supabase-js";
import { create } from "zustand";
import { crearCacheFresca } from "@/lib/frescura";
import { volcandoDatasetStudio } from "@/lib/studio-hidratacion";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import {
  fetchVistaAlumnos,
  normalizarBusquedaAlumnos,
  type AlumnoVista,
  type CursorVistaAlumnos,
  type PaginaVistaAlumnos,
} from "@/services/vista-alumnos-service";
import type { Database } from "@/types/database.types";

// GOZS-1445 (T-21a): caché de navegación de la vista de Alumnos. Conserva las páginas ya vistas por
// usuario y búsqueda; al volver antes de que venza la frescura no se pide de nuevo. Vive en la
// memoria de la pestaña (sin persistir), igual que el resto de los stores de sección de Studio.

export const VISTA_ALUMNOS_FRESCURA_MS = 30_000;

export interface ListaVistaAlumnos {
  filas: AlumnoVista[];
  siguiente: CursorVistaAlumnos | null;
  cargando: boolean;
  error: string | null;
}

export const claveVistaAlumnos = (userId: string | null, q: string | null | undefined) =>
  userId ? `${userId}|${normalizarBusquedaAlumnos(q).toLowerCase()}` : null;

const lecturas = crearCacheFresca<true>(VISTA_ALUMNOS_FRESCURA_MS);

type Cliente = SupabaseClient<Database>;

interface VistaAlumnosState {
  porClave: Record<string, ListaVistaAlumnos>;
  /** Primera página leída en el servidor: entra al store como lectura fresca. */
  sembrar: (userId: string | null, q: string | null | undefined, pagina: PaginaVistaAlumnos) => void;
  /** Primera página; no pide si la que hay sigue fresca. */
  cargar: (client: Cliente, userId: string | null, q?: string | null) => Promise<void>;
  /** Página siguiente (scroll); se suma a las ya vistas. Sin cursor o con un pedido en curso, no pide. */
  cargarMas: (client: Cliente, userId: string | null, q?: string | null) => Promise<void>;
}

const vacia: ListaVistaAlumnos = { filas: [], siguiente: null, cargando: false, error: null };

/** Une páginas sin repetir filas (una fila editada entre pedidos llega con sus datos nuevos). */
function sumarFilas(previas: AlumnoVista[], nuevas: AlumnoVista[]): AlumnoVista[] {
  const ids = new Set(nuevas.map((f) => f.id));
  return [...previas.filter((f) => !ids.has(f.id)), ...nuevas];
}

export const useVistaAlumnos = create<VistaAlumnosState>((set, get) => {
  const actualizar = (clave: string, cambio: Partial<ListaVistaAlumnos>) =>
    set((s) => ({ porClave: { ...s.porClave, [clave]: { ...(s.porClave[clave] ?? vacia), ...cambio } } }));

  return {
    porClave: {},

    sembrar: (userId, q, pagina) => {
      const clave = claveVistaAlumnos(userId, q);
      if (!clave) return;
      lecturas.guardar(clave, true);
      actualizar(clave, { filas: pagina.filas, siguiente: pagina.siguiente, cargando: false, error: null });
    },

    cargar: async (client, userId, q) => {
      const clave = claveVistaAlumnos(userId, q);
      if (!clave) return;
      vigilarCambiosDeAlumnos();
      const actual = get().porClave[clave];
      if (actual?.cargando) return;
      if (actual && !actual.error && lecturas.faltaParaVencer(clave) > 0) return;
      actualizar(clave, { cargando: true, error: null });
      try {
        const pagina = await fetchVistaAlumnos(client, { q });
        lecturas.guardar(clave, true);
        actualizar(clave, { filas: pagina.filas, siguiente: pagina.siguiente, cargando: false });
      } catch (err) {
        actualizar(clave, { cargando: false, error: err instanceof Error ? err.message : String(err) });
      }
    },

    cargarMas: async (client, userId, q) => {
      const clave = claveVistaAlumnos(userId, q);
      if (!clave) return;
      const actual = get().porClave[clave];
      if (!actual?.siguiente || actual.cargando) return;
      actualizar(clave, { cargando: true, error: null });
      try {
        const pagina = await fetchVistaAlumnos(client, { q, cursor: actual.siguiente });
        const previas = get().porClave[clave]?.filas ?? [];
        actualizar(clave, { filas: sumarFilas(previas, pagina.filas), siguiente: pagina.siguiente, cargando: false });
      } catch (err) {
        actualizar(clave, { cargando: false, error: err instanceof Error ? err.message : String(err) });
      }
    },
  };
});

/** Da por viejas las páginas guardadas: se siguen mostrando, pero la próxima visita las vuelve a pedir. */
export const invalidarVistaAlumnos = () => lecturas.vaciar();

let vigilando = false;
/**
 * Un alta, una baja o una edición de alumno cambia la lista: desde ese momento lo guardado deja de
 * contar como fresco. El volcado del dataset del layout no cuenta (es una foto, no un cambio).
 */
export function vigilarCambiosDeAlumnos(): void {
  if (vigilando) return;
  vigilando = true;
  useCoachStudioStore.subscribe((s, previo) => {
    if (s.alumnos !== previo.alumnos && !volcandoDatasetStudio()) invalidarVistaAlumnos();
  });
}
