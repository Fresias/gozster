import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from "vitest";

// GOZS-1445 (T-21a): el directorio de Alumnos de Inicio muestra páginas de `vista_alumnos`. Con 200
// alumnos llegan 50; el resto llega al acercarse al final de la lista. GOZS-1571: de lo cargado se montan
// tramos de 10 filas (la vuelta Cobros → Inicio rehace el layout de todo lo montado). Chips, actividad, pestaña y
// búsqueda piden a la base (no filtran lo cargado) y los contadores salen de `contar_alumnos`.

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
      filas: pagina.map((a) => ({ ...a, plan_activo: null })),
      siguiente: filas.length > limite && ultima ? { orden: "nombre", nombre: ultima.nombre_completo, id: ultima.id } : null,
    };
  }

  const cliente = {
    from: () => _red.builder(),
    rpc: (nombre: string, args?: any) => {
      _red.estado.llamadas.push({ nombre, args });
      if (nombre === "vista_alumnos") return Promise.resolve({ data: vistaAlumnos(args), error: null });
      if (nombre === "contar_alumnos") {
        return Promise.resolve({ data: { todos: 200, al_dia: 199, pendiente: 1, nuevos: 0, activos: 200, baja: 0 }, error: null });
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

import { fireEvent, render, within } from "@/test-utils/no-demo-literals";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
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
    conteo: { todos: 200, al_dia: 199, pendiente: 1, nuevos: 0, activos: 200, baja: 0 },
  };
}

async function vaciar() {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

const visibles = (c: HTMLElement) =>
  TODOS.filter((a) => c.querySelector(`[data-testid="btn-acciones-alumno-${a.id}"]`)).map((a) => a.nombre_completo);
const vistas = () => red.estado.llamadas.filter((l) => l.nombre === "vista_alumnos");

// ADR-007 T07 (GOZS-1545): el cliente de Supabase llega por `import()` diferido; se carga una vez
// antes de los relojes falsos para que cada pedido salga en el mismo tick que antes.
beforeAll(async () => {
  await precargarSupabaseDiferido();
});

describe("GOZS-1445 · directorio de Alumnos por páginas", () => {
  let observadores: Array<{ cb: IntersectionObserverCallback; el: Element | null }>;

  beforeEach(() => {
    red.estado.llamadas = [];
    invalidarVistaAlumnos();
    // Carga nueva del documento: sin entradas ni invalidaciones previas.
    useVistaAlumnos.setState({ porClave: {}, version: 0 });
    observadores = [];
    (globalThis as any).IntersectionObserver = class {
      private registro: { cb: IntersectionObserverCallback; el: Element | null };
      constructor(cb: IntersectionObserverCallback) {
        this.registro = { cb, el: null };
        observadores.push(this.registro);
      }
      observe(el: Element) {
        this.registro.el = el;
      }
      disconnect() {
        this.registro.el = null;
      }
    };
  });
  afterEach(() => {
    delete (globalThis as any).IntersectionObserver;
  });

  it("GIVEN 200 alumnos WHEN abre Inicio THEN llegan 50 de la semilla, se montan de a 10 y el scroll trae los siguientes en el mismo orden", async () => {
    const vista = render(
      <CoachStudioView initialDataset={dataset} userId={COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    );
    const c = vista.container;
    // GOZS-1571: de los 50 cargados, en el DOM solo el primer tramo (10 filas).
    expect(visibles(c)).toEqual(TODOS.slice(0, 10).map((a) => a.nombre_completo));
    // Los contadores vienen de la base: «Todos» dice 200 aunque haya 50 cargados.
    expect(vista.getByTestId("chip-filtro-todos").textContent).toContain("200");
    // La semilla está fresca: el navegador no repite la primera página.
    await vaciar();
    expect(vistas()).toHaveLength(0);

    // El final de la lista entra en pantalla: se suma un tramo de lo ya cargado, sin pedir nada.
    const sentinela = vista.getByTestId("directorio-mas-alumnos");
    // El renderer de prueba crea elementos nuevos en cada render: vale el observador vigente.
    const obs = observadores.filter((o) => o.el).at(-1)!;
    expect(obs.el?.getAttribute("data-testid")).toBe("directorio-mas-alumnos");
    obs.cb([{ isIntersecting: true, target: sentinela } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
    await vi.waitFor(() => expect(visibles(c)).toHaveLength(20));
    await vaciar();
    expect(vistas()).toHaveLength(0);

    // También con el botón (teclado o sin IntersectionObserver), hasta el final. La página siguiente se pide
    // recién al agotar lo cargado (50, 100, 150), con el cursor de la última fila cargada.
    for (let esperado = 30; esperado <= 200; esperado += 10) {
      fireEvent.click(vista.getByTestId("btn-cargar-mas-alumnos"));
      await vi.waitFor(() => expect(visibles(c)).toHaveLength(esperado));
      expect(vistas(), `pedidos con ${esperado} filas en pantalla`).toHaveLength(Math.floor((esperado - 1) / 50));
    }
    expect(vistas()[0]!.args.p_cursor).toEqual({ orden: "nombre", nombre: "Alumno 050", id: id(50) });
    // Los mismos alumnos y en el mismo orden que devuelve la base.
    expect(visibles(c)).toEqual(TODOS.map((a) => a.nombre_completo));
    expect(vista.queryByTestId("directorio-mas-alumnos")).toBeNull();
    vista.unmount();
  });

  it("TRAMPA orden (GOZS-1571): ordenar por Alumno ordena todo lo cargado, no solo el tramo montado", async () => {
    const vista = render(
      <CoachStudioView initialDataset={dataset} userId={COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    );
    const c = vista.container;
    const orden = () => within(c.querySelector("thead")!).getByRole("button", { name: /Alumno/ });
    // La única columna ordenable del directorio es «Alumno».
    const sentido = () => c.querySelector("thead [aria-sort]")?.getAttribute("aria-sort");
    fireEvent.click(orden());
    await vi.waitFor(() => expect(sentido()).toBe("ascending"));
    fireEvent.click(orden());
    await vi.waitFor(() => expect(sentido()).toBe("descending"));
    // De los 50 cargados, los 10 primeros en orden descendente: 050…041 (no 010…001, que es lo montado).
    await vi.waitFor(() =>
      expect(visibles(c).sort().reverse()).toEqual(TODOS.slice(40, 50).map((a) => a.nombre_completo).reverse()),
    );
    const filas = Array.from(c.querySelectorAll("tbody tr")).map((tr) => tr.querySelector(".s-persona__nombre")?.textContent);
    expect(filas).toEqual(TODOS.slice(40, 50).map((a) => a.nombre_completo).reverse());
    vista.unmount();
  });

  it("TRAMPA chips: con «Pago pendiente» aparece el alumno que no estaba cargado y el contador sale de la base", async () => {
    const vista = render(
      <CoachStudioView initialDataset={dataset} userId={COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    );
    const c = vista.container;
    expect(visibles(c)).not.toContain(nombre(PENDIENTE));
    expect(vista.getByTestId("chip-filtro-pago-pendiente").textContent).toContain("1");

    fireEvent.click(vista.getByTestId("chip-filtro-pago-pendiente"));
    await vi.waitFor(() => expect(visibles(c)).toEqual([nombre(PENDIENTE)]));
    expect(vistas().at(-1)!.args.p_filtro).toEqual({ pestana: "activos", cuota: "pendiente" });
    // GOZS-1672: los contadores ya están (semilla) y no dependen del chip.
    expect(red.estado.llamadas.filter((l) => l.nombre === "contar_alumnos")).toEqual([]);
    expect(vista.getByTestId("tab-activos").textContent).toContain("200");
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

    // 1) Primera visita: semilla fresca, scroll hasta traer la segunda página (60 filas a la vista).
    let vista = montar();
    for (let esperado = 20; esperado <= 60; esperado += 10) {
      fireEvent.click(vista.getByTestId("btn-cargar-mas-alumnos"));
      await vi.waitFor(() => expect(visibles(vista.container)).toHaveLength(esperado));
    }
    expect(vistas()).toHaveLength(1);
    vista.unmount();

    // 2) Vuelve dentro de la frescura, sin cambios: conserva lo traído (100) y no pide nada. Remontado, el
    // directorio vuelve al primer tramo (GOZS-1571) y los siguientes salen de lo ya cargado.
    red.estado.llamadas = [];
    vista = montar();
    await vaciar();
    expect(visibles(vista.container)).toHaveLength(10);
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
    await vi.waitFor(() => expect(visibles(vista.container)).toHaveLength(10));
    vista.unmount();
  });
});
