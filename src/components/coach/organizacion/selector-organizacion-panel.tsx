"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { StudioButton } from "@/components/coach/glass";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { cn } from "@/lib/utils";
import { invitarMiembro, type Organizacion } from "@/services/organizacion-service";
import { useOrganizacion } from "@/store/use-organizacion";

/**
 * GOZS-1773: lista de organizaciones y alta de una nueva, solo del superadmin. Se carga con `next/dynamic`
 * desde `selector-organizacion.tsx` al abrir el selector: ni el COACH ni el HEAD_COACH la descargan y no
 * entra al JS inicial de `/studio` (ADR-007 T03).
 */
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

export function NuevaOrganizacionDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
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
