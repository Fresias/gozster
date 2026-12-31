"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { StudioButton } from "@/components/coach/glass";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { BUSQUEDA_MIN, iniciales } from "@/lib/plataforma";
import type { OrganizacionPlataforma, PersonaPlataforma, ResultadoOrg } from "@/services/organizacion-service";

const ROTULO_ROL: Record<string, string> = { HEAD_COACH: "Head coach", COACH: "Coach", ALUMNO: "Alumno" };
const ESPERA_MS = 250;
const NECESITA_ORIGEN = "Elegí primero la organización de la persona.";

export interface PersonasPlataformaProps {
  orgs: OrganizacionPlataforma[];
  sinConexion: boolean;
  buscar: (texto: string) => Promise<ResultadoOrg<PersonaPlataforma[]>>;
  mover: (persona: PersonaPlataforma, destinoId: string) => Promise<ResultadoOrg<true>>;
  onOperar: (orgId: string) => void;
}

/** Spec §2.3: buscar una persona (en la org activa) y moverla a otra organización. */
export function PersonasPlataforma(p: PersonasPlataformaProps) {
  const [texto, setTexto] = React.useState("");
  const [estado, setEstado] = React.useState<"inicial" | "cargando" | "error" | "listo">("inicial");
  const [resultados, setResultados] = React.useState<PersonaPlataforma[]>([]);
  const [intento, setIntento] = React.useState(0);
  const [moviendo, setMoviendo] = React.useState<PersonaPlataforma | null>(null);
  const buscar = p.buscar;

  React.useEffect(() => {
    const q = texto.trim();
    if (q.length < BUSQUEDA_MIN) {
      setEstado("inicial");
      setResultados([]);
      return;
    }
    let vigente = true;
    const t = setTimeout(() => {
      setEstado("cargando");
      void buscar(q).then((r) => {
        if (!vigente) return;
        if (r.ok) {
          setResultados(r.data);
          setEstado("listo");
        } else setEstado("error");
      });
    }, ESPERA_MS);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [texto, buscar, intento]);

  const nombreOrg = (id: string) => p.orgs.find((o) => o.id === id)?.nombre ?? "otra organización";

  let cuerpo: React.ReactNode = null;
  if (estado === "cargando")
    cuerpo = (
      <div className="space-y-2" aria-busy="true" data-testid="plataforma-personas-cargando">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="h-14 animate-pulse rounded-md bg-muted" />
        ))}
      </div>
    );
  else if (estado === "error")
    cuerpo = (
      <Alert variant="destructive" data-testid="plataforma-personas-error">
        No pudimos buscar.{" "}
        <StudioButton variant="link" onClick={() => setIntento((n) => n + 1)} data-testid="plataforma-personas-error-reintentar">
          Reintentar
        </StudioButton>
      </Alert>
    );
  else if (estado === "listo" && resultados.length === 0)
    cuerpo = (
      <p className="py-6 text-center text-muted-foreground" data-testid="plataforma-personas-sin-resultados">
        Sin resultados para &quot;{texto.trim()}&quot;
      </p>
    );
  else if (estado === "listo")
    cuerpo = (
      <ul className="divide-y rounded-md border" data-testid="plataforma-personas">
        {resultados.map((r) => (
          <li key={r.perfilId} className="flex min-h-14 flex-wrap items-center gap-3 px-3 py-2" data-testid={`plataforma-persona-${r.perfilId}`}>
            <span
              aria-hidden="true"
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold"
            >
              {iniciales(r.nombre)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold select-text">{r.nombre}</span>
              <span className="block truncate text-sm text-muted-foreground">
                {ROTULO_ROL[r.rol] ?? r.rol} · {nombreOrg(r.organizacionId)}
              </span>
            </span>
            <StudioButton
              plano
              size="touch"
              variant="outline"
              disabled={p.sinConexion}
              onClick={() => setMoviendo(r)}
              data-testid={`plataforma-mover-${r.perfilId}`}
            >
              Mover a otra organización
            </StudioButton>
          </li>
        ))}
      </ul>
    );

  return (
    <section className="space-y-3" aria-label="Personas">
      <Field label="Buscar persona" help="Se busca dentro de la organización activa">
        <SearchInput
          className="text-base"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onClear={() => setTexto("")}
          placeholder="Nombre o mail"
          data-testid="plataforma-personas-buscar"
        />
      </Field>
      {cuerpo}
      <MoverPersonaDialog
        persona={moviendo}
        orgs={p.orgs}
        onCerrar={() => setMoviendo(null)}
        mover={p.mover}
        onOperar={p.onOperar}
        onMovida={(perfilId) => setResultados((rs) => rs.filter((x) => x.perfilId !== perfilId))}
      />
    </section>
  );
}

export function MoverPersonaDialog({
  persona,
  orgs,
  onCerrar,
  mover,
  onOperar,
  onMovida,
}: {
  persona: PersonaPlataforma | null;
  orgs: OrganizacionPlataforma[];
  onCerrar: () => void;
  mover: PersonasPlataformaProps["mover"];
  onOperar: (orgId: string) => void;
  onMovida: (perfilId: string) => void;
}) {
  const [destinoId, setDestinoId] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const enCurso = React.useRef(false);

  React.useEffect(() => {
    setDestinoId("");
    setError(null);
  }, [persona?.perfilId]);

  if (!persona) return null;
  const origen = orgs.find((o) => o.id === persona.organizacionId);
  const origenNombre = origen?.nombre ?? "su organización";
  const destino = orgs.find((o) => o.id === destinoId);
  const opciones = orgs.filter((o) => o.id !== persona.organizacionId).map((o) => ({ value: o.id, label: o.nombre }));
  const nombre = persona.nombre;

  async function confirmar() {
    if (enCurso.current || !destinoId || !persona) return;
    enCurso.current = true;
    setBusy(true);
    setError(null);
    const r = await mover(persona, destinoId);
    enCurso.current = false;
    setBusy(false);
    if (r.ok) {
      onMovida(persona.perfilId);
      onCerrar();
    } else setError(r.error.mensaje);
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) onCerrar();
      }}
      title={destino ? `Mover a ${nombre} a ${destino.nombre}` : `Mover a ${nombre}`}
      confirmLabel={`Mover a ${nombre}`}
      busyLabel="Moviendo…"
      destructive
      busy={busy}
      confirmDisabled={!destinoId}
      onConfirm={() => void confirmar()}
      error={
        error ? (
          <span>
            {error}
            {error === NECESITA_ORIGEN && origen ? (
              <>
                {" "}
                <StudioButton variant="link" onClick={() => onOperar(origen.id)} data-testid="plataforma-mover-operar-origen">
                  Operar {origen.nombre}
                </StudioButton>
              </>
            ) : null}
          </span>
        ) : null
      }
      testIds={{ cancel: "plataforma-mover-cancelar", confirm: "plataforma-mover-confirmar", error: "plataforma-mover-error" }}
      data-testid="plataforma-mover-dialog"
    >
      <div className="space-y-3">
        <Field label="Organización de destino">
          <Select
            className="text-base"
            value={destinoId}
            onChange={(e) => setDestinoId(e.target.value)}
            placeholder="Elegí una organización"
            options={opciones}
            data-testid="plataforma-mover-destino"
          />
        </Field>
        <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="plataforma-mover-efectos">
          <li>
            {nombre} deja de ver todo de {origenNombre} al instante
          </li>
          <li>Pierde los vínculos con sus alumnos (queda sin profesor asignado)</li>
          <li>Se le quita el acceso a Finanzas</li>
          <li>Los datos quedan en {origenNombre}, no se copian</li>
        </ul>
      </div>
    </ConfirmDialog>
  );
}
