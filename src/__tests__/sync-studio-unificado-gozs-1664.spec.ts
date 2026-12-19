/**
 * GOZS-1664: `sync_studio` se pide una vez por ráfaga. Pedidos simultáneos reutilizan la promesa en
 * vuelo, los que llegan dentro de la ventana reciben la última respuesta, y un pedido `fresco` (tras
 * una escritura) siempre sale y trae las versiones nuevas.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  olvidarSyncStudioUnificado,
  pedirSyncStudio,
  VENTANA_UNIFICACION_MS,
  type RespuestaRpcSyncStudio,
} from "@/lib/sync-studio-unificado";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { refrescarStoresTambienEntrena } from "@/components/coach/tambien-entrena-dialog";

const supa = vi.hoisted(() => ({ cliente: null as unknown }));
vi.mock("@/lib/supabase/perezoso", () => ({
  supabaseSiCargado: () => supa.cliente,
  obtenerSupabase: async () => supa.cliente,
}));

interface Pendiente {
  args: unknown;
  resolver: (r: RespuestaRpcSyncStudio) => void;
  rechazar: (e: unknown) => void;
}

/** Cliente con RPC controlable: cada llamada queda pendiente hasta que el test la resuelve. */
function crearCliente() {
  const pendientes: Pendiente[] = [];
  const rpc = vi.fn((_nombre: "sync_studio", args: { p_versiones: never }) => {
    return new Promise<RespuestaRpcSyncStudio>((resolver, rechazar) => {
      pendientes.push({ args, resolver, rechazar });
    });
  });
  return { cliente: { rpc }, rpc, pendientes };
}

const V1 = { directorio: "v1", perfil: "p1" };
const respuesta = (version: string): RespuestaRpcSyncStudio => ({
  data: { sin_cambios: false, versiones: { directorio: version }, bloques: { directorio_p1: { filas: [version] } } },
  error: null,
});

beforeEach(() => {
  vi.useFakeTimers();
  olvidarSyncStudioUnificado();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GOZS-1664 · pedirSyncStudio", () => {
  it("15 pedidos simultáneos con las mismas versiones: 1 sola llamada y todos reciben la misma respuesta", async () => {
    const { cliente, rpc, pendientes } = crearCliente();
    const pedidos = Array.from({ length: 15 }, () => pedirSyncStudio(cliente, { ...V1 }));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("sync_studio", { p_versiones: V1 });

    pendientes[0]!.resolver(respuesta("v2"));
    const resultados = await Promise.all(pedidos);
    expect(new Set(resultados).size).toBe(1);
    expect(resultados[0]).toEqual(respuesta("v2"));
  });

  it("el orden de las claves no cambia la unificación", async () => {
    const { cliente, rpc } = crearCliente();
    void pedirSyncStudio(cliente, { perfil: "p1", directorio: "v1" });
    void pedirSyncStudio(cliente, { directorio: "v1", perfil: "p1" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("foco o cambio de ruta dentro de la ventana: reusa la respuesta; pasada la ventana, sale otra llamada", async () => {
    const { cliente, rpc, pendientes } = crearCliente();
    const primera = pedirSyncStudio(cliente, V1);
    pendientes[0]!.resolver(respuesta("v2"));
    await primera;

    vi.advanceTimersByTime(VENTANA_UNIFICACION_MS - 1);
    await expect(pedirSyncStudio(cliente, V1)).resolves.toEqual(respuesta("v2"));
    expect(rpc).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    void pedirSyncStudio(cliente, V1);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("con otras versiones sale su propio viaje (la respuesta depende de lo que ya tiene)", async () => {
    const { cliente, rpc } = crearCliente();
    void pedirSyncStudio(cliente, V1);
    void pedirSyncStudio(cliente, { directorio: "v2", perfil: "p1" });
    void pedirSyncStudio(cliente, null);
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it("fresco tras una escritura: espera al pedido en vuelo, sale después y trae las versiones nuevas", async () => {
    const { cliente, rpc, pendientes } = crearCliente();
    const enVuelo = pedirSyncStudio(cliente, V1);
    const fresco = pedirSyncStudio(cliente, V1, { fresco: true });
    // Todavía no salió: el pedido en vuelo puede haber leído antes de la escritura.
    expect(rpc).toHaveBeenCalledTimes(1);

    pendientes[0]!.resolver(respuesta("v1-antes-de-escribir"));
    await enVuelo;
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    pendientes[1]!.resolver(respuesta("v2-con-la-escritura"));
    await expect(fresco).resolves.toEqual(respuesta("v2-con-la-escritura"));

    // Y un pedido normal posterior dentro de la ventana recibe lo nuevo, no la respuesta vieja.
    await expect(pedirSyncStudio(cliente, V1)).resolves.toEqual(respuesta("v2-con-la-escritura"));
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("fresco dentro de la ventana no reutiliza la respuesta reciente", async () => {
    const { cliente, rpc, pendientes } = crearCliente();
    const primera = pedirSyncStudio(cliente, V1);
    pendientes[0]!.resolver(respuesta("v1"));
    await primera;
    void pedirSyncStudio(cliente, V1, { fresco: true });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("un error no se guarda: el próximo pedido vuelve a llamar", async () => {
    const { cliente, rpc, pendientes } = crearCliente();
    const conError = pedirSyncStudio(cliente, V1);
    pendientes[0]!.resolver({ data: null, error: { message: "timeout" } });
    await conError;
    const conExcepcion = pedirSyncStudio(cliente, V1);
    expect(rpc).toHaveBeenCalledTimes(2);

    pendientes[1]!.rechazar(new Error("red"));
    await expect(conExcepcion).rejects.toThrow("red");
    void pedirSyncStudio(cliente, V1);
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it("cambio de cuenta: olvidar descarta el pedido en vuelo y la respuesta reciente", async () => {
    const { cliente, rpc, pendientes } = crearCliente();
    void pedirSyncStudio(cliente, V1);
    olvidarSyncStudioUnificado();
    void pedirSyncStudio(cliente, V1);
    expect(rpc).toHaveBeenCalledTimes(2);

    pendientes[1]!.resolver(respuesta("cuenta-b"));
    pendientes[0]!.resolver(respuesta("cuenta-a"));
    await Promise.resolve();
    olvidarSyncStudioUnificado();
    void pedirSyncStudio(cliente, V1);
    expect(rpc).toHaveBeenCalledTimes(3);
  });
});

describe("GOZS-1664 · useCoachStudioStore.sincronizarStudio sobre el unificador", () => {
  const fila = (id: string, nombre: string) => ({ id, nombre_completo: nombre, rol: "ALUMNO" });
  const respuestaDirectorio = (version: string, filas: unknown[]): RespuestaRpcSyncStudio => ({
    data: { sin_cambios: false, versiones: { directorio: version }, bloques: { directorio_p1: { filas, siguiente: null } } },
    error: null,
  });

  beforeEach(() => {
    useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
    useCoachStudioStore.setState({ syncVersiones: { directorio: "v1" } });
  });

  it("varios componentes piden sincronizar a la vez: 1 llamada y el store queda con la respuesta", async () => {
    const { cliente, rpc, pendientes } = crearCliente();
    supa.cliente = cliente;
    const { sincronizarStudio } = useCoachStudioStore.getState();
    const pedidos = [sincronizarStudio(), sincronizarStudio(), sincronizarStudio()];
    await vi.waitFor(() => expect(pendientes).toHaveLength(1));
    expect(rpc).toHaveBeenCalledTimes(1);

    pendientes[0]!.resolver(respuestaDirectorio("v2", [fila("a1", "Ana")]));
    await Promise.all(pedidos);
    expect(useCoachStudioStore.getState().alumnos.map((a) => a.id)).toEqual(["a1"]);
    expect(useCoachStudioStore.getState().syncVersiones?.directorio).toBe("v2");
  });

  it("TRAMPA · tras guardar «También entrena» con un sync en vuelo, el sync posterior trae las versiones nuevas", async () => {
    const { cliente, rpc, pendientes } = crearCliente();
    supa.cliente = cliente;
    // Sync del arranque en vuelo (leyó antes de la escritura).
    const arranque = useCoachStudioStore.getState().sincronizarStudio();
    await vi.waitFor(() => expect(pendientes).toHaveLength(1));
    // Se guarda y se refresca: no puede quedarse con la respuesta del arranque.
    const refresco = refrescarStoresTambienEntrena();

    pendientes[0]!.resolver(respuestaDirectorio("v1", [fila("a1", "Ana")]));
    await arranque;
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    pendientes[1]!.resolver(respuestaDirectorio("v2", [fila("a1", "Ana (también entrena)")]));
    await refresco;

    const estado = useCoachStudioStore.getState();
    expect(estado.syncVersiones?.directorio).toBe("v2");
    expect(estado.alumnos.map((a) => a.nombre_completo)).toEqual(["Ana (también entrena)"]);
  });
});
