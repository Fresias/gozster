import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  invalidarVistaAlumnos,
  useVistaAlumnos,
  VISTA_ALUMNOS_FRESCURA_MS,
  claveVistaAlumnos,
} from "@/store/use-vista-alumnos";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { AlumnoVista, PaginaVistaAlumnos } from "@/services/vista-alumnos-service";

// GOZS-1445 (T-21a): el store de la vista de Alumnos conserva las páginas vistas, no repite el pedido
// mientras la lectura está fresca y manda la búsqueda al servidor.

const USER = "coach-1";
const fila = (n: number): AlumnoVista =>
  ({ id: `a${n}`, nombre_completo: `Alumno ${String(n).padStart(3, "0")}`, plan_activo: null }) as unknown as AlumnoVista;

function clienteFalso(paginas: PaginaVistaAlumnos[]) {
  const rpc = vi.fn(async () => ({ data: paginas.shift() ?? { filas: [], siguiente: null }, error: null }));
  return { rpc, client: { rpc } as never };
}

const lista = (q?: string) => useVistaAlumnos.getState().porClave[claveVistaAlumnos(USER, q)!];

describe("GOZS-1445 · store de la vista de Alumnos", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    invalidarVistaAlumnos();
    useVistaAlumnos.setState({ porClave: {} });
  });
  afterEach(() => vi.useRealTimers());

  it("GIVEN 200 alumnos THEN la primera carga trae 50 y el scroll suma las siguientes páginas sin repetir", async () => {
    const p1 = { filas: Array.from({ length: 50 }, (_, i) => fila(i + 1)), siguiente: { nombre: "Alumno 050", id: "a50" } };
    const p2 = { filas: Array.from({ length: 50 }, (_, i) => fila(i + 51)), siguiente: null };
    const { rpc, client } = clienteFalso([p1, p2]);

    await useVistaAlumnos.getState().cargar(client, USER);
    expect(lista()!.filas).toHaveLength(50);
    expect(rpc).toHaveBeenLastCalledWith("vista_alumnos", { p_cursor: null, p_limite: 50, p_filtro: null });

    await useVistaAlumnos.getState().cargarMas(client, USER);
    expect(rpc).toHaveBeenLastCalledWith("vista_alumnos", {
      p_cursor: { nombre: "Alumno 050", id: "a50" },
      p_limite: 50,
      p_filtro: null,
    });
    expect(lista()!.filas.map((f) => f.id)).toEqual(Array.from({ length: 100 }, (_, i) => `a${i + 1}`));
    expect(lista()!.siguiente).toBeNull();

    // Sin cursor no hay más que pedir.
    await useVistaAlumnos.getState().cargarMas(client, USER);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("GIVEN se vuelve a la vista antes de que venza su frescura THEN no se vuelve a pedir; después sí", async () => {
    const { rpc, client } = clienteFalso([
      { filas: [fila(1)], siguiente: null },
      { filas: [fila(1), fila(2)], siguiente: null },
    ]);
    await useVistaAlumnos.getState().cargar(client, USER);
    vi.advanceTimersByTime(VISTA_ALUMNOS_FRESCURA_MS - 1);
    await useVistaAlumnos.getState().cargar(client, USER);
    expect(rpc).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    await useVistaAlumnos.getState().cargar(client, USER);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(lista()!.filas.map((f) => f.id)).toEqual(["a1", "a2"]);
  });

  it("la primera página leída en el servidor entra como fresca: el navegador no la repite", async () => {
    const { rpc, client } = clienteFalso([]);
    useVistaAlumnos.getState().sembrar(USER, "", { filas: [fila(1)], siguiente: { nombre: "Alumno 001", id: "a1" } });
    await useVistaAlumnos.getState().cargar(client, USER, "  ");
    expect(rpc).not.toHaveBeenCalled();
    expect(lista()!.filas.map((f) => f.id)).toEqual(["a1"]);
  });

  it("TRAMPA: la búsqueda va al servidor con su propia clave y no filtra solo lo cargado", async () => {
    const { rpc, client } = clienteFalso([
      { filas: [fila(1)], siguiente: { nombre: "Alumno 001", id: "a1" } },
      { filas: [fila(199)], siguiente: null },
    ]);
    await useVistaAlumnos.getState().cargar(client, USER);
    await useVistaAlumnos.getState().cargar(client, USER, " Zoe ");
    expect(rpc).toHaveBeenLastCalledWith("vista_alumnos", { p_cursor: null, p_limite: 50, p_filtro: { q: "Zoe" } });
    expect(lista("zoe")!.filas.map((f) => f.id)).toEqual(["a199"]);
    // La lista sin búsqueda queda como estaba.
    expect(lista()!.filas.map((f) => f.id)).toEqual(["a1"]);
  });

  it("un alta o edición de alumno en Studio da por vieja la lista: la próxima visita la pide", async () => {
    const { rpc, client } = clienteFalso([{ filas: [fila(1)], siguiente: null }, { filas: [fila(1)], siguiente: null }]);
    await useVistaAlumnos.getState().cargar(client, USER);
    useCoachStudioStore.setState({ alumnos: [...useCoachStudioStore.getState().alumnos] });
    await useVistaAlumnos.getState().cargar(client, USER);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("un error se muestra y no cuenta como lectura fresca", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { message: "caída" } })
      .mockResolvedValueOnce({ data: { filas: [fila(1)], siguiente: null }, error: null });
    const client = { rpc } as never;
    await useVistaAlumnos.getState().cargar(client, USER);
    expect(lista()!.error).toBe("caída");
    await useVistaAlumnos.getState().cargar(client, USER);
    expect(lista()!.error).toBeNull();
    expect(lista()!.filas.map((f) => f.id)).toEqual(["a1"]);
  });

  it("sin usuario no se pide ni se guarda nada", async () => {
    const { rpc, client } = clienteFalso([]);
    await useVistaAlumnos.getState().cargar(client, null);
    expect(rpc).not.toHaveBeenCalled();
    expect(useVistaAlumnos.getState().porClave).toEqual({});
  });
});
