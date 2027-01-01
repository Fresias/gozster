import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Ficha · «Ejercicios por día»: lo que el cliente lee de `ficha_alumno.cargas_por_ejercicio` y cómo guarda un
// ejercicio destacado (`destacar_ejercicio_alumno`): el servicio contra un cliente falso y la acción del store
// con la llamada del servicio espiada. El acceso lo valida la base (spec `ficha-cargas-por-ejercicio.db.spec.ts`).

import type { CargasPorEjercicio } from "@/lib/cargas-por-ejercicio";
import * as servicio from "@/services/ficha-alumno-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";

type Servicio = typeof servicio;

/** Cada llamada a `destacarEjercicioAlumno` desde el store; el test decide cuándo y cómo termina. */
const red = {
  pedidos: [] as { args: [string, string, boolean]; resolver: (ids: string[]) => void; rechazar: (e: unknown) => void }[],
};

const ALUMNO = "10000001-0000-4000-8000-0000000000a1";
const OTRO_ALUMNO = "10000001-0000-4000-8000-0000000000a2";
const EJ_A = "20000001-0000-4000-8000-0000000000e1";
const EJ_B = "20000001-0000-4000-8000-0000000000e2";
const EJ_C = "20000001-0000-4000-8000-0000000000e3";
const PLAN = "30000001-0000-4000-8000-0000000000f1";

/** Un cliente con solo `rpc`, que anota lo que se le pide y contesta lo que el test le dice. */
function clienteFalso(respuesta: { data: unknown; error: { code?: string; message?: string } | null }) {
  const llamadas: { fn: string; args: Record<string, unknown> }[] = [];
  return {
    llamadas,
    rpc: (fn: string, args: Record<string, unknown>) => {
      llamadas.push({ fn, args });
      return Promise.resolve(respuesta);
    },
  };
}
type ClienteFicha = Parameters<Servicio["fetchFichaAlumno"]>[2];
const leerFicha = (data: unknown) => servicio.fetchFichaAlumno(ALUMNO, undefined, clienteFalso({ data, error: null }) as unknown as ClienteFicha);

describe("fetchFichaAlumno · el bloque `cargas_por_ejercicio`", () => {
  it("lo entrega como `cargasPorEjercicio`, con los kilos y las repeticiones como números aunque lleguen como texto", async () => {
    const res = await leerFicha({
      historial: { filas: [], siguiente: null },
      cargas_por_ejercicio: {
        plan_id: PLAN,
        ejercicios: [
          {
            ejercicio_id: EJ_A,
            nombre: "Press de banca",
            bloque_num: 2,
            tipo_registro: "Peso y reps",
            sesiones: [
              { sesion_id: "s1", fecha: "2026-11-02T15:00:00Z", marcas: [{ peso_kg: "82.5", reps: "5" }, { peso_kg: 80, reps: 8 }], tope: "8" },
            ],
          },
        ],
        destacados: [EJ_A],
      },
    });
    expect(res.cargasPorEjercicio).toEqual({
      plan_id: PLAN,
      ejercicios: [
        {
          ejercicio_id: EJ_A,
          nombre: "Press de banca",
          bloque_num: 2,
          tipo_registro: "Peso y reps",
          sesiones: [{ sesion_id: "s1", fecha: "2026-11-02T15:00:00Z", marcas: [{ peso_kg: 82.5, reps: 5 }, { peso_kg: 80, reps: 8 }], tope: 8 }],
        },
      ],
      destacados: [EJ_A],
    });
  });

  it("un bloque a medias no rompe la ficha: listas vacías, sin rutina y sin etiquetas del catálogo", async () => {
    const res = await leerFicha({ cargas_por_ejercicio: { ejercicios: [{ ejercicio_id: EJ_A, nombre: "Remo" }] } });
    expect(res.cargasPorEjercicio).toEqual({
      plan_id: null,
      ejercicios: [{ ejercicio_id: EJ_A, nombre: "Remo", bloque_num: null, tipo_registro: null, sesiones: [] }],
      destacados: [],
    });
    const vacio = await leerFicha({ cargas_por_ejercicio: {} });
    expect(vacio.cargasPorEjercicio).toEqual({ plan_id: null, ejercicios: [], destacados: [] });
  });

  it("en `destacados` solo quedan ids: lo que no es texto se descarta", async () => {
    const res = await leerFicha({ cargas_por_ejercicio: { plan_id: PLAN, ejercicios: [], destacados: [EJ_A, null, 7, { id: EJ_B }, EJ_B] } });
    expect(res.cargasPorEjercicio?.destacados).toEqual([EJ_A, EJ_B]);
    const roto = await leerFicha({ cargas_por_ejercicio: { plan_id: PLAN, ejercicios: [], destacados: "todos" } });
    expect(roto.cargasPorEjercicio?.destacados).toEqual([]);
  });

  it("una base sin la migración (la ficha responde sin el bloque) no inventa uno: el panel lo trata como error", async () => {
    const res = await leerFicha({ historial: { filas: [], siguiente: null } });
    expect(res.cargasPorEjercicio).toBeUndefined();
    expect("cargasPorEjercicio" in res).toBe(false);
    const nulo = await leerFicha({ cargas_por_ejercicio: null });
    expect("cargasPorEjercicio" in nulo).toBe(false);
  });

  it("no suma un viaje: sigue siendo una sola llamada a `ficha_alumno`", async () => {
    const cliente = clienteFalso({ data: { cargas_por_ejercicio: { plan_id: null, ejercicios: [], destacados: [] } }, error: null });
    await servicio.fetchFichaAlumno(ALUMNO, undefined, cliente as unknown as ClienteFicha);
    expect(cliente.llamadas).toEqual([{ fn: "ficha_alumno", args: { p_alumno_id: ALUMNO } }]);
  });
});

describe("destacarEjercicioAlumno · la RPC `destacar_ejercicio_alumno`", () => {
  it("manda el alumno, el ejercicio por su id y el estado; devuelve los destacados que quedan", async () => {
    const cliente = clienteFalso({ data: [EJ_A, EJ_B], error: null });
    await expect(servicio.destacarEjercicioAlumno(ALUMNO, EJ_B, true, cliente)).resolves.toEqual([EJ_A, EJ_B]);
    expect(cliente.llamadas).toEqual([
      { fn: "destacar_ejercicio_alumno", args: { p_alumno_id: ALUMNO, p_ejercicio_id: EJ_B, p_destacado: true } },
    ]);

    const quitar = clienteFalso({ data: [], error: null });
    await expect(servicio.destacarEjercicioAlumno(ALUMNO, EJ_B, false, quitar)).resolves.toEqual([]);
    expect(quitar.llamadas[0]!.args).toEqual({ p_alumno_id: ALUMNO, p_ejercicio_id: EJ_B, p_destacado: false });
    // No viaja nada que la base pueda derivar: ni el coach, ni la organización, ni el nombre del ejercicio.
    expect(Object.keys(quitar.llamadas[0]!.args).sort()).toEqual(["p_alumno_id", "p_destacado", "p_ejercicio_id"]);
  });

  it("sin acceso (42501): error de la ficha con `sinAcceso` y su texto", async () => {
    const cliente = clienteFalso({ data: null, error: { code: "42501", message: "sin acceso" } });
    const error = await servicio.destacarEjercicioAlumno(ALUMNO, EJ_A, true, cliente).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(servicio.FichaAlumnoError);
    expect(error).toMatchObject({ sinAcceso: true, message: "No tenés acceso a la ficha de este alumno." });
    expect(servicio.esSinAccesoFicha(error)).toBe(true);
  });

  it("otro error, o una respuesta que no es una lista: «No pudimos guardar…», sin el texto de la base", async () => {
    for (const respuesta of [
      { data: null, error: { code: "23503", message: "insert or update on table ejercicios_destacados violates foreign key" } },
      { data: null, error: null },
      { data: { ok: true }, error: null },
    ]) {
      const error = await servicio.destacarEjercicioAlumno(ALUMNO, EJ_A, true, clienteFalso(respuesta)).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(servicio.FichaAlumnoError);
      expect(error).toMatchObject({ sinAcceso: false, message: "No pudimos guardar el ejercicio destacado." });
    }
  });
});

describe("store · destacarEjercicioFicha", () => {
  const bloque = (destacados: string[]): CargasPorEjercicio => ({ plan_id: PLAN, ejercicios: [], destacados });
  const destacadosDe = (alumnoId = ALUMNO) => useCoachStudioStore.getState().fichaAlumno[alumnoId]?.cargasPorEjercicio?.destacados;
  const destacar = (ejercicioId: string, destacado: boolean, alumnoId = ALUMNO) =>
    useCoachStudioStore.getState().destacarEjercicioFicha(alumnoId, ejercicioId, destacado);
  /** Deja correr la importación perezosa del servicio hasta que el pedido sale. */
  const esperarPedidos = (n: number) => vi.waitFor(() => expect(red.pedidos).toHaveLength(n));

  beforeEach(() => {
    red.pedidos.length = 0;
    // Se espía la llamada (no se reemplaza el módulo): el store lo importa recién al guardar, y dos guardados a
    // la vez tienen que encontrar la misma función.
    vi.spyOn(servicio, "destacarEjercicioAlumno").mockImplementation(
      (alumnoId, ejercicioId, destacado) =>
        new Promise<string[]>((resolver, rechazar) => {
          red.pedidos.push({ args: [alumnoId, ejercicioId, destacado], resolver, rechazar });
        }),
    );
    useCoachStudioStore.setState({
      isLiveDatabase: true,
      fichaAlumno: {
        [ALUMNO]: { estado: "listo", siguiente: null, totalSesiones: 12, cargasPorEjercicio: bloque([EJ_A]) },
        [OTRO_ALUMNO]: { estado: "listo", siguiente: null, cargasPorEjercicio: bloque([EJ_C]) },
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("se ve enseguida y queda cuando la base lo guarda", async () => {
    const guardado = destacar(EJ_B, true);
    // Antes de que la base conteste ya está marcado.
    expect(destacadosDe()).toEqual([EJ_A, EJ_B]);
    await esperarPedidos(1);
    expect(red.pedidos[0]!.args).toEqual([ALUMNO, EJ_B, true]);
    red.pedidos[0]!.resolver([EJ_A, EJ_B]);
    await expect(guardado).resolves.toBe(true);
    expect(destacadosDe()).toEqual([EJ_A, EJ_B]);
    // El resto de la ficha y los otros alumnos no se tocan.
    expect(useCoachStudioStore.getState().fichaAlumno[ALUMNO]).toMatchObject({ estado: "listo", totalSesiones: 12 });
    expect(destacadosDe(OTRO_ALUMNO)).toEqual([EJ_C]);
  });

  it("dejar de destacar: sale enseguida y, si la base lo rechaza, vuelve", async () => {
    const guardado = destacar(EJ_A, false);
    expect(destacadosDe()).toEqual([]);
    await esperarPedidos(1);
    expect(red.pedidos[0]!.args).toEqual([ALUMNO, EJ_A, false]);
    red.pedidos[0]!.rechazar(new Error("sin red"));
    await expect(guardado).resolves.toBe(false);
    expect(destacadosDe()).toEqual([EJ_A]);
  });

  it("si la base rechaza un destacado nuevo, se deshace y avisa con `false`", async () => {
    const guardado = destacar(EJ_B, true);
    await esperarPedidos(1);
    red.pedidos[0]!.rechazar(new servicio.FichaAlumnoError("No tenés acceso a la ficha de este alumno.", true));
    await expect(guardado).resolves.toBe(false);
    expect(destacadosDe()).toEqual([EJ_A]);
  });

  it("destacar dos veces el mismo no lo repite", async () => {
    const guardado = destacar(EJ_A, true);
    expect(destacadosDe()).toEqual([EJ_A]);
    await esperarPedidos(1);
    red.pedidos[0]!.resolver([EJ_A]);
    await expect(guardado).resolves.toBe(true);
    expect(destacadosDe()).toEqual([EJ_A]);
  });

  it("dos cambios seguidos sobre ejercicios distintos no se pisan: el que falla deshace solo el suyo", async () => {
    const primero = destacar(EJ_B, true);
    const segundo = destacar(EJ_C, true);
    expect(destacadosDe()).toEqual([EJ_A, EJ_B, EJ_C]);
    await esperarPedidos(2);
    // Falla el primero cuando el segundo todavía está en curso.
    red.pedidos[0]!.rechazar(new Error("sin red"));
    await expect(primero).resolves.toBe(false);
    expect(destacadosDe()).toEqual([EJ_A, EJ_C]);
    red.pedidos[1]!.resolver([EJ_A, EJ_C]);
    await expect(segundo).resolves.toBe(true);
    expect(destacadosDe()).toEqual([EJ_A, EJ_C]);
  });

  it("sin base en vivo, o con un id que no es un uuid, no pide nada ni cambia nada", async () => {
    await expect(destacar("ejercicio-demo", true)).resolves.toBe(false);
    await expect(destacar(EJ_B, true, "alumno-demo")).resolves.toBe(false);
    useCoachStudioStore.setState({ isLiveDatabase: false });
    await expect(destacar(EJ_B, true)).resolves.toBe(false);
    expect(red.pedidos).toHaveLength(0);
    expect(destacadosDe()).toEqual([EJ_A]);
  });

  it("si la ficha de ese alumno todavía no cargó su bloque, guarda igual y no inventa un bloque", async () => {
    useCoachStudioStore.setState({ fichaAlumno: { [ALUMNO]: { estado: "cargando", siguiente: null } } });
    const guardado = destacar(EJ_B, true);
    await esperarPedidos(1);
    red.pedidos[0]!.resolver([EJ_B]);
    await expect(guardado).resolves.toBe(true);
    expect(useCoachStudioStore.getState().fichaAlumno[ALUMNO]).toEqual({ estado: "cargando", siguiente: null });
  });
});
