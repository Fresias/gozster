"use client";

import * as React from "react";
import Link from "next/link";
import { useAthleteStore } from "@/store/use-athlete-store";
import { TextoConsentimiento } from "@/components/legal/texto-consentimiento";
import { consentimientoVigente, RUTA_PRIVACIDAD } from "@/lib/consentimiento";

/**
 * Pantalla bloqueante de consentimiento de datos (GOZS-1117, Ley 25.326).
 *
 * Se monta en el layout del alumno por encima del onboarding: la ven tanto los alumnos nuevos
 * como los que ya hicieron el onboarding. Sin registro vigente para `CONSENT_VERSION` no se
 * puede usar la app. Dos casillas separadas y sin pre-marcar: tratamiento (obligatoria) y
 * datos de salud (opcional). Offline: la aceptación entra igual y se sincroniza al volver la red.
 */
export function ConsentimientoDatosGate() {
  const consentimientoDatos = useAthleteStore((s) => s.consentimientoDatos);
  const consentimientoAbierto = useAthleteStore((s) => s.consentimientoAbierto);
  const setConsentimientoAbierto = useAthleteStore((s) => s.setConsentimientoAbierto);
  const cargarConsentimiento = useAthleteStore((s) => s.cargarConsentimiento);
  const aceptarConsentimiento = useAthleteStore((s) => s.aceptarConsentimiento);

  const [montado, setMontado] = React.useState(false);
  const [verificado, setVerificado] = React.useState(false);
  const [aceptaTratamiento, setAceptaTratamiento] = React.useState(false);
  const [aceptaSalud, setAceptaSalud] = React.useState(false);
  const [guardando, setGuardando] = React.useState(false);
  const guardandoRef = React.useRef(false);

  const vigente = consentimientoVigente(consentimientoDatos);

  React.useEffect(() => {
    setMontado(true);
  }, []);

  // Sin registro local vigente, consultar el servidor (pudo aceptar en otro dispositivo).
  // Si no hay red o falla, se muestra la pantalla: aceptar de nuevo solo agrega una fila.
  React.useEffect(() => {
    if (!montado || vigente || verificado) return;
    void cargarConsentimiento().finally(() => setVerificado(true));
  }, [montado, vigente, verificado, cargarConsentimiento]);

  if (!montado) return null;
  if (vigente && !consentimientoAbierto) return null;

  if (!vigente && !verificado) {
    return (
      <div
        className="a-onb-wrap"
        style={{ zIndex: 60 }}
        aria-busy="true"
        aria-label="Verificando consentimiento"
        data-testid="consentimiento-verificando"
      />
    );
  }

  const aceptar = async () => {
    if (!aceptaTratamiento || guardandoRef.current) return;
    guardandoRef.current = true;
    setGuardando(true);
    try {
      await aceptarConsentimiento({
        aceptaDatosSalud: aceptaSalud,
        userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
      });
    } finally {
      guardandoRef.current = false;
      setGuardando(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="consentimiento-titulo"
      className="a-onb-wrap"
      style={{ zIndex: 60 }}
      data-testid="consentimiento-gate"
    >
      <div className="a-scroll">
        <div className="a-view">
          <div className="a-onb">
            <h1 id="consentimiento-titulo" className="a-t-h">
              Tus datos, con tu permiso
            </h1>
            <p className="a-t-body a-muted m-0">
              Antes de usar GOZSter necesitamos tu consentimiento. Leé cómo tratamos tus datos; el texto
              completo también está en{" "}
              <Link href={RUTA_PRIVACIDAD} className="underline" target="_blank" data-testid="consentimiento-link-privacidad">
                Privacidad y datos personales
              </Link>
              .
            </p>
            <div className="a-card a-t-sec flex max-h-[45vh] flex-col gap-3 overflow-y-auto p-4" tabIndex={0}>
              <TextoConsentimiento className="flex flex-col gap-3" />
            </div>
            <div className="a-checks a-t-body">
              <label>
                <input
                  type="checkbox"
                  checked={aceptaTratamiento}
                  onChange={(e) => setAceptaTratamiento(e.target.checked)}
                  data-testid="consentimiento-check-tratamiento"
                />
                <span>
                  Acepto el tratamiento de mis datos de cuenta y de entrenamiento y su alojamiento fuera de
                  Argentina. <b>(Obligatorio)</b>
                </span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={aceptaSalud}
                  onChange={(e) => setAceptaSalud(e.target.checked)}
                  data-testid="consentimiento-check-salud"
                />
                <span>
                  Acepto que se traten mis datos de salud (molestias, peso, sexo y cuestionario inicial) para
                  que mi coach adapte la carga. <b>(Opcional)</b>
                </span>
              </label>
            </div>
            <button
              type="button"
              className="a-btn a-gym"
              onClick={() => void aceptar()}
              disabled={!aceptaTratamiento || guardando}
              data-testid="consentimiento-aceptar"
            >
              {guardando ? "Guardando…" : "Aceptar y continuar"}
            </button>
            {vigente && consentimientoAbierto && (
              <button
                type="button"
                className="a-link"
                onClick={() => setConsentimientoAbierto(false)}
                data-testid="consentimiento-cancelar"
              >
                Volver sin cambios
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
