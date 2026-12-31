"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { StudioButton } from "@/components/coach/glass";
import { StudioBotonEstado } from "@/components/coach/glass/studio-boton-estado";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Segmented, type SegmentedOption } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { CloudOff } from "@/components/ui/icons";
import { EMAIL_RE } from "@/components/coach/alta-alumno/datos-alta";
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
  /** `emailEnviado` false: la invitación quedó creada y quien invita compartió el enlace. */
  onListo: (email: string, emailEnviado: boolean) => void;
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
  /** Motivo bajo el campo: validación en el borde o lo que respondió el envío. */
  const [error, setError] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const guardando = React.useRef(false);
  /**
   * Lo que se intentó mandar cuando el envío no llegó (sin conexión o falla del servicio). Mientras el formulario
   * siga igual, repetirlo tal cual puede andar y el botón ofrece «Reintentar»; un rechazo (mail repetido, sin
   * permiso) no se arregla reintentando y deja el botón como estaba.
   */
  const [sinLlegar, setSinLlegar] = React.useState<string | null>(null);
  const pedido = [email, rol, tambienEntrena].join("\n");
  /** GOZS-1781: el mail no salió; se muestra el enlace para compartir. */
  const [enlace, setEnlace] = React.useState<string | null>(null);
  const [copiado, setCopiado] = React.useState(false);

  const enviar = async () => {
    if (guardando.current || sinConexion) return;
    if (!email.trim()) {
      setError("Ingresá el mail de la persona.");
      return;
    }
    if (!EMAIL_RE.test(email.trim())) {
      setError("Escribí un correo completo.");
      return;
    }
    guardando.current = true;
    setIsSaving(true);
    setError(null);
    setSinLlegar(null);
    try {
      const r = await onInvitar({ email, rol, tambienEntrena: rol === "HEAD_COACH" && tambienEntrena });
      if (r.ok) {
        const link = enlaceDe(r.data);
        if (link) setEnlace(link);
        else onListo(email.trim().toLowerCase(), true);
      } else {
        setError(r.error.mensaje);
        if (r.error.codigo === "red") setSinLlegar(pedido);
      }
    } finally {
      guardando.current = false;
      setIsSaving(false);
    }
  };

  if (enlace) {
    const copiar = async () => {
      try {
        await navigator.clipboard.writeText(enlace);
        setCopiado(true);
      } catch {
        setCopiado(false);
      }
    };
    return (
      <div className="flex flex-col gap-4" data-testid="invitar-enlace-panel">
        <Alert variant="warning" data-testid="invitar-sin-mail">
          No pudimos mandar el mail. La invitación quedó creada: compartí este enlace con la persona. Sirve una
          sola vez y vence en 7 días.
        </Alert>
        <Field label="Enlace de invitación">
          <Input
            readOnly
            className="text-base"
            value={enlace}
            onFocus={(e) => e.currentTarget.select()}
            data-testid="invitar-enlace"
          />
        </Field>
        <div className="flex justify-end gap-2">
          <StudioButton type="button" variant="outline" onClick={() => void copiar()} data-testid="invitar-copiar-enlace">
            {copiado ? "Copiado" : "Copiar enlace"}
          </StudioButton>
          <StudioButton
            type="button"
            onClick={() => onListo(email.trim().toLowerCase(), false)}
            data-testid="invitar-enlace-listo"
          >
            Listo
          </StudioButton>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void enviar();
      }}
      className="flex flex-col gap-4"
      data-testid="invitar-miembro-form"
    >
      <Field label="Mail" error={error ?? undefined} help="Le enviamos un enlace por correo.">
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
        <Alert
          variant="default"
          role="status"
          icon={<CloudOff className="s-ic s-ic-16" aria-hidden="true" />}
          data-testid="invitar-sin-conexion"
        >
          Sin conexión. Disponible al volver la señal.
        </Alert>
      ) : null}
      <div className="flex justify-end gap-2">
        <StudioButton type="button" variant="outline" onClick={onCancelar} data-testid="invitar-cancelar">
          Cancelar
        </StudioButton>
        {/* Con éxito el formulario se va (cierra o muestra el enlace): «hecho» no llega a verse acá. */}
        <StudioBotonEstado
          type="button"
          estado={isSaving ? "curso" : sinLlegar === pedido ? "error" : "reposo"}
          rotulos={{ reposo: "Enviar invitación", curso: "Enviando…", hecho: "Enviada" }}
          anuncios={{
            curso: "Enviando la invitación…",
            hecho: "Invitación enviada.",
            error: "No pudimos enviar la invitación. Revisá la conexión y probá de nuevo.",
          }}
          onClick={() => void enviar()}
          disabled={sinConexion}
          data-testid="invitar-enviar"
        />
      </div>
    </form>
  );
}

/** Enlace de la respuesta de invitar, si la hay (solo cuando el mail no salió). */
function enlaceDe(data: unknown): string | null {
  const d = data as { emailEnviado?: unknown; enlace?: unknown } | null;
  return d && d.emailEnviado === false && typeof d.enlace === "string" && d.enlace ? d.enlace : null;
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
          <DialogTitle id="invitar-miembro-titulo">Invitar a tu equipo</DialogTitle>
        </DialogHeader>
        <DialogBody>
          {open ? <FormularioInvitar {...form} onCancelar={() => onOpenChange(false)} /> : null}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
