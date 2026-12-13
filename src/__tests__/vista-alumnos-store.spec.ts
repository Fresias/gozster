import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claveVistaAlumnos,
  invalidarVistaAlumnos,
  recibirSemillaDirectorio,
  useVistaAlumnos,
  VISTA_ALUMNOS_FRESCURA_MS,
} from "@/store/use-vista-alumnos";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import type { AlumnoVista, ConteoDirectorio, FiltroDirectorio, PaginaVistaAlumnos } from "@/services/vista-alumnos-service";

// GOZS-1445 (T-21a): el store del directorio de Alumnos conserva las páginas vistas por filtro, no
// repite el pedido mientras la lectura está fresca y manda búsqueda y chips al servidor.

const USER = "coach-1";
const ACTIVOS: FiltroDirectorio = { pestana: "activos" };
const fila = (n: number): AlumnoVista =>
  ({ id: `a${n}`, nombre_completo: `Alumno ${String(n).padStart(3, "0")}`, plan_activo: null }) as unknown as AlumnoVista;
const conteo = (todos: number): ConteoDirectorio => ({ todos, al_dia: 0, pendiente: 0, nuevos: 0, activos: todos, baja: 0 });

/** Cliente falso: `vista_alumnos` devuelve las páginas en orden; `contar_alumnos`, el conteo dado. */
function clienteFalso(paginas: PaginaVistaAlumnos[], total = 0) {
  const rpc = vi.fn(async (nombre: string) =>
    nombre === "contar_alumnos"
      ? { data: conteo(total), error: null }
      : { data: paginas.shift() ?? { filas: [], siguiente: null }, error: null },
  );
  const vistas = () => rpc.mock.calls.filter((c) => c[0] === "vista_alumnos");
  return { rpc, vistas, client: { rpc } as never };
}

const lista = (filtro: FiltroDirectorio = ACTIVOS) => useVistaAlumnos.getState().porClave[claveVistaAlumnos(USER, filtro)!]!;

describe("GOZS-1445 · store del directorio de Alumnos", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    invalidarVistaAlumnos();
    // Carga nueva del documento: sin entradas ni invalidaciones previas.
    useVistaAlumnos.setState({ porClave: {}, version: 0 });
  });
  afterEach(() => vi.useRealTimers());

  it("GIVEN 200 alumnos THEN la primera carga trae 50 y el total; el scroll suma páginas sin repetir", async () => {
    const p1 = { filas: Array.from({ length: 50 }, (_, i) => fila(i + 1)), siguiente: { orden: "nombre" as const, nombre: "Alumno 050", id: "a50" } };
    const p2 = { filas: Array.from({ length: 50 }, (_, i) => fila(i + 51)), siguiente: null };
    const { rpc, vistas, client } = clienteFalso([p1, p2], 200);

    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    expect(lista().filas).toHaveLength(50);
    expect(lista().conteo?.todos).toBe(200);
    expect(rpc).toHaveBeenCalledWith("vista_alumnos", { p_cursor: null, p_limite: 50, p_filtro: { pestana: "activos" } });
    expect(rpc).toHaveBeenCalledWith("contar_alumnos", { p_filtro: { pestana: "activos" } });

    await useVistaAlumnos.getState().cargarMas(client, USER, ACTIVOS);
    expect(vistas().at(-1)).toEqual([
      "vista_alumnos",
      { p_cursor: { orden: "nombre", nombre: "Alumno 050", id: "a50" }, p_limite: 50, p_filtro: { pestana: "activos" } },
    ]);
    expect(lista().filas.map((f) => f.id)).toEqual(Array.from({ length: 100 }, (_, i) => `a${i + 1}`));
    expect(lista().siguiente).toBeNull();

    await useVistaAlumnos.getState().cargarMas(client, USER, ACTIVOS);
    expect(vistas()).toHaveLength(2);
  });

  it("GIVEN se vuelve a la vista antes de que venza su frescura THEN no se vuelve a pedir; después sí", async () => {
    const { vistas, client } = clienteFalso([
      { filas: [fila(1)], siguiente: null },
      { filas: [fila(1), fila(2)], siguiente: null },
    ]);
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    vi.advanceTimersByTime(VISTA_ALUMNOS_FRESCURA_MS - 1);
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    expect(vistas()).toHaveLength(1);

    vi.advanceTimersByTime(1);
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    expect(vistas()).toHaveLength(2);
    expect(lista().filas.map((f) => f.id)).toEqual(["a1", "a2"]);
  });

  it("la primera página leída en el servidor entra como fresca: el navegador no la repite", async () => {
    const { rpc, client } = clienteFalso([]);
    useVistaAlumnos.getState().sembrar({ userId: USER, filtro: ACTIVOS, pagina: { filas: [fila(1)], siguiente: null }, conteo: conteo(1) });
    await useVistaAlumnos.getState().cargar(client, USER, { pestana: "activos", q: "  " });
    expect(rpc).not.toHaveBeenCalled();
    expect(lista().filas.map((f) => f.id)).toEqual(["a1"]);
  });

  it("R-06: la semilla entra una vez por carga y nunca pisa una entrada existente ni una invalidación", async () => {
    const { vistas, client } = clienteFalso([{ filas: [fila(2)], siguiente: null }]);
    const semilla = { userId: USER, filtro: ACTIVOS, pagina: { filas: [fila(1)], siguiente: null }, conteo: conteo(1) };
    useVistaAlumnos.getState().sembrar(semilla);
    invalidarVistaAlumnos();
    // Volver a Inicio: el mismo objeto no se resiembra como fresco; la lectura invalidada se repite.
    useVistaAlumnos.getState().sembrar(semilla);
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    expect(vistas()).toHaveLength(1);
    expect(lista().filas.map((f) => f.id)).toEqual(["a2"]);
    // Una semilla nueva tampoco pisa lo que ya hay para esa clave.
    useVistaAlumnos.getState().sembrar({ ...semilla, pagina: { filas: [fila(9)], siguiente: null } });
    expect(lista().filas.map((f) => f.id)).toEqual(["a2"]);
  });

  it("R-06: una invalidación anterior a la semilla gana (pago en Cobros antes de entrar a Inicio)", async () => {
    const { vistas, client } = clienteFalso([{ filas: [fila(2)], siguiente: null }]);
    invalidarVistaAlumnos();
    useVistaAlumnos
      .getState()
      .sembrar({ userId: USER, filtro: ACTIVOS, pagina: { filas: [fila(1)], siguiente: null }, conteo: conteo(1) });
    expect(useVistaAlumnos.getState().porClave[claveVistaAlumnos(USER, ACTIVOS)!]).toBeUndefined();
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    expect(vistas()).toHaveLength(1);
    expect(lista().filas.map((f) => f.id)).toEqual(["a2"]);
  });

  it("una semilla que llega después de la invalidación (router.refresh) sí entra como fresca", async () => {
    const { rpc, client } = clienteFalso([]);
    invalidarVistaAlumnos(); // un cobro anterior al refresh
    const nueva = { userId: USER, filtro: ACTIVOS, pagina: { filas: [fila(3)], siguiente: null }, conteo: conteo(1) };
    recibirSemillaDirectorio(nueva); // llegan los datos nuevos del layout
    useVistaAlumnos.getState().sembrar(nueva);
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    expect(rpc).not.toHaveBeenCalled();
    expect(lista().filas.map((f) => f.id)).toEqual(["a3"]);
  });

  it("TRAMPA: búsqueda, chip, actividad y pestaña van al servidor con su propia clave; no se filtra lo cargado", async () => {
    const { rpc, client } = clienteFalso([
      { filas: [fila(1)], siguiente: { orden: "nombre", nombre: "Alumno 001", id: "a1" } },
      { filas: [fila(199)], siguiente: null },
    ]);
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    const conChip: FiltroDirectorio = { pestana: "activos", q: " Zoe ", cuota: "pendiente", actividad: "BOXEO", sin_entrenar: true };
    await useVistaAlumnos.getState().cargar(client, USER, conChip);
    expect(rpc).toHaveBeenCalledWith("vista_alumnos", {
      p_cursor: null,
      p_limite: 50,
      p_filtro: { pestana: "activos", q: "Zoe", cuota: "pendiente", actividad: "BOXEO", sin_entrenar: true },
    });
    expect(lista(conChip).filas.map((f) => f.id)).toEqual(["a199"]);
    expect(lista().filas.map((f) => f.id)).toEqual(["a1"]);
    // La búsqueda no distingue mayúsculas en la clave.
    expect(claveVistaAlumnos(USER, { ...conChip, q: "zoe" })).toBe(claveVistaAlumnos(USER, conChip));
  });

  it("altas, ediciones, bajas y cobros invalidan la lista y los contadores", async () => {
    const { vistas, client } = clienteFalso([]);
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    const v0 = useVistaAlumnos.getState().version;

    useCoachStudioStore.setState({ alumnos: [...useCoachStudioStore.getState().alumnos] });
    expect(useVistaAlumnos.getState().version).toBe(v0 + 1);
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    expect(vistas()).toHaveLength(2);

    useCobrosStore.setState({ cobros: [...useCobrosStore.getState().cobros] });
    expect(useVistaAlumnos.getState().version).toBe(v0 + 2);
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    expect(vistas()).toHaveLength(3);
  });

  it("un error se muestra y no cuenta como lectura fresca", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { message: "caída" } })
      .mockResolvedValueOnce({ data: conteo(0), error: null })
      .mockResolvedValueOnce({ data: { filas: [fila(1)], siguiente: null }, error: null })
      .mockResolvedValueOnce({ data: conteo(1), error: null });
    const client = { rpc } as never;
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    expect(lista().error).toBe("caída");
    await useVistaAlumnos.getState().cargar(client, USER, ACTIVOS);
    expect(lista().error).toBeNull();
    expect(lista().filas.map((f) => f.id)).toEqual(["a1"]);
  });

  it("sin usuario no se pide ni se guarda nada", async () => {
    const { rpc, client } = clienteFalso([]);
    await useVistaAlumnos.getState().cargar(client, null, ACTIVOS);
    expect(rpc).not.toHaveBeenCalled();
    expect(useVistaAlumnos.getState().porClave).toEqual({});
  });
});
