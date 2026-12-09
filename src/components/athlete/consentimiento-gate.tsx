"use client";

import * as React from "react";
import Link from "next/link";
import { useConsentimientoStore } from "@/store/use-consentimiento-store";
import { esConsentimientoVigente } from "@/lib/legal/consentimiento";

/**
 * Gate de consentimiento (GOZS-1117). Bloquea la Athlete App hasta que el alumno acepte el
 * tratamiento de datos para la versión vigente del texto. Los hijos siguen montados (el shell
 * activa el storage del usuario y sincroniza) pero `inert` mientras el gate está abierto.
 * Dos checkboxes separados y sin pre-marcar: tratamiento (obligatorio) y datos de salud (opcional).
 */
export function ConsentimientoGate({
  texto,
  children,
}: {
  texto: React.ReactNode;
  children: React.ReactNode;
}) {
  const verificado = useConsentimientoStore((s) => s.verificado);
  const version = useConsentimientoStore((s) => s.version);
  const aceptaTratamiento = useConsentimientoStore((s) => s.aceptaTratamiento);
  const reabrirSalud = useConsentimientoStore((s) => s.reabrirSalud);
  const vigente = esConsentimientoVigente({ version, aceptaTratamiento, aceptaDatosSalud: false });
  const abierto = verificado && (!vigente || reabrirSalud);

  return (
    <>
      <div inert={abierto} aria-hidden={abierto || undefined}>
        {children}
      </div>
      {abierto && <PantallaConsentimiento texto={texto} soloSalud={vigente} />}
    </>
  );
}

function PantallaConsentimiento({ texto, soloSalud }: { texto: React.ReactNode; soloSalud: boolean }) {
  const [tratamiento, setTratamiento] = React.useState(false);
  const [salud, setSalud] = React.useState(false);
  const [guardando, setGuardando] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const puedeContinuar = (soloSalud ? salud : tratamiento) && !guardando;

  const enviar = async () => {
    if (!puedeContinuar) return;
    setGuardando(true);
    setError(null);
    const res = await useConsentimientoStore
      .getState()
      .aceptar({ tratamiento: soloSalud ? true : tratamiento, salud });
    setGuardando(false);
    if (!res.success) setError(res.error ?? "No pudimos guardar tu consentimiento. Probá de nuevo.");
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="consentimiento-titulo"
      data-testid="consentimiento-gate"
      className="fixed inset-0 z-[1000] flex flex-col overflow-y-auto bg-background text-foreground"
    >
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 py-6">
        <h1 id="consentimiento-titulo" className="text-xl font-semibold">
          {soloSalud ? "Habilitar datos de salud" : "Antes de empezar"}
        </h1>
        <div className="max-h-[45dvh] overflow-y-auto rounded-lg border border-border p-3">{texto}</div>
        <Link href="/legal/privacidad" target="_blank" className="text-sm underline" data-testid="consentimiento-enlace">
          Ver el texto completo en una página aparte
        </Link>

        {!soloSalud && (
          <label className="flex min-h-12 items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 size-6 shrink-0"
              checked={tratamiento}
              onChange={(e) => setTratamiento(e.target.checked)}
              data-testid="consentimiento-tratamiento"
            />
            <span className="text-sm">
              Acepto el tratamiento de mis datos personales y su transferencia internacional (obligatorio para usar la app).
            </span>
          </label>
        )}
        <label className="flex min-h-12 items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 size-6 shrink-0"
            checked={salud}
            onChange={(e) => setSalud(e.target.checked)}
            data-testid="consentimiento-salud"
          />
          <span className="text-sm">
            Acepto el tratamiento de mis datos de salud (molestias, peso, sexo, cuestionario). Es voluntario: sin esto no podrás reportar molestias.
          </span>
        </label>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={enviar}
          disabled={!puedeContinuar}
          className="min-h-12 rounded-lg bg-primary px-4 text-base font-medium text-primary-foreground disabled:opacity-50"
          data-testid="consentimiento-continuar"
        >
          {guardando ? "Guardando…" : soloSalud ? "Habilitar" : "Continuar"}
        </button>
        {soloSalud && (
          <button
            type="button"
            onClick={() => useConsentimientoStore.getState().cerrarReapertura()}
            className="min-h-12 text-sm underline"
          >
            Ahora no
          </button>
        )}
      </div>
    </div>
  );
}
