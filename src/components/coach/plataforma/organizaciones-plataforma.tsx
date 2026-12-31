"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { StudioButton } from "@/components/coach/glass";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { SearchInput } from "@/components/ui/search-input";
import { Switch } from "@/components/ui/switch";
import { Check, Users } from "@/components/ui/icons-iniciales";
import {
  diasHasta,
  errorSlug,
  estadoOrganizacion,
  filtrarOrganizaciones,
  ROTULO_ESTADO_ORG,
  type EstadoOrg,
} from "@/lib/plataforma";
import { cn } from "@/lib/utils";
import {
  slugDeNombre,
  type InvitacionPendiente,
  type MiembroEquipo,
  type OrganizacionPlataforma,
  type ResultadoOrg,
} from "@/services/organizacion-service";

export type EstadoCarga = "cargando" | "error" | "listo";

const VARIANTE_ESTADO: Record<EstadoOrg, "success" | "neutral" | "warning"> = {
  activa: "success",
  inactiva: "neutral",
  sin_head_coach: "warning",
};

function estadoDe(o: OrganizacionPlataforma): EstadoOrg {
  return estadoOrganizacion({ miembros: o.miembros ?? 0, headCoaches: o.headCoaches ?? 0, alumnos: o.alumnos ?? 0 });
}

function FilasEsqueleto({ n, testId }: { n: number; testId: string }) {
  return (
    <div className="space-y-2" aria-busy="true" data-testid={testId}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="h-14 animate-pulse rounded-md bg-muted" />
      ))}
    </div>
  );
}

function ErrorSeccion({ texto, onReintentar, testId }: { texto: string; onReintentar: () => void; testId: string }) {
  return (
    <Alert variant="destructive" data-testid={testId}>
      {texto}{" "}
      <StudioButton variant="link" onClick={onReintentar} data-testid={`${testId}-reintentar`}>
        Reintentar
      </StudioButton>
    </Alert>
  );
}

// -------------------------------------------------------------------------------------------------
// Lista (maestro)
// -------------------------------------------------------------------------------------------------

export interface ListaOrgsProps {
  estado: EstadoCarga;
  orgs: OrganizacionPlataforma[];
  seleccionadaId: string | null;
  activaId: string | null;
  sinConexion: boolean;
  onElegir: (id: string) => void;
  onNueva: () => void;
  onReintentar: () => void;
}

/** Spec §2.1: lista con conteos, estado (texto + color), buscador en cliente y «Nueva». */
export function ListaOrgsPlataforma(p: ListaOrgsProps) {
  const [texto, setTexto] = React.useState("");
  const visibles = filtrarOrganizaciones(p.orgs, texto);
  let cuerpo: React.ReactNode;
  if (p.estado === "cargando") cuerpo = <FilasEsqueleto n={4} testId="plataforma-orgs-cargando" />;
  else if (p.estado === "error")
    cuerpo = <ErrorSeccion texto="No pudimos cargar las organizaciones." onReintentar={p.onReintentar} testId="plataforma-orgs-error" />;
  else if (p.orgs.length === 0)
    cuerpo = (
      <p className="py-6 text-center text-muted-foreground" data-testid="plataforma-orgs-vacio">
        Todavía no hay organizaciones
      </p>
    );
  else if (visibles.length === 0)
    cuerpo = (
      <p className="py-6 text-center text-muted-foreground" data-testid="plataforma-orgs-sin-resultados">
        Sin resultados para &quot;{texto.trim()}&quot;
      </p>
    );
  else
    cuerpo = (
      <ul className="divide-y rounded-md border" data-testid="plataforma-orgs">
        {visibles.map((o) => {
          const estado = estadoDe(o);
          const elegida = o.id === p.seleccionadaId;
          return (
            <li key={o.id}>
              <ListRow
                as="button"
                type="button"
                onClick={() => p.onElegir(o.id)}
                aria-current={elegida ? "true" : undefined}
                className={cn("min-h-14 w-full touch-manipulation transition-colors", elegida && "bg-muted")}
                title={
                  <span className="flex items-center gap-2 font-semibold">
                    <span className="truncate">{o.nombre}</span>
                    {o.id === p.activaId ? <Check className="s-ic s-ic-16 shrink-0" aria-label="Organización activa" /> : null}
                  </span>
                }
                detail={`${o.slug} · ${o.miembros ?? "–"} miembros · ${o.alumnos ?? "–"} alumnos`}
                trailing={
                  <Badge variant={VARIANTE_ESTADO[estado]} data-testid={`plataforma-org-estado-${o.slug}`}>
                    {ROTULO_ESTADO_ORG[estado]}
                  </Badge>
                }
                data-testid={`plataforma-org-${o.slug}`}
              />
            </li>
          );
        })}
      </ul>
    );
  return (
    <section className="space-y-3" aria-label="Organizaciones">
      <div className="flex items-center gap-2">
        <SearchInput
          className="min-w-0 flex-1"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onClear={() => setTexto("")}
          placeholder="Buscar organización"
          aria-label="Buscar organización"
          data-testid="plataforma-orgs-buscar"
        />
        <StudioButton size="touch" onClick={p.onNueva} disabled={p.sinConexion} data-testid="plataforma-nueva">
          + Nueva
        </StudioButton>
      </div>
      {cuerpo}
    </section>
  );
}

// -------------------------------------------------------------------------------------------------
// Nueva organización
// -------------------------------------------------------------------------------------------------

export function NuevaOrgPlataformaDialog({
  open,
  onOpenChange,
  onCrear,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCrear: (nombre: string, slug: string) => Promise<ResultadoOrg<string>>;
}) {
  const [nombre, setNombre] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugTocado, setSlugTocado] = React.useState(false);
  const [error, setError] = React.useState<{ campo: "nombre" | "slug"; texto: string } | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const guardando = React.useRef(false);

  React.useEffect(() => {
    if (!open) {
      setNombre("");
      setSlug("");
      setSlugTocado(false);
      setError(null);
    }
  }, [open]);

  const slugEfectivo = slugTocado ? slug : slugDeNombre(nombre);
  const errSlug = slugEfectivo ? errorSlug(slugEfectivo) : null;

  async function crear() {
    if (guardando.current) return;
    if (!nombre.trim()) return setError({ campo: "nombre", texto: "El nombre es obligatorio" });
    const e = errorSlug(slugEfectivo);
    if (e) return setError({ campo: "slug", texto: e });
    guardando.current = true;
    setIsSaving(true);
    setError(null);
    const r = await onCrear(nombre.trim(), slugEfectivo);
    guardando.current = false;
    setIsSaving(false);
    if (r.ok) onOpenChange(false);
    else setError({ campo: r.error.mensaje.toLowerCase().includes("slug") || r.error.mensaje.includes("minúsculas") ? "slug" : "nombre", texto: r.error.mensaje });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} busy={isSaving}>
      <DialogContent fullOnMobile aria-labelledby="plataforma-nueva-titulo" data-testid="plataforma-nueva-dialog">
        <DialogHeader>
          <DialogTitle id="plataforma-nueva-titulo">Nueva organización</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void crear();
            }}
          >
            <Field label="Nombre" error={error?.campo === "nombre" ? error.texto : undefined}>
              <Input className="text-base" value={nombre} onChange={(e) => setNombre(e.target.value)} data-testid="plataforma-nueva-nombre" />
            </Field>
            <Field
              label="Slug"
              help="Identificador corto: minúsculas, números y guiones."
              error={error?.campo === "slug" ? error.texto : errSlug ?? undefined}
            >
              <Input
                className="text-base"
                value={slugEfectivo}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => {
                  setSlugTocado(true);
                  setSlug(e.target.value);
                }}
                data-testid="plataforma-nueva-slug"
              />
            </Field>
          </form>
        </DialogBody>
        <DialogFooter>
          <StudioButton variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>
            Cancelar
          </StudioButton>
          <StudioButton onClick={() => void crear()} disabled={isSaving} aria-busy={isSaving || undefined} data-testid="plataforma-nueva-crear">
            {isSaving ? "Creando…" : "Crear organización"}
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// -------------------------------------------------------------------------------------------------
// Invitar head coach
// -------------------------------------------------------------------------------------------------

export function InvitarHeadCoachDialog({
  open,
  onOpenChange,
  orgNombre,
  onInvitar,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgNombre: string;
  onInvitar: (email: string) => Promise<ResultadoOrg<unknown>>;
}) {
  const [email, setEmail] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const guardando = React.useRef(false);

  React.useEffect(() => {
    if (!open) {
      setEmail("");
      setError(null);
    }
  }, [open]);

  async function invitar() {
    if (guardando.current) return;
    if (!email.trim()) return setError("El mail es obligatorio");
    guardando.current = true;
    setIsSaving(true);
    setError(null);
    const r = await onInvitar(email.trim());
    guardando.current = false;
    setIsSaving(false);
    if (r.ok) onOpenChange(false);
    else setError(r.error.mensaje);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} busy={isSaving}>
      <DialogContent fullOnMobile aria-labelledby="plataforma-invitar-titulo" data-testid="plataforma-invitar-dialog">
        <DialogHeader>
          <DialogTitle id="plataforma-invitar-titulo">Invitar head coach</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void invitar();
            }}
          >
            <p className="text-sm text-muted-foreground">Va a entrar como head coach de {orgNombre}</p>
            <Field label="Mail" error={error ?? undefined}>
              <Input
                type="email"
                inputMode="email"
                autoCapitalize="none"
                className="text-base"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                data-testid="plataforma-invitar-email"
              />
            </Field>
          </form>
        </DialogBody>
        <DialogFooter>
          <StudioButton variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>
            Cancelar
          </StudioButton>
          <StudioButton onClick={() => void invitar()} disabled={isSaving} aria-busy={isSaving || undefined} data-testid="plataforma-invitar-enviar">
            {isSaving ? "Enviando…" : "Enviar invitación"}
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// -------------------------------------------------------------------------------------------------
// Detalle
// -------------------------------------------------------------------------------------------------

export interface DetalleOrgProps {
  org: OrganizacionPlataforma;
  esActiva: boolean;
  sinConexion: boolean;
  /** `null` hasta montar (shell estático): sin hora no se muestra el vencimiento. */
  ahora: number | null;
  equipo: { estado: EstadoCarga; miembros: MiembroEquipo[]; invitaciones: InvitacionPendiente[] };
  catalogo: { estado: EstadoCarga; habilitado: boolean | null; guardando: boolean };
  onOperar: () => void;
  onVolver: () => void;
  onReintentarEquipo: () => void;
  onReintentarCatalogo: () => void;
  onInvitar: () => void;
  onFijarCatalogo: (habilitado: boolean) => void;
}

const ROTULO_ROL: Record<string, string> = { HEAD_COACH: "Head coach", COACH: "Coach" };

function textoVence(i: InvitacionPendiente, ahora: number | null): string {
  const dias = i.expiraAt && ahora !== null ? diasHasta(i.expiraAt, ahora) : null;
  if (dias === null) return "Invitación pendiente";
  if (dias === 0) return "Invitación pendiente · vence hoy";
  return `Invitación pendiente · vence en ${dias} ${dias === 1 ? "día" : "días"}`;
}

/** Spec §2.2: detalle con Equipo y Funcionalidades de la org elegida. */
export function DetalleOrgPlataforma(p: DetalleOrgProps) {
  const [confirmarApagar, setConfirmarApagar] = React.useState(false);
  const { equipo, catalogo, org } = p;

  let cuerpoEquipo: React.ReactNode;
  if (equipo.estado === "cargando") cuerpoEquipo = <FilasEsqueleto n={3} testId="plataforma-equipo-cargando" />;
  else if (equipo.estado === "error")
    cuerpoEquipo = <ErrorSeccion texto="No pudimos cargar el equipo." onReintentar={p.onReintentarEquipo} testId="plataforma-equipo-error" />;
  else if (equipo.miembros.length === 0 && equipo.invitaciones.length === 0)
    cuerpoEquipo = (
      <div className="flex items-start gap-2 py-3 text-muted-foreground" data-testid="plataforma-equipo-vacio">
        <Users className="s-ic s-ic-20 shrink-0" aria-hidden="true" />
        <p>{org.nombre} no tiene equipo todavía. Invitá a la primera persona para que pueda operar.</p>
      </div>
    );
  else
    cuerpoEquipo = (
      <ul className="divide-y rounded-md border" data-testid="plataforma-equipo">
        {equipo.miembros.map((m) => (
          <li key={m.perfilId} className="flex min-h-14 items-center gap-3 px-3" data-testid={`plataforma-miembro-${m.perfilId}`}>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold select-text">{m.nombre}</span>
              {m.email ? <span className="block truncate text-sm text-muted-foreground select-text">{m.email}</span> : null}
            </span>
            <Badge variant={m.rol === "HEAD_COACH" ? "default" : "neutral"}>{ROTULO_ROL[m.rol] ?? m.rol}</Badge>
          </li>
        ))}
        {equipo.invitaciones.map((i) => (
          <li key={i.id} className="flex min-h-14 items-center gap-3 px-3" data-testid={`plataforma-invitacion-${i.id}`}>
            <span className="min-w-0 flex-1">
              <span className="block truncate select-text">{i.email}</span>
              <span className="block truncate text-sm text-muted-foreground">{textoVence(i, p.ahora)}</span>
            </span>
            <Badge variant="warning">Pendiente</Badge>
          </li>
        ))}
      </ul>
    );

  let cuerpoCatalogo: React.ReactNode;
  if (catalogo.estado === "cargando") cuerpoCatalogo = <FilasEsqueleto n={1} testId="plataforma-catalogo-cargando" />;
  else if (catalogo.estado === "error")
    cuerpoCatalogo = (
      <ErrorSeccion texto="No pudimos leer las funcionalidades." onReintentar={p.onReintentarCatalogo} testId="plataforma-catalogo-error" />
    );
  else {
    const on = catalogo.habilitado === true;
    cuerpoCatalogo = (
      <div className="flex items-center gap-3 rounded-md border px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Catálogo de ejercicios</p>
          <p className="text-sm text-muted-foreground">Habilita la sección Ejercicios para esta organización</p>
        </div>
        <span className="text-sm" data-testid="plataforma-catalogo-estado">
          {on ? "Habilitado" : "Deshabilitado"}
        </span>
        <span className="inline-flex min-h-12 min-w-12 items-center justify-center">
          <Switch
            aria-label="Catálogo de ejercicios"
            checked={on}
            disabled={p.sinConexion || catalogo.guardando}
            onChange={(e) => {
              if (e.target.checked) p.onFijarCatalogo(true);
              else setConfirmarApagar(true);
            }}
            data-testid="plataforma-catalogo"
          />
        </span>
      </div>
    );
  }

  return (
    <section className="space-y-5" aria-label={`Detalle de ${org.nombre}`} data-testid="plataforma-detalle">
      <StudioButton variant="link" className="lg:hidden" onClick={p.onVolver} data-testid="plataforma-detalle-volver">
        Volver a organizaciones
      </StudioButton>
      <header className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xl font-semibold" data-testid="plataforma-detalle-nombre">
            {org.nombre}
          </h2>
          <p className="text-sm text-muted-foreground">{org.slug}</p>
        </div>
        {p.esActiva ? (
          <Badge variant="success" data-testid="plataforma-detalle-activa">
            Organización activa
          </Badge>
        ) : (
          <StudioButton size="touch" variant="outline" onClick={p.onOperar} disabled={p.sinConexion} data-testid="plataforma-operar">
            Operar esta organización
          </StudioButton>
        )}
      </header>

      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <h3 className="flex-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Equipo</h3>
          <StudioButton size="touch" variant="outline" onClick={p.onInvitar} disabled={p.sinConexion} data-testid="plataforma-invitar">
            Invitar head coach
          </StudioButton>
        </div>
        {cuerpoEquipo}
        {!p.esActiva && equipo.estado === "listo" && equipo.miembros.some((m) => !m.email) ? (
          <p className="text-xs text-muted-foreground">Para ver nombres y mails, operá esta organización.</p>
        ) : null}
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Funcionalidades</h3>
        {cuerpoCatalogo}
      </section>

      <ConfirmDialog
        open={confirmarApagar}
        onOpenChange={setConfirmarApagar}
        title="¿Deshabilitar el catálogo de ejercicios?"
        description={`Los coaches de ${org.nombre} dejan de ver la sección Ejercicios. No se borra nada.`}
        confirmLabel="Deshabilitar"
        destructive
        onConfirm={() => {
          setConfirmarApagar(false);
          p.onFijarCatalogo(false);
        }}
        testIds={{ cancel: "plataforma-catalogo-cancelar", confirm: "plataforma-catalogo-confirmar" }}
      />
    </section>
  );
}
