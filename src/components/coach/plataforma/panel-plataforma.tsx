"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { StudioTabsPanel, StudioTabsRaiz, StudioTabsSeccion } from "@/components/coach/glass/studio-tabs-seccion";
import { toast } from "@/components/ui/toast";
import * as servicio from "@/services/organizacion-service";
import type { InvitacionPendiente, MiembroEquipo, OrganizacionPlataforma, PersonaPlataforma } from "@/services/organizacion-service";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { orgActivaDe, useOrganizacion, usePermisosStudio } from "@/store/use-organizacion";
import {
  DetalleOrgPlataforma,
  InvitarHeadCoachDialog,
  ListaOrgsPlataforma,
  NuevaOrgPlataformaDialog,
  type EstadoCarga,
} from "./organizaciones-plataforma";
import { PersonasPlataforma } from "./personas-plataforma";

/** Aviso que sobrevive a la recarga de `elegirOrg` (spec §2.2: toast «Ahora operás {org}»). */
const CLAVE_AVISO = "gozster-plataforma-aviso";

type Pestana = "organizaciones" | "personas";

/** Banda superior (spec §2): deja claro sobre qué org actúa el superadmin. */
export function BandaPlataforma({ orgNombre }: { orgNombre: string }) {
  return (
    <div
      className="flex min-h-8 items-center rounded-md bg-[var(--s-fg)] px-3 text-sm text-[var(--s-fg-inv)]"
      data-testid="plataforma-banda"
    >
      <span>
        Modo plataforma · Estás operando <strong>{orgNombre || "—"}</strong>
      </span>
    </div>
  );
}

/** GOZS-1841: panel «Plataforma» del superadmin. Shell estático; los datos se leen en cliente (ADR-007). */
export function PanelPlataforma() {
  const router = useRouter();
  const permisos = usePermisosStudio();
  const estadoStore = useOrganizacion((s) => s.estado);
  const elegirOrg = useOrganizacion((s) => s.elegirOrg);
  // Selectores primitivos: `orgActivaDe` arma un objeto nuevo por llamada para no superadmin (loop de render).
  const activaId = useOrganizacion((s) => orgActivaDe(s)?.id ?? null);
  const activaNombre = useOrganizacion((s) => orgActivaDe(s)?.nombre ?? "");
  const isOnline = useOfflineQueueStore((s) => s.isOnline);
  const sinConexion = !isOnline;
  const permitido = permisos.verPlataforma;

  const [estadoOrgs, setEstadoOrgs] = React.useState<EstadoCarga>("cargando");
  const [orgs, setOrgs] = React.useState<OrganizacionPlataforma[]>([]);
  const [seleccionadaId, setSeleccionadaId] = React.useState<string | null>(null);
  const [verDetalle, setVerDetalle] = React.useState(false);
  const [nuevaAbierta, setNuevaAbierta] = React.useState(false);
  const [invitarAbierto, setInvitarAbierto] = React.useState(false);
  const [equipo, setEquipo] = React.useState<{ estado: EstadoCarga; miembros: MiembroEquipo[]; invitaciones: InvitacionPendiente[] }>({
    estado: "cargando",
    miembros: [],
    invitaciones: [],
  });
  const [catalogo, setCatalogo] = React.useState<{ estado: EstadoCarga; habilitado: boolean | null; guardando: boolean }>({
    estado: "cargando",
    habilitado: null,
    guardando: false,
  });
  // Hora del cliente después de montar: el shell estático no puede leer la hora al prerenderizar.
  const [ahora, setAhora] = React.useState<number | null>(null);
  React.useEffect(() => setAhora(Date.now()), []);
  const [pestana, setPestana] = React.useState<Pestana>("organizaciones");

  // Acceso: solo superadmin. La base rechaza igual (RLS / RPC con `es_superadmin()`); esto evita la pantalla vacía.
  React.useEffect(() => {
    if (estadoStore === "listo" && !permitido) {
      toast("No tenés acceso a esa sección");
      router.replace("/studio");
    }
  }, [estadoStore, permitido, router]);

  React.useEffect(() => {
    if (!permitido) return;
    try {
      const aviso = sessionStorage.getItem(CLAVE_AVISO);
      if (aviso) {
        sessionStorage.removeItem(CLAVE_AVISO);
        toast.success(aviso);
      }
    } catch {
      /* almacenamiento no disponible */
    }
  }, [permitido]);

  const cargarOrgs = React.useCallback(async () => {
    setEstadoOrgs("cargando");
    const r = await servicio.listarOrganizacionesPlataforma();
    if (!r.ok) return setEstadoOrgs("error");
    setOrgs(r.data);
    setEstadoOrgs("listo");
  }, []);

  React.useEffect(() => {
    if (permitido) void cargarOrgs();
  }, [permitido, cargarOrgs]);

  const seleccionada = orgs.find((o) => o.id === seleccionadaId) ?? orgs.find((o) => o.id === activaId) ?? orgs[0] ?? null;
  const selId = seleccionada?.id ?? null;

  const cargarEquipo = React.useCallback(async (orgId: string) => {
    setEquipo({ estado: "cargando", miembros: [], invitaciones: [] });
    const [m, i] = await Promise.all([servicio.listarMiembros(orgId), servicio.listarInvitaciones(orgId)]);
    if (!m.ok) return setEquipo({ estado: "error", miembros: [], invitaciones: [] });
    setEquipo({ estado: "listo", miembros: m.data, invitaciones: i.ok ? i.data.filter((x) => x.rol !== "ALUMNO") : [] });
  }, []);

  const cargarCatalogo = React.useCallback(async (orgId: string) => {
    setCatalogo({ estado: "cargando", habilitado: null, guardando: false });
    const r = await servicio.leerCatalogoHabilitado(orgId);
    setCatalogo(r.ok ? { estado: "listo", habilitado: r.data, guardando: false } : { estado: "error", habilitado: null, guardando: false });
  }, []);

  React.useEffect(() => {
    if (!selId) return;
    void cargarEquipo(selId);
    void cargarCatalogo(selId);
  }, [selId, cargarEquipo, cargarCatalogo]);

  const operar = React.useCallback(
    async (org: { id: string; nombre: string }) => {
      if (org.id === activaId) return;
      // El store todavía no conoce una org recién creada: se suma antes de elegirla.
      const enStore = useOrganizacion.getState().organizaciones;
      if (!enStore.some((o) => o.id === org.id)) {
        const nueva = orgs.find((o) => o.id === org.id);
        if (nueva) useOrganizacion.setState({ organizaciones: [...enStore, nueva] });
      }
      try {
        sessionStorage.setItem(CLAVE_AVISO, `Ahora operás ${org.nombre}`);
      } catch {
        /* sin aviso tras recargar */
      }
      await elegirOrg(org.id);
    },
    [activaId, elegirOrg, orgs],
  );

  if (!permitido) return null;

  const crear = async (nombre: string, slug: string) => {
    const r = await servicio.crearOrganizacionConSlug(nombre, slug);
    if (r.ok) {
      toast.success(`Creaste ${nombre}`);
      await cargarOrgs();
      setSeleccionadaId(r.data);
      setVerDetalle(true);
    }
    return r;
  };

  const fijarCatalogo = async (habilitado: boolean) => {
    if (!seleccionada) return;
    const org = seleccionada;
    setCatalogo((c) => ({ ...c, guardando: true }));
    const r = await servicio.fijarCatalogoHabilitado(org.id, habilitado);
    if (r.ok) {
      setCatalogo({ estado: "listo", habilitado, guardando: false });
      toast.success(habilitado ? `Catálogo habilitado para ${org.nombre}` : `Catálogo deshabilitado para ${org.nombre}`);
      if (org.id === activaId) useOrganizacion.setState({ catalogoHabilitado: habilitado });
    } else {
      setCatalogo((c) => ({ ...c, guardando: false }));
      toast.error(r.error.mensaje);
    }
  };

  const invitar = async (email: string) => {
    if (!seleccionada) return { ok: false as const, error: { codigo: "invalido" as const, mensaje: "Elegí una organización" } };
    const r = await servicio.invitarMiembro({ email, rol: "HEAD_COACH", tambienEntrena: false, organizacionId: seleccionada.id });
    if (r.ok) {
      toast.success(`Invitación enviada a ${email}`);
      void cargarEquipo(seleccionada.id);
    }
    return r;
  };

  const mover = async (persona: PersonaPlataforma, destinoId: string) => {
    const r = await servicio.moverPersona(persona.perfilId, destinoId);
    if (r.ok) {
      toast.success(`${persona.nombre} ahora está en ${orgs.find((o) => o.id === destinoId)?.nombre ?? "otra organización"}`);
      void cargarOrgs();
      // El equipo del detalle abierto puede ser el de origen o el de destino: se vuelve a leer.
      if (selId) void cargarEquipo(selId);
    }
    return r;
  };

  return (
    <section className="space-y-4" data-testid="plataforma-panel">
      <BandaPlataforma orgNombre={activaNombre} />
      <header>
        <h1 className="text-2xl font-semibold">Plataforma</h1>
        <p className="text-sm text-muted-foreground">Solo visible para superadmin</p>
      </header>
      {sinConexion ? (
        <Alert variant="warning" data-testid="plataforma-sin-conexion">
          Sin conexión: el panel de plataforma necesita internet
        </Alert>
      ) : null}
      <StudioTabsRaiz value={pestana} onValueChange={(v) => setPestana(v as Pestana)}>
        <StudioTabsSeccion<Pestana>
          value={pestana}
          onChange={setPestana}
          aria-label="Secciones de plataforma"
          options={[
            { value: "organizaciones", label: "Organizaciones", testId: "plataforma-tab-organizaciones" },
            { value: "personas", label: "Personas", testId: "plataforma-tab-personas" },
          ]}
        />
        <StudioTabsPanel value="organizaciones" className="pt-3">
          <div className="grid gap-6 lg:grid-cols-[380px_minmax(0,1fr)]">
            <div className={verDetalle ? "hidden lg:block" : undefined}>
              <ListaOrgsPlataforma
                estado={estadoOrgs}
                orgs={orgs}
                seleccionadaId={selId}
                activaId={activaId ?? null}
                sinConexion={sinConexion}
                onElegir={(id) => {
                  setSeleccionadaId(id);
                  setVerDetalle(true);
                }}
                onNueva={() => setNuevaAbierta(true)}
                onReintentar={() => void cargarOrgs()}
              />
            </div>
            {seleccionada ? (
              <div className={verDetalle ? undefined : "hidden lg:block"}>
                <DetalleOrgPlataforma
                  org={seleccionada}
                  esActiva={seleccionada.id === activaId}
                  sinConexion={sinConexion}
                  ahora={ahora}
                  equipo={equipo}
                  catalogo={catalogo}
                  onOperar={() => void operar(seleccionada)}
                  onVolver={() => setVerDetalle(false)}
                  onReintentarEquipo={() => void cargarEquipo(seleccionada.id)}
                  onReintentarCatalogo={() => void cargarCatalogo(seleccionada.id)}
                  onInvitar={() => setInvitarAbierto(true)}
                  onFijarCatalogo={(h) => void fijarCatalogo(h)}
                />
              </div>
            ) : null}
          </div>
        </StudioTabsPanel>
        <StudioTabsPanel value="personas" className="pt-3">
          <PersonasPlataforma
            orgs={orgs}
            sinConexion={sinConexion}
            buscar={servicio.buscarPersonas}
            mover={mover}
            onOperar={(id) => {
              const org = orgs.find((o) => o.id === id);
              if (org) void operar(org);
            }}
          />
        </StudioTabsPanel>
      </StudioTabsRaiz>
      <NuevaOrgPlataformaDialog open={nuevaAbierta} onOpenChange={setNuevaAbierta} onCrear={crear} />
      <InvitarHeadCoachDialog
        open={invitarAbierto}
        onOpenChange={setInvitarAbierto}
        orgNombre={seleccionada?.nombre ?? ""}
        onInvitar={invitar}
      />
    </section>
  );
}
