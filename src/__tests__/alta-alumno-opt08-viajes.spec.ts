import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1656 (OPT-08): el alta persiste perfil+actividades, suscripción y clases fijas en 3 viajes
// (en ese orden) y refresca Cobros con las filas del alumno nuevo, sin releer todo el dataset.

type Llamada = { tipo: "rpc"; nombre: string; args: Record<string, unknown> } | { tipo: "select"; tabla: string; columnas: string };

const h = vi.hoisted(() => ({ cliente: null as unknown }));
vi.mock("@/lib/supabase/perezoso", () => ({
  supabaseSiCargado: () => h.cliente,
  obtenerSupabase: async () => h.cliente,
  clienteNavegadorSiCargado: () => h.cliente,
  obtenerClienteNavegador: async () => h.cliente,
}));
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn(async () => {}) }));

import { persistirDatosPostAlta, type DatosPostAlta } from "@/components/coach/invite-student-modal";
import { useClasesStore } from "@/store/use-clases-store";
import { useCobrosStore } from "@/store/use-cobros-store";

const ALUMNO = "16560000-0000-4000-8000-0000000000a1";
const CONTRATO = "16560000-0000-4000-8000-0000000000c1";
const COBRO = "16560000-0000-4000-8000-0000000000c2";
const PAGO = "16560000-0000-4000-8000-0000000000c3";
const H1 = "16560000-0000-4000-8000-0000000000b1";
const H2 = "16560000-0000-4000-8000-0000000000b2";
const H3 = "16560000-0000-4000-8000-0000000000b3";

function crearCliente(opciones: { fallidas?: string[] } = {}) {
  const llamadas: Llamada[] = [];
  const filas: Record<string, unknown[]> = {
    contrataciones: [
      {
        id: CONTRATO,
        alumno_id: ALUMNO,
        tipo_servicio: "PRESENCIAL",
        estado: "VIGENTE",
        fecha_inicio: "2026-12-19",
        fecha_fin: "2027-01-19",
        dia_vencimiento: 19,
        precio_pactado: 30000,
        plan_membresia_id: null,
        actividad: "FUNCIONAL",
        created_at: "2026-12-19T00:00:00Z",
        updated_at: "2026-12-19T00:00:00Z",
      },
    ],
    cobros: [
      {
        id: COBRO,
        alumno_id: ALUMNO,
        contratacion_id: CONTRATO,
        monto: 30000,
        estado: "PAGADO",
        fecha_vencimiento: "2026-12-19",
        concepto: "Funcional",
        created_at: "2026-12-19T00:00:00Z",
        updated_at: "2026-12-19T00:00:00Z",
      },
    ],
  };
  const builder = (tabla: string) => {
    const q: Record<string, unknown> = {};
    const self = () => q;
    q.select = (columnas = "*") => {
      llamadas.push({ tipo: "select", tabla, columnas });
      return q;
    };
    for (const m of ["eq", "order", "in", "limit", "gte", "lte"]) q[m] = self;
    q.maybeSingle = async () => ({ data: (filas[tabla] ?? [])[0] ?? null, error: null });
    q.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve({ data: filas[tabla] ?? [], error: null }).then(res, rej);
    return q;
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: async (nombre: string, args: Record<string, unknown>) => {
      llamadas.push({ tipo: "rpc", nombre, args });
      if (nombre === "asignar_suscripcion_y_cobro") {
        return {
          data: [{ contratacion_id: CONTRATO, cobro_id: COBRO, pago_id: PAGO, estado_cobro: "PAGADO", monto: 30000, concepto: "Funcional" }],
          error: null,
        };
      }
      if (nombre === "asignar_clases_fijas") {
        const ids = args.p_horario_ids as string[];
        const fallan = new Set(opciones.fallidas ?? []);
        return {
          data: {
            asignadas: ids
              .filter((id) => !fallan.has(id))
              .map((id, i) => ({ id: `cf-${i}`, alumno_id: ALUMNO, horario_id: id, created_at: "2026-12-19T00:00:00Z", ya_estaba: false })),
            fallidas: ids
              .filter((id) => fallan.has(id))
              .map((id) => ({ horario_id: id, code: "GZ002", message: "El plan permite como máximo 2 clases fijas" })),
          },
          error: null,
        };
      }
      return { data: {}, error: null };
    },
  };
  h.cliente = cliente;
  return { cliente, llamadas };
}

const horario = (id: string, dia: string) => ({
  id,
  actividad: "FUNCIONAL" as const,
  dia_semana: 1,
  dia_nombre: dia,
  hora_inicio: "18:00",
});

function datos(clases: ReturnType<typeof horario>[]): DatosPostAlta {
  return {
    alumnoId: ALUMNO,
    alumnoNombre: "Alumna Nueva",
    alumnoEmail: "nueva@gozster.test",
    alumnoTelefono: null,
    sexo: "F",
    pesoNum: 62,
    actividades: [{ actividad: "FUNCIONAL", veces_por_semana: 3, pase_libre: false }],
    clasesFijas: clases,
    monto: 30000,
    pagado: true,
    medioPago: "EFECTIVO",
    nota: null,
    planId: null,
    planNombre: "Funcional 3x",
    registrarCobro: true,
  };
}

describe("GOZS-1656 · alta en 3 viajes (persistirDatosPostAlta)", () => {
  beforeEach(() => {
    useClasesStore.setState({ clasesFijas: [], error: null });
    useCobrosStore.setState({ cobros: [] });
  });

  it("GIVEN un alta con 3 clases fijas y cobro inicial WHEN termina THEN 1 pedido a asignar_clases_fijas, 0 a asignar_clase_fija y 0 select=* de cobros, pagos o contrataciones", async () => {
    const { cliente, llamadas } = crearCliente();
    const r = await persistirDatosPostAlta(
      cliente as never,
      datos([horario(H1, "Lunes"), horario(H2, "Miércoles"), horario(H3, "Viernes")]),
    );

    const rpcs = llamadas.filter((l) => l.tipo === "rpc").map((l) => (l as { nombre: string }).nombre);
    expect(rpcs.filter((n) => n === "asignar_clases_fijas")).toHaveLength(1);
    expect(rpcs).not.toContain("asignar_clase_fija");
    expect(rpcs).not.toContain("obtener_dataset_studio");
    // Orden: perfil+actividades, suscripción, clases fijas (la clase fija exige la contratación).
    expect(rpcs).toEqual(["actualizar_perfil_alumno", "asignar_suscripcion_y_cobro", "asignar_clases_fijas"]);

    const selects = llamadas.filter((l) => l.tipo === "select") as Array<{ tabla: string; columnas: string }>;
    for (const s of selects.filter((s) => ["cobros", "pagos", "contrataciones"].includes(s.tabla))) {
      expect(s.columnas).not.toBe("*");
    }
    expect(selects.some((s) => s.tabla === "pagos")).toBe(false);

    expect(r.advertencias).toEqual([]);
    expect(r.cobroRegistrado).toBe(true);
    expect(r.clasesFijasGuardadas.map((c) => c.id)).toEqual([H1, H2, H3]);
    // Cobros muestra la cuota del alumno nuevo sin recargar todo.
    expect(useCobrosStore.getState().cobros.some((c) => c.id === COBRO)).toBe(true);
    expect(useClasesStore.getState().clasesFijas.map((f) => f.horario_id)).toEqual([H1, H2, H3]);
  });

  it("perfil y actividades viajan juntos en actualizar_perfil_alumno", async () => {
    const { cliente, llamadas } = crearCliente();
    await persistirDatosPostAlta(cliente as never, datos([]));
    const perfil = llamadas.find((l) => l.tipo === "rpc" && l.nombre === "actualizar_perfil_alumno") as {
      args: Record<string, unknown>;
    };
    expect(perfil.args).toEqual({
      p_alumno_id: ALUMNO,
      p_cambios: {
        perfil: { sexo: "F", peso_corporal_kg: 62 },
        actividades: [{ actividad: "FUNCIONAL", veces_por_semana: 3, pase_libre: false, sin_dias_fijos: false }],
      },
    });
    expect(llamadas.some((l) => l.tipo === "rpc" && l.nombre === "asignar_clases_fijas")).toBe(false);
  });

  it("GIVEN 2 clases fijas WHEN se asignan THEN el resumen no muestra la advertencia de clases fijas", async () => {
    const { cliente } = crearCliente();
    const r = await persistirDatosPostAlta(cliente as never, datos([horario(H1, "Lunes"), horario(H2, "Miércoles")]));
    expect(r.advertencias.some((a) => a.includes("clases fijas"))).toBe(false);
    expect(r.clasesFijasGuardadas).toHaveLength(2);
  });

  it("GIVEN el plan topa en el tercer horario WHEN termina THEN avisa solo ese horario y guarda los otros dos", async () => {
    const { cliente } = crearCliente({ fallidas: [H3] });
    const r = await persistirDatosPostAlta(
      cliente as never,
      datos([horario(H1, "Lunes"), horario(H2, "Miércoles"), horario(H3, "Viernes")]),
    );
    expect(r.clasesFijasGuardadas.map((c) => c.id)).toEqual([H1, H2]);
    expect(r.advertencias).toEqual(["No pudimos asignar las clases fijas (Viernes 18:00 hs)."]);
  });
});
