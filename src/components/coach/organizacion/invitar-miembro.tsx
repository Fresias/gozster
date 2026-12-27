"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { StudioButton } from "@/components/coach/glass";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Segmented, type SegmentedOption } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import type { DatosInvitacion, ResultadoOrg, RolInvitable } from "@/services/organizacion-service";

const OPCIONES_ROL: SegmentedOption<RolInvitable>[] = [
  { value: "ALUMNO", testId: "invitar-rol-ALUMNO", label: "Alumno" },
  { value: "COACH", testId: "invitar-rol-COACH", label: "Coach" },
  { value: "HEAD_COACH", testId: "invitar-rol-HEAD_COACH", label: "Head coach" },
];

const AYUDA_ROL: Record<RolInvitable, string> = {
  ALUMNO: "Entrena con un coach del equipo. No entra a Studio.",
  COACH: "Ve solo sus alumnos asignados. No da de baja ni modifica.",
  HEAD_COACH: "Socio: gestiona el equipo y ve las finanzas de la organización.",
};

export interface FormularioInvitarProps {
  onInvitar: (datos: Omit<DatosInvitacion, "organizacionId">) => Promise<ResultadoOrg<unknown>>;
  onListo: (email: string) => void;
  onCancelar: () => void;
  /** Sin señal: las acciones de gobierno no se encolan (spec §8). */
  sinConexion?: boolean;
}

/**
 * GOZS-1769 (spec §2 «Invitar»): mail + rol (default Coach) + «También entrena» solo con Head coach.
 * `isSaving` atómico: un segundo envío mientras guarda no sale.
 */
export function FormularioInvitar({ onInvitar, onListo, onCancelar, sinConexion = false }: FormularioInvitarProps) {
  const [email, setEmail] = React.useState("");
  const [rol, setRol] = React.useState<RolInvitable>("COACH");
  const [tambienEntrena, setTambienEntrena] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const guardando = React.useRef(false);

  const enviar = async () => {
    if (guardando.current || sinConexion) return;
    if (!email.trim()) {
      setError("Ingresá el mail de la persona.");
      return;
    }
    guardando.current = true;
    setIsSaving(true);
    setError(null);
    try {
      const r = await onInvitar({ email, rol, tambienEntrena: rol === "HEAD_COACH" && tambienEntrena });
      if (r.ok) onListo(email.trim().toLowerCase());
      else setError(r.error.mensaje);
    } finally {
      guardando.current = false;
      setIsSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void enviar();
      }}
      className="flex flex-col gap-4"
      data-testid="invitar-miembro-form"
    >
      <Field label="Mail" error={error ?? undefined}>
        <Input
          type="email"
          inputMode="email"
          autoComplete="email"
          className="text-base"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          data-testid="invitar-email"
        />
      </Field>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Rol</span>
        <Segmented<RolInvitable>
          value={rol}
          onChange={setRol}
          options={OPCIONES_ROL}
          aria-label="Rol"
          data-testid="invitar-rol"
        />
        <p className="text-xs text-subtle-foreground" data-testid="invitar-ayuda-rol">
          {AYUDA_ROL[rol]}
        </p>
      </div>
      {rol === "HEAD_COACH" ? (
        <Switch
          label="También entrena"
          checked={tambienEntrena}
          onChange={(e) => setTambienEntrena(e.target.checked)}
          data-testid="invitar-tambien-entrena"
        />
      ) : null}
      {sinConexion ? (
        <Alert variant="default" data-testid="invitar-sin-conexion">
          Disponible al volver la señal.
        </Alert>
      ) : null}
      <div className="flex justify-end gap-2">
        <StudioButton type="button" variant="outline" onClick={onCancelar} data-testid="invitar-cancelar">
          Cancelar
        </StudioButton>
        <StudioButton
          type="button"
          onClick={() => void enviar()}
          disabled={isSaving || sinConexion}
          aria-busy={isSaving || undefined}
          data-testid="invitar-enviar"
        >
          {isSaving ? "Enviando…" : "Enviar invitación"}
        </StudioButton>
      </div>
    </form>
  );
}

export interface InvitarMiembroDialogProps extends Omit<FormularioInvitarProps, "onCancelar"> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function InvitarMiembroDialog({ open, onOpenChange, ...form }: InvitarMiembroDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent fullOnMobile aria-labelledby="invitar-miembro-titulo" data-testid="invitar-miembro-dialog">
        <DialogHeader>
          <DialogTitle id="invitar-miembro-titulo">Invitar al equipo</DialogTitle>
        </DialogHeader>
        <DialogBody>
          {open ? <FormularioInvitar {...form} onCancelar={() => onOpenChange(false)} /> : null}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
