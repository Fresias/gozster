import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1609: la primera visita a Cobros no repite lo que `sync_studio` ya trajo (KPIs del mes y planes), salvo que
// ese dato pueda ser anterior a un cobro.

const red = vi.hoisted(() => {
  const lecturas: string[] = [];
  const client = {
    from: (tabla: string) => {
      lecturas.push(tabla);
      const cadena: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "in", "order", "limit", "gte", "lt", "or"]) cadena[m] = () => cadena;
      cadena.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
      return cadena;
    },
    rpc: async (nombre: string) => {
      lecturas.push(nombre);
      return { data: nombre === "obtener_kpis_negocio" ? [{ ingresos: 999 }] : {}, error: null };
    },
    auth: { getUser: async () => ({ data: { user: { id: "coach-1609" } }, error: null }) },
  };
  return { lecturas, client };
});
vi.mock("@/lib/supabase/perezoso", () => ({
  supabaseSiCargado: () => red.client,
  obtenerSupabase: async () => red.client,
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: red.client }));

import { cargarDatosCobros } from "@/components/coach/secciones/cobros-studio";
import { armarArranqueStudio, reiniciarArranqueStudio } from "@/lib/arranque-studio";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import { olvidarLecturaCobros, useCobrosStore } from "@/store/use-cobros-store";
import {
  claveKpisMesEnCurso,
  invalidarKpisNegocio,
  useKpisNegocioCache,
  vigilarCambiosDeKpis,
} from "@/store/use-kpis-negocio-cache";

const COACH = "coach-1609";
const PLAN = { id: "p1", nombre: "Funcional", precio: 100, activo: true } as never;
const primeraVisita = () => cargarDatosCobros("ADMIN", COACH, { conCuotas: true, planesDeSync: true });

beforeEach(() => {
  reiniciarArranqueStudio();
  olvidarLecturaCobros();
  useCobrosStore.setState(useCobrosStore.getInitialState(), true);
  useCobrosStore.setState({ planes: [PLAN] });
  vigilarCambiosDeKpis();
  invalidarKpisNegocio();
  // Lo que Inicio guarda al llegar `kpis_mes`.
  useKpisNegocioCache.getState().guardar(claveKpisMesEnCurso(COACH, "ADMIN"), { ...crearKpisNegocioVacios("ADMIN"), cobrado: 500 });
  red.lecturas.length = 0;
});

describe("GOZS-1609 · primera visita a Cobros", () => {
  it("GIVEN KPIs y planes de `sync_studio` THEN no los pide, y las cuotas quedan listas antes de mostrar el panel", async () => {
    const datos = await primeraVisita();
    expect(datos.kpis.cobrado).toBe(500);
    expect(red.lecturas.sort()).toEqual(["cobros", "cobros", "kpi_ingresos_mensuales", "vista_pagos"]);
    const store = useCobrosStore.getState();
    expect(store.cuotasFrescas).toBe(true);
    expect(store.cargando).toBe(false);
    expect(store.planes.map((p) => p.id)).toEqual(["p1"]);

    // El panel, al montarse, no las repite.
    red.lecturas.length = 0;
    await store.cargarCobros({ pagosIniciales: [], reusarSiFresco: true });
    expect(red.lecturas).toEqual([]);
  });

  it("TRAMPA · GIVEN un cobro registrado antes de entrar THEN el importe guardado ya no vale: se lee de nuevo", async () => {
    useCobrosStore.setState({ cobros: [{ id: "c1", estado: "PAGADO" } as never] });
    const datos = await primeraVisita();
    expect(red.lecturas).toContain("obtener_kpis_negocio");
    expect(datos.kpis.cobrado).toBe(999);
    // Y la lista de cuotas es la del servidor, no la parcial que había en el store.
    expect(useCobrosStore.getState().cobros).toEqual([]);
  });

  it("TRAMPA · GIVEN `sync_studio` todavía en viaje (lo guardado puede ser la copia local vieja) THEN lee KPIs y planes", async () => {
    armarArranqueStudio();
    const datos = await primeraVisita();
    expect(red.lecturas).toEqual(expect.arrayContaining(["obtener_kpis_negocio", "planes_membresia"]));
    expect(datos.kpis.cobrado).toBe(999);
  });

  it("GIVEN un entrenador sin acceso financiero (`sync_studio` manda los planes sin precio) THEN los planes se piden", async () => {
    await cargarDatosCobros("ENTRENADOR", COACH, { conCuotas: true, planesDeSync: false });
    expect(red.lecturas).toContain("planes_membresia");
  });
});
