"use client";

import { useEffect } from "react";

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (
      process.env.NODE_ENV === "production" &&
      typeof window !== "undefined" &&
      "serviceWorker" in navigator
    ) {
      // ADR-007 T07 (GOZS-1545): el registro (y el módulo de push con su cliente de Supabase) baja
      // después del primer paint, fuera del JS inicial.
      void import("@/lib/push-notifications").then((m) => m.registerServiceWorker());
    }
  }, []);

  return null;
}
