"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Chip } from "@/components/ui/chip";
import { AlertTriangle, Check, CloudOff, RotateCcw, Timer, User } from "@/components/ui/icons";
import { PersonaAvatar } from "@/components/coach/persona-fila";
import { StudioButton } from "@/components/coach/glass";
import { EmptyState } from "@/components/ui/empty-state";
import { ListRow } from "@/components/ui/list-row";
import { PageHeader } from "@/components/ui/page-header";
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { Users } from "@/components/ui/icons-iniciales";
import type { PermisosStudio } from "@/lib/permisos-org";
import * as servicio from "@/services/organizacion-service";
import type {
  AvisoAltaAlumno,
  InvitacionPendiente,
  MiembroEquipo,
  PedidoBajaHeadCoach,
  ResultadoOrg,
} from "@/services/organizacion-service";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { orgActivaDe, useOrganizacion, usePermisosStudio } from "@/store/use-organizacion";
import { AvisosAltaAlumno } from "./avisos-alta-alumno";
import { InvitarMiembroDialog } from "./invitar-miembro";
import { OpcionesMiembro, type AccionesMiembro } from "./opciones-miembro";
import { PrimerCobroTarjeta } from "./primer-cobro-tarjeta";

const ROTULO_ROL: Record<string, string> = { HEAD_COACH: "Head coach", COACH: "Coach", ALUMNO: "Alumno" };

export interface DatosEquipo {
  miembros: MiembroEquipo[];
  invitaciones: InvitacionPendiente[];
  pedidos: PedidoBajaHeadCoach[];
  avisos: AvisoAltaAlumno[];
}

export interface EquipoVistaProps {
  estado: "cargando" | "error" | "listo";
  datos: DatosEquipo;
  permisos: PermisosStudio;
  orgNombre: string;
  yoId: string | null;
  sinConexion: boolean;
  ahora: number;
  catalogoHabilitado: boolean | null;
  onReintentar: () => void;
  onInvitar: (d: Omit<servicio.DatosInvitacion, "organizacionId">) => Promise<ResultadoOrg<unknown>>;
  onInvitado: (email: string, emailEnviado: boolean) => void;
  onDescartarAviso: (id: string) => void;
  onFijarCatalogo: (habilitado: boolean) => void;
  acciones: AccionesMiembro;
}

function Esqueleto() {
  return (
    <div className="space-y-2" data-testid="equipo-cargando" aria-busy="true">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="h-16 animate-pulse rounded-md bg-muted" />
      ))}
    </div>
  );
}

function FilaMiembro({ m, pedido, onAbrir }: { m: MiembroEquipo; pedido: PedidoBajaHeadCoach | undefined; onAbrir: () => void }) {
  const aprobados = pedido?.votos.filter((v) => v.aprobo).length ?? 0;
  const entrena = m.rol === "HEAD_COACH" && !m.tambienEntrena ? "No entrena" : `Entrena · ${m.alumnos} alumnos`;
  const finanzas = m.rol === "HEAD_COACH" ? "Finanzas completas" : m.veFinanzas ? null : "Sin finanzas";
  return (
    <li>
      <ListRow
        as="button"
        type="button"
        onClick={onAbrir}
        className="min-h-16 w-full touch-manipulation transition-colors"
        leading={<PersonaAvatar nombre={m.nombre} />}
        title={<span className="font-semibold select-text">{m.nombre}</span>}
        detail={[ROTULO_ROL[m.rol], entrena, finanzas].filter(Boolean).join(" · ")}
        trailing={
          <span className="flex flex-wrap justify-end gap-1">
            {/* v10 (GOZS-1850): el estado va con ícono y texto; el color solo no alcanza. */}
            <Chip variant="success" icon={<Check className="s-ic" aria-hidden="true" />} data-testid={`equipo-estado-${m.perfilId}`}>
              Activo
            </Chip>
            {m.rol === "COACH" && m.veFinanzas ? <Badge variant="success">Finanzas</Badge> : null}
            {pedido && pedido.estado === "PENDIENTE" ? (
              <Badge variant="warning" data-testid={`equipo-baja-pendiente-${m.perfilId}`}>
                Baja pendiente {aprobados}/{pedido.necesarias}
              </Badge>
            ) : null}
          </span>
        }
        data-testid={`equipo-fila-${m.perfilId}`}
      />
    </li>
  );
}

function Grupo({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</h2>
      <ul className="divide-y rounded-md border">{children}</ul>
    </section>
  );
}

/** GOZS-1769 (spec §2): Equipo. Vista sin efectos: el contenedor le pasa datos y acciones. */
export function EquipoVista(p: EquipoVistaProps) {
  const [invitarAbierto, setInvitarAbierto] = React.useState(false);
  const [abiertoId, setAbiertoId] = React.useState<string | null>(null);
  const { miembros, invitaciones, pedidos, avisos } = p.datos;
  const heads = miembros.filter((m) => m.rol === "HEAD_COACH");
  const coaches = miembros.filter((m) => m.rol === "COACH");
  const abierto = miembros.find((m) => m.perfilId === abiertoId) ?? null;
  const pedidoDe = (id: string) => pedidos.find((x) => x.afectadoId === id);

  const accionInvitar = p.permisos.gestionarEquipo ? (
    <StudioButton size="touch" disabled={p.sinConexion} onClick={() => setInvitarAbierto(true)} data-testid="equipo-invitar">
      + Invitar
    </StudioButton>
  ) : null;

  let cuerpo: React.ReactNode;
  if (p.estado === "cargando") cuerpo = <Esqueleto />;
  else if (p.estado === "error")
    cuerpo = (
      <Alert
        variant="destructive"
        role="alert"
        icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
        data-testid="equipo-error"
      >
        <p className="s-t-strong">No pudimos cargar el equipo.</p>
        <StudioButton variant="outline" size="touch" className="mt-2" onClick={p.onReintentar} data-testid="equipo-reintentar">
          <RotateCcw className="s-ic s-ic-16" aria-hidden="true" />
          Reintentar
        </StudioButton>
      </Alert>
    );
  else if (miembros.length === 0 && invitaciones.length === 0)
    cuerpo = (
      <EmptyState
        icon={<Users aria-hidden="true" />}
        title="Todavía no invitaste a nadie"
        description="Sumá a un coach para repartir los alumnos."
        action={accionInvitar}
        data-testid="equipo-vacio"
      />
    );
  else
    cuerpo = (
      <div className="space-y-4">
        <Grupo titulo={`Head coaches · ${heads.length}`}>
          {heads.map((m) => (
            <FilaMiembro key={m.perfilId} m={m} pedido={pedidoDe(m.perfilId)} onAbrir={() => setAbiertoId(m.perfilId)} />
          ))}
        </Grupo>
        <Grupo titulo={`Coaches · ${coaches.length}`}>
          {coaches.map((m) => (
            <FilaMiembro key={m.perfilId} m={m} pedido={undefined} onAbrir={() => setAbiertoId(m.perfilId)} />
          ))}
        </Grupo>
        {invitaciones.length > 0 ? (
          <Grupo titulo="Invitaciones">
            {invitaciones.map((i) => (
              <li key={i.id} className="s-equipo-invitacion" data-testid={`equipo-invitacion-${i.id}`}>
                <span className="s-avatar s-equipo-invitacion__av" aria-hidden="true">
                  <User className="s-ic s-ic-16" />
                </span>
                <span className="s-equipo-invitacion__texto">
                  <span className="truncate select-text">{i.email}</span>
                  <span className="s-t-sec text-muted-foreground">{ROTULO_ROL[i.rol]}</span>
                </span>
                <Chip variant="warning" icon={<Timer className="s-ic" aria-hidden="true" />}>
                  Invitación pendiente
                </Chip>
              </li>
            ))}
          </Grupo>
        ) : null}
      </div>
    );

  return (
    <section className="space-y-4" data-testid="studio-equipo">
      <PageHeader title="Equipo" description={p.orgNombre || undefined} actions={accionInvitar} />
      {p.sinConexion ? (
        <Alert variant="default" role="status" icon={<CloudOff className="s-ic s-ic-16" aria-hidden="true" />} data-testid="equipo-sin-conexion">
          Sin conexión. Ves la última lista.
        </Alert>
      ) : null}
      {p.permisos.verAvisosAlta ? <AvisosAltaAlumno avisos={avisos} onDescartar={p.onDescartarAviso} /> : null}
      {cuerpo}
      {/* GOZS-1865: el error y la falta de conexión ya los avisa la página; la tarjeta no los repite. */}
      {p.permisos.gestionarEquipo && p.estado !== "error" ? (
        <PrimerCobroTarjeta estado={p.estado} sinConexion={false} onReintentar={p.onReintentar} />
      ) : null}
      {p.permisos.ajustesOrg ? (
        <section id="ajustes-organizacion" className="space-y-2 rounded-md border p-3" data-testid="ajustes-organizacion">
          <h2 className="font-semibold">Ajustes de la organización</h2>
          <Switch
            label="Catálogo de ejercicios"
            checked={p.catalogoHabilitado === true}
            disabled={p.sinConexion || p.catalogoHabilitado === null}
            onChange={(e) => p.onFijarCatalogo(e.target.checked)}
            data-testid="ajustes-catalogo"
          />
          <p className="text-xs text-subtle-foreground">Función de pago.</p>
        </section>
      ) : null}
      <InvitarMiembroDialog
        open={invitarAbierto}
        onOpenChange={setInvitarAbierto}
        onInvitar={p.onInvitar}
        sinConexion={p.sinConexion}
        onListo={(email, emailEnviado) => {
          setInvitarAbierto(false);
          p.onInvitado(email, emailEnviado);
        }}
      />
      <Sheet open={abierto !== null} onOpenChange={(o) => !o && setAbiertoId(null)}>
        <SheetContent side="right" aria-labelledby="panel-miembro-titulo" data-testid="panel-miembro">
          <SheetHeader>
            <SheetTitle id="panel-miembro-titulo">
              {abierto ? `${abierto.nombre} · ${ROTULO_ROL[abierto.rol]}` : ""}
            </SheetTitle>
          </SheetHeader>
          <SheetBody>
            {abierto ? (
              <OpcionesMiembro
                key={abierto.perfilId}
                miembro={abierto}
                miembros={miembros}
                pedido={pedidoDe(abierto.perfilId) ?? null}
                permisos={p.permisos}
                yoId={p.yoId}
                sinConexion={p.sinConexion}
                ahora={p.ahora}
                acciones={p.acciones}
              />
            ) : null}
          </SheetBody>
        </SheetContent>
      </Sheet>
    </section>
  );
}

const VACIO: DatosEquipo = { miembros: [], invitaciones: [], pedidos: [], avisos: [] };

/** Lo que no existe todavía en la base (PGRST202) se trata como lista vacía en la lectura. */
const listaO = <T,>(r: ResultadoOrg<T[]>): T[] | null => (r.ok ? r.data : r.error.codigo === "no_disponible" ? [] : null);

/** GOZS-1769: contenedor de Equipo (lee y escribe por `organizacion-service`). */
export function EquipoStudio() {
  const router = useRouter();
  const estadoOrg = useOrganizacion((s) => s.estado);
  const permisos = usePermisosStudio();
  const orgId = useOrganizacion((s) => orgActivaDe(s)?.id ?? null);
  const orgNombre = useOrganizacion((s) => orgActivaDe(s)?.nombre ?? "");
  const yoId = useOrganizacion((s) => s.userId);
  const catalogoHabilitado = useOrganizacion((s) => s.catalogoHabilitado);
  const isOnline = useOfflineQueueStore((s) => s.isOnline);
  const [estado, setEstado] = React.useState<"cargando" | "error" | "listo">("cargando");
  const [datos, setDatos] = React.useState<DatosEquipo>(VACIO);
  const [vuelta, setVuelta] = React.useState(0);

  // Sin permiso (URL directa): a Inicio con aviso, nunca pantalla en blanco (spec §8).
  React.useEffect(() => {
    if (estadoOrg === "listo" && !permisos.verEquipo) {
      toast("No tenés acceso a esa sección");
      router.replace("/studio");
    }
  }, [estadoOrg, permisos.verEquipo, router]);

  React.useEffect(() => {
    if (!orgId || !permisos.verEquipo) return;
    let vivo = true;
    setEstado("cargando");
    void Promise.all([
      servicio.listarMiembros(orgId),
      servicio.listarInvitaciones(orgId),
      servicio.listarPedidosBaja(orgId),
      permisos.verAvisosAlta ? servicio.listarAvisosAlta() : Promise.resolve({ ok: true, data: [] } as ResultadoOrg<AvisoAltaAlumno[]>),
    ]).then(([m, i, p, a]) => {
      if (!vivo) return;
      const miembros = m.ok ? m.data : null;
      const invitaciones = listaO(i);
      const pedidos = listaO(p);
      const avisos = listaO(a);
      if (!miembros || !invitaciones || !pedidos || !avisos) {
        setEstado("error");
        return;
      }
      setDatos({ miembros, invitaciones, pedidos, avisos });
      setEstado("listo");
    });
    return () => {
      vivo = false;
    };
  }, [orgId, permisos.verEquipo, permisos.verAvisosAlta, vuelta]);

  const recargar = () => setVuelta((v) => v + 1);
  const trasAccion = (mensaje?: string) => async (r: ResultadoOrg<unknown>) => {
    if (r.ok) {
      if (mensaje) toast.success(mensaje);
      recargar();
    }
    return r;
  };
  const nombre = (id: string) => datos.miembros.find((m) => m.perfilId === id)?.nombre ?? "La persona";

  const acciones: AccionesMiembro = {
    fijarFinanzas: (id, h) => servicio.fijarVeFinanzas(id, h),
    cambiarRol: (id, rol) => servicio.cambiarRolMiembro(id, rol).then(trasAccion()),
    darDeBaja: (id, a) => servicio.darDeBajaMiembro(id, a).then(trasAccion(`${nombre(id)} ya no es parte del equipo`)),
    pedirBaja: (id) => servicio.pedirBajaHeadCoach(id).then(trasAccion()),
    bajaDirecta: (id) => servicio.bajaDirectaHeadCoach(id).then(trasAccion(`${nombre(id)} ya no es parte del equipo`)),
    votar: (pid, aprueba) => servicio.votarBajaHeadCoach(pid, aprueba).then(trasAccion()),
    cancelarPedido: (pid) => servicio.cancelarPedidoBaja(pid).then(trasAccion()),
  };

  if (estadoOrg !== "listo" || !permisos.verEquipo) return <Esqueleto />;

  return (
    <EquipoVista
      estado={orgId ? estado : "listo"}
      datos={datos}
      permisos={permisos}
      orgNombre={orgNombre}
      yoId={yoId}
      sinConexion={!isOnline}
      ahora={Date.now()}
      catalogoHabilitado={catalogoHabilitado}
      onReintentar={recargar}
      onInvitar={(d) => servicio.invitarMiembro({ ...d, organizacionId: permisos.verSelectorOrg ? orgId : null })}
      onInvitado={(email, emailEnviado) => {
        toast.success(emailEnviado ? `Invitación enviada a ${email}` : `Invitación creada para ${email}`);
        recargar();
      }}
      onDescartarAviso={(id) => {
        setDatos((d) => ({ ...d, avisos: d.avisos.filter((a) => a.id !== id) }));
        void servicio.descartarAvisoAlta(id);
      }}
      onFijarCatalogo={(h) => {
        void useOrganizacion
          .getState()
          .fijarCatalogo(h)
          .then((r) => {
            if (!r.ok) toast.error(r.error.mensaje);
          });
      }}
      acciones={acciones}
    />
  );
}
