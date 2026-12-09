"use client";

import * as React from "react";
import Link from "next/link";
import { consentimientoVigente, useConsentimientoStore } from "@/store/use-consentimiento-store";

/**
 * Pantalla bloqueante de consentimiento de datos (GOZS-1117, Ley 25.326 art. 6, 7 y 12).
 * Se muestra a todo alumno sin aceptación vigente de `CONSENT_VERSION`, incluso si ya hizo el
 * onboarding. Dos checkboxes separados y sin pre-marcar: tratamiento (obligatorio) y datos de
 * salud (opcional). Offline: la aceptación se encola en el store con su `aceptado_at`.
 */
export function ConsentimientoGate() {
  const verificado = useConsentimientoStore((s) => s.verificado);
  const vigente = useConsentimientoStore(consentimientoVigente);
  const [tratamiento, setTratamiento] = React.useState(false);
  const [salud, setSalud] = React.useState(false);
  const [guardando, setGuardando] = React.useState(false);

  React.useEffect(() => {
    const verificar = () => void useConsentimientoStore.getState().verificarServidor();
    verificar();
    const unsub = useConsentimientoStore.persist.onFinishHydration(verificar);
    const alReconectar = () => void useConsentimientoStore.getState().sincronizar();
    window.addEventListener("online", alReconectar);
    return () => {
      unsub();
      window.removeEventListener("online", alReconectar);
    };
  }, []);

  if (!verificado || vigente) return null;

  const aceptar = async () => {
    if (!tratamiento || guardando) return;
    setGuardando(true);
    try {
      await useConsentimientoStore.getState().aceptar({ datosSalud: salud });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/80 p-4 sm:items-center"
      data-testid="consentimiento-gate"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="consentimiento-titulo"
        className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl bg-neutral-900 p-5 text-neutral-50"
      >
        <h2 id="consentimiento-titulo" className="text-xl font-bold">
          Tus datos, con tu permiso
        </h2>
        <p className="mt-2 text-sm text-neutral-300">
          Tratamos datos de cuenta, entrenamiento y, si lo aceptás, datos de salud (molestias, peso,
          sexo y cuestionario inicial). Tu entrenador asignado y el responsable de la plataforma
          acceden a ellos. Se alojan en Supabase y Vercel, con servidores fuera de Argentina: al
          aceptar consentís esa transferencia internacional. Podés ejercer tus derechos de acceso,
          rectificación y supresión, y revocar el consentimiento cuando quieras.
        </p>
        <p className="mt-2 text-sm">
          <Link href="/legal/privacidad" target="_blank" className="underline" data-testid="consentimiento-enlace">
            Leer el texto completo
          </Link>
        </p>

        <label className="mt-4 flex min-h-12 items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1 size-5 shrink-0"
            checked={tratamiento}
            onChange={(e) => setTratamiento(e.target.checked)}
            data-testid="consentimiento-tratamiento"
          />
          <span>
            Acepto el tratamiento de mis datos personales y su transferencia internacional.{" "}
            <strong>(Obligatorio)</strong>
          </span>
        </label>
        <label className="mt-2 flex min-h-12 items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1 size-5 shrink-0"
            checked={salud}
            onChange={(e) => setSalud(e.target.checked)}
            data-testid="consentimiento-salud"
          />
          <span>
            Acepto el tratamiento de mis datos de salud (sensibles). <strong>(Opcional)</strong> Sin
            esto tu entrenador no verá molestias.
          </span>
        </label>

        <button
          type="button"
          className="mt-4 min-h-12 w-full rounded-xl bg-white px-4 font-semibold text-black disabled:opacity-40"
          disabled={!tratamiento || guardando}
          onClick={() => void aceptar()}
          data-testid="consentimiento-aceptar"
        >
          Aceptar y continuar
        </button>
      </div>
    </div>
  );
}
