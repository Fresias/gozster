"use client";

import * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { MIN_PASSWORD_LENGTH } from "@/lib/password-policy";
import { aceptarInvitacionOrg, destinoPorRol, type ClienteAceptar } from "./aceptar-invitacion";

const CAMPO =
  "min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary";

export interface AceptarInvitacionOrgProps {
  token: string;
  crearCliente: () => ClienteAceptar;
  /** Navegación dura (las cookies de sesión viajan al middleware); en tests se inyecta. */
  irA?: (ruta: string) => void;
}

/**
 * GOZS-1781: `/invitacion?token=` de una invitación a la organización. La persona completa nombre y
 * contraseña; la cuenta se crea con la org y el rol de la invitación y entra directo.
 */
export function AceptarInvitacionOrg({ token, crearCliente, irA = (r) => window.location.assign(r) }: AceptarInvitacionOrgProps) {
  const [nombre, setNombre] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [creada, setCreada] = React.useState(false);
  const enviando = React.useRef(false);

  const enviar = async () => {
    if (enviando.current) return;
    enviando.current = true;
    setSaving(true);
    setError(null);
    try {
      const r = await aceptarInvitacionOrg(crearCliente(), { token, nombre, password, confirm });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      if (r.sesion) {
        irA(destinoPorRol(r.rol));
      } else {
        setCreada(true);
      }
    } finally {
      enviando.current = false;
      setSaving(false);
    }
  };

  if (creada) {
    return (
      <div className="space-y-4" data-testid="invitacion-org-creada">
        <p className="text-sm text-foreground">Tu cuenta quedó creada. Ingresá con tu mail y la contraseña que elegiste.</p>
        <Link href="/login">
          <Button size="lg" className="w-full">
            Ir a iniciar sesión
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void enviar();
      }}
      className="space-y-4" noValidate data-testid="invitacion-org-form">
      <div className="space-y-1.5">
        <label htmlFor="nombre" className="block text-xs font-semibold text-foreground">
          Nombre y apellido
        </label>
        <input
          id="nombre"
          name="nombre"
          type="text"
          autoComplete="name"
          required
          value={nombre}
          onChange={(ev) => setNombre(ev.target.value)}
          className={CAMPO}
          data-testid="invitacion-org-nombre"
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="password" className="block text-xs font-semibold text-foreground">
          Contraseña
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(ev) => setPassword(ev.target.value)}
          placeholder={`Mínimo ${MIN_PASSWORD_LENGTH} caracteres`}
          className={CAMPO}
          data-testid="invitacion-org-password"
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="confirm" className="block text-xs font-semibold text-foreground">
          Repetí la contraseña
        </label>
        <input
          id="confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(ev) => setConfirm(ev.target.value)}
          className={CAMPO}
          data-testid="invitacion-org-confirm"
        />
      </div>
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
          data-testid="invitacion-org-error"
        >
          {error}
        </div>
      )}
      <Button
        type="button"
        onClick={() => void enviar()}
        size="lg"
        disabled={saving} aria-busy={saving || undefined} className="w-full" data-testid="invitacion-org-aceptar">
        {saving ? "Creando tu cuenta..." : "Aceptar invitación"}
      </Button>
    </form>
  );
}
