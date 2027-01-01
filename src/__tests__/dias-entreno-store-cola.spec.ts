import { beforeEach, describe, expect, it, vi } from "vitest";

// Alumno · días y calendario: los días se guardan por la cola offline (`GUARDAR_DIAS_ENTRENO`) y llegan
// dentro de `sync_alumno`. El envío vive en `src/lib/dias-entreno-cola.ts` y la cola lo carga con
// `import()`. Acá: guardado con y sin señal, idempotencia, rechazo y qué manda cuando hay algo pendiente.

const ALUMNO = "00000000-0000-4000-8000-000000269011";
const OTRO = "00000000-0000-4000-8000-000000269012";

const m = vi.hoisted(() => ({
  upsert: vi.fn(),
  borrarEq: vi.fn(),
  tablas: [] as string[],
}));

vi.mock("@/lib/supabase/perezoso", () => {
  const client = {
    from: (tabla: string) => {
      m.tablas.push(tabla);
      return { upsert: m.upsert, delete: () => ({ eq: m.borrarEq }) };
    },
    auth: {},
  };
  return { supabaseSiCargado: () => client, obtenerSupabase: async () => client };
});

import { setStorageUser, USER_SCOPED_STORE_NAMES } from "@/lib/user-storage";
import { getRegisteredScopedStores } from "@/lib/session-store-registry";
import {
  GUARDAR_DIAS_ENTRENO_ACTION,
  diasEntrenoDe,
  diasEntrenoSinEnviar,
  hayGuardadoDiasPendiente,
  useDiasEntrenoStore,
} from "@/store/use-dias-entreno-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const LMV = { dias: [1, 3, 5], hora: "19:00" };
const MJ = { dias: [2, 4], hora: "07:30" };
const cola = () => useOfflineQueueStore.getState().pendingEvents;
const dias = () => useDiasEntrenoStore.getState();

beforeEach(() => {
  m.upsert.mockReset().mockResolvedValue({ error: null });
  m.borrarEq.mockReset().mockResolvedValue({ error: null });
  m.tablas.length = 0;
  setStorageUser(ALUMNO);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useDiasEntrenoStore.setState(useDiasEntrenoStore.getInitialState(), true);
});

describe("días de entrenamiento · guardar con señal", () => {
  it("hace un upsert por alumno con los días y la hora, sin organización ni otros campos, y vacía la cola", async () => {
    const r = await dias().guardar(ALUMNO, { dias: [5, 1, 3, 3], hora: "19:00" });

    expect(r).toBe("guardado");
    expect(m.tablas).toEqual(["alumno_dias_entreno"]);
    expect(m.upsert).toHaveBeenCalledTimes(1);
    expect(m.upsert).toHaveBeenCalledWith({ alumno_id: ALUMNO, dias: [1, 3, 5], hora: "19:00" }, { onConflict: "alumno_id" });
    expect(cola()).toHaveLength(0);
    expect(dias().elegidos).toEqual(LMV);
    expect(dias().confirmados).toEqual(LMV);
    expect(diasEntrenoSinEnviar(dias())).toBe(false);
  });

  it("quitar los días (guardar sin ninguno) borra la fila del alumno", async () => {
    await dias().guardar(ALUMNO, LMV);
    const r = await dias().guardar(ALUMNO, null);

    expect(r).toBe("guardado");
    expect(m.borrarEq).toHaveBeenCalledWith("alumno_id", ALUMNO);
    expect(dias().elegidos).toBeNull();
    expect(dias().confirmados).toBeNull();
    expect(cola()).toHaveLength(0);
  });

  it("una elección inválida no se encola ni se envía", async () => {
    expect(await dias().guardar(ALUMNO, { dias: [1], hora: "19:10" })).toBe("rechazado");
    expect(await dias().guardar(ALUMNO, { dias: [], hora: "19:00" })).toBe("rechazado");
    expect(cola()).toHaveLength(0);
    expect(m.upsert).not.toHaveBeenCalled();
    expect(dias().elegidos).toBeNull();
  });
});

describe("días de entrenamiento · sin señal", () => {
  it("queda guardado en el teléfono y en la cola; al volver la señal viaja y la cola se vacía", async () => {
    useOfflineQueueStore.setState({ isOnline: false });
    const r = await dias().guardar(ALUMNO, LMV);

    expect(r).toBe("en_cola");
    expect(m.upsert).not.toHaveBeenCalled();
    expect(dias().elegidos).toEqual(LMV);
    expect(dias().confirmados).toBeNull();
    expect(diasEntrenoSinEnviar(dias())).toBe(true);
    expect(hayGuardadoDiasPendiente()).toBe(true);
    expect(cola().map((e) => e.action)).toEqual([GUARDAR_DIAS_ENTRENO_ACTION]);
    expect(cola()[0]!.payload).toEqual({ alumnoId: ALUMNO, dias: [1, 3, 5], hora: "19:00" });

    useOfflineQueueStore.setState({ isOnline: true });
    await useOfflineQueueStore.getState().flushQueue();

    expect(m.upsert).toHaveBeenCalledWith({ alumno_id: ALUMNO, dias: [1, 3, 5], hora: "19:00" }, { onConflict: "alumno_id" });
    expect(cola()).toHaveLength(0);
    expect(dias().confirmados).toEqual(LMV);
    expect(diasEntrenoSinEnviar(dias())).toBe(false);
  });

  it("guardar varias veces sin señal deja un solo evento: viaja el último", async () => {
    useOfflineQueueStore.setState({ isOnline: false });
    await dias().guardar(ALUMNO, LMV);
    await dias().guardar(ALUMNO, MJ);
    await dias().guardar(ALUMNO, { dias: [6], hora: "10:00" });

    expect(cola()).toHaveLength(1);
    expect(cola()[0]!.payload).toEqual({ alumnoId: ALUMNO, dias: [6], hora: "10:00" });

    useOfflineQueueStore.setState({ isOnline: true });
    await useOfflineQueueStore.getState().flushQueue();
    expect(m.upsert).toHaveBeenCalledTimes(1);
    expect(m.upsert.mock.calls[0]![0]).toEqual({ alumno_id: ALUMNO, dias: [6], hora: "10:00" });
  });

  it("guardar y después quitar sin señal manda solo el borrado", async () => {
    useOfflineQueueStore.setState({ isOnline: false });
    await dias().guardar(ALUMNO, LMV);
    await dias().guardar(ALUMNO, null);
    useOfflineQueueStore.setState({ isOnline: true });
    await useOfflineQueueStore.getState().flushQueue();

    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.borrarEq).toHaveBeenCalledTimes(1);
  });

  it("un error de red deja el evento en la cola para reintentar, con lo elegido a la vista", async () => {
    m.upsert.mockResolvedValue({ error: { message: "Failed to fetch" } });
    const r = await dias().guardar(ALUMNO, LMV);

    expect(r).toBe("en_cola");
    expect(cola().map((e) => e.action)).toEqual([GUARDAR_DIAS_ENTRENO_ACTION]);
    expect(dias().elegidos).toEqual(LMV);
    expect(useOfflineQueueStore.getState().syncError).toBeNull();
  });
});

describe("días de entrenamiento · idempotencia", () => {
  it("reenviar el mismo evento (respuesta perdida) repite el mismo upsert: una fila por alumno, mismo estado", async () => {
    const evento = { id: "ev-dias-1", action: GUARDAR_DIAS_ENTRENO_ACTION, payload: { alumnoId: ALUMNO, dias: [1, 3, 5], hora: "19:00" } };
    useDiasEntrenoStore.setState({ usuario: ALUMNO, elegidos: LMV });
    for (let i = 0; i < 2; i++) {
      useOfflineQueueStore.getState().enqueueEvent(evento);
      await useOfflineQueueStore.getState().flushQueue();
    }

    expect(m.upsert).toHaveBeenCalledTimes(2);
    expect(m.upsert.mock.calls[0]).toEqual(m.upsert.mock.calls[1]);
    expect(m.upsert.mock.calls[0]![1]).toEqual({ onConflict: "alumno_id" });
    expect(cola()).toHaveLength(0);
    expect(dias().confirmados).toEqual(LMV);
  });
});

describe("días de entrenamiento · rechazo del servidor", () => {
  it("un rechazo por permisos (42501) vuelve a lo último confirmado, avisa y no deja nada en la cola", async () => {
    await dias().guardar(ALUMNO, LMV);
    m.upsert.mockResolvedValue({ error: { code: "42501", message: "new row violates row-level security policy" } });
    const r = await dias().guardar(ALUMNO, MJ);

    expect(r).toBe("rechazado");
    expect(dias().elegidos).toEqual(LMV);
    expect(dias().version).toBeNull();
    expect(cola()).toHaveLength(0);
    expect(useOfflineQueueStore.getState().syncError).toBe("No pudimos guardar tus días de entrenamiento.");
  });

  it("si la tabla todavía no está desplegada se descarta sin reintentar: no frena el resto de la cola", async () => {
    m.upsert.mockResolvedValue({ error: { code: "PGRST205", message: "Could not find the table" } });
    useOfflineQueueStore.setState({ isOnline: false });
    await dias().guardar(ALUMNO, LMV);
    useOfflineQueueStore.getState().enqueueEvent({ id: "despues", action: "ACCION_LOCAL_SIN_DESTINO", payload: {} });
    useOfflineQueueStore.setState({ isOnline: true });
    await useOfflineQueueStore.getState().flushQueue();

    expect(cola()).toHaveLength(0);
    expect(dias().elegidos).toBeNull();
  });

  it("un evento con datos rotos se descarta sin llamar al servidor", async () => {
    for (const payload of [
      { alumnoId: "no-es-uuid", dias: [1], hora: "19:00" },
      { alumnoId: ALUMNO, dias: [9], hora: "19:00" },
      { alumnoId: ALUMNO, dias: [1], hora: "25:00" },
      { alumnoId: ALUMNO, dias: "lunes", hora: "19:00" },
    ]) {
      useOfflineQueueStore.getState().enqueueEvent({ id: `roto-${JSON.stringify(payload)}`, action: GUARDAR_DIAS_ENTRENO_ACTION, payload });
    }
    await useOfflineQueueStore.getState().flushQueue();

    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.borrarEq).not.toHaveBeenCalled();
    expect(cola()).toHaveLength(0);
  });
});

describe("días de entrenamiento · bloque de sync_alumno", () => {
  it("aplica lo que manda el servidor y guarda su versión para este alumno", () => {
    dias().aplicarBloque(ALUMNO, { version: "v1", elegidos: { dias: [5, 1, 3], hora: "19:00" } });
    expect(dias()).toMatchObject({ usuario: ALUMNO, elegidos: LMV, confirmados: LMV, version: "v1" });
    expect(diasEntrenoDe(dias(), ALUMNO)).toEqual(LMV);

    dias().aplicarBloque(ALUMNO, { version: "v2", elegidos: null });
    expect(dias()).toMatchObject({ usuario: ALUMNO, elegidos: null, confirmados: null, version: "v2" });
  });

  it("«sin cambios» conserva lo guardado; si la versión no es la suya, la olvida para pedir el bloque entero", () => {
    dias().aplicarBloque(ALUMNO, { version: "v1", elegidos: LMV });
    dias().aplicarBloque(ALUMNO, { version: "v1", sinCambios: true });
    expect(dias()).toMatchObject({ elegidos: LMV, version: "v1" });

    dias().aplicarBloque(ALUMNO, { version: "otra", sinCambios: true });
    expect(dias()).toMatchObject({ elegidos: LMV, version: null });
  });

  it("lo que llega mal formado no rompe: queda sin días", () => {
    dias().aplicarBloque(ALUMNO, { version: "v1", elegidos: { dias: [9], hora: "19:00" } });
    expect(dias().elegidos).toBeNull();
  });

  it("TRAMPA: con un guardado en la cola, lo del servidor no pisa lo del teléfono ni deja su versión", async () => {
    dias().aplicarBloque(ALUMNO, { version: "v1", elegidos: LMV });
    useOfflineQueueStore.setState({ isOnline: false });
    await dias().guardar(ALUMNO, MJ);

    dias().aplicarBloque(ALUMNO, { version: "v1", elegidos: LMV });
    dias().aplicarBloque(ALUMNO, { version: "v1", sinCambios: true });

    expect(dias()).toMatchObject({ elegidos: MJ, confirmados: LMV, version: null });
  });

  it("los días de un alumno no se le muestran a otro", () => {
    dias().aplicarBloque(ALUMNO, { version: "v1", elegidos: LMV });
    expect(diasEntrenoDe(dias(), OTRO)).toBeNull();
    expect(diasEntrenoDe(dias(), null)).toBeNull();
  });
});

describe("días de entrenamiento · almacenamiento por usuario", () => {
  it("se guarda con clave por usuario, se purga al salir y se reinicia al cambiar de sesión", () => {
    expect(USER_SCOPED_STORE_NAMES).toContain("gozster-dias-entreno");
    const registrado = getRegisteredScopedStores().find((s) => s.id === "dias-entreno");
    expect(registrado).toBeDefined();

    dias().aplicarBloque(ALUMNO, { version: "v1", elegidos: LMV });
    dias().abrirHoja();
    expect(dias().uidCalendario).toMatch(/^[0-9a-f-]{36}$/);
    registrado!.reset();
    expect(dias()).toMatchObject({ usuario: null, elegidos: null, confirmados: null, version: null, uidCalendario: null, hojaAbierta: false });
  });

  it("solo persiste los días, su versión y el identificador del calendario (nada efímero)", () => {
    const guardado = useDiasEntrenoStore.persist.getOptions().partialize!({
      ...dias(),
      usuario: ALUMNO,
      elegidos: LMV,
      hojaAbierta: true,
      hojaAbiertaEn: "2027-01-04T13:00:00.000Z",
      resultados: { x: "guardado" },
    });
    expect(Object.keys(guardado as object).sort()).toEqual(["confirmados", "elegidos", "uidCalendario", "usuario", "version"]);
  });

  it("abrir la hoja fija la fecha de apertura y reutiliza el identificador del calendario; no es el id del alumno", () => {
    dias().abrirHoja();
    const { uidCalendario, hojaAbiertaEn } = dias();
    expect(dias().hojaAbierta).toBe(true);
    expect(Number.isNaN(new Date(hojaAbiertaEn!).getTime())).toBe(false);
    expect(uidCalendario).not.toBe(ALUMNO);
    dias().cerrarHoja();
    dias().abrirHoja();
    expect(dias().uidCalendario).toBe(uidCalendario);
  });
});
