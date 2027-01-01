"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Chip } from "@/components/ui/chip";
import { AlertTriangle, Check, CloudOff, RotateCcw, Timer, User } from "@/components/ui/icons";
import { PersonaAvatar } from "@/components/coach/persona-fila";
import { StudioButton, StudioIconButton } from "@/components/coach/glass";
import { EmptyState } from "@/components/ui/empty-state";
import { ListRow } from "@/components/ui/list-row";
import { PageHeader } from "@/components/ui/page-header";
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { MoreHorizontal, Users } from "@/components/ui/icons-iniciales";
import { ultimoDiaVeFinanzas } from "@/lib/acceso-equipo";
import { fechaCorta } from "@/lib/fechas-ar";
import { puedeDarDeBajaHeadCoach, type PermisosStudio } from "@/lib/permisos-org";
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
import { AccesoMiembro } from "./acceso-miembro";
import { AvisosAltaAlumno } from "./avisos-alta-alumno";
import { ConfirmarPedirBaja } from "./baja-head-coach";
import { InvitarMiembroDialog } from "./invitar-miembro";
import { OpcionesMiembro, type AccionesMiembro } from "./opciones-miembro";
import { PrimerCobroTarjeta } from "./primer-cobro-tarjeta";
import { muestraPrimerCobro } from "@/lib/precio-studio";

const ROTULO_ROL: Record<string, string> = { HEAD_COACH: "Head coach", COACH: "Coach", ALUMNO: "Alumno" };

export interface DatosEquipo {
  miembros: MiembroEquipo[];
  /** Alumnos de la organización; ausente o `null` si la base todavía no lo informa. */
  totalAlumnos?: number | null;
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

const cuantosAlumnos = (n: number) => `${n} ${n === 1 ? "alumno" : "alumnos"}`;

interface FilaMiembroProps {
  m: MiembroEquipo;
  pedido: PedidoBajaHeadCoach | undefined;
  headCoaches: number;
  vista: EquipoVistaProps;
  /** Abre «Más opciones» de la persona. */
  onMas: () => void;
  /** Lleva a la baja de un head coach: el pedido en curso o la pregunta para pedirla. */
  onBaja: () => void;
}

/** Una persona del equipo: quién es, su pastilla de acceso y «Más opciones». La fila no es un botón: adentro hay dos. */
function FilaMiembro({ m, pedido, headCoaches, vista, onMas, onBaja }: FilaMiembroProps) {
  const aprobados = pedido?.votos.filter((v) => v.aprobo).length ?? 0;
  const entrena = m.rol === "HEAD_COACH" && !m.tambienEntrena ? "No entrena" : `Entrena · ${cuantosAlumnos(m.alumnos)}`;
  const finanzas = m.rol === "HEAD_COACH" ? "Finanzas completas" : m.veFinanzas ? null : "Sin finanzas";
  return (
    <li>
      <ListRow
        as="div"
        // La fila con su panel abierto sube de capa: si no, la tapa la fila siguiente.
        className="s-acceso-fila min-h-16 has-[[aria-expanded=true]]:z-[var(--s-z-abierta)]"
        leading={<PersonaAvatar nombre={m.nombre} />}
        title={<span className="font-semibold select-text">{m.nombre}</span>}
        detail={[ROTULO_ROL[m.rol], m.perfilId === vista.yoId ? `${entrena} · vos` : entrena, finanzas].filter(Boolean).join(" · ")}
        trailing={
          <div className="s-acceso-fila__acciones">
            {/* v10 (GOZS-1850): el estado va con ícono y texto; el color solo no alcanza. */}
            <Chip variant="success" icon={<Check className="s-ic" aria-hidden="true" />} data-testid={`equipo-estado-${m.perfilId}`}>
              Activo
            </Chip>
            {pedido && pedido.estado === "PENDIENTE" ? (
              <Badge variant="warning" data-testid={`equipo-baja-pendiente-${m.perfilId}`}>
                Baja pendiente {aprobados}/{pedido.necesarias}
              </Badge>
            ) : null}
            <AccesoMiembro
              miembro={m}
              totalAlumnos={vista.datos.totalAlumnos ?? null}
              orgNombre={vista.orgNombre}
              headCoaches={headCoaches}
              pedido={pedido ?? null}
              permisos={vista.permisos}
              yoId={vista.yoId}
              sinConexion={vista.sinConexion}
              ahora={vista.ahora}
              acciones={vista.acciones}
              onBaja={onBaja}
            />
            {vista.permisos.gestionarEquipo ? (
              <StudioIconButton size="sm" aria-label={`Más opciones de ${m.nombre}`} aria-haspopup="dialog" onClick={onMas} data-testid={`equipo-mas-${m.perfilId}`}>
                <MoreHorizontal className="s-ic s-ic-16" />
              </StudioIconButton>
            ) : null}
          </div>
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
  // «Pedir baja» desde el panel de acceso: la misma pregunta que en «Más opciones».
  const [bajaDeId, setBajaDeId] = React.useState<string | null>(null);
  const [pidiendoBaja, setPidiendoBaja] = React.useState(false);
  const [errorBaja, setErrorBaja] = React.useState<string | null>(null);
  const { miembros, invitaciones, pedidos, avisos } = p.datos;
  const total = p.datos.totalAlumnos ?? null;
  const heads = miembros.filter((m) => m.rol === "HEAD_COACH");
  const coaches = miembros.filter((m) => m.rol === "COACH");
  const abierto = miembros.find((m) => m.perfilId === abiertoId) ?? null;
  const bajaDe = miembros.find((m) => m.perfilId === bajaDeId) ?? null;
  const pedidoDe = (id: string) => pedidos.find((x) => x.afectadoId === id);

  // El pedido en curso se ve (y se vota) en «Más opciones»; sin pedido, se pregunta acá mismo.
  const irABaja = (m: MiembroEquipo) => {
    if (pedidoDe(m.perfilId) || !puedeDarDeBajaHeadCoach(heads.length)) setAbiertoId(m.perfilId);
    else {
      setErrorBaja(null);
      setBajaDeId(m.perfilId);
    }
  };
  const pedirBaja = async () => {
    if (!bajaDeId || pidiendoBaja) return;
    setPidiendoBaja(true);
    setErrorBaja(null);
    try {
      const r = await p.acciones.pedirBaja(bajaDeId);
      if (r.ok) setBajaDeId(null);
      else setErrorBaja(r.error.mensaje);
    } finally {
      setPidiendoBaja(false);
    }
  };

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
            <FilaMiembro
              key={m.perfilId}
              m={m}
              pedido={pedidoDe(m.perfilId)}
              headCoaches={heads.length}
              vista={p}
              onMas={() => setAbiertoId(m.perfilId)}
              onBaja={() => irABaja(m)}
            />
          ))}
        </Grupo>
        <Grupo titulo={`Coaches · ${coaches.length}`}>
          {coaches.map((m) => (
            <FilaMiembro
              key={m.perfilId}
              m={m}
              pedido={undefined}
              headCoaches={heads.length}
              vista={p}
              onMas={() => setAbiertoId(m.perfilId)}
              onBaja={() => irABaja(m)}
            />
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

  // «GOZS · 52 alumnos»: el total que usa la frase de cada panel de acceso.
  const descripcion = [p.orgNombre, p.estado === "listo" && total !== null ? cuantosAlumnos(total) : ""].filter(Boolean).join(" · ");

  return (
    <section className="space-y-4" data-testid="studio-equipo">
      <PageHeader title="Equipo" description={descripcion || undefined} actions={accionInvitar} />
      {p.sinConexion ? (
        <Alert variant="default" role="status" icon={<CloudOff className="s-ic s-ic-16" aria-hidden="true" />} data-testid="equipo-sin-conexion">
          Sin conexión. Ves la última lista.
        </Alert>
      ) : null}
      {p.permisos.verAvisosAlta ? <AvisosAltaAlumno avisos={avisos} onDescartar={p.onDescartarAviso} /> : null}
      {cuerpo}
      {/* GOZS-1865: el error y la falta de conexión ya los avisa la página; la tarjeta no los repite.
          GOZS-1879: aparece desde el 3.er alumno activo. Al releer se conserva el último total, así la carga muestra su esqueleto. */}
      {muestraPrimerCobro(p.permisos.gestionarEquipo, total) && p.estado !== "error" ? (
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
      <ConfirmarPedirBaja
        open={bajaDe !== null}
        onOpenChange={(o) => !o && setBajaDeId(null)}
        nombre={bajaDe?.nombre ?? ""}
        busy={pidiendoBaja}
        error={errorBaja}
        onConfirm={() => void pedirBaja()}
        data-testid="equipo-confirmar-pedir-baja"
      />
    </section>
  );
}

const VACIO: DatosEquipo = { miembros: [], totalAlumnos: null, invitaciones: [], pedidos: [], avisos: [] };

/** Lo que no existe todavía en la base (PGRST202) se trata como lista vacía en la lectura. */
const listaO = <T,>(r: ResultadoOrg<T[]>): T[] | null => (r.ok ? r.data : r.error.codigo === "no_disponible" ? [] : null);

/** Las cuatro lecturas de Equipo, en paralelo. El equipo llega en un viaje, con el total de alumnos. `null` = falló alguna. */
async function leerDatosEquipo(orgId: string, conAvisos: boolean): Promise<DatosEquipo | null> {
  const [e, i, p, a] = await Promise.all([
    servicio.leerEquipo(orgId),
    servicio.listarInvitaciones(orgId),
    servicio.listarPedidosBaja(orgId),
    conAvisos ? servicio.listarAvisosAlta() : Promise.resolve({ ok: true, data: [] } as ResultadoOrg<AvisoAltaAlumno[]>),
  ]);
  const invitaciones = listaO(i);
  const pedidos = listaO(p);
  const avisos = listaO(a);
  if (!e.ok || !invitaciones || !pedidos || !avisos) return null;
  return { miembros: e.data.miembros, totalAlumnos: e.data.totalAlumnos, invitaciones, pedidos, avisos };
}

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
  const [datosLeidos, setDatos] = React.useState<DatosEquipo>(VACIO);
  /** GOZS-1879: org de la última lectura buena. Al cambiar de org no se muestran los datos (ni el total) de la anterior. */
  const [orgDeDatos, setOrgDeDatos] = React.useState<string | null>(null);
  const datos = orgDeDatos === orgId ? datosLeidos : VACIO;
  const [vuelta, setVuelta] = React.useState(0);
  /** Número de la última lectura pedida: una respuesta vieja no pisa a una más nueva. */
  const lectura = React.useRef(0);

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
    const turno = (lectura.current += 1);
    setEstado("cargando");
    void leerDatosEquipo(orgId, permisos.verAvisosAlta).then((d) => {
      if (!vivo || turno !== lectura.current) return;
      if (!d) {
        setEstado("error");
        return;
      }
      setDatos(d);
      setOrgDeDatos(orgId);
      setEstado("listo");
    });
    return () => {
      vivo = false;
    };
  }, [orgId, permisos.verEquipo, permisos.verAvisosAlta, vuelta]);

  const recargar = () => setVuelta((v) => v + 1);
  /**
   * Relectura sin esqueleto, para un cambio de acceso: la lista queda en su lugar (y el foco en la pastilla)
   * mientras llega lo nuevo. Si la relectura falla, cae a la carga de siempre, que muestra el error.
   */
  const releer = async () => {
    if (!orgId) return;
    const turno = (lectura.current += 1);
    const d = await leerDatosEquipo(orgId, permisos.verAvisosAlta);
    if (turno !== lectura.current) return;
    if (d) setDatos(d);
    else recargar();
  };
  const trasAccion = (mensaje?: string) => async (r: ResultadoOrg<unknown>) => {
    if (r.ok) {
      if (mensaje) toast.success(mensaje);
      recargar();
    }
    return r;
  };
  /** El panel de acceso espera esta promesa: cuando se cierra, la fila ya muestra el nivel nuevo. */
  const trasAcceso = (mensaje: string) => async (r: ResultadoOrg<unknown>) => {
    if (r.ok) {
      await releer();
      toast.success(mensaje);
    }
    return r;
  };
  const nombre = (id: string) => datos.miembros.find((m) => m.perfilId === id)?.nombre ?? "La persona";

  const acciones: AccionesMiembro = {
    fijarFinanzas: (id, h, dias) => {
      const hasta = h && dias != null ? `hasta el ${fechaCorta(ultimoDiaVeFinanzas(Date.now(), dias))}` : "sin fecha de fin";
      const mensaje = h ? `${nombre(id)} ve finanzas ${hasta}` : `${nombre(id)} ya no ve finanzas`;
      return servicio.fijarVeFinanzas(id, h, dias).then(trasAcceso(mensaje));
    },
    cambiarRol: (id, rol) =>
      servicio.cambiarRolMiembro(id, rol).then(trasAcceso(`${nombre(id)} ahora es ${rol === "HEAD_COACH" ? "head coach" : "coach"}`)),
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
