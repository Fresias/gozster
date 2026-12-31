import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * «Ficha · carga por paneles» · el estado por fuente en el store.
 *
 * Dos de las tres fuentes de la ficha se leen desde `use-coach-studio`: `ficha_alumno` (`fichaAlumno[id]`) y la
 * parte comercial (`cargaComercialFicha[id]`). Acá se fija lo que la ficha necesita saber de cada una: si es la
 * primera lectura, si ya había llegado (reapertura), si falló, si fue por falta de acceso y si se está
 * reintentando. La red es falsa y cada respuesta se suelta a mano para mirar el estado en el medio.
 */

type Respuesta = { data: unknown; error: unknown };

const h = vi.hoisted(() => ({ cliente: null as unknown }));
vi.mock("@/lib/supabase/perezoso", () => ({
  supabaseSiCargado: () => h.cliente,
  obtenerSupabase: async () => h.cliente,
  clienteNavegadorSiCargado: () => h.cliente,
  obtenerClienteNavegador: async () => h.cliente,
}));

import { fuenteDeFicha } from "@/components/coach/student-detail/use-carga-ficha";
import { alLlegar, alPedir, FUENTE_PENDIENTE } from "@/lib/ficha-carga";
import { olvidarFichasComercialesLeidas, useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";

const ANA = "f1c4a000-0000-4000-8000-000000000001";
const BRUNO = "f1c4a000-0000-4000-8000-000000000002";
const TABLAS = ["contrataciones", "cobros", "alumno_actividades", "v_estado_alumno"] as const;

const OK: Respuesta = { data: [], error: null };
const FICHA_OK: Respuesta = {
  data: {
    historial: { filas: [], siguiente: null },
    adherencia: { fechas: ["2026-12-01"], primera: "2026-12-01" },
    cuestionario: null,
    cuestionario_requerido: false,
    rutinas: { dias: [], ejercicios_en_rutina: [] },
    total_sesiones: 1,
  },
  error: null,
};

function diferida<T>() {
  let soltar!: (valor: T) => void;
  const promesa = new Promise<T>((resolver) => {
    soltar = resolver;
  });
  return { promesa, soltar };
}

const red = {
  pedidos: [] as string[],
  tabla: (_tabla: string): Promise<Respuesta> => Promise.resolve(OK),
  ficha: (): Promise<Respuesta> => Promise.resolve(FICHA_OK),
};

const cliente = {
  from(tabla: string) {
    red.pedidos.push(tabla);
    const b = {
      select: () => b,
      order: () => b,
      eq: () => b,
      in: () => b,
      then: (ok: (r: Respuesta) => unknown, ko?: (e: unknown) => unknown) => red.tabla(tabla).then(ok, ko),
    };
    return b;
  },
  rpc(nombre: string) {
    red.pedidos.push(`rpc:${nombre}`);
    return red.ficha();
  },
};

const store = () => useCoachStudioStore.getState();
const comercial = (id: string) => store().cargaComercialFicha[id];
const ficha = (id: string) => fuenteDeFicha(store().fichaAlumno[id]!);
const pedidosDe = (nombre: string) => red.pedidos.filter((p) => p === nombre).length;

beforeAll(async () => {
  // El store baja el servicio de la ficha con import(): se precarga para que no dependa del reloj.
  await import("@/services/ficha-alumno-service");
});

beforeEach(() => {
  h.cliente = cliente;
  red.pedidos = [];
  red.tabla = () => Promise.resolve(OK);
  red.ficha = () => Promise.resolve(FICHA_OK);
  olvidarFichasComercialesLeidas();
  useCoachStudioStore.setState({ ...useCoachStudioStore.getInitialState(), isLiveDatabase: true });
  useCobrosStore.setState({ cobros: [] });
});

describe("fuente «cobros»: la parte comercial de la ficha", () => {
  it("primera lectura: mientras viaja está cargando y sin llegar; al llegar queda lista", async () => {
    const espera = diferida<Respuesta>();
    red.tabla = () => espera.promesa;

    const lectura = store().cargarFichaAlumnoLazy(ANA);
    // Se anota al pedir, antes de que salga el lote: la ficha lo ve en su primer dibujo.
    expect(comercial(ANA)).toEqual(FUENTE_PENDIENTE);

    espera.soltar(OK);
    await lectura;
    expect(comercial(ANA)).toEqual({ fase: "listo", llego: true, sinAcceso: false, reintentando: false });
    for (const tabla of TABLAS) expect(pedidosDe(tabla), tabla).toBe(1);
  });

  it("no suma viajes: son los cuatro pedidos de siempre, uno por tabla", async () => {
    await store().cargarFichaAlumnoLazy(ANA);
    expect([...red.pedidos].sort()).toEqual([...TABLAS].sort());
  });

  it("anotar cómo va la lectura no toca los datos (no es un cambio del entrenador)", () => {
    const espera = diferida<Respuesta>();
    red.tabla = () => espera.promesa;
    const antes = store();
    void store().cargarFichaAlumnoLazy(ANA);
    expect(store().contrataciones).toBe(antes.contrataciones);
    expect(store().alumnoActividades).toBe(antes.alumnoActividades);
    expect(store().estadosAlumno).toBe(antes.estadosAlumno);
    espera.soltar(OK);
  });

  it("con una de las cuatro lecturas caída no se da por cargada: queda en falla", async () => {
    red.tabla = (tabla) => Promise.resolve(tabla === "cobros" ? { data: null, error: { message: "boom" } } : OK);
    await store().cargarFichaAlumnoLazy(ANA);
    expect(comercial(ANA)).toEqual({ fase: "error", llego: false, sinAcceso: false, reintentando: false });
  });

  it("sin red (el pedido revienta): falla, sin rechazo sin manejar", async () => {
    red.tabla = () => Promise.reject(new TypeError("Failed to fetch"));
    await expect(store().cargarFichaAlumnoLazy(ANA)).resolves.toBeUndefined();
    expect(comercial(ANA)).toMatchObject({ fase: "error", llego: false });
  });

  it("reintento: después de una falla, volver a pedir es «reintentando» hasta que llega", async () => {
    red.tabla = () => Promise.reject(new TypeError("Failed to fetch"));
    await store().cargarFichaAlumnoLazy(ANA);

    const espera = diferida<Respuesta>();
    red.tabla = () => espera.promesa;
    const reintento = store().cargarFichaAlumnoLazy(ANA);
    expect(comercial(ANA)).toEqual({ fase: "cargando", llego: false, sinAcceso: false, reintentando: true });

    espera.soltar(OK);
    await reintento;
    expect(comercial(ANA)).toEqual(alLlegar());
  });

  it("reapertura dentro de la frescura: no se vuelve a pedir y sigue llegada", async () => {
    await store().cargarFichaAlumnoLazy(ANA);
    red.pedidos = [];
    await store().cargarFichaAlumnoLazy(ANA);
    expect(red.pedidos).toEqual([]);
    expect(comercial(ANA)).toEqual(alLlegar());
  });

  it("relectura (lo leído quedó viejo): se vuelve a pedir, pero ya había llegado — se ve lo que había", async () => {
    await store().cargarFichaAlumnoLazy(ANA);
    olvidarFichasComercialesLeidas();

    const espera = diferida<Respuesta>();
    red.tabla = () => espera.promesa;
    const relectura = store().cargarFichaAlumnoLazy(ANA);
    expect(comercial(ANA)).toEqual(alPedir(alLlegar()));
    expect(comercial(ANA)).toMatchObject({ fase: "cargando", llego: true, reintentando: false });

    espera.soltar({ data: null, error: { message: "boom" } });
    await relectura;
    // La relectura falló: sigue contando que había llegado.
    expect(comercial(ANA)).toMatchObject({ fase: "error", llego: true });
  });

  it("leída hace poco pero sin estado anotado: queda llegada sin volver a pedir (la ficha no se queda esperando)", async () => {
    await store().cargarFichaAlumnoLazy(ANA);
    useCoachStudioStore.setState({ cargaComercialFicha: {} });
    red.pedidos = [];

    await store().cargarFichaAlumnoLazy(ANA);
    expect(red.pedidos).toEqual([]);
    expect(comercial(ANA)).toEqual(alLlegar());
  });

  it("un lote anota a cada alumno, y cada ficha tiene su propio estado", async () => {
    const espera = diferida<Respuesta>();
    red.tabla = () => espera.promesa;
    const lote = store().cargarFichasAlumnosLazy([ANA, BRUNO]);
    expect(comercial(ANA)).toEqual(FUENTE_PENDIENTE);
    expect(comercial(BRUNO)).toEqual(FUENTE_PENDIENTE);
    espera.soltar(OK);
    await lote;
    expect(comercial(ANA)).toEqual(alLlegar());
    expect(comercial(BRUNO)).toEqual(alLlegar());
    for (const tabla of TABLAS) expect(pedidosDe(tabla), tabla).toBe(1);
  });

  it("sin base en vivo, o con un id que no es de un alumno real, no anota nada", async () => {
    await store().cargarFichaAlumnoLazy("alumno-demo");
    expect(store().cargaComercialFicha).toEqual({});
    useCoachStudioStore.setState({ isLiveDatabase: false });
    await store().cargarFichaAlumnoLazy(ANA);
    expect(store().cargaComercialFicha).toEqual({});
    expect(red.pedidos).toEqual([]);
  });

  it("el reinicio de la sesión no deja estado de la cuenta anterior", async () => {
    await store().cargarFichaAlumnoLazy(ANA);
    useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
    expect(store().cargaComercialFicha).toEqual({});
  });
});

describe("fuente «ficha»: lo que trae `ficha_alumno`", () => {
  it("primera lectura: cargando y sin llegar; al llegar queda lista y marcada", async () => {
    const espera = diferida<Respuesta>();
    red.ficha = () => espera.promesa;
    const lectura = store().cargarFichaAlumno(ANA);
    expect(ficha(ANA)).toEqual(FUENTE_PENDIENTE);

    espera.soltar(FICHA_OK);
    await lectura;
    expect(ficha(ANA)).toEqual(alLlegar());
    expect(store().fichaAlumno[ANA]).toMatchObject({ estado: "listo", llego: true, totalSesiones: 1 });
    expect(pedidosDe("rpc:ficha_alumno")).toBe(1);
  });

  it("reapertura: se relee, pero ya había llegado y lo que había sigue en el store", async () => {
    await store().cargarFichaAlumno(ANA);
    const espera = diferida<Respuesta>();
    red.ficha = () => espera.promesa;
    const relectura = store().cargarFichaAlumno(ANA);

    expect(ficha(ANA)).toEqual({ fase: "cargando", llego: true, sinAcceso: false, reintentando: false });
    expect(store().fichaAlumno[ANA]?.adherencia).toEqual({ fechas: ["2026-12-01"], primera: "2026-12-01" });

    espera.soltar(FICHA_OK);
    await relectura;
    expect(ficha(ANA)).toEqual(alLlegar());
  });

  it("falla sin haber llegado: error que se puede reintentar; el reintento se nota hasta que llega", async () => {
    red.ficha = () => Promise.resolve({ data: null, error: { code: "PGRST301", message: "boom" } });
    await store().cargarFichaAlumno(ANA);
    expect(ficha(ANA)).toEqual({ fase: "error", llego: false, sinAcceso: false, reintentando: false });

    const espera = diferida<Respuesta>();
    red.ficha = () => espera.promesa;
    const reintento = store().cargarFichaAlumno(ANA);
    expect(ficha(ANA)).toEqual({ fase: "cargando", llego: false, sinAcceso: false, reintentando: true });

    espera.soltar(FICHA_OK);
    await reintento;
    expect(ficha(ANA)).toEqual(alLlegar());
  });

  it("si el reintento vuelve a fallar deja de estar «reintentando»", async () => {
    red.ficha = () => Promise.resolve({ data: null, error: { message: "boom" } });
    await store().cargarFichaAlumno(ANA);
    await store().cargarFichaAlumno(ANA);
    expect(ficha(ANA)).toEqual({ fase: "error", llego: false, sinAcceso: false, reintentando: false });
  });

  it("42501: queda como «sin acceso» (reintentar no sirve); una relectura lo conserva hasta la respuesta", async () => {
    red.ficha = () => Promise.resolve({ data: null, error: { code: "42501", message: "permission denied" } });
    await store().cargarFichaAlumno(ANA);
    expect(ficha(ANA)).toEqual({ fase: "error", llego: false, sinAcceso: true, reintentando: false });

    // La ficha se vuelve a pedir sola (reapertura, un sync con cambios): mientras viaja no pasa a «no pudimos».
    const espera = diferida<Respuesta>();
    red.ficha = () => espera.promesa;
    const otra = store().cargarFichaAlumno(ANA);
    expect(ficha(ANA)).toEqual({ fase: "cargando", llego: false, sinAcceso: true, reintentando: true });

    // Le dieron acceso mientras tanto: llega y no queda rastro.
    espera.soltar(FICHA_OK);
    await otra;
    expect(ficha(ANA)).toEqual(alLlegar());
    expect(store().fichaAlumno[ANA]?.sinAcceso).toBeUndefined();
  });

  it("una falla que ya no es de acceso deja de decir «sin acceso»", async () => {
    red.ficha = () => Promise.resolve({ data: null, error: { code: "42501", message: "permission denied" } });
    await store().cargarFichaAlumno(ANA);
    red.ficha = () => Promise.resolve({ data: null, error: { message: "boom" } });
    await store().cargarFichaAlumno(ANA);
    expect(ficha(ANA)).toEqual({ fase: "error", llego: false, sinAcceso: false, reintentando: false });
  });

  it("la falla de una relectura conserva que ya había llegado: la ficha sigue mostrando lo que había", async () => {
    await store().cargarFichaAlumno(ANA);
    red.ficha = () => Promise.resolve({ data: null, error: { message: "boom" } });
    await store().cargarFichaAlumno(ANA);
    expect(ficha(ANA)).toEqual({ fase: "error", llego: true, sinAcceso: false, reintentando: false });
  });

  it("cada alumno tiene su estado: abrir a otro no hereda el del anterior", async () => {
    await store().cargarFichaAlumno(ANA);
    const espera = diferida<Respuesta>();
    red.ficha = () => espera.promesa;
    const lectura = store().cargarFichaAlumno(BRUNO);
    expect(ficha(BRUNO)).toEqual(FUENTE_PENDIENTE);
    expect(ficha(ANA)).toEqual(alLlegar());
    espera.soltar(FICHA_OK);
    await lectura;
  });

  it("una ficha guardada sin la marca (estado «listo» de antes) cuenta como llegada", () => {
    expect(fuenteDeFicha({ estado: "listo", siguiente: null })).toEqual(alLlegar());
    expect(fuenteDeFicha({ estado: "cargando", siguiente: null })).toEqual(FUENTE_PENDIENTE);
    // «sin acceso» y «reintentando» solo valen en su estado.
    expect(fuenteDeFicha({ estado: "listo", sinAcceso: true, reintentando: true, siguiente: null })).toEqual(alLlegar());
  });
});
