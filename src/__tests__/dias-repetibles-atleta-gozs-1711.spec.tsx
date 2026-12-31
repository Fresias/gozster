import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1711: días repetibles en la app del alumno — Inicio, varias sesiones por semana, sync y sin conexión.
const A = "00000000-0000-4000-8000-00000000a711";
const PLAN_ID = "00000000-0000-4000-8000-000000001711";
const D1 = "00000000-0000-4000-8000-00000000d101";
const D2 = "00000000-0000-4000-8000-00000000d102";
const CORE = "00000000-0000-4000-8000-00000000d103";
const EJ = "00000000-0000-4000-8000-00000000e711";
const R1 = "00000000-0000-4000-8000-000000005001";
const R2 = "00000000-0000-4000-8000-000000005002";

type Pedido = { tipo: "rpc" | "from"; nombre: string; args?: unknown };

const mocks = vi.hoisted(() => ({
  pedidos: [] as Pedido[],
  usuario: "" as string,
  respuestaSync: null as null | ((args: unknown) => { data: unknown; error: unknown }),
  fetchPlanAlumno: vi.fn(),
  fetchSesionesRecientesAlumno: vi.fn(),
  fetchSesionEnCursoAlumno: vi.fn(),
}));

function crearCliente() {
  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: mocks.usuario } }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: { user: { id: mocks.usuario } } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
    },
    from(tabla: string) {
      mocks.pedidos.push({ tipo: "from", nombre: tabla });
      const resultado = Promise.resolve({ data: [], error: null });
      const chain: any = new Proxy(
        {},
        {
          get: (_t, k) => {
            if (k === "then") return (ok: any, ko: any) => resultado.then(ok, ko);
            if (k === "maybeSingle" || k === "single") return async () => ({ data: null, error: null });
            return () => chain;
          },
        },
      );
      return chain;
    },
    rpc: vi.fn(async (nombre: string, args?: unknown) => {
      mocks.pedidos.push({ tipo: "rpc", nombre, args });
      if (nombre === "sync_alumno" && mocks.respuestaSync) return mocks.respuestaSync(args);
      if (nombre === "sync_alumno") {
        return { data: null, error: { code: "PGRST202", message: "Could not find the function public.sync_alumno" } };
      }
      return { data: [{ usadas_semana: 0, limite_semanal: 2, racha_semanas: 0, asistencias: [] }], error: null };
    }),
    channel: vi.fn(() => ({ on() { return this; }, subscribe() { return this; } })),
    removeChannel: vi.fn(),
  };
}

const clienteRef = vi.hoisted(() => ({ current: null as any }));

vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => clienteRef.current?.[k as string] }),
}));

vi.mock("@/services/sesion-alumno-service", async (orig) => ({
  ...(await orig<typeof import("@/services/sesion-alumno-service")>()),
  fetchSesionesRecientesAlumno: (...args: unknown[]) => mocks.fetchSesionesRecientesAlumno(...args),
  fetchSesionEnCursoAlumno: (...args: unknown[]) => mocks.fetchSesionEnCursoAlumno(...args),
}));

vi.mock("@/services/alumnos-service", async (orig) => {
  const real = await orig<typeof import("@/services/alumnos-service")>();
  return {
    ...real,
    fetchPlanAlumno: (...args: unknown[]) => mocks.fetchPlanAlumno(...args),
  };
});

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { InicioMisDias } from "@/components/athlete/inicio-mis-dias";
import { calcularEstadosDias } from "@/lib/athlete-dias";
import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { resetSyncAlumno } from "@/lib/athlete/sync-alumno";
import { setStorageUser } from "@/lib/user-storage";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const MIERCOLES = new Date("2026-12-16T15:00:00-03:00");
const LUNES = "2026-12-14T18:00:00-03:00";
const MARTES = "2026-12-15T18:00:00-03:00";

function plan(repetibles: string[] = [CORE]) {
  return {
    alumnos: [{ id: A, nombre_completo: "Alumna", nivel_vista_alumno: "SIMPLE", onboarding_completado: true, peso_corporal_kg: 60, updated_at: MIERCOLES.toISOString() }],
    planes: [{ id: PLAN_ID, alumno_id: A, nombre: "Plan", estado: "ACTIVO", fecha_inicio: "2026-12-14", fecha_fin: null }],
    dias: [D1, D2, CORE].map((id, i) => ({
      id, plan_id: PLAN_ID, orden: i + 1, nombre: id === CORE ? "Core" : `Día ${i + 1}`, repetible: repetibles.includes(id),
    })),
    ejerciciosEnRutina: [D1, D2, CORE].map((dia_id, i) => ({
      id: `00000000-0000-4000-8000-00000000f10${i}`, dia_id, ejercicio_id: EJ, orden: 1, series: 1, repeticiones: "8",
      descanso_segundos: 90, rpe_objetivo: "8", es_superserie: false, grupo_superserie: null, tipo_serie: "NORMAL",
    })),
    ejercicios: [{ id: EJ, nombre: "Plancha", musculos_principales: ["Core"] }],
  } as any;
}

const store = () => useAthleteStore.getState();
const sincronizar = async (repetibles: string[], version: string, recientes: unknown[] | "sinCambios") => {
  olvidarIdentidadAlumno();
  resetSyncAlumno();
  mocks.respuestaSync = () => ({
    data: {
      plan: { version, ...plan(repetibles) },
      sesiones: recientes === "sinCambios" ? { version: "s", sinCambios: true } : { version: `s-${version}`, recientes, enCurso: [] },
      racha: { version: "r", diamantes: 0 },
    },
    error: null,
  });
  await store().cargarPlanAlumno();
};
/** Hace el día completo y vuelve al inicio, como el alumno. */
function entrenar(diaId: string) {
  store().empezarDia(diaId);
  const { id, ejercicios } = store().currentSession;
  useAthleteStore.setState({
    sessionStartedAt: Date.now(),
    currentSession: {
      ...store().currentSession,
      ejercicios: ejercicios.map((e) => ({ ...e, series: e.series.map((s) => ({ ...s, completada: true, completedAt: new Date().toISOString() })) })),
    },
  });
  store().marcarDiaCompletado(diaId, { omitirRecargaProgreso: true });
  store().volverAlInicio();
  return id;
}
const estados = () =>
  calcularEstadosDias({ dias: store().planAlumno!.dias, sesionesSemana: store().sesionesCompletadas, fechaReferencia: MIERCOLES });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(MIERCOLES);
  mocks.pedidos.length = 0;
  mocks.usuario = A;
  mocks.respuestaSync = null;
  mocks.fetchPlanAlumno.mockImplementation(async () => plan());
  mocks.fetchSesionesRecientesAlumno.mockResolvedValue([]);
  mocks.fetchSesionEnCursoAlumno.mockResolvedValue(null);
  clienteRef.current = crearCliente();
  olvidarIdentidadAlumno();
  resetSyncAlumno();
  setStorageUser(A);
  useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
  useClasesStore.setState(useClasesStore.getInitialState(), true);
  store().resetSessionToDefaults();
  useAthleteStore.setState({
    planAlumno: plan(), sesionesCompletadas: [], fechasSesionesServidor: [], historialSesiones: [], diamantesRacha: 0, versionesSync: null,
  });
});

afterEach(() => {
  vi.useRealTimers();
  setStorageUser(null);
  olvidarIdentidadAlumno();
});

describe("GOZS-1711 · varias sesiones del mismo repetible", () => {
  it("sin conexión: dos veces en la semana = dos sesiones con id propio, encoladas y sin motivo ni día sugerido", () => {
    const s1 = entrenar(CORE);
    const s2 = entrenar(CORE);
    expect(s1).not.toBe(s2);
    expect(store().sesionesCompletadas.map((s) => s.id)).toEqual([s1, s2]);
    expect(store().sesionesCompletadas.every((s) => !s.dia_sugerido_id && !s.motivo_cambio_dia)).toBe(true);
    const cabeceras = useOfflineQueueStore.getState().pendingEvents.filter((e) => /SESSION|WORKOUT_COMPLETED/.test(e.action));
    expect(new Set(cabeceras.map((e) => (e.payload as { sessionId: string }).sessionId))).toEqual(new Set([s1, s2]));
    expect(estados().diasConEstado.find((d) => d.id === CORE)?.subtitulo).toBe("Repetible · 2× esta semana");
  });

  it("GIVEN dos sesiones locales WHEN recarga y sincroniza THEN siguen siendo dos (el servidor las devuelve por id)", async () => {
    const s1 = entrenar(CORE);
    const s2 = entrenar(CORE);
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [] });
    const remotas = [s1, s2].map((id) => ({ id, dia_id: CORE, fecha: MIERCOLES.toISOString() }));
    await sincronizar([CORE], "p1", remotas);
    await sincronizar([CORE], "p2", remotas);
    expect(store().sesionesCompletadas.map((s) => s.id).sort()).toEqual([s1, s2].sort());
  });

  it("en un teléfono nuevo, las dos sesiones remotas del mismo día llegan completas", async () => {
    useOfflineQueueStore.setState({ isOnline: true });
    await sincronizar([CORE], "p1", [{ id: R1, dia_id: CORE, fecha: LUNES }, { id: R2, dia_id: CORE, fecha: MARTES }]);
    expect(estados().progreso.sesionesRepetibles).toBe(2);
  });

  it("un día hecho dos veces que pasa a repetible muestra 2× aunque el bloque de sesiones vuelva sin cambios; desmarcado, cuenta una", async () => {
    useAthleteStore.setState({ planAlumno: plan([]) });
    entrenar(CORE);
    entrenar(CORE);
    expect(estados().progreso).toMatchObject({ hechos: 1, total: 3, sesionesRepetibles: 0 });
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [] });
    await sincronizar([CORE], "p1", "sinCambios");
    expect(estados().progreso).toMatchObject({ hechos: 2, total: 3, sesionesRepetibles: 2 });
    await sincronizar([], "p2", "sinCambios");
    expect(estados().diasConEstado.find((d) => d.id === CORE)?.estado).toBe("DONE");
    expect(estados().progreso).toMatchObject({ hechos: 1, total: 3, sesionesRepetibles: 0 });
  });
});

describe("GOZS-1711 · elección de día", () => {
  it("empezar un repetible después de elegir otro día no hereda su motivo ni su sugerido", () => {
    store().elegirOtroDia(D2, "MOLESTIA", D1);
    store().empezarDia(CORE);
    expect(store().currentSession).toMatchObject({ dia_id: CORE, dia_sugerido_id: null, motivo_cambio_dia: null });
    expect(store()).toMatchObject({ motivoCambioDia: null, diaSugeridoId: null });
  });

  it("GIVEN un día elegido con motivo WHEN pasa a repetible y se recarga el plan THEN la elección se descarta", async () => {
    useAthleteStore.setState({ planAlumno: plan([]) });
    store().elegirOtroDia(CORE, "MOLESTIA", D1);
    useOfflineQueueStore.setState({ isOnline: true });
    // Una sesión preparada por loadStudentSession también limpia la elección: se mira antes de que corra.
    const vistas: (string | null)[] = [];
    const baja = useAthleteStore.subscribe((s) => { if (s.planAlumno?.dias[2]?.repetible) vistas.push(s.diaElegidoHoyId); });
    await sincronizar([CORE], "p1", []);
    baja();
    expect(vistas.length).toBeGreaterThan(0);
    expect(vistas.every((v) => v === null)).toBe(true);
    expect(store()).toMatchObject({ diaElegidoHoyId: null, motivoCambioDia: null, diaSugeridoId: null });
  });
});

describe("GOZS-1711 · Inicio", () => {
  const texto = (r: ReturnType<typeof render>) => r.container.textContent ?? "";

  it("el repetible va en «Podés repetir», fuera de «Tus días», y tocarlo empieza sin preguntar el motivo", () => {
    const r = render(<InicioMisDias />);
    const t = texto(r);
    expect(t.indexOf("Tus días")).toBeLessThan(t.indexOf("Podés repetir"));
    expect(t.indexOf("Core")).toBeGreaterThan(t.indexOf("Podés repetir"));
    expect(r.getAllByTestId(`dia-row-${CORE}`)).toHaveLength(1);
    expect(r.getByTestId("dias-repetibles").textContent).toContain("Repetible · cuando quieras");
    expect(r.getByTestId("progreso-semana").textContent).toContain("0/3");
    fireEvent.click(r.getByTestId(`dia-row-${CORE}`));
    expect(r.queryByTestId("sheet-cambiar-dia")).toBeNull();
    expect(store()).toMatchObject({ diaActivoId: CORE, diaSugeridoId: null, motivoCambioDia: null });
  });

  it("en «Hacer otro día» tiene sección propia y también va directo", () => {
    const r = render(<InicioMisDias />);
    fireEvent.click(r.getByTestId("hacer-otro-dia-btn"));
    expect(r.queryByTestId(`sheet-option-dia-${CORE}`)).toBeNull();
    fireEvent.click(r.getByTestId(`sheet-option-repetible-${CORE}`));
    expect(r.queryByTestId("seccion-motivo-cambio-dia")).toBeNull();
    expect(store().diaActivoId).toBe(CORE);
  });

  it("GIVEN la secuencia terminada y el repetible sin hacer THEN 2/3, sin «Semana completa» y nunca «Te toca hoy»", () => {
    useAthleteStore.setState({ sesionesCompletadas: [{ id: R1, dia_id: D1, fecha: LUNES }, { id: R2, dia_id: D2, fecha: MARTES }] });
    const r = render(<InicioMisDias />);
    expect(r.getByTestId("progreso-semana").textContent).toContain("2/3");
    expect(r.queryByTestId("tag-semana-completa")).toBeNull();
    expect(r.queryByTestId("tag-entrenaste-hoy")).toBeNull();
    expect(texto(r)).not.toContain("Te toca hoy");
    expect(r.getByTestId("heroe-te-toca-hoy").getAttribute("aria-label")).toBe("Próximo entrenamiento");
  });

  it("regla A: Día 1 y dos veces el repetible → 3/3 y «Semana completa», aunque falte el Día 2", () => {
    useAthleteStore.setState({
      sesionesCompletadas: [{ id: R1, dia_id: D1, fecha: LUNES }, { id: R2, dia_id: CORE, fecha: LUNES }, { id: "r3", dia_id: CORE, fecha: MARTES }],
    });
    const r = render(<InicioMisDias />);
    expect(r.getByTestId("progreso-semana").textContent).toContain("3/3");
    expect(r.getByTestId("tag-semana-completa")).toBeTruthy();
    expect(texto(r)).not.toContain("Te toca hoy");
    expect(r.getByTestId("empezar-dia-btn").textContent).toContain("Empezar Día 2");
  });

  it("todos repetibles: «Elegí tu día», sin «Te toca» y con X/N visible (regla A)", () => {
    useAthleteStore.setState({ planAlumno: plan([D1, D2, CORE]) });
    const r = render(<InicioMisDias />);
    expect(r.getByTestId("heroe-elegi-tu-dia")).toBeTruthy();
    expect(texto(r)).not.toMatch(/Te toca|0\/0|Tus días/);
    expect(r.queryByTestId("empezar-dia-btn")).toBeNull();
    expect(r.getByTestId("dias-repetibles").querySelectorAll("button")).toHaveLength(3);
    expect(r.getByTestId("progreso-semana").textContent).toContain("0/3");
  });

  it("todos repetibles: cada sesión suma al X/N visible", () => {
    useAthleteStore.setState({
      planAlumno: plan([D1, D2, CORE]),
      sesionesCompletadas: [{ id: R1, dia_id: D1, fecha: LUNES }, { id: R2, dia_id: D1, fecha: MARTES }],
    });
    const r = render(<InicioMisDias />);
    expect(r.getByTestId("progreso-semana").textContent).toContain("2/3");
  });

  it("un repetible a medio hacer ocupa el héroe con «Seguir» y no deja pisarlo con otro día", () => {
    store().empezarDia(CORE);
    const s = store().currentSession;
    const ej = s.ejercicios[0]!;
    useAthleteStore.setState({
      diaActivoId: null,
      sessionStartedAt: Date.now(),
      currentSession: { ...s, ejercicios: [{ ...ej, series: [{ ...ej.series[0]!, completada: true, completedAt: MIERCOLES.toISOString() }] }] },
    });
    const r = render(<InicioMisDias />);
    expect(r.getByTestId("empezar-dia-btn").textContent).toContain("Seguir Día 3");
    fireEvent.click(r.getByTestId(`dia-row-${D1}`));
    expect(store().currentSession.id).toBe(s.id);
    expect(r.getByTestId("toast-inicio").textContent).toContain("Terminá la sesión actual");
  });

  it("sin repetibles no aparece nada nuevo", () => {
    useAthleteStore.setState({ planAlumno: plan([]) });
    const r = render(<InicioMisDias />);
    expect(r.queryByTestId("dias-repetibles")).toBeNull();
    expect(r.queryByTestId("progreso-semana")).toBeNull();
    [D1, D2, CORE].forEach((id) => expect(r.getByTestId(`dia-row-${id}`)).toBeTruthy());
    expect(texto(r)).toContain("Te toca hoy");
  });
});
