import { beforeEach, describe, expect, it, vi } from "vitest";
import { crearPostgrestFalso } from "./helpers/postgrest-falso";

// OPT-12 (GOZS-1657) · Escenario trampa: un gimnasio con más de 1.000 cuotas visibles donde corre el camino
// de respaldo `cargarCobros`. PostgREST corta en 1.000 filas con código 200 (`max_rows`), así que una
// lectura `select("*")` sin tope perdía en silencio las cuotas más viejas. Ahora cada lectura va con
// columnas explícitas y con tope, cursor o filtro por ids, y las impagas llegan completas.

const red = vi.hoisted(() => ({
  falso: null as null | ReturnType<typeof import("./helpers/postgrest-falso").crearPostgrestFalso>,
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase/perezoso", () => {
  const client = {
    from: (t: string) => red.falso!.from(t),
    rpc: (...a: unknown[]) => red.rpc(...a),
    auth: { getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-00000c0a1657" } }, error: null }) },
  };
  return { supabaseSiCargado: () => client, obtenerSupabase: async () => client, obtenerClienteNavegador: async () => client };
});

import {
  CUOTAS_PAGADAS_POR_PAGINA,
  fetchCobrosDatasetFromSupabase,
  fetchPaginaCuotasPagadas,
  type CursorCuotas,
} from "@/services/cobros-lecturas";
import { olvidarLecturaCobros, useCobrosStore } from "@/store/use-cobros-store";

const hex = (n: number, largo = 12) => n.toString(16).padStart(largo, "0");
const uuid = (prefijo: string, n: number) => `${prefijo}-0000-4000-8000-${hex(n)}`;

/** 1.680 cuotas de 560 contrataciones (3 por contrato): 700 impagas y 980 pagadas, con vencimientos repetidos. */
function cuotas(total = 1680, impagas = 700) {
  const filas: Record<string, unknown>[] = [];
  for (let i = 0; i < total; i++) {
    const contrato = Math.floor(i / 3);
    const mes = (i % 24) + 1;
    filas.push({
      id: uuid("c0b00000", i),
      contratacion_id: uuid("c0a70000", contrato),
      alumno_id: uuid("a1a00000", contrato % 163),
      periodo: `2025-${String(((mes - 1) % 12) + 1).padStart(2, "0")}-01`,
      monto: 10000,
      // 24 fechas para 1.680 cuotas: muchos empates en el borde de cada página (el cursor lleva `id`).
      fecha_vencimiento: `${2025 + Math.floor((mes - 1) / 12)}-${String(((mes - 1) % 12) + 1).padStart(2, "0")}-10`,
      estado: i < impagas ? (i % 2 ? "VENCIDO" : "PENDIENTE") : "PAGADO",
      concepto: "Funcional",
      notas: null,
    });
  }
  return filas;
}

function tablas(cobros: Record<string, unknown>[]) {
  const contratos = [...new Set(cobros.map((c) => c.contratacion_id as string))];
  const alumnos = [...new Set(cobros.map((c) => c.alumno_id as string))];
  return {
    cobros,
    contrataciones: contratos.map((id, i) => ({
      id,
      alumno_id: alumnos[i % alumnos.length],
      tipo_servicio: "PRESENCIAL",
      estado: "VIGENTE",
      dia_vencimiento: 10,
      fecha_inicio: "2025-01-01",
      fecha_fin: "2026-12-31",
      actividad: "FUNCIONAL",
      created_at: "2025-01-01T00:00:00Z",
    })),
    planes_membresia: [{ id: "p-1", nombre: "Funcional 2x", precio: 10000, cantidad_actividades: 1 }],
    alumno_actividades: alumnos.map((alumno_id, i) => ({ id: uuid("ac700000", i), alumno_id, actividad: "FUNCIONAL" })),
    perfiles: alumnos.map((id, i) => ({ id, nombre_completo: `Alumno ${i}`, email: null, telefono: null })),
    pagos: [] as Record<string, unknown>[],
  };
}

function afirmarLecturasAcotadas() {
  for (const p of red.falso!.pedidos) {
    expect(p.select, `${p.tabla} con select("*")`).not.toBe("*");
    expect(p.select.length, `${p.tabla} sin columnas`).toBeGreaterThan(0);
    const porIds = p.filtros.some((f) => f.op === "in");
    expect(porIds || p.limite !== null, `${p.tabla} sin límite ni filtro por ids`).toBe(true);
    // Ninguna respuesta llegó al tope de PostgREST sin que la lectura lo sepa (tope pedido o lote por ids).
    if (p.filasDevueltas >= 1000) expect(p.limite).toBe(1000);
  }
}

describe("OPT-12 · Cobros con más de 1.000 cuotas (lecturas acotadas)", () => {
  beforeEach(() => {
    red.rpc.mockReset();
    olvidarLecturaCobros();
    useCobrosStore.setState(useCobrosStore.getInitialState(), true);
  });

  it("TRAMPA · GIVEN 1.680 cuotas y el tope de 1.000 filas WHEN se lee el dataset THEN llegan todas las impagas, sin select(*) y con cursor en la página llena de pagadas", async () => {
    const base = cuotas();
    red.falso = crearPostgrestFalso(tablas(base));

    const ds = await fetchCobrosDatasetFromSupabase();

    const impagasBase = base.filter((c) => c.estado !== "PAGADO");
    const impagasLeidas = ds.cobros.filter((c) => c.estado !== "PAGADO");
    expect(impagasLeidas).toHaveLength(impagasBase.length);
    expect(new Set(impagasLeidas.map((c) => c.id))).toEqual(new Set(impagasBase.map((c) => c.id)));
    expect(ds.cuotasImpagasAlTope).toBe(false);

    const pagadas = ds.cobros.filter((c) => c.estado === "PAGADO");
    expect(pagadas).toHaveLength(CUOTAS_PAGADAS_POR_PAGINA);
    expect(ds.cursorCuotasPagadas).not.toBeNull();

    // Contrataciones y actividades: solo las de las cuotas cargadas, por ids.
    const contratosCargados = new Set(ds.cobros.map((c) => c.contratacion_id));
    expect(ds.contrataciones.every((c) => contratosCargados.has(c.id))).toBe(true);
    expect(new Set(ds.contrataciones.map((c) => c.id))).toEqual(contratosCargados);
    expect(ds.pagos).toEqual([]);
    afirmarLecturasAcotadas();
    expect(red.falso.pedidos.some((p) => p.tabla === "pagos")).toBe(false);
  });

  it("GIVEN las páginas de cuotas pagadas WHEN se piden con el cursor THEN recorren todas sin repetir ni perder ninguna (vencimientos empatados en el borde)", async () => {
    const base = cuotas();
    red.falso = crearPostgrestFalso(tablas(base));
    const vistas: string[] = [];
    let cursor: CursorCuotas | null = null;
    let paginas = 0;
    do {
      const pagina = await fetchPaginaCuotasPagadas(undefined, cursor);
      vistas.push(...pagina.filas.map((c) => c.id));
      cursor = pagina.cursor;
      paginas++;
    } while (cursor && paginas < 50);
    const pagadasBase = base.filter((c) => c.estado === "PAGADO").map((c) => c.id as string);
    expect(vistas).toHaveLength(pagadasBase.length);
    expect(new Set(vistas)).toEqual(new Set(pagadasBase));
    afirmarLecturasAcotadas();
  });

  it("GIVEN más de 1.000 cuotas impagas THEN se marca el tope para avisar en pantalla", async () => {
    red.falso = crearPostgrestFalso(tablas(cuotas(1300, 1200)));
    const ds = await fetchCobrosDatasetFromSupabase();
    expect(ds.cobros.filter((c) => c.estado !== "PAGADO")).toHaveLength(1000);
    expect(ds.cuotasImpagasAlTope).toBe(true);
  });

  it("GIVEN el respaldo cargarCobros WHEN corre THEN ningún pedido va sin tope o ids, carga las impagas completas y pide 1 vista_pagos y 1 agregado", async () => {
    const base = cuotas();
    red.falso = crearPostgrestFalso(tablas(base));
    red.rpc.mockImplementation(async (nombre: string) => {
      if (nombre === "vista_pagos") return { data: { filas: [], cursor: null }, error: null };
      if (nombre === "kpi_ingresos_mensuales") {
        return { data: { desde: "2025-01-01", hasta: "2026-12-31", anio_ultimo_pago: null, meses: [], dias: [] }, error: null };
      }
      throw new Error(`rpc inesperada ${nombre}`);
    });

    await useCobrosStore.getState().cargarCobros();

    const st = useCobrosStore.getState();
    expect(st.error).toBeNull();
    expect(st.cobros.filter((c) => c.estado !== "PAGADO")).toHaveLength(base.filter((c) => c.estado !== "PAGADO").length);
    expect(st.cursorCuotasPagadas).not.toBeNull();
    expect(red.rpc.mock.calls.map(([n]) => n).sort()).toEqual(["kpi_ingresos_mensuales", "vista_pagos"]);
    // Perfiles y pagos (último pago de las cuotas pagadas) por ids de las cuotas cargadas.
    expect(red.falso.pedidos.filter((p) => p.tabla === "perfiles").every((p) => p.filtros.some((f) => f.op === "in"))).toBe(true);
    expect(red.falso.pedidos.filter((p) => p.tabla === "pagos").every((p) => p.filtros.some((f) => f.op === "in"))).toBe(true);
    afirmarLecturasAcotadas();
  });
});
