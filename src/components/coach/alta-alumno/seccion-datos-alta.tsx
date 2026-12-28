"use client";

import * as React from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SECCION_DATOS } from "./datos-alta";

interface PropsSeccionDatosAlta {
  puedeAltaAuxiliar: boolean;
  rolAlta: "ALUMNO" | "ENTRENADOR_AUXILIAR";
  setRolAlta: React.Dispatch<React.SetStateAction<"ALUMNO" | "ENTRENADOR_AUXILIAR">>;
  loading: boolean;
  esAuxiliar: boolean;
  emailInputRef: React.RefObject<HTMLInputElement | null>;
  email: string;
  setEmail: React.Dispatch<React.SetStateAction<string>>;
  nombreCompleto: string;
  setNombreCompleto: React.Dispatch<React.SetStateAction<string>>;
  telefono: string;
  setTelefono: React.Dispatch<React.SetStateAction<string>>;
  sexo: "F" | "M";
  setSexo: React.Dispatch<React.SetStateAction<"F" | "M">>;
  pesoCorporalKg: string;
  setPesoCorporalKg: React.Dispatch<React.SetStateAction<string>>;
}

/** Alta, paso «Datos»: rol, nombre, correo, teléfono, sexo y peso. */
export function SeccionDatosAlta({
  puedeAltaAuxiliar,
  rolAlta,
  setRolAlta,
  loading,
  esAuxiliar,
  emailInputRef,
  email,
  setEmail,
  nombreCompleto,
  setNombreCompleto,
  telefono,
  setTelefono,
  sexo,
  setSexo,
  pesoCorporalKg,
  setPesoCorporalKg,
}: PropsSeccionDatosAlta) {
  "use no memo"; // Igual que el alta antes de partirla: sin React Compiler.
  return (
    <section
      id={SECCION_DATOS}
      aria-label="Datos personales"
      className="s-bloque s-bloque--borde grid gap-4"
    >
      {puedeAltaAuxiliar && (
        <Field label="Rol" htmlFor="alta-rol">
          <Select
            id="alta-rol"
            data-testid="alta-rol"
            value={rolAlta}
            onChange={(e) =>
              setRolAlta(e.target.value === "ENTRENADOR_AUXILIAR" ? "ENTRENADOR_AUXILIAR" : "ALUMNO")
            }
            disabled={loading}
          >
            <option value="ALUMNO">Alumno</option>
            <option value="ENTRENADOR_AUXILIAR">Entrenador auxiliar</option>
          </Select>
        </Field>
      )}
      {esAuxiliar && (
        <p className="s-t-sec m-0 text-muted-foreground" data-testid="alta-aviso-auxiliar">
          Queda vinculado a vos, entra a Studio con clave temporal y no ve montos hasta que lo habilites en su perfil.
        </p>
      )}
      <div className="s-form s-form--2">
        <Field label="Email" htmlFor="alta-email" required className="s-form__ancho">
          <Input
            ref={emailInputRef}
            id="alta-email"
            name="email"
            data-testid="alta-email"
            type="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            required
            value={email}
            onChange={(ev) => setEmail(ev.target.value)}
            placeholder="alumno@email.com"
          />
        </Field>

        <Field label="Nombre completo" htmlFor="alta-nombre" optional>
          <Input
            id="alta-nombre"
            name="nombre_completo"
            data-testid="alta-nombre"
            type="text"
            value={nombreCompleto}
            onChange={(ev) => setNombreCompleto(ev.target.value)}
            placeholder="Ej.: Juan Pérez"
          />
        </Field>

        <Field
          label="Teléfono"
          htmlFor="alta-telefono"
          optional
          optionalLabel="(opcional, para WhatsApp)"
        >
          <Input
            id="alta-telefono"
            name="telefono"
            data-testid="alta-telefono"
            type="tel"
            inputMode="tel"
            value={telefono}
            onChange={(ev) => setTelefono(ev.target.value)}
            placeholder="+54 9 11 ..."
          />
        </Field>

        {/* Sexo Biológico y Peso Corporal Aproximado */}
        <Field label="Sexo biológico" htmlFor="alta-sexo" required>
          <Select
            id="alta-sexo"
            name="sexo"
            data-testid="alta-sexo"
            required
            value={sexo}
            onChange={(ev) => setSexo(ev.target.value as "F" | "M")}
          >
            <option value="F">Femenino</option>
            <option value="M">Masculino</option>
          </Select>
        </Field>

        <Field label="Peso corporal aproximado (kg)" htmlFor="alta-peso">
          <Input
            id="alta-peso"
            name="peso_corporal_kg"
            data-testid="alta-peso"
            type="number"
            inputMode="decimal"
            step="0.1"
            min="20"
            max="300"
            value={pesoCorporalKg}
            onChange={(ev) => setPesoCorporalKg(ev.target.value)}
            placeholder="Ej.: 65"
          />
        </Field>
      </div>
    </section>
  );
}
