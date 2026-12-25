import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from "vitest";

// GOZS-1445 (T-21a): el directorio de Alumnos de Inicio muestra páginas de `vista_alumnos`. Con 200
// alumnos llegan 50 y se montan 8 filas (GOZS-1571: la vuelta Cobros → Inicio rehace el layout de todo lo
// montado); el resto se recorre en Alumnos (`GestionAlumnos`), de a 10 filas y con la misma caché. Chips y búsqueda
// piden a la base (no filtran lo cargado) y los contadores salen de `contar_alumnos`.

const h = vi.hoisted(() => {
  const COACH = "00000000-0000-4000-8000-0000000c1445";
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const nombre = (n: number) => `Alumno ${String(n).padStart(3, "0")}`;
  // El alumno 180 debe la cuota: está fuera de la primera página por orden de nombre.
  const PENDIENTE = 180;

  const _red = (() => {
    const estado = { llamadas: [] as Array<{ nombre: string; args: any }> };
    const vacia = { data: [], error: null };
    const builder = (): any =>
      new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") return (ok: (v: unknown) => unknown) => Promise.resolve(vacia).then(ok);
            if (prop === "maybeSingle" || prop === "single") return () => Promise.resolve({ data: null, error: null });
            return () => builder();
          },
        },
      );
    return { estado, builder };
  })();

  function alumno(n: number) {
    return {
      id: id(n),
      nombre_completo: nombre(n),
      email: `a${n}@correo.test`,
      rol: "ALUMNO",
      estado_membresia: "ACTIVA",
      estado_cuenta: "ACTIVO",
      profesor_asignado_id: COACH,
      profesor_apoyo_id: null,
      fecha_baja: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
  }
  const TODOS = Array.from({ length: 200 }, (_, i) => alumno(i + 1));

  /** `vista_alumnos` falsa: keyset por nombre sobre los 200, con el chip de cuota resuelto "en la base". */
  function vistaAlumnos(args: any) {
    const filtro = args.p_filtro ?? {};
    const limite = args.p_limite ?? 50;
    let filas = TODOS.filter((a) => (filtro.cuota === "pendiente" ? a.id === id(PENDIENTE) : true));
    if (filtro.q) filas = filas.filter((a) => a.nombre_completo.toLowerCase().includes(String(filtro.q).toLowerCase()));
    if (args.p_cursor) filas = filas.filter((a) => a.nombre_completo > args.p_cursor.nombre);
    const pagina = filas.slice(0, limite);
    const ultima = pagina[pagina.length - 1];
    return {
      filas: pagina.map((a) => ({ ...a, plan_activo: null, cuota: a.id === id(PENDIENTE) ? "PENDIENTE" : "AL_DIA" })),
      siguiente: filas.length > limite && ultima ? { orden: "nombre", nombre: ultima.nombre_completo, id: ultima.id } : null,
    };
  }

  const cliente = {
    from: () => _red.builder(),
    rpc: (nombre: string, args?: any) => {
      _red.estado.llamadas.push({ nombre, args });
      if (nombre === "vista_alumnos") return Promise.resolve({ data: vistaAlumnos(args), error: null });
      if (nombre === "contar_alumnos") {
        return Promise.resolve({ data: { todos: 200, al_dia: 199, pendiente: 1, debe: 0, nuevos: 0, activos: 200, baja: 0 }, error: null });
      }
      return Promise.resolve({ data: [], error: null });
    },
    auth: {
      getUser: async () => ({ data: { user: { id: COACH } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { COACH, id, nombre, PENDIENTE, TODOS, vistaAlumnos, cliente, red: _red };
});
const { COACH, id, nombre, PENDIENTE, TODOS, vistaAlumnos, cliente, red } = h;

vi.mock("@/lib/supabase/client", () => ({ supabase: h.cliente, createClient: () => h.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => h.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { GestionAlumnos } from "@/components/coach/gestion-alumnos";
import { invalidarVistaAlumnos, useVistaAlumnos } from "@/store/use-vista-alumnos";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { SemillaDirectorio } from "@/services/vista-alumnos-service";
import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";

(globalThis as any).React = React;

const dataset = {
  alumnos: TODOS,
  planes: [],
  dias: [],
  ejerciciosEnRutina: [],
  ejercicios: [],
  accesoFinanciero: true,
} as unknown as LiveSupabaseDataset;

function semilla(): SemillaDirectorio {
  const pagina = vistaAlumnos({ p_filtro: { pestana: "activos" }, p_limite: 50 });
  return {
    userId: COACH,
    filtro: { pestana: "activos" },
    pagina: pagina as SemillaDirectorio["pagina"],
    conteo: { todos: 200, al_dia: 199, pendiente: 1, debe: 0, nuevos: 0, activos: 200, baja: 0 },
  };
}

async function vaciar() {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

const visibles = (c: HTMLElement) =>
  TODOS.filter((a) => c.querySelector(`[data-testid="btn-acciones-alumno-${a.id}"]`)).map((a) => a.nombre_completo);
/** Nombres en el orden del DOM. */
const enPantalla = (c: HTMLElement) =>
  Array.from(c.querySelectorAll("tbody tr")).map((tr) => tr.querySelector(".s-persona__nombre")?.textContent);
const vistas = () => red.estado.llamadas.filter((l) => l.nombre === "vista_alumnos");

// ADR-007 T07 (GOZS-1545): el cliente de Supabase llega por `import()` diferido; se carga una vez
// antes de los relojes falsos para que cada pedido salga en el mismo tick que antes.
beforeAll(async () => {
  await precargarSupabaseDiferido();
});

describe("GOZS-1445 · directorio de Alumnos por páginas", () => {
  beforeEach(() => {
    red.estado.llamadas = [];
    invalidarVistaAlumnos();
    // Carga nueva del documento: sin entradas ni invalidaciones previas.
    useVistaAlumnos.setState({ porClave: {}, version: 0 });
  });

  it("GIVEN 200 alumnos WHEN abre Inicio THEN llegan 50 de la semilla y se montan 8; en Alumnos se recorren de a 10, en el mismo orden", async () => {
    const inicio = render(
      <CoachStudioView initialDataset={dataset} userId={COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    );
    // GOZS-1571: de los 50 cargados, en el DOM solo las 8 filas de Inicio.
    expect(visibles(inicio.container)).toEqual(TODOS.slice(0, 8).map((a) => a.nombre_completo));
    // Los contadores vienen de la base: «Todos» y el pie dicen 200 aunque haya 50 cargados.
    expect(inicio.getByTestId("chip-filtro-todos").textContent).toContain("200");
    expect(inicio.getByTestId("directorio-mostrando").textContent).toBe("Mostrando 8 de 200");
    // La semilla está fresca: el navegador no repite la primera página.
    await vaciar();
    expect(vistas()).toHaveLength(0);
    // Inicio no suma filas: la salida es «Ver todos los alumnos».
    expect(inicio.queryByTestId("gestion-cargar-mas")).toBeNull();
    expect(inicio.getByTestId("directorio-ver-todos").textContent).toBe("Ver todos los alumnos");
    inicio.unmount();

    // Alumnos arranca de lo que ya cargó Inicio, sin pedir nada.
    const vista = render(<GestionAlumnos userId={COACH} />);
    const c = vista.container;
    await vaciar();
    expect(visibles(c)).toHaveLength(10);
    expect(vista.getByTestId("directorio-mostrando").textContent).toBe("Mostrando 10 de 200");
    expect(vistas()).toHaveLength(0);

    // La página siguiente se pide recién al agotar lo cargado (50, 100, 150), con el cursor de la última fila cargada.
    for (let esperado = 20; esperado <= 200; esperado += 10) {
      fireEvent.click(vista.getByTestId("gestion-cargar-mas"));
      await vi.waitFor(() => expect(visibles(c)).toHaveLength(esperado));
      expect(vistas(), `pedidos con ${esperado} filas en pantalla`).toHaveLength(Math.floor((esperado - 1) / 50));
    }
    expect(vistas()[0]!.args.p_cursor).toEqual({ orden: "nombre", nombre: "Alumno 050", id: id(50) });
    // Los mismos alumnos y en el mismo orden que devuelve la base.
    expect(enPantalla(c)).toEqual(TODOS.map((a) => a.nombre_completo));
    expect(vista.queryByTestId("gestion-cargar-mas")).toBeNull();
    vista.unmount();
  });

  it("TRAMPA orden (GOZS-1571): sin orden por columna, que con 8 filas a la vista solo ordenaría un tramo; manda el de la base", () => {
    const vista = render(
      <CoachStudioView initialDataset={dataset} userId={COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    );
    const cabecera = vista.container.querySelector("thead")!;
    expect(cabecera.textContent).toContain("Alumno");
    expect(cabecera.querySelectorAll("button, [aria-sort]")).toHaveLength(0);
    expect(enPantalla(vista.container)).toEqual(TODOS.slice(0, 8).map((a) => a.nombre_completo));
    vista.unmount();
  });

  it("TRAMPA chips: con «Por vencer» aparece el alumno que no estaba cargado y el contador sale de la base", async () => {
    const vista = render(
      <CoachStudioView initialDataset={dataset} userId={COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    );
    const c = vista.container;
    expect(visibles(c)).not.toContain(nombre(PENDIENTE));
    expect(vista.getByTestId("chip-filtro-pago-pendiente").textContent).toBe("Por vencer 1");
    expect(vista.getByTestId("chip-filtro-vencida").textContent).toBe("Vencida 0");

    fireEvent.click(vista.getByTestId("chip-filtro-pago-pendiente"));
    await vi.waitFor(() => expect(visibles(c)).toEqual([nombre(PENDIENTE)]));
    expect(vistas().at(-1)!.args.p_filtro).toEqual({ pestana: "activos", cuota: "pendiente" });
    // GOZS-1672: los contadores ya están (semilla) y no dependen del chip.
    expect(red.estado.llamadas.filter((l) => l.nombre === "contar_alumnos")).toEqual([]);
    expect(vista.getByTestId("chip-filtro-todos").textContent).toContain("200");
    expect(vista.getByTestId("directorio-mostrando").textContent).toBe("Mostrando 1 de 1");
    vista.unmount();
  });

  it("sin permiso de montos no hay filtros de cuota (la base no la informa): quedan «Todos» y «Nuevos»", () => {
    const vista = render(
      <CoachStudioView
        initialDataset={{ ...dataset, accesoFinanciero: false }}
        userId={COACH}
        userRole="ENTRENADOR"
        semillaDirectorio={semilla()}
      />,
    );
    expect(vista.getByTestId("chip-filtro-todos").textContent).toContain("200");
    expect(vista.getByTestId("chip-filtro-nuevos")).toBeTruthy();
    for (const chip of ["al-dia", "pago-pendiente", "vencida"]) expect(vista.queryByTestId(`chip-filtro-${chip}`)).toBeNull();
    expect(vista.queryByTestId("revisar-filtro-cuota")).toBeNull();
    vista.unmount();
  });

  it("TRAMPA búsqueda: el buscador consulta la base y encuentra a quien no estaba en la primera página", async () => {
    const vista = render(
      <CoachStudioView initialDataset={dataset} userId={COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    );
    const c = vista.container;
    const buscador = vista.getByPlaceholderText("Buscar alumno");
    fireEvent.change(buscador, { target: { value: "Alumno 199" } });
    await vi.waitFor(() => expect(visibles(c)).toEqual(["Alumno 199"]), { timeout: 2000 });
    expect(vistas().at(-1)!.args.p_filtro).toEqual({ pestana: "activos", q: "Alumno 199" });
    vista.unmount();
  });

  it("R-06: al volver a Inicio la semilla del layout no se resiembra; tras un cobro se piden lista y contadores", async () => {
    // El layout no se vuelve a ejecutar al navegar: Inicio se monta de nuevo con el mismo objeto.
    const semillaLayout = semilla();
    const montar = () =>
      render(<CoachStudioView initialDataset={dataset} userId={COACH} userRole="ENTRENADOR" semillaDirectorio={semillaLayout} />);

    // 1) Primera visita: semilla fresca. En Alumnos se trae la segunda página (la caché es la misma).
    let vista = montar();
    vista.unmount();
    await useVistaAlumnos.getState().cargarMas(cliente as never, COACH, { pestana: "activos" });
    expect(vistas()).toHaveLength(1);

    // 2) Vuelve dentro de la frescura, sin cambios: conserva lo traído (100), monta las
    // mismas 8 filas (GOZS-1571) y no pide nada.
    red.estado.llamadas = [];
    vista = montar();
    await vaciar();
    expect(visibles(vista.container)).toHaveLength(8);
    expect(useVistaAlumnos.getState().porClave[Object.keys(useVistaAlumnos.getState().porClave)[0]!]!.filas).toHaveLength(100);
    expect(red.estado.llamadas.filter((l) => l.nombre === "vista_alumnos" || l.nombre === "contar_alumnos")).toEqual([]);
    vista.unmount();

    // 3) Se registra un cobro (invalida) y vuelve: la semilla vieja no pisa la invalidación.
    invalidarVistaAlumnos();
    red.estado.llamadas = [];
    vista = montar();
    await vi.waitFor(() => expect(vistas().length).toBeGreaterThan(0));
    expect(red.estado.llamadas.some((l) => l.nombre === "contar_alumnos")).toBe(true);
    vista.unmount();
  });

  it("R-06: si hubo un cobro antes de entrar a Inicio, la semilla de la carga no se muestra ni cuenta como fresca", async () => {
    invalidarVistaAlumnos(); // p. ej. un pago registrado en Cobros antes de la primera visita a Inicio
    const vista = render(
      <CoachStudioView initialDataset={dataset} userId={COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    );
    // La foto de la carga no se pinta: se espera la lectura nueva de lista y contadores.
    expect(visibles(vista.container)).toEqual([]);
    await vi.waitFor(() => expect(vistas().length).toBeGreaterThan(0));
    expect(red.estado.llamadas.some((l) => l.nombre === "contar_alumnos")).toBe(true);
    await vi.waitFor(() => expect(visibles(vista.container)).toHaveLength(8));
    vista.unmount();
  });
});
