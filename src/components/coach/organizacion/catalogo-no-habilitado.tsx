"use client";

import * as React from "react";
import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";
import { BookOpen } from "@/components/ui/icons-iniciales";
import { orgActivaDe, permisosDe, useOrganizacion } from "@/store/use-organizacion";

/**
 * GOZS-1769 (spec §7): el catálogo de ejercicios es una función de pago habilitada por org.
 * Devuelve `true` solo cuando hay org y su interruptor está apagado. Sin organización (Studio previo
 * a multi-org) o mientras no se leyó, no bloquea: ninguna vista existente se rompe.
 */
export function useCatalogoBloqueado(): boolean {
  return useOrganizacion((s) => permisosDe(s).multiOrg && orgActivaDe(s) !== null && s.catalogoHabilitado === false);
}

export function CatalogoNoHabilitado({ className }: { className?: string }) {
  const nombreOrg = useOrganizacion((s) => orgActivaDe(s)?.nombre || "tu organización");
  const ajustes = useOrganizacion((s) => permisosDe(s).ajustesOrg);
  return (
    <EmptyState
      className={className}
      icon={<BookOpen aria-hidden="true" />}
      title={`El catálogo no está habilitado para ${nombreOrg}`}
      description="Es una función de pago. Pedile al administrador de la plataforma que la active."
      action={
        ajustes ? (
          <Link href="/studio/equipo#ajustes-organizacion" className="underline" data-testid="catalogo-habilitar-link">
            Habilitar en Ajustes de la organización
          </Link>
        ) : undefined
      }
      data-testid="catalogo-no-habilitado"
    />
  );
}
