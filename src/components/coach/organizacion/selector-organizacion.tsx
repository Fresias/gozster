"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { ChevronDown } from "@/components/ui/icons-iniciales";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { orgActivaDe, useOrganizacion, usePermisosStudio } from "@/store/use-organizacion";

// GOZS-1773: lo que solo usa el superadmin (lista y alta de organizaciones) baja al abrir el selector.
const ListaOrganizaciones = dynamic(() =>
  import("./selector-organizacion-panel").then((m) => m.ListaOrganizaciones),
);
const NuevaOrganizacionDialog = dynamic(() =>
  import("./selector-organizacion-panel").then((m) => m.NuevaOrganizacionDialog),
);

/**
 * GOZS-1769 (spec §6): superadmin → botón con el nombre de la org activa que abre la lista; head coach y
 * coach → el nombre de su org como texto; sin organización → nada.
 */
export function SelectorOrganizacion({ className }: { className?: string }) {
  const permisos = usePermisosStudio();
  const organizaciones = useOrganizacion((s) => s.organizaciones);
  const activaId = useOrganizacion((s) => orgActivaDe(s)?.id ?? null);
  const nombre = useOrganizacion((s) => orgActivaDe(s)?.nombre ?? "");
  const elegirOrg = useOrganizacion((s) => s.elegirOrg);
  const [abierto, setAbierto] = React.useState(false);
  const [nueva, setNueva] = React.useState(false);

  if (!permisos.multiOrg) return null;
  if (!permisos.verSelectorOrg) {
    return nombre ? (
      <span className={cn("truncate font-semibold", className)} data-testid="org-nombre">
        {nombre}
      </span>
    ) : null;
  }
  return (
    <>
      <Popover open={abierto} onOpenChange={setAbierto}>
        <PopoverTrigger
          className={cn("min-h-12 touch-manipulation rounded-md border px-2.5 py-1.5 font-semibold md:min-h-0", className)}
          aria-label={`Organización: ${nombre || "elegí una"}`}
          data-testid="selector-org"
        >
          <span className="inline-flex max-w-full min-w-0 items-center gap-1">
            <span className="truncate">{nombre || "Elegí una organización"}</span>
            <ChevronDown className="s-ic s-ic-16" aria-hidden="true" />
          </span>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[300px] p-1">
          <ListaOrganizaciones
            organizaciones={organizaciones}
            activaId={activaId}
            onElegir={(id) => {
              setAbierto(false);
              void elegirOrg(id);
            }}
            onNueva={() => {
              setAbierto(false);
              setNueva(true);
            }}
          />
        </PopoverContent>
      </Popover>
      {nueva ? <NuevaOrganizacionDialog open={nueva} onOpenChange={setNueva} /> : null}
    </>
  );
}
