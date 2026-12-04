"use client";

import * as React from "react";
import Link from "next/link";
import { useAthleteStore } from "@/store/use-athlete-store";
import {
  CONSENT_VERSION,
  CONSENTIMIENTO_LEYENDA_AAIP,
  CONSENTIMIENTO_SECCIONES,
  CONSENTIMIENTO_TITULO,
  esConsentimientoVigente,
} from "@/lib/legal/consentimiento-datos";

interface ConsentimientoDatosGateProps {
  /** Contenido que se muestra recién cuando hay consentimiento vigente (p. ej. OnboardingAlumno). */
  children?: React.ReactNode;
  /** Permite sobrescribir la versión vigente en tests de cambio de `CONSENT_VERSION`. */
  consentVersion?: string;
}

/**
 * Gate bloqueante de consentimiento informado (Ley N° 25.326 · Disposición AAIP 10/2008).
 *
 * - Se muestra antes de `OnboardingAlumno` y también para alumnos existentes que ya
 *   completaron el onboarding pero todavía no aceptaron `CONSENT_VERSION`.
 * - 2 checkboxes separados (nunca pre-marcados): tratamiento base (obligatorio) y
 *   datos sensibles de salud (opcional).
 * - También se abre on-demand cuando el alumno aceptó solo tratamiento y luego toca
 *   "Habilitar datos de salud" desde "Tengo una molestia".
 */
export function ConsentimientoDatosGate({
  children,
  consentVersion = CONSENT_VERSION,
}: ConsentimientoDatosGateProps) {
  const consentimientoDatos = useAthleteStore((s) => s.consentimientoDatos);
  const consentimientoDatosCargado = useAthleteStore((s) => s.consentimientoDatosCargado);
  const consentimientoModalAbierto = useAthleteStore((s) => s.consentimientoModalAbierto);
  const aceptarConsentimientoDatos = useAthleteStore((s) => s.aceptarConsentimientoDatos);
  const setConsentimientoModalAbierto = useAthleteStore((s) => s.setConsentimientoModalAbierto);

  const [montado, setMontado] = React.useState(false);
  const [aceptaTratamiento, setAceptaTratamiento] = React.useState(false);
  const [aceptaDatosSalud, setAceptaDatosSalud] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const savingRef = React.useRef(false);

  React.useEffect(() => {
    setMontado(true);
  }, []);

  const vigente = esConsentimientoVigente(consentimientoDatos, consentVersion);
  const esModoHabilitarSalud = vigente && consentimientoModalAbierto;
  const debeMostrarGate =
    montado && (esModoHabilitarSalud || (consentimientoDatosCargado && !vigente));

  // Reinicia checkboxes (nunca pre-marcados) cada vez que el gate se abre.
  React.useEffect(() => {
    if (!debeMostrarGate) return;
    setAceptaTratamiento(false);
    setAceptaDatosSalud(false);
    setErrorMsg(null);
  }, [debeMostrarGate, consentVersion]);

  const cerrarOpcional = React.useCallback(() => {
    if (!esModoHabilitarSalud || savingRef.current) return;
    setConsentimientoModalAbierto(false);
  }, [esModoHabilitarSalud, setConsentimientoModalAbierto]);

  React.useEffect(() => {
    if (!esModoHabilitarSalud) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cerrarOpcional();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [esModoHabilitarSalud, cerrarOpcional]);

  const handleConfirm = React.useCallback(async () => {
    if (!aceptaTratamiento || savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const res = await aceptarConsentimientoDatos({
        aceptaTratamiento: true,
        aceptaDatosSalud,
        version: consentVersion,
      });
      if (!res.success && res.error) {
        setErrorMsg(res.error);
      }
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }, [aceptaTratamiento, aceptaDatosSalud, aceptarConsentimientoDatos, consentVersion]);

  if (!montado) return null;

  if (!debeMostrarGate) {
    return vigente ? <>{children}</> : null;
  }

  return (
    <div
      className="a-onb-wrap a-consent-wrap"
      role="dialog"
      aria-modal="true"
      aria-labelledby="consent-gate-title"
      data-testid="consent-gate"
    >
      <div className="a-app a-onb a-consent">
        <div className="a-steph">
          <span className="a-t-label">Privacidad · Ley 25.326</span>
          <span className="a-t-label a-muted" data-testid="consent-version-badge">
            v{consentVersion}
          </span>
        </div>

        <h1 id="consent-gate-title" className="a-t-h">
          {esModoHabilitarSalud
            ? "Habilitar datos de salud"
            : "Consentimiento de datos personales"}
        </h1>

        <p className="a-t-sec a-muted m-0">
          {esModoHabilitarSalud
            ? "Para informar molestias y que tu entrenador adapte la carga, necesitamos tu consentimiento expreso para datos sensibles de salud."
            : "Antes de usar GOZSter, revisá cómo tratamos tus datos personales y elegí si querés habilitar el registro de datos de salud."}
        </p>

        <section
          className="a-card a-consent-doc"
          aria-label={CONSENTIMIENTO_TITULO}
          data-testid="consent-legal-text"
        >
          <p className="a-t-bs m-0">{CONSENTIMIENTO_TITULO}</p>
          {CONSENTIMIENTO_SECCIONES.map((seccion) => (
            <p key={seccion.id} className="a-t-sec m-0">
              <strong>{seccion.titulo}:</strong>{" "}
              {seccion.fragmentos.map((frag, idx) =>
                frag.enfasis ? (
                  <strong key={idx}>{frag.texto}</strong>
                ) : (
                  <span key={idx}>{frag.texto}</span>
                ),
              )}
            </p>
          ))}
          <p className="a-t-sec a-muted a-consent-aaip m-0">{CONSENTIMIENTO_LEYENDA_AAIP}</p>
        </section>

        <Link
          href="/legal/privacidad"
          target="_blank"
          rel="noopener noreferrer"
          className="a-link a-consent-link"
          data-testid="consent-privacy-link"
        >
          Ver texto completo en /legal/privacidad
        </Link>

        <div className="a-consent-checks">
          <label className="a-consent-check" data-testid="consent-label-tratamiento">
            <input
              type="checkbox"
              checked={aceptaTratamiento}
              onChange={(e) => setAceptaTratamiento(e.target.checked)}
              data-testid="consent-checkbox-tratamiento"
            />
            <span className="a-t-sec">
              Acepto el tratamiento de mis datos personales y su alojamiento en servidores fuera de
              Argentina para usar GOZSter <strong>(obligatorio)</strong>.
            </span>
          </label>

          <label className="a-consent-check" data-testid="consent-label-salud">
            <input
              type="checkbox"
              checked={aceptaDatosSalud}
              onChange={(e) => setAceptaDatosSalud(e.target.checked)}
              data-testid="consent-checkbox-salud"
            />
            <span className="a-t-sec">
              Acepto el tratamiento de mis datos sensibles de salud (molestias, peso, sexo y
              cuestionario inicial) para que mi entrenador adapte la carga{" "}
              <strong>(opcional)</strong>.
            </span>
          </label>
        </div>

        {errorMsg && (
          <p className="a-pain a-alta a-t-sec m-0" role="alert" data-testid="consent-error">
            <span>{errorMsg}</span>
          </p>
        )}

        <div className="a-consent-actions">
          <button
            type="button"
            className="a-btn a-gym"
            disabled={!aceptaTratamiento || isSaving}
            onClick={() => void handleConfirm()}
            data-testid="consent-accept-btn"
          >
            {isSaving ? "Guardando…" : "Aceptar y continuar"}
          </button>

          {esModoHabilitarSalud && (
            <button
              type="button"
              className="a-btn a-ghost"
              disabled={isSaving}
              onClick={cerrarOpcional}
              data-testid="consent-cancel-btn"
            >
              Volver sin cambios
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
