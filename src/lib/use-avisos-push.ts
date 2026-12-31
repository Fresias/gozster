"use client";

/**
 * GOZS-1837: estado y acción de «Activar avisos» compartidos por el chat del alumno y el de Studio.
 * Sin `usuarioId` usa el usuario de la sesión: la fila de push_suscripciones pasa RLS solo con auth.uid().
 */

import * as React from "react";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import {
  getPushSubscriptionStatus,
  pushHabilitado,
  subscribeToPush,
  unsubscribeFromPush,
} from "@/lib/push-notifications";

export interface EstadoAvisosPush {
  isSubscribed: boolean;
  loading: boolean;
  message?: string;
}

async function usuarioDeSesion(): Promise<string | null> {
  try {
    const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id ?? null;
  } catch {
    return null;
  }
}

export function useAvisosPush(usuarioId?: string | null, mensajeActivo = "Te vamos a avisar cuando llegue un mensaje.") {
  const [estado, setEstado] = React.useState<EstadoAvisosPush>({ isSubscribed: false, loading: false });
  const [idSesion, setIdSesion] = React.useState<string | null>(null);
  const id = usuarioId || idSesion;

  React.useEffect(() => {
    if (usuarioId || !pushHabilitado()) return;
    let activo = true;
    void usuarioDeSesion().then((uid) => {
      if (activo) setIdSesion(uid);
    });
    return () => {
      activo = false;
    };
  }, [usuarioId]);

  React.useEffect(() => {
    if (!id || !pushHabilitado()) return;
    let activo = true;
    void getPushSubscriptionStatus(id).then((st) => {
      if (activo) setEstado((prev) => ({ ...prev, isSubscribed: st.isSubscribed }));
    });
    return () => {
      activo = false;
    };
  }, [id]);

  const alternar = async () => {
    if (!pushHabilitado() || estado.loading) return;
    setEstado((prev) => ({ ...prev, loading: true, message: undefined }));
    const uid = id ?? (await usuarioDeSesion());
    if (!uid) {
      setEstado({ isSubscribed: false, loading: false, message: "Iniciá sesión de nuevo para activar los avisos." });
      return;
    }
    if (estado.isSubscribed) {
      await unsubscribeFromPush(uid);
      setEstado({ isSubscribed: false, loading: false });
      return;
    }
    const res = await subscribeToPush(uid);
    setEstado(
      res.success
        ? { isSubscribed: true, loading: false, message: mensajeActivo }
        : { isSubscribed: false, loading: false, message: res.error || "No pudimos activar los avisos." },
    );
  };

  return { habilitado: pushHabilitado(), estado, alternar };
}
