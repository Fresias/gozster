import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

// GOZS-1665: recorrer el listado de Alumnos pedía contrataciones, cobros, alumno_actividades y
// v_estado_alumno una vez por alumno (y otra vez en cada pasada), y cada lectura invalidaba el
// directorio, que volvía a pedir vista_alumnos y contar_alumnos. Ahora va 1 pedido por tabla y lote.

type Pedido = { tabla: string; filtro: "eq" | "in" | null; ids: string[] };

const h = vi.hoisted(() => ({ cliente: null as unknown }));
vi.mock("@/lib/supabase/perezoso", () => ({
  supabaseSiCargado: () => h.cliente,
  obtenerSupabase: async () => h.cliente,
  clienteNavegadorSiCargado: () => h.cliente,
  obtenerClienteNavegador: async () => h.cliente,
}));

import { DataTable } from "@/components/ui/data-table";
import { adelantarFichaAlumno, olvidarIntencionStudio } from "@/lib/intencion-studio";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import { invalidarVistaAlumnos, useVistaAlumnos, vigilarCambiosDeAlumnos } from "@/store/use-vista-alumnos";

const TABLAS = ["contrataciones", "cobros", "alumno_actividades", "v_estado_alumno"] as const;
const ALUMNOS = [
  { id: "16650000-0000-4000-8000-000000000001", nombre: "Ana" },
  { id: "16650000-0000-4000-8000-000000000002", nombre: "Bruno" },
  { id: "16650000-0000-4000-8000-000000000003", nombre: "Carla" },
  { id: "16650000-0000-4000-8000-000000000004", nombre: "Diego" },
];
const IDS = ALUMNOS.map((a) => a.id);

function filasDe(tabla: string, ids: string[]): Record<string, unknown>[] {
  return ids.map((alumnoId, i) => {
    const base = { alumno_id: alumnoId, created_at: "2026-12-01T00:00:00Z" };
    if (tabla === "contrataciones")
      return { ...base, id: `c-${alumnoId}`, tipo_servicio: "PRESENCIAL", estado: "VIGENTE", fecha_inicio: "2026-12-01", fecha_fin: "2027-01-01" };
    if (tabla === "cobros")
      return { ...base, id: `k-${alumnoId}`, contratacion_id: `c-${alumnoId}`, monto: 1000 + i, estado: "PENDIENTE", fecha_vencimiento: "2027-01-01" };
    if (tabla === "alumno_actividades") return { ...base, id: `a-${alumnoId}`, actividad: "FUNCIONAL" };
    return { alumno_id: alumnoId, estado: "AL_DIA", al_dia: true, fecha_vencimiento: "2027-01-01", cobros_vencidos: 0 };
  });
}

function crearCliente() {
  const pedidos: Pedido[] = [];
  const cliente = {
    from(tabla: string) {
      const pedido: Pedido = { tabla, filtro: null, ids: [] };
      pedidos.push(pedido);
      const builder = {
        select: () => builder,
        order: () => builder,
        eq: (_col: string, v: string) => {
          pedido.filtro = "eq";
          pedido.ids = [v];
          return builder;
        },
        in: (_col: string, v: string[]) => {
          pedido.filtro = "in";
          pedido.ids = [...v];
          return builder;
        },
        then: (ok: (r: { data: unknown; error: null }) => unknown, ko?: (e: unknown) => unknown) =>
          Promise.resolve({ data: filasDe(tabla, pedido.ids), error: null }).then(ok, ko),
      };
      return builder;
    },
  };
  return { cliente, pedidos };
}

const contar = (pedidos: Pedido[], tabla: string) => pedidos.filter((p) => p.tabla === tabla).length;

function renderListado() {
  return render(
    <DataTable
      columns={[{ id: "nombre", header: "Alumno", accessorKey: "nombre" }]}
      data={ALUMNOS}
      showPagination={false}
      onRowPointerDown={(row) => adelantarFichaAlumno(row.id, Date.now(), IDS)}
      onRowMouseEnter={(row) => adelantarFichaAlumno(row.id, Date.now(), IDS)}
      rowTestId={(row) => `fila-${row.id}`}
    />,
  );
}

describe("GOZS-1665 · listado de alumnos sin N+1", () => {
  let pedidos: Pedido[];

  beforeEach(() => {
    const creado = crearCliente();
    h.cliente = creado.cliente;
    pedidos = creado.pedidos;
    olvidarIntencionStudio();
    // Lo leído en otra prueba no cuenta como fresco.
    invalidarVistaAlumnos();
    useCoachStudioStore.setState({
      ...useCoachStudioStore.getInitialState(),
      isLiveDatabase: true,
      alumnos: ALUMNOS.map((a) => ({ id: a.id, nombre_completo: a.nombre }) as never),
    });
    useCobrosStore.setState({ cobros: [] });
  });

  it("GIVEN 4 alumnos WHEN se recorren las filas dos veces y se abre una ficha THEN cada tabla se pide 1 vez, por lote", async () => {
    const vista = renderListado();
    for (let pasada = 0; pasada < 2; pasada++) {
      for (const id of IDS) {
        const fila = vista.getByTestId(`fila-${id}`);
        fireEvent.mouseEnter(fila);
        fireEvent.pointerDown(fila);
        // Espera el pedido de esa fila (devuelve el lote en curso; no agrega pedidos).
        await useCoachStudioStore.getState().cargarFichaAlumnoLazy(id);
      }
    }
    // Abrir la ficha (efecto de la vista) también pide la parte comercial del alumno.
    await useCoachStudioStore.getState().cargarFichaAlumnoLazy(IDS[2]!);

    for (const tabla of TABLAS) {
      expect(contar(pedidos, tabla), tabla).toBe(1);
      const pedido = pedidos.find((p) => p.tabla === tabla)!;
      expect(pedido.filtro).toBe("in");
      expect([...pedido.ids].sort()).toEqual([...IDS].sort());
    }
    // Lo que se ve: cada alumno quedó con su cobro y su estado en los stores.
    const cobros = useCobrosStore.getState().cobros;
    expect(IDS.every((id) => cobros.some((c) => c.alumnoId === id))).toBe(true);
    expect(useCoachStudioStore.getState().estadosAlumno?.map((e) => e.alumno_id).sort()).toEqual([...IDS].sort());
    vista.unmount();
  });

  it("GIVEN varios componentes que piden el mismo alumno a la vez WHEN salen en la misma tarea THEN comparten una sola petición por tabla", async () => {
    const store = useCoachStudioStore.getState();
    await Promise.all([
      store.cargarFichaAlumnoLazy(IDS[0]!),
      store.cargarFichaAlumnoLazy(IDS[0]!),
      store.cargarFichasAlumnosLazy([IDS[0]!, IDS[1]!]),
      store.cargarFichaAlumnoLazy(IDS[1]!),
    ]);
    for (const tabla of TABLAS) expect(contar(pedidos, tabla), tabla).toBe(1);
  });

  it("GIVEN el directorio vigilando cambios WHEN llegan las fichas en lote THEN no se invalida (vista_alumnos/contar_alumnos no se repiten)", async () => {
    vigilarCambiosDeAlumnos();
    const version = useVistaAlumnos.getState().version;
    await useCoachStudioStore.getState().cargarFichaAlumnoLazy(IDS[0]!);
    expect(contar(pedidos, "cobros")).toBe(1);
    expect(useVistaAlumnos.getState().version).toBe(version);
  });

  it("GIVEN fichas ya leídas WHEN el entrenador cambia algo THEN se olvidan y la próxima apertura vuelve a pedir", async () => {
    vigilarCambiosDeAlumnos();
    await useCoachStudioStore.getState().cargarFichasAlumnosLazy(IDS);
    expect(contar(pedidos, "cobros")).toBe(1);
    // Un cambio real (no un volcado) invalida el directorio y lo leído de las fichas.
    useCoachStudioStore.setState((s) => ({ contrataciones: [...s.contrataciones] }));
    await useCoachStudioStore.getState().cargarFichaAlumnoLazy(IDS[0]!);
    expect(contar(pedidos, "cobros")).toBe(2);
    expect(pedidos.at(-1)).toMatchObject({ filtro: "eq", ids: [IDS[0]] });
  });

  it("GIVEN más alumnos que el tope del lote WHEN se piden juntos THEN sale un segundo lote y el último alumno también carga", async () => {
    const muchos = Array.from({ length: 51 }, (_, i) => `16650000-0000-4000-8000-${String(100 + i).padStart(12, "0")}`);
    await useCoachStudioStore.getState().cargarFichasAlumnosLazy(muchos);
    for (const tabla of TABLAS) expect(contar(pedidos, tabla), tabla).toBe(2);
    const ultimo = muchos.at(-1)!;
    expect(pedidos.filter((p) => p.tabla === "cobros").map((p) => p.ids.length).sort((a, b) => a - b)).toEqual([1, 50]);
    expect(useCoachStudioStore.getState().estadosAlumno?.some((e) => e.alumno_id === ultimo)).toBe(true);
  });

  it("GIVEN una lectura que falla WHEN se reintenta THEN vuelve a pedir (no queda marcada como fresca)", async () => {
    h.cliente = {
      from: () => {
        throw new Error("sin red");
      },
    };
    await useCoachStudioStore.getState().cargarFichasAlumnosLazy(IDS);
    const segundo = crearCliente();
    h.cliente = segundo.cliente;
    await useCoachStudioStore.getState().cargarFichasAlumnosLazy(IDS);
    expect(contar(segundo.pedidos, "cobros")).toBe(1);
  });
});
