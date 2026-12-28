"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { StudioTabs } from "@/components/coach/glass";

export type VistaCobros = "cuotas" | "ingresos";

const RUTA_VISTA: Record<VistaCobros, string> = { cuotas: "/studio/cobros", ingresos: "/studio/ingresos" };

/**
 * Las dos vistas de Cobros, cada una con su dirección. El router vive acá y no en `CobrosPanel`: leerlo ahí
 * volvía a renderizar toda la sección en cada navegación (GOZS-1572).
 */
export function CobrosVistas({ vista }: { vista: VistaCobros }) {
  const router = useRouter();
  const otra = RUTA_VISTA[vista === "cuotas" ? "ingresos" : "cuotas"];
  return (
    <div onPointerEnter={() => router.prefetch(otra)} onFocus={() => router.prefetch(otra)}>
      <StudioTabs<VistaCobros>
        data-testid="cobros-vistas"
        aria-label="Vista de Cobros"
        size="sm"
        value={vista}
        onChange={(v) => {
          if (v !== vista) router.push(RUTA_VISTA[v]);
        }}
        options={[
          { value: "cuotas", label: "Cuotas" },
          { value: "ingresos", label: "Ingresos" },
        ]}
      />
    </div>
  );
}
