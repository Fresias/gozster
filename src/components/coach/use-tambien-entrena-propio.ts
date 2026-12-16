"use client";

import * as React from "react";
import { obtenerClienteNavegador } from "@/lib/supabase/perezoso";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";

export interface SesionStaff {
  id: string;
  esAdmin: boolean;
}

/** Cliente mínimo que necesita la lectura (sesión local + perfil propio). */
export interface ClienteTambienEntrena {
  auth: {
    getSession: () => Promise<{
      data?: { session?: { user?: { id?: string; app_metadata?: { rol?: unknown } } | null } | null } | null;
    } | null>;
  };
  from: (tabla: "perfiles") => {
    select: (cols: "rol, tambien_entrena") => {
      eq: (col: "id", id: string) => {
        maybeSingle: () => PromiseLike<{ data: { rol?: unknown; tambien_entrena?: boolean } | null }>;
      };
    };
  };
}

const normalizarRol = (rol: unknown): string | null =>
  typeof rol === "string" && rol.trim() ? rol.trim().toUpperCase() : null;

/**
 * GOZS-1530: sesión de staff y su bandera «También entrena». La sesión sale del almacenamiento local
 * (sin viaje a Auth); rol y bandera, del propio perfil en una sola lectura (RLS: cada uno lee el
 * suyo). Si algo falla queda en `null`/`false`: el acceso sigue siendo «Vista del alumno».
 */
export async function leerTambienEntrenaPropio(
  client: ClienteTambienEntrena,
): Promise<{ sesion: SesionStaff | null; tambienEntrena: boolean }> {
  const user = (await client.auth.getSession())?.data?.session?.user;
  if (!user?.id) return { sesion: null, tambienEntrena: false };
  const { data } = await client.from("perfiles").select("rol, tambien_entrena").eq("id", user.id).maybeSingle();
  const rol = normalizarRol(user.app_metadata?.rol) ?? normalizarRol(data?.rol);
  return { sesion: { id: user.id, esAdmin: rol === "ADMIN" }, tambienEntrena: data?.tambien_entrena === true };
}

export function useTambienEntrenaPropio() {
  const [sesionStaff, setSesionStaff] = React.useState<SesionStaff | null>(null);
  const [tambienEntrena, setTambienEntrena] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    // ADR-007 T07: en el arranque espera a `sync_studio` (un solo viaje); después corre en el acto.
    const cancelar = despuesDelArranqueStudio(() => {
      obtenerClienteNavegador()
        .then((cliente) => leerTambienEntrenaPropio(cliente as unknown as ClienteTambienEntrena))
        .then((r) => {
          if (!active) return;
          setSesionStaff(r.sesion);
          setTambienEntrena(r.tambienEntrena);
        })
        .catch(() => {});
    });
    return () => {
      active = false;
      cancelar();
    };
  }, []);

  return { sesionStaff, tambienEntrena, setTambienEntrena };
}
