import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1256: la Agenda de Studio lee clases/reservas/clases_profesores una sola vez (en el navegador),
// acotadas al rango visible. Se cuentan las peticiones con un cliente falso que aplica los filtros de
// PostgREST sobre un fixture. Datos inventados.

type Fila = Record<string, any>;
type Peticion = { tabla: string; filtros: string[]; select: string };

const estado = vi.hoisted(() => ({ peticiones: [] as Peticion[], tablas: {} as Record<string, Fila[]> }));

function valor(fila: Fila, col: string) {
  return col.split(".").reduce<any>((v, k) => (v == null ? v : v[k]), fila);
}

function fakeFrom(tabla: string) {
  const pet: Peticion = { tabla, filtros: [], select: "*" };
  estado.peticiones.push(pet);
  let filas: Fila[] = (estado.tablas[tabla] ?? []).map((f) => ({ ...f }));
  const filtros: Array<(f: Fila) => boolean> = [];
  const b: any = {
    select: (cols: string) => {
      pet.select = cols;
      if (cols.includes("clases!inner(")) {
        const clases = new Map((estado.tablas.clases ?? []).map((c) => [c.id, c]));
        filas = filas
          .map((f) => ({ ...f, clases: clases.get(f.clase_id) ?? null }))
          .filter((f) => f.clases !== null);
      }
      return b;
    },
    eq: (c: string, v: unknown) => (pet.filtros.push(`${c}=eq.${v}`), filtros.push((f) => valor(f, c) === v), b),
    in: (c: string, v: unknown[]) => (pet.filtros.push(`${c}=in`), filtros.push((f) => v.includes(valor(f, c))), b),
    gte: (c: string, v: string) => (pet.filtros.push(`${c}=gte.${v}`), filtros.push((f) => Date.parse(valor(f, c)) >= Date.parse(v)), b),
    lt: (c: string, v: string) => (pet.filtros.push(`${c}=lt.${v}`), filtros.push((f) => Date.parse(valor(f, c)) < Date.parse(v)), b),
    order: () => b,
    then: (ok: any, ko: any) => Promise.resolve({ data: filas.filter((f) => filtros.every((p) => p(f))), error: null }).then(ok, ko),
  };
  return b;
}

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: "c0000000-0000-4000-8000-000000001256" } }, error: null }) },
    from: (t: string) => fakeFrom(t),
    rpc: async () => ({ data: [], error: null }),
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: async () => "ok",
  },
}));

import { claseEnRango, rangoAgendaVisible } from "@/lib/clases";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const uuid = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const H = 3_600_000;

// Semana del lunes 2026-12-07 (hora del gimnasio, UTC-3) y el mes de diciembre.
const SEMANA = rangoAgendaVisible("semana", new Date("2026-12-09T15:00:00-03:00"));
const MES = rangoAgendaVisible("mes", new Date("2026-12-09T15:00:00-03:00"));
const desdeSemana = SEMANA.desde.getTime();
const hastaSemana = SEMANA.hasta.getTime();

const clase = (n: number, inicioMs: number, duracion = 60) => ({
  id: uuid(n), actividad: "FUNCIONAL", inicio: new Date(inicioMs).toISOString(), duracion_minutos: duracion,
  capacidad: 6, estado: "PROGRAMADA", horario_id: null, motivo_cancelacion: null, nota: null,
  created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z",
});

const CLASES = [
  clase(1, desdeSemana + 10 * H), // lunes, dentro
  clase(2, desdeSemana - 2 * H, 180), // trampa: empieza el domingo anterior 22 h y termina el lunes 1 h
  clase(3, desdeSemana - 3 * H, 60), // termina justo antes del rango: afuera
  clase(4, hastaSemana + 2 * H), // semana siguiente: afuera
  clase(5, desdeSemana - 40 * 24 * H), // hace más de un mes: afuera
];
const RESERVAS = CLASES.map((c, i) => ({
  id: uuid(100 + i), clase_id: c.id, alumno_id: uuid(200 + i), estado: "ANOTADO",
  created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z",
}));
const PROFES = CLASES.map((c) => ({ clase_id: c.id, profesor_id: uuid(300) }));

const rango = (r: { desde: Date; hasta: Date }) => ({ desde: r.desde.toISOString(), hasta: r.hasta.toISOString() });

beforeEach(() => {
  estado.peticiones = [];
  estado.tablas = { clases: CLASES, reservas: RESERVAS, clases_profesores: PROFES, clases_fijas: [], feedback_clase: [] };
  useOfflineQueueStore.setState({ isOnline: true });
  useClasesStore.setState({ clases: [], agendaReservas: [], profesoresPorClase: {}, rangoAgenda: null, error: null });
});

describe("GOZS-1256: Agenda acotada al rango visible", () => {
  it("rango de semana: lunes 00:00 a lunes siguiente 00:00 (hora del gimnasio); el mes cubre la grilla completa", () => {
    expect(SEMANA.desde.toISOString()).toBe("2026-12-07T03:00:00.000Z");
    expect(SEMANA.hasta.toISOString()).toBe("2026-12-14T03:00:00.000Z");
    // Diciembre 2026: la grilla arranca el lunes 30/11 y termina el domingo 03/01.
    expect(MES.desde.toISOString()).toBe("2026-11-30T03:00:00.000Z");
    expect(MES.hasta.toISOString()).toBe("2027-01-04T03:00:00.000Z");
  });

  it("GIVEN la Agenda en una semana WHEN carga THEN clases, reservas y profesores van 1 vez cada uno y con filtro de fecha", async () => {
    await useClasesStore.getState().cargarAgenda(rango(SEMANA));

    const porTabla = (t: string) => estado.peticiones.filter((p) => p.tabla === t);
    for (const t of ["clases", "reservas", "clases_profesores"]) expect(porTabla(t)).toHaveLength(1);
    expect(porTabla("clases_fijas")).toHaveLength(1);

    const [clases] = porTabla("clases");
    expect(clases!.filtros.some((f) => f.startsWith("inicio=gte."))).toBe(true);
    expect(clases!.filtros).toContain(`inicio=lt.${SEMANA.hasta.toISOString()}`);
    for (const t of ["reservas", "clases_profesores"]) {
      const [p] = porTabla(t);
      expect(p!.select).toContain("clases!inner(");
      expect(p!.filtros.some((f) => f.startsWith("clases.inicio=gte."))).toBe(true);
      expect(p!.filtros).toContain(`clases.inicio=lt.${SEMANA.hasta.toISOString()}`);
    }

    const st = useClasesStore.getState();
    expect(st.clases.map((c) => c.id).sort()).toEqual([uuid(1), uuid(2)]);
    expect(st.agendaReservas.map((r) => r.clase_id).sort()).toEqual([uuid(1), uuid(2)]);
    expect(Object.keys(st.profesoresPorClase).sort()).toEqual([uuid(1), uuid(2)]);
  });

  it("escenario trampa: la clase que empieza antes del rango y termina dentro aparece", async () => {
    expect(claseEnRango(CLASES[1]!, SEMANA)).toBe(true);
    expect(claseEnRango(CLASES[2]!, SEMANA)).toBe(false);
    expect(claseEnRango({ inicio: SEMANA.desde.toISOString(), duracion_minutos: 0 }, SEMANA)).toBe(true);
    expect(claseEnRango({ inicio: SEMANA.hasta.toISOString(), duracion_minutos: 60 }, SEMANA)).toBe(false);

    await useClasesStore.getState().cargarAgenda(rango(SEMANA));
    expect(useClasesStore.getState().clases.some((c) => c.id === uuid(2))).toBe(true);
  });

  it("GIVEN la vista de mes WHEN carga THEN trae lo del mes y no lo de hace más de un mes", async () => {
    await useClasesStore.getState().cargarAgenda(rango(MES));
    const ids = useClasesStore.getState().clases.map((c) => c.id).sort();
    expect(ids).toEqual([uuid(1), uuid(2), uuid(3), uuid(4)]);
    expect(estado.peticiones.filter((p) => p.tabla === "clases")).toHaveLength(1);
  });

  it("sin rango (Reintentar / Realtime) repite el último rango pedido", async () => {
    await useClasesStore.getState().cargarAgenda(rango(SEMANA));
    estado.peticiones = [];
    await useClasesStore.getState().cargarAgenda();
    const [clases] = estado.peticiones.filter((p) => p.tabla === "clases");
    expect(clases!.filtros).toContain(`inicio=lt.${SEMANA.hasta.toISOString()}`);
  });

  it("una respuesta de un rango que ya no es el visible no pisa la agenda", async () => {
    const primera = useClasesStore.getState().cargarAgenda(rango(MES));
    const segunda = useClasesStore.getState().cargarAgenda(rango(SEMANA));
    await Promise.all([primera, segunda]);
    expect(useClasesStore.getState().clases.map((c) => c.id).sort()).toEqual([uuid(1), uuid(2)]);
  });
});
