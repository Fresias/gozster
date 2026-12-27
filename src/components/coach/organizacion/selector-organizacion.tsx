"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { StudioButton } from "@/components/coach/glass";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { ChevronDown } from "@/components/ui/icons-iniciales";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";
import { cn } from "@/lib/utils";
import { invitarMiembro, type Organizacion } from "@/services/organizacion-service";
import { useInicioStudioSync } from "@/store/use-inicio-studio-sync";
import { orgActivaDe, useOrganizacion, usePermisosStudio } from "@/store/use-organizacion";

/**
 * GOZS-1769: carga el contexto multi-org una vez por cuenta, después del arranque de Studio
 * (ADR-007: el montaje inicial hace un solo viaje, `sync_studio`).
 */
export function useCargarContextoOrg() {
  const userId = useInicioStudioSync((s) => s.userId);
  React.useEffect(() => {
    if (!userId) return;
    return despuesDelArranqueStudio(() => {
      const s = useOrganizacion.getState();
      if (s.userId === userId && (s.estado === "listo" || s.estado === "cargando")) return;
      void s.cargar(userId);
    });
  }, [userId]);
}

export interface ListaOrganizacionesProps {
  organizaciones: readonly Organizacion[];
  activaId: string | null;
  onElegir: (id: string) => void;
  onNueva: () => void;
}

export function ListaOrganizaciones({ organizaciones, activaId, onElegir, onNueva }: ListaOrganizacionesProps) {
  return (
    <div className="flex flex-col" data-testid="selector-org-lista">
      <ul role="listbox" aria-label="Organizaciones">
        {organizaciones.map((o) => (
          <li key={o.id} role="option" aria-selected={o.id === activaId}>
            <ListRow
              as="button"
              type="button"
              size="compact"
              selected={o.id === activaId}
              onClick={() => onElegir(o.id)}
              className={cn("touch-manipulation", o.id === activaId && "bg-muted font-semibold")}
              title={o.nombre}
              meta={o.alumnos !== null ? `${o.alumnos} alumnos` : undefined}
              data-testid={`selector-org-${o.slug || o.id}`}
            />
          </li>
        ))}
      </ul>
      <ListRow
        as="button"
        type="button"
        size="compact"
        onClick={onNueva}
        className="touch-manipulation border-t"
        title="+ Nueva organización"
        data-testid="selector-org-nueva"
      />
    </div>
  );
}

function NuevaOrganizacionDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const crearOrg = useOrganizacion((s) => s.crearOrg);
  const [nombre, setNombre] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [aviso, setAviso] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const guardando = React.useRef(false);

  const crear = async () => {
    if (guardando.current) return;
    if (!nombre.trim()) {
      setError("El nombre es obligatorio.");
      return;
    }
    guardando.current = true;
    setIsSaving(true);
    setError(null);
    try {
      const r = await crearOrg(nombre);
      if (!r.ok) {
        setError(r.error.mensaje);
        return;
      }
      if (email.trim()) {
        const inv = await invitarMiembro({ email, rol: "HEAD_COACH", tambienEntrena: false, organizacionId: r.data });
        if (!inv.ok) {
          setAviso(`La organización se creó, pero la invitación al head coach no salió: ${inv.error.mensaje}`);
          return;
        }
      }
      onOpenChange(false);
    } finally {
      guardando.current = false;
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} busy={isSaving}>
      <DialogContent fullOnMobile aria-labelledby="nueva-org-titulo" data-testid="nueva-org-dialog">
        <DialogHeader>
          <DialogTitle id="nueva-org-titulo">Nueva organización</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-3">
            <Field label="Nombre" error={error ?? undefined}>
              <Input className="text-base" value={nombre} onChange={(e) => setNombre(e.target.value)} data-testid="nueva-org-nombre" />
            </Field>
            <Field label="Mail del primer head coach" optional>
              <Input
                type="email"
                inputMode="email"
                className="text-base"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                data-testid="nueva-org-email"
              />
            </Field>
            {aviso ? <Alert variant="warning">{aviso}</Alert> : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <StudioButton variant="outline" onClick={() => onOpenChange(false)}>
            {aviso ? "Cerrar" : "Cancelar"}
          </StudioButton>
          {!aviso ? (
            <StudioButton onClick={() => void crear()} disabled={isSaving} aria-busy={isSaving || undefined} data-testid="nueva-org-crear">
              {isSaving ? "Creando…" : "Crear organización"}
            </StudioButton>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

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
          <span className="inline-flex items-center gap-1">
            {nombre || "Elegí una organización"}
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
