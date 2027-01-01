import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ push: vi.fn(), replace, back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/plataforma",
}));

// Specs SSR (React 19): los hooks de Zustand leen `getState()` (AGENTS.md).
vi.mock("@/store/use-organizacion", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-organizacion")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useOrganizacion.getState()) : mod.useOrganizacion.getState(),
    mod.useOrganizacion,
  );
  return { ...mod, useOrganizacion: hook, usePermisosStudio: () => mod.permisosDe(mod.useOrganizacion.getState()) };
});

import { CONTEXTO_SIN_ORG, permisosStudio, seccionOcultaPorPermisos } from "@/lib/permisos-org";
import { tituloPestanaStudio } from "@/lib/secciones-studio";
import { diasHasta, errorSlug, estadoOrganizacion, filtrarOrganizaciones, iniciales, textoParaIlike } from "@/lib/plataforma";
import * as servicio from "@/services/organizacion-service";
import type { ClienteOrg, OrganizacionPlataforma } from "@/services/organizacion-service";
import { useOrganizacion } from "@/store/use-organizacion";
import { EnlacePlataformaLateral, FilaPlataformaMas } from "@/components/coach/plataforma/acceso-plataforma";
import { DetalleOrgPlataforma, ListaOrgsPlataforma, type DetalleOrgProps } from "@/components/coach/plataforma/organizaciones-plataforma";
import { PanelPlataforma } from "@/components/coach/plataforma/panel-plataforma";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

const GOZS: OrganizacionPlataforma = { id: "org-gozs", nombre: "GOZS", slug: "gozs", alumnos: 52, miembros: 3, headCoaches: 1 };
const PIRULO: OrganizacionPlataforma = { id: "org-pirulo", nombre: "PIRULO", slug: "pirulo", alumnos: 0, miembros: 0, headCoaches: 0 };
const SIN_HC: OrganizacionPlataforma = { id: "org-x", nombre: "Xtreme", slug: "xtreme", alumnos: 4, miembros: 2, headCoaches: 0 };

type Llamada = { tabla: string; ops: Array<[string, unknown[]]> };

/** Cliente falso: graba la cadena de cada consulta y responde con `responder(llamada)`. */
function clienteFalso(opts: {
  responder?: (l: Llamada) => { data?: unknown; error?: unknown; count?: number | null };
  rpc?: (fn: string, args?: Record<string, unknown>) => { data: unknown; error: { code?: string; message?: string } | null };
}) {
  const llamadas: Llamada[] = [];
  const rpcs: Array<{ fn: string; args?: Record<string, unknown> }> = [];
  const c: ClienteOrg = {
    rpc: (fn, args) => {
      rpcs.push({ fn, args });
      return Promise.resolve(opts.rpc ? opts.rpc(fn, args) : { data: null, error: null });
    },
    from: (tabla: string) => {
      const l: Llamada = { tabla, ops: [] };
      llamadas.push(l);
      const b: any = new Proxy(
        {},
        {
          get(_t, prop: string) {
            if (prop === "then") {
              const r = { data: null, error: null, count: null, ...(opts.responder?.(l) ?? {}) };
              return (ok: (v: unknown) => unknown) => Promise.resolve(r).then(ok);
            }
            return (...args: unknown[]) => {
              l.ops.push([prop, args]);
              return b;
            };
          },
        },
      );
      return b;
    },
  };
  return { c, llamadas, rpcs };
}

const op = (l: Llamada, nombre: string) => l.ops.find(([n]) => n === nombre)?.[1];

beforeEach(() => {
  useOrganizacion.setState(useOrganizacion.getInitialState(), true);
  replace.mockClear();
});
afterEach(() => vi.restoreAllMocks());

function comoSuperadmin() {
  useOrganizacion.setState({
    estado: "listo",
    contexto: { ...CONTEXTO_SIN_ORG, esSuperadmin: true, rol: null, organizacionId: GOZS.id, organizacionNombre: "GOZS" },
    organizaciones: [GOZS, PIRULO],
    orgElegidaId: GOZS.id,
  });
}
function comoRol(rol: "HEAD_COACH" | "COACH" | "ALUMNO") {
  useOrganizacion.setState({
    estado: "listo",
    contexto: { ...CONTEXTO_SIN_ORG, esSuperadmin: false, rol, organizacionId: GOZS.id, organizacionNombre: "GOZS" },
  });
}

describe("GOZS-1841 · reglas puras", () => {
  it("slug: vacío, formato y largo (3–40)", () => {
    expect(errorSlug("")).toBe("El slug es obligatorio");
    expect(errorSlug("Pirulo")).toBe("Solo minúsculas, números y guiones");
    expect(errorSlug("pi--rulo")).toBe("Solo minúsculas, números y guiones");
    expect(errorSlug("-pirulo")).toBe("Solo minúsculas, números y guiones");
    expect(errorSlug("pi")).toBe("Entre 3 y 40 caracteres");
    expect(errorSlug("a".repeat(41))).toBe("Entre 3 y 40 caracteres");
    expect(errorSlug("pirulo-2")).toBeNull();
  });

  it("estado de la org: Activa / Inactiva / Sin head coach", () => {
    expect(estadoOrganizacion(GOZS)).toBe("activa");
    expect(estadoOrganizacion(PIRULO)).toBe("inactiva");
    expect(estadoOrganizacion(SIN_HC)).toBe("sin_head_coach");
    // Sin equipo pero con alumnos: sigue activa; conteo desconocido no inventa estado.
    expect(estadoOrganizacion({ miembros: 0, headCoaches: 0, alumnos: 3 })).toBe("activa");
    expect(estadoOrganizacion({ miembros: null, headCoaches: null, alumnos: null })).toBe("activa");
  });

  it("buscador de orgs por nombre o slug, sin acentos ni mayúsculas", () => {
    const orgs = [GOZS, PIRULO, { ...SIN_HC, nombre: "Ñandú Fit", slug: "nandu-fit" }];
    expect(filtrarOrganizaciones(orgs, "piru").map((o) => o.id)).toEqual([PIRULO.id]);
    expect(filtrarOrganizaciones(orgs, "NANDU").map((o) => o.slug)).toEqual(["nandu-fit"]);
    expect(filtrarOrganizaciones(orgs, "  ")).toHaveLength(3);
  });

  it("vencimiento en días, iniciales y texto seguro para ilike", () => {
    const ahora = Date.parse("2026-12-30T12:00:00Z");
    expect(diasHasta("2027-01-05T12:00:00Z", ahora)).toBe(6);
    expect(diasHasta("2026-12-29T12:00:00Z", ahora)).toBe(0);
    expect(diasHasta(null, ahora)).toBeNull();
    expect(diasHasta("no-es-fecha", ahora)).toBeNull();
    expect(iniciales("Nico  García ")).toBe("NG");
    expect(iniciales("")).toBe("?");
    expect(textoParaIlike(" ana%,(x) ")).toBe("ana x");
  });
});

describe("GOZS-1841 · permisos: solo el superadmin ve Plataforma", () => {
  it("verPlataforma solo para superadmin; la sección se oculta al resto", () => {
    const sa = permisosStudio({ esSuperadmin: true, rol: null, veFinanzas: false });
    expect(sa.verPlataforma).toBe(true);
    expect(seccionOcultaPorPermisos("plataforma", sa)).toBe(false);
    for (const rol of ["HEAD_COACH", "COACH", "ALUMNO", null] as const) {
      const p = permisosStudio({ esSuperadmin: false, rol, veFinanzas: true });
      expect(p.verPlataforma).toBe(false);
      expect(seccionOcultaPorPermisos("plataforma", p)).toBe(true);
    }
  });

  it("botón lateral y fila de «Más»: superadmin los ve, activo en /studio/plataforma", () => {
    comoSuperadmin();
    const r = render(<EnlacePlataformaLateral navClase="s-nav" conTooltip={false} plegada={false} />);
    const link = r.getByTestId("sidebar-plataforma-link");
    expect(link.getAttribute("href")).toBe("/studio/plataforma");
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(r.getByTestId("sidebar-plataforma").textContent).toContain("Plataforma");
    expect(render(<FilaPlataformaMas pathname="/studio/plataforma" />).getByTestId("mas-plataforma-link").getAttribute("href")).toBe("/studio/plataforma");
    expect(tituloPestanaStudio("/studio/plataforma")).toBe("Plataforma | Coach Studio GOZSter");
  });

  it.each(["HEAD_COACH", "COACH", "ALUMNO"] as const)("%s: sin botón, sin fila y el panel lo devuelve a /studio", (rol) => {
    comoRol(rol);
    expect(render(<EnlacePlataformaLateral navClase="s-nav" conTooltip={false} plegada={false} />).queryByTestId("sidebar-plataforma-link")).toBeNull();
    expect(render(<FilaPlataformaMas pathname="/studio/plataforma" />).queryByTestId("mas-plataforma-link")).toBeNull();
    expect(render(<PanelPlataforma />).queryByTestId("plataforma-banda")).toBeNull();
  });
});

describe("GOZS-1841 · servicio (RPC existentes y RLS)", () => {
  it("crear org: manda nombre y slug a crear_organizacion y traduce slug duplicado o inválido", async () => {
    const ok = clienteFalso({ rpc: () => ({ data: "org-pirulo", error: null }) });
    expect(await servicio.crearOrganizacionConSlug(" PIRULO ", " pirulo ", ok.c)).toEqual({ ok: true, data: "org-pirulo" });
    expect(ok.rpcs).toEqual([{ fn: "crear_organizacion", args: { p_nombre: "PIRULO", p_slug: "pirulo" } }]);

    const dup = clienteFalso({ rpc: () => ({ data: null, error: { code: "23505", message: "slug ya existe" } }) });
    const r1 = await servicio.crearOrganizacionConSlug("PIRULO", "pirulo", dup.c);
    expect(r1.ok ? "" : r1.error.mensaje).toBe("Ya existe una organización con ese slug");

    const inv = clienteFalso({ rpc: () => ({ data: null, error: { code: "22023", message: "slug inválido" } }) });
    const r2 = await servicio.crearOrganizacionConSlug("PIRULO", "pirulo", inv.c);
    expect(r2.ok ? "" : r2.error.mensaje).toBe("Solo minúsculas, números y guiones");

    const vacio = clienteFalso({});
    expect((await servicio.crearOrganizacionConSlug("PIRULO", "  ", vacio.c)).ok).toBe(false);
    expect(vacio.rpcs).toHaveLength(0);
  });

  it("mover persona: llama a mover_persona_org y traduce cada error de la base", async () => {
    const ok = clienteFalso({});
    expect((await servicio.moverPersona("p-nico", PIRULO.id, ok.c)).ok).toBe(true);
    expect(ok.rpcs).toEqual([{ fn: "mover_persona_org", args: { p_perfil_id: "p-nico", p_organizacion_id: PIRULO.id } }]);

    const casos: Array<[{ code?: string; message?: string }, string]> = [
      [{ code: "P0001", message: "La organización quedaría sin head coach" }, "Esa organización necesita al menos un head coach. Invitá o ascendé a otra persona antes."],
      [{ code: "22023", message: "Ya está en esa organización" }, "Ya está en esa organización"],
      [{ code: "22023", message: "Elegí primero la organización de la persona" }, "Elegí primero la organización de la persona."],
      [{ code: "42501", message: "forbidden" }, "Solo el superadmin puede mover personas"],
    ];
    for (const [error, mensaje] of casos) {
      const r = await servicio.moverPersona("p-nico", PIRULO.id, clienteFalso({ rpc: () => ({ data: null, error }) }).c);
      expect(r.ok ? "" : r.error.mensaje).toBe(mensaje);
    }
  });

  it("buscar personas: no consulta con menos de 2 letras; filtra por nombre o mail y une la membresía activa", async () => {
    const corto = clienteFalso({});
    expect(await servicio.buscarPersonas("n", corto.c)).toEqual({ ok: true, data: [] });
    expect(corto.llamadas).toHaveLength(0);

    const f = clienteFalso({
      responder: (l) =>
        l.tabla === "perfiles"
          ? { data: [{ id: "p-nico", nombre_completo: "Nico G.", email: "n@ficticio.ar" }, { id: "p-sin", nombre_completo: null, email: "s@ficticio.ar" }] }
          : { data: [{ perfil_id: "p-nico", rol: "COACH", organizacion_id: GOZS.id }] },
    });
    const r = await servicio.buscarPersonas("ni%co", f.c);
    expect(op(f.llamadas[0]!, "or")).toEqual(["nombre_completo.ilike.%ni co%,email.ilike.%ni co%"]);
    expect(op(f.llamadas[1]!, "eq")).toEqual(["estado", "ACTIVO"]);
    expect(op(f.llamadas[1]!, "in")).toEqual(["perfil_id", ["p-nico", "p-sin"]]);
    // Quien no tiene membresía activa no se lista (no se puede mover).
    expect(r).toEqual({ ok: true, data: [{ perfilId: "p-nico", nombre: "Nico G.", email: "n@ficticio.ar", rol: "COACH", organizacionId: GOZS.id }] });
  });

  it("listado de orgs: cuenta equipo, head coaches y alumnos por org; un conteo fallido queda en null", async () => {
    const f = clienteFalso({
      responder: (l) => {
        if (l.tabla === "organizaciones") return { data: [{ id: GOZS.id, nombre: "GOZS", slug: "gozs" }] };
        const roles = op(l, "in")?.[1] as string[];
        if (roles.includes("ALUMNO")) return { error: { code: "42501" } };
        return { count: roles.length === 2 ? 3 : 1 };
      },
    });
    const r = await servicio.listarOrganizacionesPlataforma(f.c);
    expect(r).toEqual({ ok: true, data: [{ id: GOZS.id, nombre: "GOZS", slug: "gozs", miembros: 3, headCoaches: 1, alumnos: null }] });
    const conteos = f.llamadas.filter((l) => l.tabla === "organizacion_miembros");
    expect(conteos.map((l) => op(l, "in")?.[1])).toEqual([["HEAD_COACH", "COACH"], ["HEAD_COACH"], ["ALUMNO"]]);
  });

  it("catálogo: el upsert va solo a la org elegida (no toca otra)", async () => {
    const f = clienteFalso({});
    expect((await servicio.fijarCatalogoHabilitado(PIRULO.id, true, f.c)).ok).toBe(true);
    expect(f.llamadas).toHaveLength(1);
    expect(op(f.llamadas[0]!, "upsert")).toEqual([
      { organizacion_id: PIRULO.id, feature: "CATALOGO_EJERCICIOS", habilitado: true },
      { onConflict: "organizacion_id,feature" },
    ]);
  });
});

describe("GOZS-1841 · vista", () => {
  it("lista: cada org con su estado y la activa marcada; elegir avisa el id", () => {
    const onElegir = vi.fn();
    const r = render(
      <ListaOrgsPlataforma
        estado="listo"
        orgs={[GOZS, PIRULO, SIN_HC]}
        seleccionadaId={null}
        activaId={GOZS.id}
        sinConexion={false}
        onElegir={onElegir}
        onNueva={vi.fn()}
        onReintentar={vi.fn()}
      />,
    );
    expect(r.getByTestId("plataforma-org-estado-gozs").textContent).toBe("Activa");
    expect(r.getByTestId("plataforma-org-estado-pirulo").textContent).toBe("Inactiva");
    expect(r.getByTestId("plataforma-org-estado-xtreme").textContent).toBe("Sin head coach");
    fireEvent.click(r.getByTestId("plataforma-org-pirulo"));
    expect(onElegir).toHaveBeenCalledWith(PIRULO.id);
  });

  it("lista: vacío y error con reintento", () => {
    const base = { seleccionadaId: null, activaId: null, sinConexion: false, onElegir: vi.fn(), onNueva: vi.fn() };
    const vacia = render(<ListaOrgsPlataforma {...base} estado="listo" orgs={[]} onReintentar={vi.fn()} />);
    expect(vacia.container.textContent).toMatch(/organizaci/i);
    const onReintentar = vi.fn();
    const err = render(<ListaOrgsPlataforma {...base} estado="error" orgs={[]} onReintentar={onReintentar} />);
    fireEvent.click(err.getByText("Reintentar"));
    expect(onReintentar).toHaveBeenCalled();
  });

  function detalle(extra: Partial<DetalleOrgProps> = {}) {
    const props: DetalleOrgProps = {
      org: PIRULO,
      esActiva: false,
      sinConexion: false,
      ahora: Date.parse("2026-12-30T12:00:00Z"),
      equipo: {
        estado: "listo",
        miembros: [{ perfilId: "hc-1", nombre: "Ana P.", email: "a@ficticio.ar", rol: "HEAD_COACH", veFinanzas: false, tambienEntrena: false, alumnos: 0 }],
        invitaciones: [{ id: "inv-1", email: "b@ficticio.ar", rol: "HEAD_COACH", expiraAt: "2027-01-02T12:00:00Z" } as servicio.InvitacionPendiente],
      },
      catalogo: { estado: "listo", habilitado: false, guardando: false },
      onOperar: vi.fn(),
      onVolver: vi.fn(),
      onReintentarEquipo: vi.fn(),
      onReintentarCatalogo: vi.fn(),
      onInvitar: vi.fn(),
      onFijarCatalogo: vi.fn(),
      ...extra,
    };
    return { props, r: render(<DetalleOrgPlataforma {...props} />) };
  }

  it("detalle: operar, equipo con invitación «vence en N días» y catálogo", () => {
    const { props, r } = detalle();
    expect(r.getByTestId("plataforma-detalle-nombre").textContent).toBe("PIRULO");
    expect(r.queryByTestId("plataforma-detalle-activa")).toBeNull();
    expect(r.getByTestId("plataforma-miembro-hc-1").textContent).toContain("Ana P.");
    expect(r.getByTestId("plataforma-invitacion-inv-1").textContent).toContain("vence en 3 días");
    expect(r.getByTestId("plataforma-catalogo-estado").textContent).toBe("Deshabilitado");
    fireEvent.click(r.getByTestId("plataforma-operar"));
    expect(props.onOperar).toHaveBeenCalled();
  });

  it("detalle: la org activa muestra el badge y sin conexión no deja operar ni invitar", () => {
    const { r } = detalle({ esActiva: true, sinConexion: true });
    expect(r.getByTestId("plataforma-detalle-activa")).toBeTruthy();
    expect(r.getByTestId("plataforma-invitar").hasAttribute("disabled")).toBe(true);
  });

  it("GOZS-1886: el equipo de una org no activa (RPC 42501 → lectura por tabla) se lista sin error", async () => {
    // Lo que responde la base al superadmin para GOZS cuando opera otra org: RPC rechazado, tabla visible y
    // perfiles ocultos por la RLS de aislamiento.
    const f = clienteFalso({
      rpc: () => ({ data: null, error: { code: "42501", message: "Solo un head coach ve el equipo de su organización" } }),
      responder: (l) =>
        l.tabla === "organizacion_miembros"
          ? { data: [{ perfil_id: "hc-g", rol: "HEAD_COACH", ve_finanzas: false, perfiles: null }] }
          : { data: [] },
    });
    const m = await servicio.listarMiembros(GOZS.id, f.c);
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    const { r } = detalle({ org: GOZS, equipo: { estado: "listo", miembros: m.data, invitaciones: [] } });
    expect(r.queryByTestId("plataforma-equipo-error")).toBeNull();
    expect(r.getByTestId("plataforma-miembro-hc-g").textContent).toContain("Head coach");
    expect(r.container.textContent).toContain("Para ver nombres y mails, operá esta organización.");
  });
});

describe("GOZS-1886 · listarMiembros para el panel de plataforma", () => {
  const RECHAZO = { data: null, error: { code: "42501", message: "Solo un head coach ve el equipo de su organización" } };

  it("ante el 42501 del RPC lee organizacion_miembros de esa org, con la RLS de quien llama", async () => {
    const f = clienteFalso({
      rpc: () => RECHAZO,
      responder: (l) =>
        l.tabla === "organizacion_miembros"
          ? {
              data: [
                { perfil_id: "co-g", rol: "COACH", ve_finanzas: false, perfiles: null },
                { perfil_id: "hc-g", rol: "HEAD_COACH", ve_finanzas: false, perfiles: { nombre_completo: "Ana", email: "a@ficticio.ar" } },
              ],
            }
          : { data: [] },
    });
    const r = await servicio.listarMiembros(GOZS.id, f.c);
    expect(f.rpcs[0]).toEqual({ fn: "listar_equipo_org", args: { p_organizacion_id: GOZS.id } });
    const tabla = f.llamadas.find((l) => l.tabla === "organizacion_miembros")!;
    expect(op(tabla, "eq")).toEqual(["organizacion_id", GOZS.id]);
    expect(r).toMatchObject({
      ok: true,
      data: [
        { perfilId: "hc-g", rol: "HEAD_COACH", nombre: "Ana", email: "a@ficticio.ar" },
        { perfilId: "co-g", rol: "COACH", nombre: "Sin nombre", email: null },
      ],
    });
  });

  it("un rol sin acceso no recibe filas ajenas: la tabla (RLS) devuelve vacío y el RPC sigue cerrado", async () => {
    const f = clienteFalso({ rpc: () => RECHAZO, responder: () => ({ data: [] }) });
    expect(await servicio.listarMiembros(GOZS.id, f.c)).toEqual({ ok: true, data: [] });
    // leerEquipo (Equipo del head coach) no cambia: el rechazo sigue siendo un error.
    expect(await servicio.leerEquipo(GOZS.id, clienteFalso({ rpc: () => RECHAZO }).c)).toMatchObject({
      ok: false,
      error: { codigo: "sin_permiso" },
    });
  });

  it("otro error del RPC no se tapa con la lectura por tabla", async () => {
    const f = clienteFalso({ rpc: () => ({ data: null, error: { code: "XX000", message: "boom" } }) });
    expect(await servicio.listarMiembros(GOZS.id, f.c)).toMatchObject({ ok: false, error: { codigo: "red" } });
    expect(f.llamadas).toHaveLength(0);
  });
});

describe("GOZS-1841 · vista (panel)", () => {

  it("panel del superadmin: banda «Modo plataforma» con la org operada", () => {
    comoSuperadmin();
    vi.spyOn(servicio, "listarOrganizacionesPlataforma").mockResolvedValue({ ok: true, data: [GOZS, PIRULO] });
    const r = render(<PanelPlataforma />);
    expect(r.getByTestId("plataforma-banda").textContent).toContain("Estás operando GOZS");
    expect(replace).not.toHaveBeenCalled();
  });
});
