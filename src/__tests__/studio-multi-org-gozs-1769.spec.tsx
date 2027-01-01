import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/equipo",
}));

// Specs SSR (React 19): los hooks de Zustand leen `getState()` (AGENTS.md).
vi.mock("@/store/use-organizacion", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-organizacion")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useOrganizacion.getState()) : mod.useOrganizacion.getState(),
    mod.useOrganizacion,
  );
  // `usePermisosStudio` usa el hook interno del módulo: también se lee con `getState()`.
  return { ...mod, useOrganizacion: hook, usePermisosStudio: () => mod.permisosDe(mod.useOrganizacion.getState()) };
});

import { CONTEXTO_SIN_ORG, permisosStudio, puedeDarDeBajaHeadCoach } from "@/lib/permisos-org";
import { seccionesVisibles, SECCIONES_STUDIO } from "@/lib/secciones-studio";
import * as servicio from "@/services/organizacion-service";
import type { ClienteOrg, MiembroEquipo, PedidoBajaHeadCoach } from "@/services/organizacion-service";
import { recargaVistas, useOrganizacion } from "@/store/use-organizacion";
import { crearColumnasAlumnos, type ContextoColumnasAlumnos } from "@/components/coach/directorio/columnas-alumnos";
import { FormularioInvitar } from "@/components/coach/organizacion/invitar-miembro";
import { EquipoVista, type EquipoVistaProps } from "@/components/coach/organizacion/equipo-studio";
import { OpcionesMiembro, type AccionesMiembro } from "@/components/coach/organizacion/opciones-miembro";
import { EstadoPedidoBaja } from "@/components/coach/organizacion/baja-head-coach";
import { AvisosAltaAlumno, textoCobroPendiente } from "@/components/coach/organizacion/avisos-alta-alumno";
import { SelectorOrganizacion } from "@/components/coach/organizacion/selector-organizacion";
import { ListaOrganizaciones } from "@/components/coach/organizacion/selector-organizacion-panel";
import { CatalogoNoHabilitado, useCatalogoBloqueado } from "@/components/coach/organizacion/catalogo-no-habilitado";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import type { Perfil } from "@/types/database.types";

const ORG_GOZS = { id: "org-gozs", nombre: "GOZS", slug: "gozs", alumnos: 52 };
const ORG_PIRULO = { id: "org-pirulo", nombre: "PIRULO", slug: "pirulo", alumnos: 11 };

const ctx = (extra: Partial<ReturnType<typeof useOrganizacion.getState>["contexto"]>) => ({
  ...CONTEXTO_SIN_ORG,
  organizacionId: "org-gozs",
  organizacionNombre: "GOZS",
  ...extra,
});

function fijarStore(parcial: Partial<ReturnType<typeof useOrganizacion.getState>>) {
  useOrganizacion.setState({ estado: "listo", ...parcial });
}

const HEAD_A: MiembroEquipo = { perfilId: "hc-a", nombre: "Gonzalo S.", email: "g@ficticio.ar", rol: "HEAD_COACH", veFinanzas: false, tambienEntrena: true, alumnos: 38 };
const HEAD_B: MiembroEquipo = { perfilId: "hc-b", nombre: "Marcos R.", email: "m@ficticio.ar", rol: "HEAD_COACH", veFinanzas: false, tambienEntrena: false, alumnos: 0 };
const COACH_N: MiembroEquipo = { perfilId: "co-n", nombre: "Nico G.", email: "n@ficticio.ar", rol: "COACH", veFinanzas: true, tambienEntrena: false, alumnos: 14 };

const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });

function acciones(extra: Partial<AccionesMiembro> = {}): AccionesMiembro {
  return {
    fijarFinanzas: vi.fn(() => ok(true)),
    cambiarRol: vi.fn(() => ok(true)),
    darDeBaja: vi.fn(() => ok(true)),
    pedirBaja: vi.fn(() => ok("p1")),
    bajaDirecta: vi.fn(() => ok(true)),
    votar: vi.fn(() => ok(true)),
    cancelarPedido: vi.fn(() => ok(true)),
    ...extra,
  };
}

beforeEach(() => {
  useOrganizacion.setState(useOrganizacion.getInitialState(), true);
});
afterEach(() => vi.restoreAllMocks());

describe("GOZS-1769 · matriz de permisos (spec §1)", () => {
  it("COACH: sin Equipo ni gestión; Cobros solo si el head coach habilitó finanzas (solo lectura)", () => {
    const sin = permisosStudio({ esSuperadmin: false, rol: "COACH", veFinanzas: false });
    expect(sin).toMatchObject({ verEquipo: false, gestionarEquipo: false, gestionarAlumnos: false, altaAlumno: true, finanzas: "ninguno", verSelectorOrg: false });
    expect(seccionesVisibles(sin).map((s) => s.id)).not.toContain("equipo");
    expect(seccionesVisibles(sin).map((s) => s.id)).not.toContain("cobros");
    const con = permisosStudio({ esSuperadmin: false, rol: "COACH", veFinanzas: true });
    expect(con.finanzas).toBe("lectura");
    expect(seccionesVisibles(con).map((s) => s.id)).toContain("cobros");
  });

  it("HEAD_COACH: Equipo y gestión, sin selector de organización", () => {
    const p = permisosStudio({ esSuperadmin: false, rol: "HEAD_COACH", veFinanzas: false });
    expect(p).toMatchObject({ verEquipo: true, gestionarEquipo: true, verSelectorOrg: false, verAvisosAlta: true, bajaDirectaHeadCoach: false });
    expect(seccionesVisibles(p).map((s) => s.id)).toContain("equipo");
  });

  it("superadmin: selector, ajustes de org y baja directa", () => {
    const p = permisosStudio({ esSuperadmin: true, rol: null, veFinanzas: false });
    expect(p).toMatchObject({ verSelectorOrg: true, ajustesOrg: true, bajaDirectaHeadCoach: true, verEquipo: true });
  });

  it("sin organización (antes del backfill): Studio como hoy, sin Equipo y con todas las demás secciones", () => {
    const p = permisosStudio(CONTEXTO_SIN_ORG);
    expect(p.multiOrg).toBe(false);
    expect(p.gestionarAlumnos).toBe(true);
    expect(seccionesVisibles(p)).toEqual(SECCIONES_STUDIO.filter((s) => s.id !== "equipo"));
  });

  it("la baja de head coach nunca deja la org en 0", () => {
    expect(puedeDarDeBajaHeadCoach(1)).toBe(false);
    expect(puedeDarDeBajaHeadCoach(2)).toBe(true);
  });
});

describe("GOZS-1769 · Gherkin: un COACH abre Studio → solo sus alumnos, sin baja ni edición", () => {
  const alumno = { id: "al-1", nombre_completo: "Lucía Paz", estado_cuenta: "ACTIVO" } as unknown as Perfil;
  const contexto = {
    planActivoDe: () => null,
    abrirFicha: vi.fn(),
    abrirChat: vi.fn(),
    adelantarFicha: vi.fn(),
    menuAbiertoId: "all",
  } as unknown as ContextoColumnasAlumnos;
  const celdaAcciones = (c: ContextoColumnasAlumnos) => {
    const col = crearColumnasAlumnos(c).find((x) => x.id === "acciones")!;
    return renderToStaticMarkup(<>{(col.cell as (a: { row: Perfil }) => React.ReactNode)({ row: alumno })}</>);
  };

  it("el menú de la fila no trae «Editar datos» para el coach (sí para el head coach)", () => {
    expect(celdaAcciones(contexto)).toContain("btn-editar-datos-al-1");
    const coach = celdaAcciones({ ...contexto, sinEdicion: true });
    expect(coach).not.toContain("btn-editar-datos-al-1");
    expect(coach).toContain("btn-ver-ficha-al-1");
  });

  it("la navegación del coach no tiene Equipo (el DOM no lo contiene)", () => {
    fijarStore({ contexto: ctx({ rol: "COACH" }) });
    const ids = seccionesVisibles(permisosStudio(useOrganizacion.getState().contexto)).map((s) => s.id);
    expect(ids).not.toContain("equipo");
  });

  it("si el coach entra a /studio/equipo por URL, Equipo no renderiza invitar ni gestión", () => {
    fijarStore({ contexto: ctx({ rol: "COACH" }) });
    const p = permisosStudio(useOrganizacion.getState().contexto);
    const r = render(<OpcionesMiembro miembro={COACH_N} miembros={[HEAD_A, COACH_N]} pedido={null} permisos={p} yoId="co-n" sinConexion={false} ahora={0} acciones={acciones()} />);
    expect(r.queryByTestId("miembro-dar-de-baja")).toBeNull();
    expect(r.queryByTestId("miembro-cambiar-rol")).toBeNull();
  });
});

describe("GOZS-1769 · Gherkin: el superadmin elige una organización → toda la vista se filtra a esa org", () => {
  it("la lista marca la activa y elegir otra llama con su id", () => {
    const onElegir = vi.fn();
    const r = render(<ListaOrganizaciones organizaciones={[ORG_GOZS, ORG_PIRULO]} activaId="org-gozs" onElegir={onElegir} onNueva={vi.fn()} />);
    expect(r.getByTestId("selector-org-pirulo").textContent).toContain("11 alumnos");
    fireEvent.click(r.getByTestId("selector-org-pirulo"));
    expect(onElegir).toHaveBeenCalledWith("org-pirulo");
  });

  it("elegirOrg guarda la org (por cuenta), avisa a la base y recarga las vistas", async () => {
    const recargar = vi.spyOn(recargaVistas, "recargar").mockImplementation(() => {});
    const fijar = vi.spyOn(servicio, "fijarOrgActiva").mockResolvedValue({ ok: true, data: null });
    fijarStore({ userId: "sa-1", contexto: { ...ctx({ esSuperadmin: true }), organizacionId: null, organizacionNombre: null }, organizaciones: [ORG_GOZS, ORG_PIRULO] });
    await useOrganizacion.getState().elegirOrg("org-pirulo");
    const s = useOrganizacion.getState();
    expect(s.orgElegidaId).toBe("org-pirulo");
    expect(s.orgElegidaDe).toBe("sa-1");
    expect(fijar).toHaveBeenCalledWith("org-pirulo");
    expect(recargar).toHaveBeenCalledTimes(1);
    // El nombre de la org queda siempre visible en el selector.
    expect(render(<SelectorOrganizacion />).getByTestId("selector-org").textContent).toContain("PIRULO");
  });

  it("GOZS-1773: el superadmin abre el selector y la lista (diferida) aparece con sus organizaciones", async () => {
    fijarStore({ userId: "sa-1", contexto: { ...ctx({ esSuperadmin: true }), organizacionId: null, organizacionNombre: null }, organizaciones: [ORG_GOZS, ORG_PIRULO] });
    const r = render(<SelectorOrganizacion />);
    expect(r.queryByTestId("selector-org-lista")).toBeNull();
    fireEvent.click(r.getByTestId("selector-org"));
    await vi.dynamicImportSettled();
    r.rerender(<SelectorOrganizacion />);
    expect(r.getByTestId("selector-org-pirulo").textContent).toContain("11 alumnos");
    expect(r.getByTestId("selector-org-nueva")).toBeTruthy();
  });

  it("una elección guardada por otra cuenta no se usa", async () => {
    vi.spyOn(servicio, "leerContextoOrg").mockResolvedValue({ ok: true, data: { ...ctx({ esSuperadmin: true }), organizacionId: null, organizacionNombre: null } });
    vi.spyOn(servicio, "listarOrganizaciones").mockResolvedValue({ ok: true, data: [ORG_GOZS, ORG_PIRULO] });
    vi.spyOn(servicio, "leerCatalogoHabilitado").mockResolvedValue({ ok: true, data: true });
    useOrganizacion.setState({ orgElegidaId: "org-pirulo", orgElegidaDe: "otra-cuenta" });
    await useOrganizacion.getState().cargar("sa-1");
    expect(useOrganizacion.getState().orgElegidaId).toBeNull();
  });

  it("Equipo lee los miembros de la org elegida", async () => {
    const miembros = vi.spyOn(servicio, "listarMiembros").mockResolvedValue({ ok: true, data: [HEAD_A] });
    vi.spyOn(servicio, "leerContextoOrg").mockResolvedValue({ ok: true, data: { ...ctx({ esSuperadmin: true }), organizacionId: null, organizacionNombre: null } });
    vi.spyOn(servicio, "listarOrganizaciones").mockResolvedValue({ ok: true, data: [ORG_GOZS, ORG_PIRULO] });
    const catalogo = vi.spyOn(servicio, "leerCatalogoHabilitado").mockResolvedValue({ ok: true, data: false });
    useOrganizacion.setState({ orgElegidaId: "org-pirulo", orgElegidaDe: "sa-1" });
    await useOrganizacion.getState().cargar("sa-1");
    expect(catalogo).toHaveBeenCalledWith("org-pirulo");
    await servicio.listarMiembros("org-pirulo");
    expect(miembros).toHaveBeenCalledWith("org-pirulo");
    expect(miembros).not.toHaveBeenCalledWith("org-gozs");
  });

  it("head coach: no existe el selector, solo el nombre de su org", () => {
    fijarStore({ contexto: ctx({ rol: "HEAD_COACH" }) });
    const r = render(<SelectorOrganizacion />);
    expect(r.queryByTestId("selector-org")).toBeNull();
    expect(r.getByTestId("org-nombre").textContent).toBe("GOZS");
  });
});

describe("GOZS-1769 · Gherkin: un HEAD_COACH invita por mail eligiendo rol → la invitación sale con ese rol", () => {
  it("elige Head coach + «También entrena» y la invitación lleva ese rol", async () => {
    const onInvitar = vi.fn(() => ok(null));
    const onListo = vi.fn();
    const r = render(<FormularioInvitar onInvitar={onInvitar} onListo={onListo} onCancelar={vi.fn()} />);
    expect(r.queryByTestId("invitar-tambien-entrena")).toBeNull(); // default Coach: sin el switch
    fireEvent.change(r.getByTestId("invitar-email"), { target: { value: "Ana@Ficticio.ar" } });
    fireEvent.click(r.getByTestId("invitar-rol-HEAD_COACH"));
    fireEvent.change(r.getByTestId("invitar-tambien-entrena"), { target: { value: "on", checked: true } });
    await fireEvent.click(r.getByTestId("invitar-enviar"));
    expect(onInvitar).toHaveBeenCalledTimes(1);
    expect(onInvitar).toHaveBeenCalledWith({ email: "Ana@Ficticio.ar", rol: "HEAD_COACH", tambienEntrena: true });
    expect(onListo).toHaveBeenCalledWith("ana@ficticio.ar", true); // GOZS-1781: true = el mail salió
  });

  it("el adaptador manda el rol a la Edge Function y nunca `tambien_entrena` con otro rol", async () => {
    // GOZS-1781: la invitación sale por invitacion-miembro (que llama a invitar_miembro_org con la sesión).
    const invoke = vi.fn().mockResolvedValue({ data: { email_enviado: true, enlace: null }, error: null });
    const cliente = { rpc: vi.fn(), from: vi.fn(), functions: { invoke } } as unknown as ClienteOrg;
    await servicio.invitarMiembro({ email: " pablo@ficticio.ar ", rol: "COACH", tambienEntrena: true }, cliente);
    expect(invoke).toHaveBeenCalledWith(servicio.EDGE_INVITACION, { body: { accion: "enviar", email: "pablo@ficticio.ar", rol: "COACH", tambien_entrena: false } });
    await servicio.invitarMiembro({ email: "x@ficticio.ar", rol: "HEAD_COACH", tambienEntrena: true, organizacionId: "org-pirulo" }, cliente);
    expect(invoke).toHaveBeenLastCalledWith(servicio.EDGE_INVITACION, { body: { accion: "enviar", email: "x@ficticio.ar", rol: "HEAD_COACH", tambien_entrena: true, organizacion_id: "org-pirulo" } });
  });

  it("mail vacío: no llama y pide el mail; error de la base: queda a la vista", async () => {
    const onInvitar = vi.fn(() => Promise.resolve({ ok: false as const, error: { codigo: "otra_organizacion" as const, mensaje: "Esa persona ya pertenece a otra organización." } }));
    const r = render(<FormularioInvitar onInvitar={onInvitar} onListo={vi.fn()} onCancelar={vi.fn()} />);
    await fireEvent.click(r.getByTestId("invitar-enviar"));
    expect(onInvitar).not.toHaveBeenCalled();
    expect(r.container.textContent).toContain("Ingresá el mail de la persona.");
    fireEvent.change(r.getByTestId("invitar-email"), { target: { value: "a@ficticio.ar" } });
    await fireEvent.click(r.getByTestId("invitar-enviar"));
    expect(r.container.textContent).toContain("Esa persona ya pertenece a otra organización.");
  });

  it("sin la Edge Function desplegada (404) la acción dice que no está disponible", async () => {
    const noDesplegada = { context: new Response(JSON.stringify({ message: "not found" }), { status: 404 }) };
    const cliente = { rpc: vi.fn(), from: vi.fn(), functions: { invoke: vi.fn().mockResolvedValue({ data: null, error: noDesplegada }) } } as unknown as ClienteOrg;
    const r = await servicio.invitarMiembro({ email: "a@ficticio.ar", rol: "COACH", tambienEntrena: false }, cliente);
    expect(r).toEqual({ ok: false, error: { codigo: "no_disponible", mensaje: "Esta acción todavía no está disponible." } });
  });
});

function vista(extra: Partial<EquipoVistaProps> = {}): EquipoVistaProps {
  return {
    estado: "listo",
    datos: { miembros: [HEAD_A, HEAD_B, COACH_N], invitaciones: [{ id: "i1", email: "pablo@ficticio.ar", rol: "COACH" }], pedidos: [], avisos: [] },
    permisos: permisosStudio({ esSuperadmin: false, rol: "HEAD_COACH", veFinanzas: false }),
    orgNombre: "GOZS",
    yoId: "hc-a",
    sinConexion: false,
    ahora: Date.parse("2026-12-27T12:00:00Z"),
    catalogoHabilitado: true,
    onReintentar: vi.fn(),
    onInvitar: vi.fn(() => ok(null)),
    onInvitado: vi.fn(),
    onDescartarAviso: vi.fn(),
    onFijarCatalogo: vi.fn(),
    acciones: acciones(),
    ...extra,
  };
}

describe("GOZS-1769 · Equipo (spec §2, §8)", () => {
  it("agrupa head coaches, coaches e invitaciones con sus badges", () => {
    const r = render(<EquipoVista {...vista()} />);
    expect(r.container.textContent).toContain("Head coaches · 2");
    expect(r.container.textContent).toContain("Coaches · 1");
    expect(r.getByTestId("equipo-invitacion-i1").textContent).toContain("Invitación pendiente");
    expect(r.getByTestId("equipo-invitar")).toBeTruthy();
    expect(r.queryByTestId("ajustes-organizacion")).toBeNull(); // solo superadmin
  });

  it("carga, error con Reintentar, vacío y sin conexión", () => {
    expect(render(<EquipoVista {...vista({ estado: "cargando" })} />).getByTestId("equipo-cargando")).toBeTruthy();
    const onReintentar = vi.fn();
    const err = render(<EquipoVista {...vista({ estado: "error", onReintentar })} />);
    fireEvent.click(err.getByTestId("equipo-reintentar"));
    expect(onReintentar).toHaveBeenCalled();
    const vacio = render(<EquipoVista {...vista({ datos: { miembros: [], invitaciones: [], pedidos: [], avisos: [] } })} />);
    expect(vacio.getByTestId("equipo-vacio").textContent).toContain("Todavía no invitaste a nadie");
    const off = render(<EquipoVista {...vista({ sinConexion: true })} />);
    expect(off.getByTestId("equipo-sin-conexion").textContent).toContain("Sin conexión. Ves la última lista.");
    expect(off.getByTestId("equipo-invitar").hasAttribute("disabled")).toBe(true);
  });

  it("superadmin: interruptor de catálogo en Ajustes de la organización", () => {
    const onFijarCatalogo = vi.fn();
    const r = render(<EquipoVista {...vista({ permisos: permisosStudio({ esSuperadmin: true, rol: null, veFinanzas: false }), catalogoHabilitado: false, onFijarCatalogo })} />);
    fireEvent.change(r.getByTestId("ajustes-catalogo"), { target: { value: "on", checked: true } });
    expect(onFijarCatalogo).toHaveBeenCalledWith(true);
  });

  it("baja pendiente visible en la fila del head coach", () => {
    const pedido: PedidoBajaHeadCoach = { id: "p1", afectadoId: "hc-b", solicitanteId: "hc-a", estado: "PENDIENTE", votos: [{ perfilId: "hc-a", nombre: "Gonzalo S.", aprobo: true }, { perfilId: "hc-c", nombre: "Ana B.", aprobo: false }], necesarias: 2, venceEl: "2027-01-02T12:00:00Z" };
    const r = render(<EquipoVista {...vista({ datos: { ...vista().datos, pedidos: [pedido] } })} />);
    expect(r.getByTestId("equipo-baja-pendiente-hc-b").textContent).toBe("Baja pendiente 1/2");
  });
});

describe("GOZS-1769 · opciones de persona y baja de head coach (spec §2-§3)", () => {
  const hc = permisosStudio({ esSuperadmin: false, rol: "HEAD_COACH", veFinanzas: false });
  const sa = permisosStudio({ esSuperadmin: true, rol: null, veFinanzas: false });

  it("último head coach: ni baja ni cambio de rol; nota de que la org lo necesita (también para el superadmin)", () => {
    for (const permisos of [hc, sa]) {
      const r = render(<OpcionesMiembro miembro={HEAD_A} miembros={[HEAD_A, COACH_N]} pedido={null} permisos={permisos} yoId="otro" sinConexion={false} ahora={0} acciones={acciones()} />);
      expect(r.queryByTestId("miembro-pedir-baja")).toBeNull();
      expect(r.queryByTestId("miembro-baja-directa")).toBeNull();
      expect(r.getByTestId("miembro-ultimo-head").textContent).toContain("La organización necesita al menos un head coach");
    }
  });

  it("con 2 head coaches: el head coach pide baja (sin baja directa); el superadmin ve «Dar de baja directamente»", () => {
    const r = render(<OpcionesMiembro miembro={HEAD_B} miembros={[HEAD_A, HEAD_B]} pedido={null} permisos={hc} yoId="hc-a" sinConexion={false} ahora={0} acciones={acciones()} />);
    expect(r.getByTestId("miembro-pedir-baja")).toBeTruthy();
    expect(r.queryByTestId("miembro-baja-directa")).toBeNull();
    const s = render(<OpcionesMiembro miembro={HEAD_B} miembros={[HEAD_A, HEAD_B]} pedido={null} permisos={sa} yoId="sa" sinConexion={false} ahora={0} acciones={acciones()} />);
    expect(s.getByTestId("miembro-baja-directa").textContent).toBe("Dar de baja directamente");
  });

  it("coach con alumnos: «Dar de baja» exige reasignar primero y manda el destino", async () => {
    const a = acciones();
    const r = render(<OpcionesMiembro miembro={COACH_N} miembros={[HEAD_A, COACH_N]} pedido={null} permisos={hc} yoId="hc-a" sinConexion={false} ahora={0} acciones={a} />);
    expect(r.getByTestId("miembro-dar-de-baja").hasAttribute("disabled")).toBe(true);
    fireEvent.change(r.getByTestId("miembro-reasignar-a"), { target: { value: "hc-a" } });
    fireEvent.click(r.getByTestId("miembro-dar-de-baja"));
    await fireEvent.click(r.getByTestId("confirmar-baja-miembro-confirmar"));
    expect(a.darDeBaja).toHaveBeenCalledWith("co-n", "hc-a");
  });

  // Equipo · acceso por persona: el interruptor «Ve finanzas» y «Cambiar a…» dejaron «Más opciones». El nivel se
  // cambia desde la pastilla de la fila (equipo-acceso-por-persona.spec.tsx cubre guardar, revertir y el error).
  it("el acceso ya no está en «Más opciones»: se cambia desde la pastilla de la fila", () => {
    const coach = render(<OpcionesMiembro miembro={COACH_N} miembros={[HEAD_A, COACH_N]} pedido={null} permisos={hc} yoId="hc-a" sinConexion={false} ahora={0} acciones={acciones()} />);
    expect(coach.queryByTestId("miembro-ve-finanzas")).toBeNull();
    expect(coach.queryByTestId("miembro-cambiar-rol")).toBeNull();
    expect(coach.getByTestId("miembro-dar-de-baja")).toBeTruthy();
    // Sobre un head coach ya no se ofrece «Cambiar a Coach», que la base rechazaba: queda la baja por mayoría.
    const head = render(<OpcionesMiembro miembro={HEAD_B} miembros={[HEAD_A, HEAD_B]} pedido={null} permisos={hc} yoId="hc-a" sinConexion={false} ahora={0} acciones={acciones()} />);
    expect(head.queryByTestId("miembro-cambiar-rol")).toBeNull();
    expect(head.getByTestId("miembro-pedir-baja")).toBeTruthy();

    const equipo = render(<EquipoVista {...vista()} />);
    expect(equipo.getByTestId("acceso-co-n").textContent).toContain("Ve finanzas");
    expect(equipo.getByTestId("acceso-hc-a").textContent).toContain("Head coach");
    expect(equipo.getByTestId("equipo-mas-co-n").getAttribute("aria-label")).toBe("Más opciones de Nico G.");
  });

  it("«Más opciones» de la propia fila no queda vacía: dice quién decide", () => {
    const yo = render(<OpcionesMiembro miembro={HEAD_A} miembros={[HEAD_A, HEAD_B]} pedido={null} permisos={hc} yoId="hc-a" sinConexion={false} ahora={0} acciones={acciones()} />);
    expect(yo.getByTestId("miembro-sin-opciones").textContent).toContain("tu baja la piden los demás head coaches");
    const otro = render(<OpcionesMiembro miembro={HEAD_B} miembros={[HEAD_A, HEAD_B]} pedido={null} permisos={hc} yoId="hc-a" sinConexion={false} ahora={0} acciones={acciones()} />);
    expect(otro.queryByTestId("miembro-sin-opciones")).toBeNull();
  });

  it("estado del pedido: faltan, vence, el afectado no vota y el pendiente vota", async () => {
    const pedido: PedidoBajaHeadCoach = { id: "p1", afectadoId: "hc-b", solicitanteId: "hc-a", estado: "PENDIENTE", votos: [{ perfilId: "hc-a", nombre: "Gonzalo S.", aprobo: true }, { perfilId: "hc-c", nombre: "Ana B.", aprobo: false }], necesarias: 2, venceEl: "2027-01-01T12:00:00Z" };
    const onVotar = vi.fn(() => ok(true));
    const r = render(<EstadoPedidoBaja pedido={pedido} afectadoNombre="Marcos R." yoId="hc-c" sinConexion={false} ahora={Date.parse("2026-12-27T12:00:00Z")} onVotar={onVotar} onCancelar={vi.fn()} onPedirDeNuevo={vi.fn()} />);
    expect(r.getByTestId("pedido-baja-faltan").textContent).toContain("Falta 1 de 2 aprobaciones");
    expect(r.getByTestId("pedido-baja-vence").textContent).toBe("Vence en 5 días");
    expect(r.getByTestId("pedido-baja-votos").textContent).toContain("No vota");
    expect(r.queryByTestId("pedido-baja-cancelar")).toBeNull();
    fireEvent.click(r.getByTestId("pedido-baja-votar"));
    await fireEvent.click(r.getByTestId("votar-baja-aprobar"));
    expect(onVotar).toHaveBeenCalledWith(true);
  });

  it("error al votar: «No pudimos registrar tu voto» con Reintentar; sin señal, sin votar", async () => {
    const pedido: PedidoBajaHeadCoach = { id: "p1", afectadoId: "hc-b", solicitanteId: "hc-a", estado: "PENDIENTE", votos: [{ perfilId: "hc-c", nombre: "Ana B.", aprobo: false }], necesarias: 1, venceEl: "2026-12-28T00:00:00Z" };
    const onVotar = vi.fn(() => Promise.resolve({ ok: false as const, error: { codigo: "red" as const, mensaje: "x" } }));
    const r = render(<EstadoPedidoBaja pedido={pedido} afectadoNombre="Marcos R." yoId="hc-c" sinConexion={false} ahora={Date.parse("2026-12-27T12:00:00Z")} onVotar={onVotar} onCancelar={vi.fn()} onPedirDeNuevo={vi.fn()} />);
    fireEvent.click(r.getByTestId("pedido-baja-votar"));
    await fireEvent.click(r.getByTestId("votar-baja-rechazar"));
    expect(onVotar).toHaveBeenCalledWith(false);
    expect(r.getByTestId("pedido-baja-error").textContent).toContain("No pudimos registrar tu voto");
    expect(r.getByTestId("pedido-baja-vence").textContent).toBe("Vence en 1 día");
    const off = render(<EstadoPedidoBaja pedido={pedido} afectadoNombre="Marcos R." yoId="hc-c" sinConexion ahora={0} onVotar={onVotar} onCancelar={vi.fn()} onPedirDeNuevo={vi.fn()} />);
    expect(off.getByTestId("pedido-baja-votar").hasAttribute("disabled")).toBe(true);
  });

  it("pedido vencido: lo dice y quien lo inició puede pedir de nuevo", () => {
    const pedido: PedidoBajaHeadCoach = { id: "p1", afectadoId: "hc-b", solicitanteId: "hc-a", estado: "VENCIDO", votos: [], necesarias: 1, venceEl: "2026-12-20T00:00:00Z" };
    const r = render(<EstadoPedidoBaja pedido={pedido} afectadoNombre="Marcos R." yoId="hc-a" sinConexion={false} ahora={0} onVotar={vi.fn()} onCancelar={vi.fn()} onPedirDeNuevo={vi.fn()} />);
    expect(r.getByTestId("pedido-baja-vencido").textContent).toContain("El pedido venció sin mayoría");
    expect(r.getByTestId("pedido-baja-pedir-de-nuevo")).toBeTruthy();
  });
});

describe("GOZS-1769 · aviso de alta de alumno (spec §4)", () => {
  const aviso = (i: number, monto: number | null) => ({ id: `a${i}`, coachNombre: "Nico G.", alumnoId: `al${i}`, alumnoNombre: `Alumno ${i}`, montoPendiente: monto });

  it("sin precio no muestra $0; máximo 3 visibles y «Ver todas»", () => {
    expect(textoCobroPendiente(null)).toBe("cobro pendiente");
    expect(textoCobroPendiente(45000)).toMatch(/cobro pendiente \$\s?45\.000/);
    const r = render(<AvisosAltaAlumno avisos={[aviso(1, null), aviso(2, 45000), aviso(3, null), aviso(4, null)]} onDescartar={vi.fn()} />);
    expect(r.getByTestId("aviso-alta-a1").textContent).toContain("Nuevo alumno de Nico G.:");
    expect(r.getByTestId("aviso-alta-a1").textContent).not.toContain("$0");
    expect(r.queryByTestId("aviso-alta-a4")).toBeNull();
    fireEvent.click(r.getByTestId("avisos-alta-ver-todas"));
    expect(r.getByTestId("aviso-alta-a4")).toBeTruthy();
  });

  it("el adaptador convierte un monto 0 en «sin precio»", async () => {
    const cliente = { rpc: vi.fn().mockResolvedValue({ data: [{ id: "a1", coach_nombre: "Nico G.", alumno_id: "al1", alumno_nombre: "Lucía", monto_pendiente: 0 }], error: null }), from: vi.fn() } as unknown as ClienteOrg;
    const r = await servicio.listarAvisosAlta(cliente);
    expect(r.ok && r.data[0]!.montoPendiente).toBeNull();
  });
});

describe("GOZS-1769 · catálogo no habilitado (spec §7)", () => {
  function Sonda() {
    return <span data-testid="sonda">{String(useCatalogoBloqueado())}</span>;
  }
  it("bloquea solo con org y el interruptor apagado; sin organización, nada cambia", () => {
    expect(render(<Sonda />).getByTestId("sonda").textContent).toBe("false");
    fijarStore({ contexto: ctx({ rol: "HEAD_COACH" }), catalogoHabilitado: false });
    expect(render(<Sonda />).getByTestId("sonda").textContent).toBe("true");
    fijarStore({ catalogoHabilitado: true });
    expect(render(<Sonda />).getByTestId("sonda").textContent).toBe("false");
  });

  it("texto sin nombres propios; el superadmin ve el enlace a Ajustes", () => {
    fijarStore({ contexto: ctx({ rol: "COACH" }), catalogoHabilitado: false });
    const coach = render(<CatalogoNoHabilitado />);
    expect(coach.getByTestId("catalogo-no-habilitado").textContent).toContain("El catálogo no está habilitado para GOZS");
    expect(coach.getByTestId("catalogo-no-habilitado").textContent).toContain("Pedile al administrador de la plataforma que la active.");
    expect(coach.queryByTestId("catalogo-habilitar-link")).toBeNull();
    fijarStore({ contexto: { ...ctx({ esSuperadmin: true }), organizacionId: null, organizacionNombre: null }, organizaciones: [ORG_PIRULO] });
    const sa = render(<CatalogoNoHabilitado />);
    expect(sa.getByTestId("catalogo-no-habilitado").textContent).toContain("PIRULO");
    expect(sa.getByTestId("catalogo-habilitar-link")).toBeTruthy();
  });
});

describe("GOZS-1769 · adaptador: contexto real de la fundación", () => {
  it("lee rol, org y finanzas propias; base sin la fundación → sin organización", async () => {
    const tabla = (data: unknown) => {
      const q: any = { select: () => q, eq: () => q, maybeSingle: () => Promise.resolve({ data, error: null }) };
      return q;
    };
    // Finanzas vigentes: responde el helper de la base (`tiene_acceso_financiero`), que descuenta un permiso
    // con la fecha de fin pasada. Ya no se lee la bandera `ve_finanzas` de la tabla.
    const base = (rol: string, finanzas: boolean) =>
      vi.fn(async (fn: string) => ({
        data: fn === "es_superadmin" ? false : fn === "mi_rol_org" ? rol : fn === "tiene_acceso_financiero" ? finanzas : "org-gozs",
        error: null,
      }));
    const from = vi.fn(() => tabla({ nombre: "GOZS" }));
    const rpc = base("COACH", true);
    const r = await servicio.leerContextoOrg("co-n", { rpc, from } as unknown as ClienteOrg);
    expect(r).toEqual({ ok: true, data: { esSuperadmin: false, rol: "COACH", veFinanzas: true, organizacionId: "org-gozs", organizacionNombre: "GOZS" } });
    expect(from).not.toHaveBeenCalledWith("organizacion_miembros");
    // Permiso vencido (o nunca dado): el helper responde false y el coach queda sin finanzas.
    const vencido = await servicio.leerContextoOrg("co-n", { rpc: base("COACH", false), from } as unknown as ClienteOrg);
    expect(vencido.ok && vencido.data.veFinanzas).toBe(false);
    // Un head coach no depende de esa bandera: no se pregunta.
    const rpcHead = base("HEAD_COACH", true);
    const head = await servicio.leerContextoOrg("hc-a", { rpc: rpcHead, from } as unknown as ClienteOrg);
    expect(head.ok && head.data.veFinanzas).toBe(false);
    expect(rpcHead).not.toHaveBeenCalledWith("tiene_acceso_financiero");
    const vieja = { rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST202" } }), from } as unknown as ClienteOrg;
    const r2 = await servicio.leerContextoOrg("x", vieja);
    expect(r2.ok && r2.data.rol).toBeNull();
  });

  it("crear organización: slug derivado del nombre", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "org-new", error: null });
    await servicio.crearOrganizacion("  Pirulo Box ", { rpc, from: vi.fn() } as unknown as ClienteOrg);
    expect(rpc).toHaveBeenCalledWith("crear_organizacion", { p_nombre: "Pirulo Box", p_slug: "pirulo-box" });
  });
});
