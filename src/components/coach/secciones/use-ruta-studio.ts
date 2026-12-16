"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { rutaPendienteAlcanzada, rutaPendienteStudio, suscribirRutaStudio } from "@/lib/navegacion-studio";

const sinPendienteEnServidor = () => null;

/**
 * GOZS-1567 (ADR-007 T10d): la ruta que se ve en `/studio`. Tras un cambio de sección en el cliente,
 * la ruta del clic (avisada en el mismo manejador, prioridad de evento discreto) mientras Next todavía
 * no la aplicó a `usePathname`; en el resto, `usePathname`. Así la pestaña activa, el título y la
 * sección cambian en el mismo cuadro, sin esperar la transición de Next, y una navegación de Next a
 * otra ruta no queda tapada por un cambio anterior.
 */
export function useRutaStudio(): ReturnType<typeof usePathname> {
  const pathname = usePathname();
  const pendiente = React.useSyncExternalStore(suscribirRutaStudio, rutaPendienteStudio, sinPendienteEnServidor);
  React.useLayoutEffect(() => {
    if (pendiente && pathname === pendiente.ruta) rutaPendienteAlcanzada(pathname);
  }, [pathname, pendiente]);
  return pendiente && pathname === pendiente.desde ? pendiente.ruta : pathname;
}
