"use client";

import * as React from "react";
import { createClient } from "@/lib/supabase/browser";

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
    select: (cols: "tambien_entrena") => {
      eq: (col: "id", id: string) => { maybeSingle: () => PromiseLike<{ data: { tambien_entrena?: boolean } | null }> };
    };
  };
}

/**
 * GOZS-1530: sesión de staff y su bandera «También entrena». La sesión sale del almacenamiento local
 * (sin viaje a Auth); la bandera, del propio perfil (RLS: cada uno lee el suyo). Si algo falla queda
 * en `null`/`false`: el acceso sigue siendo «Vista del alumno».
 */
export async function leerTambienEntrenaPropio(
  client: ClienteTambienEntrena,
): Promise<{ sesion: SesionStaff | null; tambienEntrena: boolean }> {
  const user = (await client.auth.getSession())?.data?.session?.user;
  if (!user?.id) return { sesion: null, tambienEntrena: false };
  const sesion = { id: user.id, esAdmin: user.app_metadata?.rol === "ADMIN" };
  const { data } = await client.from("perfiles").select("tambien_entrena").eq("id", user.id).maybeSingle();
  return { sesion, tambienEntrena: data?.tambien_entrena === true };
}

export function useTambienEntrenaPropio() {
  const [sesionStaff, setSesionStaff] = React.useState<SesionStaff | null>(null);
  const [tambienEntrena, setTambienEntrena] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    leerTambienEntrenaPropio(createClient() as unknown as ClienteTambienEntrena)
      .then((r) => {
        if (!active) return;
        setSesionStaff(r.sesion);
        setTambienEntrena(r.tambienEntrena);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return { sesionStaff, tambienEntrena, setTambienEntrena };
}
