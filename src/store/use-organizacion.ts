import { useMemo } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { safeStorage } from "@/store/use-offline-queue";
import { registerScopedStore } from "@/lib/session-store-registry";
import { CONTEXTO_SIN_ORG, permisosStudio, type PermisosStudio } from "@/lib/permisos-org";
import type { ContextoOrgLeido, ErrorOrg, Organizacion, ResultadoOrg } from "@/services/organizacion-service";

/** GOZS-1773: el servicio se baja recién al usarlo (después del arranque), fuera del JS inicial de `/studio`. */
const servicioOrg = () => import("@/services/organizacion-service");

/**
 * GOZS-1769: contexto multi-org de Studio (rol, org activa, selector del superadmin, catálogo por org).
 * Solo se persiste la última org elegida por el superadmin (spec §6); el resto se relee al entrar.
 */
export const CLAVE_ORG_ELEGIDA = "gozster-org-elegida";

export interface OrganizacionState {
  estado: "inicial" | "cargando" | "listo" | "error";
  contexto: ContextoOrgLeido;
  organizaciones: Organizacion[];
  /** Superadmin: org elegida en el selector (persistida). */
  orgElegidaId: string | null;
  /** Dueño de `orgElegidaId`: la elección no pasa a otra cuenta en el mismo navegador (ADR-007 R-01). */
  orgElegidaDe: string | null;
  userId: string | null;
  /** `null` = todavía no se leyó. */
  catalogoHabilitado: boolean | null;
  error: ErrorOrg | null;
  cargar: (userId: string) => Promise<void>;
  elegirOrg: (organizacionId: string) => Promise<void>;
  crearOrg: (nombre: string) => Promise<ResultadoOrg<string>>;
  fijarCatalogo: (habilitado: boolean) => Promise<ResultadoOrg<true>>;
}

const CONTEXTO_INICIAL: ContextoOrgLeido = { ...CONTEXTO_SIN_ORG, organizacionId: null, organizacionNombre: null };

/** Recarga las vistas al cambiar de org (spec §6). Inyectable en tests. */
export const recargaVistas = {
  recargar: () => {
    globalThis.location?.reload();
  },
};

/** Org sobre la que actúa la vista: la elegida (superadmin) o la propia. */
export function orgActivaDe(s: Pick<OrganizacionState, "contexto" | "organizaciones" | "orgElegidaId">): Organizacion | null {
  if (s.contexto.esSuperadmin) {
    return s.organizaciones.find((o) => o.id === s.orgElegidaId) ?? s.organizaciones[0] ?? null;
  }
  if (!s.contexto.organizacionId) return null;
  return {
    id: s.contexto.organizacionId,
    nombre: s.contexto.organizacionNombre ?? "",
    slug: "",
    alumnos: null,
  };
}

export function permisosDe(s: Pick<OrganizacionState, "contexto">): PermisosStudio {
  return permisosStudio(s.contexto);
}

export const useOrganizacion = create<OrganizacionState>()(
  persist(
    (set, get) => ({
      estado: "inicial",
      contexto: CONTEXTO_INICIAL,
      organizaciones: [],
      orgElegidaId: null,
      orgElegidaDe: null,
      userId: null,
      catalogoHabilitado: null,
      error: null,

      cargar: async (userId) => {
        // La elección guardada es de otra cuenta: no se usa.
        if (get().orgElegidaDe !== userId) set({ orgElegidaId: null, orgElegidaDe: null });
        set({ estado: "cargando", error: null, userId });
        const { leerContextoOrg, listarOrganizaciones, leerCatalogoHabilitado } = await servicioOrg();
        const ctx = await leerContextoOrg(userId);
        if (!ctx.ok) {
          set({ estado: "error", error: ctx.error });
          return;
        }
        let organizaciones: Organizacion[] = [];
        if (ctx.data.esSuperadmin) {
          const orgs = await listarOrganizaciones();
          if (!orgs.ok) {
            set({ estado: "error", error: orgs.error, contexto: ctx.data });
            return;
          }
          organizaciones = orgs.data;
        }
        set({ contexto: ctx.data, organizaciones, estado: "listo" });
        const activa = orgActivaDe(get());
        if (activa) {
          const cat = await leerCatalogoHabilitado(activa.id);
          set({ catalogoHabilitado: cat.ok ? cat.data : null });
        }
      },

      elegirOrg: async (organizacionId) => {
        if (!get().contexto.esSuperadmin || organizacionId === get().orgElegidaId) return;
        set({ orgElegidaId: organizacionId, orgElegidaDe: get().userId, catalogoHabilitado: null });
        // Contrato pendiente (GOZS-1765): la base filtra las vistas del superadmin por esta org. Sin la RPC
        // la elección igual queda guardada y las vistas de este PR (Equipo, catálogo) filtran por ella.
        await (await servicioOrg()).fijarOrgActiva(organizacionId);
        recargaVistas.recargar();
      },

      crearOrg: async (nombre) => {
        const { crearOrganizacion, listarOrganizaciones } = await servicioOrg();
        const r = await crearOrganizacion(nombre);
        if (r.ok) {
          const orgs = await listarOrganizaciones();
          if (orgs.ok) set({ organizaciones: orgs.data });
        }
        return r;
      },

      fijarCatalogo: async (habilitado) => {
        const activa = orgActivaDe(get());
        if (!activa) return { ok: false, error: { codigo: "invalido", mensaje: "Elegí una organización." } };
        const previo = get().catalogoHabilitado;
        set({ catalogoHabilitado: habilitado });
        const r = await (await servicioOrg()).fijarCatalogoHabilitado(activa.id, habilitado);
        if (!r.ok) set({ catalogoHabilitado: previo });
        return r;
      },
    }),
    {
      name: CLAVE_ORG_ELEGIDA,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({ orgElegidaId: s.orgElegidaId, orgElegidaDe: s.orgElegidaDe }),
    },
  ),
);

/** Permisos del usuario actual; memoizados sobre `contexto` (un selector que arma objetos nuevos haría bucle). */
export function usePermisosStudio(): PermisosStudio {
  const contexto = useOrganizacion((s) => s.contexto);
  return useMemo(() => permisosStudio(contexto), [contexto]);
}

registerScopedStore({
  id: "organizacion",
  reset: () => useOrganizacion.setState(useOrganizacion.getInitialState(), true),
  rehydrate: () => useOrganizacion.persist.rehydrate(),
});
