"use client";

import * as React from "react";
import Link from "next/link";
import { TextoLegal } from "@/components/legal/texto-legal";
import { esConsentimientoVigente } from "@/lib/legal/consentimiento";
import { useConsentimientoStore } from "@/store/use-consentimiento-store";

/**
 * GOZS-1117: pantalla bloqueante de consentimiento (Ley 25.326 arts. 6, 7 y 12).
 *
 * Se monta en el layout del alumno por encima del onboarding y de la app. Aparece cuando
 * ya se resolvió el estado (`verificado`) y no hay aceptación vigente para `CONSENT_VERSION`,
 * o cuando el alumno la reabre para habilitar datos de salud. Dos checkboxes separados y sin
 * pre-marcar: tratamiento (obligatorio) y datos de salud (opcional). Sin señal, la aceptación
 * queda guardada con su hora y se sincroniza al reconectar.
 */
export function ConsentimientoDatos() {
  const verificado = useConsentimientoStore((s) => s.verificado);
  const vigente = useConsentimientoStore((s) => esConsentimientoVigente(s.registro));
  const reabierto = useConsentimientoStore((s) => s.reabierto);
  const aceptar = useConsentimientoStore((s) => s.aceptar);
  const cerrar = useConsentimientoStore((s) => s.cerrar);

  const [tratamiento, setTratamiento] = React.useState(false);
  const [salud, setSalud] = React.useState(false);
  const [guardando, setGuardando] = React.useState(false);
  const guardandoRef = React.useRef(false);
  const tituloRef = React.useRef<HTMLHeadingElement | null>(null);

  const visible = verificado && (!vigente || reabierto);

  React.useEffect(() => {
    if (!visible) return;
    setTratamiento(false);
    setSalud(false);
    tituloRef.current?.focus();
  }, [visible]);

  if (!visible) return null;

  const confirmar = async () => {
    if (!tratamiento || guardandoRef.current) return;
    guardandoRef.current = true;
    setGuardando(true);
    try {
      await aceptar({ aceptaDatosSalud: salud });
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
      data-testid="consentimiento-pantalla"
    >
      <div className="a-scroll">
        <div className="a-view">
          <div className="a-onb">
            <h1 id="consentimiento-titulo" ref={tituloRef} tabIndex={-1} className="a-t-h">
              Tus datos y tu privacidad
            </h1>
            <p className="a-t-body a-muted m-0">
              Antes de seguir, leé cómo tratamos tus datos. Los de salud son voluntarios.
            </p>
            <TextoLegal
              omitirTitulo
              className="a-card grid gap-2 max-h-[45vh] overflow-y-auto"
              parrafoClassName="a-t-sec m-0"
            />
            <Link
              href="/legal/privacidad"
              target="_blank"
              rel="noopener"
              className="a-link a-t-bs"
              data-testid="consentimiento-link-privacidad"
            >
              Ver el texto completo en /legal/privacidad
            </Link>

            <div className="a-checks a-t-body">
              <label>
                <input
                  type="checkbox"
                  checked={tratamiento}
                  onChange={(e) => setTratamiento(e.target.checked)}
                  data-testid="consentimiento-check-tratamiento"
                />
                <span>
                  Acepto el tratamiento de mis datos personales y su alojamiento fuera de Argentina
                  (obligatorio para usar la app).
                </span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={salud}
                  onChange={(e) => setSalud(e.target.checked)}
                  data-testid="consentimiento-check-salud"
                />
                <span>
                  Acepto el tratamiento de mis datos de salud (molestias, peso, sexo y cuestionario
                  inicial) para que mi coach adapte la carga. Opcional.
                </span>
              </label>
            </div>

            <div className="a-grow" />
            <button
              type="button"
              className="a-btn"
              disabled={!tratamiento || guardando}
              onClick={() => void confirmar()}
              data-testid="consentimiento-aceptar"
            >
              {guardando ? "Guardando…" : "Aceptar y continuar"}
            </button>
            {reabierto && vigente && (
              <button
                type="button"
                className="a-link"
                onClick={cerrar}
                data-testid="consentimiento-volver"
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
