"use client";

import { useEffect } from "react";

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (
      process.env.NODE_ENV === "production" &&
      typeof window !== "undefined" &&
      "serviceWorker" in navigator
    ) {
      // ADR-007 T07 (GOZS-1545): el registro baja después del primer paint, fuera del JS inicial.
      // GOZS-1593: no depende del módulo de push; el SW queda registrado sin aceptar notificaciones.
      void import("@/lib/sw-registro").then((m) => m.registerServiceWorker());
    }
  }, []);

  return null;
}
