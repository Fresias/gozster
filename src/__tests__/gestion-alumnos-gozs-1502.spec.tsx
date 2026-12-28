import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1502 · Gestión de alumnos (`/studio/alumnos`): el botón «Alumnos» abre un listado con búsqueda
// y filtros de estado (activos / inactivos / bajas), modalidad y pago, paginado en la base con
// `vista_alumnos`. Los filtros viven en la URL: tocar un alumno abre su ficha y «Volver» trae el
// listado con los mismos filtros (GOZS-1490). La paginación keyset sin repetidos ni salteados con 200
// alumnos la cubre gestion-alumnos-db.spec.ts sobre la función real.

const h = vi.hoisted(() => {
  const COACH = "00000000-0000-4000-8000-0000000c1502";
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  type A = {
    id: string;
    nombre_completo: string;
    email: string;
    estado_cuenta: string;
    fecha_baja: string | null;
    ultimo_entreno_at: string | null;
    cuota: string;
    actividades: string[];
  };
  const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();
  const ALUMNOS: A[] = [
    { id: id(1), nombre_completo: "Ana Aldia", email: "ana@t", estado_cuenta: "ACTIVO", fecha_baja: null, ultimo_entreno_at: hace(1), cuota: "AL_DIA", actividades: ["FUNCIONAL"] },
    { id: id(2), nombre_completo: "Beto Debe", email: "beto@t", estado_cuenta: "ACTIVO", fecha_baja: null, ultimo_entreno_at: hace(12), cuota: "VENCIDA", actividades: ["BOXEO"] },
    { id: id(3), nombre_completo: "Caro Pendiente", email: "caro@t", estado_cuenta: "ACTIVO", fecha_baja: null, ultimo_entreno_at: null, cuota: "PENDIENTE", actividades: ["RUTINAS"] },
    { id: id(4), nombre_completo: "Dani Baja", email: "dani@t", estado_cuenta: "BAJA_ADMINISTRATIVA", fecha_baja: "2026-11-01T10:00:00Z", ultimo_entreno_at: null, cuota: "VENCIDA", actividades: ["FUNCIONAL"] },
  ];
  const llamadas: Array<{ nombre: string; args: any }> = [];
  /** `vista_alumnos` falsa con los mismos predicados que la función (pestaña, cuota, actividad, q). */
  function vista(args: any) {
    const f = args.p_filtro ?? {};
    const filas = ALUMNOS.filter((a) => {
      const baja = a.estado_cuenta === "BAJA_ADMINISTRATIVA";
      if (f.pestana === "baja" && !baja) return false;
      if (f.pestana === "activos" && baja) return false;
      if (f.pestana === "inactivos" && (baja || (a.ultimo_entreno_at && Date.parse(a.ultimo_entreno_at) > Date.now() - 7 * 86_400_000))) return false;
      if (f.cuota === "debe" && a.cuota !== "VENCIDA") return false;
      if (f.cuota === "pendiente" && !["PENDIENTE", "VENCIDA"].includes(a.cuota)) return false;
      if (f.cuota === "al_dia" && a.cuota !== "AL_DIA") return false;
      if (f.actividad && !a.actividades.includes(f.actividad)) return false;
      if (f.q && !a.nombre_completo.toLowerCase().includes(String(f.q).toLowerCase())) return false;
      return true;
    });
    return { filas: filas.map((a) => ({ ...a, rol: "ALUMNO", estado_membresia: "ACTIVA", plan_activo: null })), siguiente: null };
  }
  const cliente = {
    rpc: (nombre: string, args?: any) => {
      llamadas.push({ nombre, args });
      if (nombre === "vista_alumnos") return Promise.resolve({ data: vista(args), error: null });
      if (nombre === "contar_alumnos") {
        return Promise.resolve({ data: { todos: 3, al_dia: 1, pendiente: 2, debe: 1, nuevos: 0, activos: 3, inactivos: 2, baja: 1 }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  const nav = {
    params: new URLSearchParams(),
    replace: vi.fn(),
    push: vi.fn(),
  };
  return { COACH, id, ALUMNOS, llamadas, cliente, nav };
});
const { COACH, id, llamadas, nav } = h;

// GOZS-1768: el único next/dynamic de GestionAlumnos es el modal de alta; acá se usa el componente real
// (en SSR el diferido no se resuelve) para verificar qué le ofrece el alta a cada rol.
vi.mock("next/dynamic", async () => {
  const real = await import("@/components/coach/invite-student-modal");
  return { default: () => real.InviteStudentModal };
});
vi.mock("@/lib/supabase/client", () => ({ supabase: h.cliente, createClient: () => h.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => h.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: h.nav.push, replace: h.nav.replace, back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/alumnos",
  useSearchParams: () => h.nav.params,
}));

import { fireEvent, render, type RenderResult } from "@/test-utils/no-demo-literals";
import { GestionAlumnos } from "@/components/coach/gestion-alumnos";
import { cerrarFichaEnUrl, volverDeFicha } from "@/lib/ficha-en-url";
import { leerFiltroGestion, queryFiltroGestion } from "@/lib/gestion-alumnos";
import { useVistaAlumnos } from "@/store/use-vista-alumnos";

(globalThis as any).React = React;

async function vaciar() {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

let montada: RenderResult | null = null;

/** Simula a Next: `router.replace` cambia la URL y la página se vuelve a renderizar con ella. */
async function montar(query = "") {
  nav.params = new URLSearchParams(query);
  const vista = render(<GestionAlumnos userId={COACH} />);
  montada = vista;
  nav.replace.mockImplementation((url: string) => {
    nav.params = new URLSearchParams(url.split("?")[1] ?? "");
    vista.rerender(<GestionAlumnos userId={COACH} />);
  });
  await vaciar();
  return vista;
}

const filasVisibles = (c: HTMLElement) =>
  h.ALUMNOS.filter((a) => c.querySelector(`[data-testid="gestion-fila-${a.id}"]`)).map((a) => a.nombre_completo);

describe("GOZS-1502 · Gestión de alumnos", () => {
  beforeEach(() => {
    llamadas.length = 0;
    nav.replace.mockReset();
    nav.push.mockReset();
    useVistaAlumnos.setState({ porClave: {}, conteos: {}, version: 0 });
  });
  afterEach(() => {
    montada?.unmount();
    montada = null;
    vi.unstubAllGlobals();
  });

  // GOZS-1768: el alta desde Alumnos ofrece el cobro inicial solo al head coach; el coach con finanzas
  // habilitadas (solo lectura) no lo ve, porque asignar_suscripcion_y_cobro se lo rechaza.
  for (const [rol, veFinanzas, conCobro] of [
    ["ENTRENADOR", true, false],
    ["ENTRENADOR", false, false],
    ["ADMIN", true, true],
  ] as const) {
    it(`GOZS-1768: alta de alumno como ${rol}${veFinanzas ? " con finanzas" : " sin finanzas"} ${conCobro ? "ofrece" : "no ofrece"} el cobro inicial`, async () => {
      nav.params = new URLSearchParams("");
      const vista = render(<GestionAlumnos userId={COACH} rol={rol} veFinanzas={veFinanzas} />);
      montada = vista;
      await vaciar();
      fireEvent.click(vista.getByTestId("gestion-alta-alumno"));
      await vaciar();
      const html = vista.container.innerHTML;
      expect(html).toContain('data-testid="alta-alumno-sheet"');
      await vaciar();
      expect(html.includes('data-testid="alta-monto-suscripcion"')).toBe(conCobro);
      if (rol === "ENTRENADOR" && veFinanzas) expect(html).toContain('data-testid="alta-cobro-sin-permiso"');
    });
  }

  it("abre en Activos con cada fila mostrando modalidad, estado de cuota y días sin entrenar", async () => {
    const { container, getByTestId } = await montar();
    expect(filasVisibles(container)).toEqual(["Ana Aldia", "Beto Debe", "Caro Pendiente"]);
    const beto = getByTestId(`gestion-fila-${id(2)}`);
    expect(beto.textContent).toContain("Boxeo");
    expect(beto.querySelector('[data-testid="gestion-cuota"]')?.textContent).toBe("Vencida");
    expect(beto.querySelector('[data-testid="gestion-ultimo-entreno"]')?.textContent).toBe("Hace 12 días");
    expect(getByTestId(`gestion-fila-${id(3)}`).textContent).toContain("Nunca entrenó");
    // Pestañas con sus contadores de la base.
    expect(getByTestId("gestion-tab-inactivos").textContent).toContain("2");
    expect(getByTestId("gestion-tab-bajas").textContent).toContain("1");
  });

  it("GOZS-1672: cambiar de chip de pago hace 1 pedido, ninguno a contar_alumnos, y los tres números no cambian", async () => {
    const { getByTestId } = await montar();
    const numeros = () => ["activos", "inactivos", "bajas"].map((t) => getByTestId(`gestion-tab-${t}`).textContent);
    const antes = numeros();
    for (const chip of ["debe", "al_dia", "pendiente"]) {
      llamadas.length = 0;
      fireEvent.click(getByTestId(`gestion-pago-${chip}`));
      expect(numeros()).toEqual(antes); // sin parpadeo mientras llega la lista
      await vaciar();
      expect(llamadas.map((l) => l.nombre)).toEqual(["vista_alumnos"]);
      expect(numeros()).toEqual(antes);
    }
    llamadas.length = 0;
    fireEvent.click(getByTestId("gestion-modalidad-BOXEO"));
    await vaciar();
    expect(llamadas.filter((l) => l.nombre === "contar_alumnos")).toHaveLength(1);
  });

  it("GIVEN abro Alumnos WHEN filtro «Debe» THEN veo solo alumnos con cuota vencida (pedido a la base, no filtrado local)", async () => {
    const { container, getByTestId } = await montar();
    fireEvent.click(getByTestId("gestion-pago-debe"));
    await vaciar();
    expect(nav.replace).toHaveBeenCalledWith("/studio/alumnos?pago=debe", { scroll: false });
    expect(filasVisibles(container)).toEqual(["Beto Debe"]);
    expect(llamadas.some((l) => l.nombre === "vista_alumnos" && l.args.p_filtro.cuota === "debe")).toBe(true);
    // Tocar el chip activo lo quita.
    fireEvent.click(getByTestId("gestion-pago-debe"));
    await vaciar();
    expect(filasVisibles(container)).toEqual(["Ana Aldia", "Beto Debe", "Caro Pendiente"]);
  });

  it("«Por vencer» muestra solo las cuotas por vencer: la base manda también las vencidas y acá se separan", async () => {
    const { container, getByTestId } = await montar();
    expect(getByTestId("gestion-pago-pendiente").textContent).toBe("Por vencer 1");
    expect(getByTestId("gestion-pago-debe").textContent).toBe("Vencida 1");
    fireEvent.click(getByTestId("gestion-pago-pendiente"));
    await vaciar();
    expect(llamadas.at(-1)!.args.p_filtro.cuota).toBe("pendiente");
    expect(filasVisibles(container)).toEqual(["Caro Pendiente"]);
    expect(getByTestId("directorio-mostrando").textContent).toBe("Mostrando 1 de 1");
  });

  it("el encabezado lleva las cuentas de la base y el alta", async () => {
    const { getByTestId } = await montar();
    expect(getByTestId("gestion-cuentas").textContent).toBe("3 activos · 2 inactivos · 1 baja");
    expect(getByTestId("gestion-alta-alumno").textContent).toContain("Alta de alumno");
  });

  it("GIVEN un alumno dado de baja THEN aparece en Bajas y no en Activos", async () => {
    const { container, getByTestId } = await montar();
    expect(filasVisibles(container)).not.toContain("Dani Baja");
    fireEvent.click(getByTestId("gestion-tab-bajas"));
    await vaciar();
    expect(nav.replace).toHaveBeenLastCalledWith("/studio/alumnos?estado=bajas", { scroll: false });
    expect(filasVisibles(container)).toEqual(["Dani Baja"]);
  });

  it("pestaña Inactivos y filtro de modalidad se combinan en el pedido", async () => {
    const { container, getByTestId } = await montar("estado=inactivos");
    expect(filasVisibles(container)).toEqual(["Beto Debe", "Caro Pendiente"]);
    fireEvent.click(getByTestId("gestion-modalidad-RUTINAS"));
    await vaciar();
    expect(nav.replace).toHaveBeenLastCalledWith("/studio/alumnos?estado=inactivos&modalidad=RUTINAS", { scroll: false });
    expect(filasVisibles(container)).toEqual(["Caro Pendiente"]);
  });

  it("GIVEN toco un alumno THEN abro su ficha y «Volver» me trae al listado con los filtros intactos", async () => {
    const ventana = { location: new URL("http://localhost/studio/alumnos?estado=bajas&pago=debe"), scrollY: 0, history: { pushState() {} } };
    vi.stubGlobal("window", Object.assign(Object.create(globalThis.window ?? {}), ventana));
    const { getByTestId } = await montar("estado=bajas&pago=debe");
    fireEvent.click(getByTestId(`gestion-fila-${id(4)}`));
    expect(nav.push).toHaveBeenCalledWith(`/studio?alumno=${id(4)}`, expect.anything());

    // En la ficha: «Volver» vuelve a la ruta anotada, con su query.
    ventana.location = new URL(`http://localhost/studio?alumno=${id(4)}`);
    const push = vi.fn();
    volverDeFicha(push);
    expect(push).toHaveBeenCalledWith("/studio/alumnos?estado=bajas&pago=debe", { scroll: false });
    expect(leerFiltroGestion(new URLSearchParams("estado=bajas&pago=debe"))).toEqual({ estado: "bajas", pago: "debe", modalidad: null, q: "" });
    cerrarFichaEnUrl();
  });

  it("la URL es la fuente del filtro: ida y vuelta sin pérdidas y valores desconocidos descartados", () => {
    const f = { estado: "inactivos", pago: "debe", modalidad: "BOXEO", q: "ana" } as const;
    expect(leerFiltroGestion(new URLSearchParams(queryFiltroGestion(f).slice(1)))).toEqual(f);
    expect(queryFiltroGestion({ estado: "activos", pago: null, modalidad: null, q: "  " })).toBe("");
    expect(leerFiltroGestion(new URLSearchParams("estado=todos&pago=morosos&modalidad=YOGA"))).toEqual({
      estado: "activos",
      pago: null,
      modalidad: null,
      q: "",
    });
  });
});
