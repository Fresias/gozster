import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1495: cuestionario inicial obligatorio. Gate en la Athlete App, ficha en Studio y pedido en el alta.

const sb = vi.hoisted(() => ({
  upserts: [] as Array<{ tabla: string; fila: Record<string, unknown>; opts?: Record<string, unknown> }>,
  servidor: null as Record<string, unknown> | null,
  /** Respuesta de maybeSingle por tabla (si no está, se usa `servidor`). */
  porTabla: {} as Record<string, Record<string, unknown> | null>,
}));

vi.mock("@/lib/supabase/client", () => {
  const consulta = (tabla: string) => {
    const q: Record<string, unknown> = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: tabla in sb.porTabla ? sb.porTabla[tabla] : sb.servidor, error: null }),
    };
    return q;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-000000001495" } } }) },
      from: (tabla: string) => ({
        ...consulta(tabla),
        upsert: async (fila: Record<string, unknown>, opts?: Record<string, unknown>) => {
          sb.upserts.push({ tabla, fila, opts });
          return { data: null, error: null };
        },
      }),
      rpc: async () => ({ data: null, error: null }),
    },
  };
});

vi.mock("@/lib/supabase/browser", () => ({
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANON_KEY: "anon",
  createClient: () => ({ from: () => ({ select: () => Promise.resolve({ data: [], error: null }) }) }),
}));
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/athlete",
  useSearchParams: () => new URLSearchParams(),
}));

// SSR (React 19): los hooks de Zustand leen getState() para reflejar el estado del test.
const { comoHook } = vi.hoisted(() => ({
  comoHook: <T extends { getState: () => unknown }>(store: T) =>
    Object.assign((sel?: (s: any) => unknown) => (typeof sel === "function" ? sel(store.getState()) : store.getState()), store),
}));
vi.mock("@/store/use-athlete-store", async (orig) => {
  const mod = await orig<typeof import("@/store/use-athlete-store")>();
  return { ...mod, useAthleteStore: comoHook(mod.useAthleteStore) };
});
vi.mock("@/store/use-offline-queue", async (orig) => {
  const mod = await orig<typeof import("@/store/use-offline-queue")>();
  return { ...mod, useOfflineQueueStore: comoHook(mod.useOfflineQueueStore) };
});

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { CuestionarioInicialGate } from "@/components/athlete/cuestionario-inicial-gate";
import { debeOcultarNavegacion } from "@/components/athlete/athlete-shell";
import { StudentDetail } from "@/components/coach/student-detail";
import { persistirDatosPostAlta, type DatosPostAlta } from "@/components/coach/invite-student-modal";
import { fetchAlumnosParaAgenda } from "@/services/alumnos-service";
import { useAthleteStore } from "@/store/use-athlete-store";
import { resetBackoffCola, useOfflineQueueStore } from "@/store/use-offline-queue";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { validarCuestionario, RESPUESTAS_VACIAS } from "@/lib/cuestionario-inicial";
import type { AlumnoCuestionarioInicial, Perfil } from "@/types/database.types";

const ALUMNO = "00000000-0000-4000-8000-000000001495";

/** Drena microtareas (efectos async, store y cola) sin esperas de tiempo. */
const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

function alumnoConPedido(requerido: boolean) {
  useAthleteStore.setState({
    onboardingCompletado: true,
    cuestionarioInicial: null,
    currentSession: { ...useAthleteStore.getState().currentSession, studentId: ALUMNO },
    planAlumno: {
      alumnos: [{ id: ALUMNO, nombre_completo: "Alumna Real", cuestionario_requerido: requerido }],
      planes: [],
      dias: [],
      ejerciciosEnRutina: [],
      ejercicios: [],
    } as any,
  });
}

/** Contesta las cinco preguntas (lesiones sí/no y, opcionalmente, una zona). */
function contestar(r: ReturnType<typeof render>, opciones: { lesiones: "si" | "no"; zona?: string }) {
  fireEvent.click(r.getByTestId("opt-objetivo-Fuerza"));
  fireEvent.click(r.getByTestId("opt-experiencia-MAS_2_ANOS"));
  fireEvent.click(r.getByTestId("opt-dias-3"));
  fireEvent.click(r.getByTestId("opt-minutos-60"));
  fireEvent.click(r.getByTestId(`opt-lesiones-${opciones.lesiones}`));
  if (opciones.zona) fireEvent.click(r.getByTestId(`opt-zona-${opciones.zona}`));
  fireEvent.click(r.getByTestId("opt-lugar-GYM"));
}

const enviar = (r: ReturnType<typeof render>) =>
  (r.container.querySelector("form") as any).__reactProps.onSubmit({ preventDefault: () => {} });

describe("GOZS-1495 · Athlete App: cuestionario bloqueante", () => {
  beforeEach(() => {
    sb.upserts.length = 0;
    sb.servidor = null;
    resetBackoffCola();
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  });
  afterEach(() => vi.restoreAllMocks());

  it("GIVEN el coach lo pidió WHEN el alumno entra THEN ve el cuestionario bloqueante y la navegación se oculta", async () => {
    alumnoConPedido(true);
    const r = render(<CuestionarioInicialGate />);
    await flush();
    const gate = r.getByTestId("cuestionario-gate");
    expect(gate.getAttribute("role")).toBe("dialog");
    expect(gate.getAttribute("aria-modal")).toBe("true");
    expect(r.getByTestId("cuestionario-obligatorio-badge")).toBeTruthy();
    expect(r.queryByTestId("cuestionario-opcional-badge")).toBeNull();
    const nav = {
      pathname: "/athlete/historial",
      onboardingCompletado: true,
      diaActivoId: null,
      ejercicioAbiertoId: null,
      cierreAbierto: false,
      cuestionarioAbierto: false,
    };
    expect(debeOcultarNavegacion({ ...nav, cuestionarioPendiente: true })).toBe(true);
    expect(debeOcultarNavegacion({ ...nav, cuestionarioPendiente: false })).toBe(false);
  });

  it("GIVEN el coach no lo pidió THEN el alumno usa la app normalmente (sin gate)", async () => {
    alumnoConPedido(false);
    const r = render(<CuestionarioInicialGate />);
    await flush();
    expect(r.queryByTestId("cuestionario-gate")).toBeNull();
  });

  it("GIVEN 'Lesiones: sí' WHEN intenta enviar sin zona THEN se le pide la zona y no se envía nada", async () => {
    alumnoConPedido(true);
    const r = render(<CuestionarioInicialGate />);
    await flush();
    contestar(r, { lesiones: "si" });
    await enviar(r);
    await flush();
    expect(r.getByTestId("cuestionario-error-zonas").textContent).toContain("zona del cuerpo");
    expect(sb.upserts).toHaveLength(0);
    expect(useAthleteStore.getState().cuestionarioInicial).toBeNull();
    expect(r.getByTestId("cuestionario-gate")).toBeTruthy();
  });

  it("un campo sin elegir no se toma como respuesta (vacío ≠ 0)", () => {
    const errores = validarCuestionario(RESPUESTAS_VACIAS);
    expect(Object.keys(errores).sort()).toEqual(["dias", "experiencia", "lesiones", "lugar", "minutos", "objetivo"]);
    expect(validarCuestionario({ ...RESPUESTAS_VACIAS, objetivo: "Otro", experiencia: "NUNCA", dias: 2, minutos: 30, tieneLesiones: false, lugar: "OTRO" }))
      .toEqual({ objetivoDetalle: "Contanos cuál es tu objetivo.", lugarDetalle: "Contanos dónde entrenás." });
  });

  it("GIVEN respuestas completas WHEN envía online THEN se inserta una sola vez (DO NOTHING) y el bloqueo se levanta", async () => {
    alumnoConPedido(true);
    const r = render(<CuestionarioInicialGate />);
    await flush();
    contestar(r, { lesiones: "si", zona: "RODILLA" });
    fireEvent.change(r.getByTestId("input-molestias"), { target: { value: "Menisco operado" } });
    await enviar(r);
    await flush();

    expect(sb.upserts).toHaveLength(1);
    expect(sb.upserts[0]).toMatchObject({
      tabla: "alumno_cuestionario_inicial",
      opts: { onConflict: "alumno_id", ignoreDuplicates: true },
      fila: {
        alumno_id: ALUMNO,
        objetivo_principal: "Fuerza",
        dias_disponibles_semana: 3,
        minutos_por_sesion: 60,
        tiene_lesiones: true,
        zonas_lesion: ["RODILLA"],
        molestias_o_lesiones_previas: "Menisco operado",
        lugar_entrenamiento: "GYM",
      },
    });
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
    r.rerender(<CuestionarioInicialGate />);
    expect(r.queryByTestId("cuestionario-gate")).toBeNull();
  });

  it("trampa: un segundo envío desde la app no reescribe lo enviado", async () => {
    alumnoConPedido(true);
    await useAthleteStore.getState().saveCuestionarioInicial({ objetivo_principal: "Fuerza", tiene_lesiones: false });
    await useAthleteStore.getState().saveCuestionarioInicial({ objetivo_principal: "Hipertrofia", tiene_lesiones: false });
    expect(sb.upserts).toHaveLength(1);
    expect(useAthleteStore.getState().cuestionarioInicial?.objetivo_principal).toBe("Fuerza");
  });

  it("trampa offline: lo completa sin señal, el bloqueo se levanta y al volver la conexión se sincroniza sin pedirlo de nuevo", async () => {
    alumnoConPedido(true);
    useOfflineQueueStore.setState({ isOnline: false });
    const r = render(<CuestionarioInicialGate />);
    await flush();
    contestar(r, { lesiones: "no" });
    await enviar(r);
    await flush();

    expect(sb.upserts).toHaveLength(0);
    expect(useOfflineQueueStore.getState().pendingEvents.map((e) => e.action)).toEqual(["UPSERT_CUESTIONARIO_INICIAL"]);
    r.rerender(<CuestionarioInicialGate />);
    expect(r.queryByTestId("cuestionario-gate")).toBeNull();

    useOfflineQueueStore.setState({ isOnline: true });
    await useOfflineQueueStore.getState().flushQueue();
    await flush();
    expect(sb.upserts).toHaveLength(1);
    expect(sb.upserts[0]).toMatchObject({
      opts: { onConflict: "alumno_id", ignoreDuplicates: true },
      fila: { alumno_id: ALUMNO, tiene_lesiones: false, zonas_lesion: [], lugar_entrenamiento: "GYM" },
    });
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);

    // El servidor todavía puede no devolver la fila: la lectura vacía no vuelve a bloquear.
    sb.servidor = null;
    const r2 = render(<CuestionarioInicialGate />);
    await flush();
    expect(r2.queryByTestId("cuestionario-gate")).toBeNull();
  });
});

describe("GOZS-1495 · Studio: ficha y alta", () => {
  const alumno = {
    id: ALUMNO,
    nombre_completo: "Alumna Real",
    email: "alumna.real@ficticio.ar",
    telefono: null,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: null,
    fecha_baja: null,
    fecha_vencimiento_cuota: null,
    ultimo_entreno_at: null,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  } as Perfil;

  /** Sin `cuestionario` la ficha lo lee de la base, como en Studio real. */
  const ficha = (a: Perfil, cuestionario?: AlumnoCuestionarioInicial | null) =>
    render(
      <StudentDetail
        alumno={a}
        activeTab="rutina_actual"
        onTabChange={vi.fn()}
        onBack={vi.fn()}
        rutinaActiva={null}
        historialPlanes={[]}
        dias={[]}
        ejerciciosEnRutina={[]}
        ejerciciosCatalogo={[]}
        onOpenHistoricalLoads={vi.fn()}
        onClonarUltimaRutina={vi.fn().mockResolvedValue(null)}
        isOffline={false}
        cuestionario={cuestionario}
      />,
    );

  beforeEach(() => {
    useCoachStudioStore.setState({ isLiveDatabase: true });
    sb.servidor = null;
    sb.porTabla = {};
  });

  it("GIVEN el alumno lo envió WHEN el coach abre su ficha THEN ve las respuestas (solo lectura)", async () => {
    const r = ficha(alumno, {
      id: "c1",
      alumno_id: ALUMNO,
      objetivo_principal: "Otro",
      objetivo_detalle: "Correr una maratón",
      experiencia_previa: null,
      experiencia_nivel: "DE_6_MESES_A_2_ANOS",
      entrena_fuerza_actualmente: true,
      experiencia_disciplina: null,
      dias_disponibles_semana: 4,
      minutos_por_sesion: 75,
      tiene_lesiones: true,
      zonas_lesion: ["RODILLA", "LUMBAR"],
      molestias_o_lesiones_previas: "Menisco operado",
      equipamiento_disponible: null,
      lugar_entrenamiento: "CASA",
      lugar_detalle: null,
      respuestas_extra: {},
      completado_at: "2026-12-10T10:00:00Z",
      updated_at: "2026-12-10T10:00:00Z",
    });
    await flush();
    expect(r.getByTestId("coach-cuestionario-badge-completado")).toBeTruthy();
    expect(r.getByTestId("coach-cuestionario-objetivo").textContent).toBe("Otro: Correr una maratón");
    expect(r.getByTestId("coach-cuestionario-dias").textContent).toBe("4 días por semana · 75 min por sesión");
    expect(r.getByTestId("coach-cuestionario-molestias").textContent).toBe("Rodilla, Zona lumbar — Menisco operado");
    expect(r.getByTestId("coach-cuestionario-lugar").textContent).toBe("Casa");
    expect(r.queryByTestId("btn-editar-cuestionario")).toBeNull();
  });

  it("pedido y sin enviar: la ficha lo muestra como pendiente pedido en el alta", async () => {
    const r = ficha({ ...alumno, cuestionario_requerido: true } as Perfil, null);
    await flush();
    expect(r.getByTestId("coach-cuestionario-badge-pendiente").textContent).toContain("pedido en el alta");
    expect(r.getByTestId("coach-cuestionario-empty").textContent).toContain("no lo deja avanzar");
  });

  it.each([
    [true, "Pendiente (pedido en el alta)"],
    [false, "Pendiente (Opcional)"],
  ])(
    "QA ronda 1: el alumno llega del dataset de Studio sin la bandera; la ficha la toma de ficha_alumno (pedido = %s)",
    async (pedido, badge) => {
      // Igual que obtener_dataset_studio / vista_alumnos: el Perfil no trae cuestionario_requerido.
      // OPT-03: la bandera del perfil llega en el bloque `cuestionario_requerido` de `ficha_alumno`.
      useCoachStudioStore.setState({
        fichaAlumno: {
          [ALUMNO]: { estado: "listo", cuestionario: null, cuestionarioRequerido: pedido, siguiente: null },
        },
      });
      const r = ficha(alumno);
      await flush();
      expect(r.getByTestId("coach-cuestionario-badge-pendiente").textContent).toBe(badge);
    },
  );

  it("QA ronda 1: fetchAlumnosParaAgenda proyecta cuestionario_requerido de perfiles", async () => {
    const selects: string[] = [];
    const builder = (tabla: string): any => {
      let columnas = "";
      const q: any = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") {
              const fila = { id: ALUMNO, nombre_completo: "Alumna Real", rol: "ALUMNO", cuestionario_requerido: true };
              const data =
                tabla === "perfiles"
                  ? [Object.fromEntries(Object.entries(fila).filter(([k]) => columnas.split(/,\s*/).includes(k)))]
                  : [];
              return (ok: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok);
            }
            if (prop === "select") {
              return (c: string) => {
                columnas = c ?? "";
                if (tabla === "perfiles") selects.push(columnas);
                return q;
              };
            }
            return () => q;
          },
        },
      );
      return q;
    };
    const cliente = {
      auth: { getUser: async () => ({ data: { user: { id: "c0ac0000-0000-4000-8000-000000000001" } } }) },
      from: (tabla: string) => builder(tabla),
    } as any;
    const dataset = await fetchAlumnosParaAgenda(cliente, { userRol: "ADMIN" });
    expect(selects.some((c) => c.split(/,\s*/).includes("cuestionario_requerido"))).toBe(true);
    expect(dataset.alumnos.find((a) => a.id === ALUMNO)?.cuestionario_requerido).toBe(true);
  });

  it.each([
    [true, { cuestionario_requerido: true }],
    [false, {}],
  ])("alta con 'pedir cuestionario' = %s guarda la bandera en el perfil del alumno", async (pedir, esperado) => {
    // GOZS-1656 (OPT-08): el perfil del alta se guarda con la RPC `actualizar_perfil_alumno`.
    const updates: Array<{ fila: Record<string, unknown>; id: string }> = [];
    const cliente = {
      rpc: async (nombre: string, args: { p_alumno_id: string; p_cambios: { perfil?: Record<string, unknown> } }) => {
        if (nombre === "actualizar_perfil_alumno" && args.p_cambios.perfil) {
          updates.push({ fila: args.p_cambios.perfil, id: args.p_alumno_id });
        }
        return { data: {}, error: null };
      },
    } as any;
    const datos: DatosPostAlta = {
      alumnoId: ALUMNO,
      alumnoNombre: "Alumna Real",
      alumnoEmail: "alumna.real@ficticio.ar",
      alumnoTelefono: null,
      sexo: "F",
      cuestionarioRequerido: pedir,
      actividades: [],
      clasesFijas: [],
      monto: -1,
      pagado: false,
      medioPago: "EFECTIVO",
      nota: null,
      planId: null,
      planNombre: null,
    };
    const res = await persistirDatosPostAlta(cliente, datos);
    expect(res.advertencias).toEqual([]);
    expect(updates).toEqual([{ fila: { sexo: "F", ...esperado }, id: ALUMNO }]);
  });
});


describe("GOZS-1523 · Cuestionario inicial: experiencia entrenando", () => {
  const alumno = {
    id: ALUMNO,
    nombre_completo: "Alumna Real",
    email: "alumna.real@ficticio.ar",
    telefono: null,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: null,
    fecha_baja: null,
    fecha_vencimiento_cuota: null,
    ultimo_entreno_at: null,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  } as Perfil;

  const ficha = (cuestionario: AlumnoCuestionarioInicial) =>
    render(
      <StudentDetail
        alumno={alumno}
        activeTab="rutina_actual"
        onTabChange={vi.fn()}
        onBack={vi.fn()}
        rutinaActiva={null}
        historialPlanes={[]}
        dias={[]}
        ejerciciosEnRutina={[]}
        ejerciciosCatalogo={[]}
        onOpenHistoricalLoads={vi.fn()}
        onClonarUltimaRutina={vi.fn().mockResolvedValue(null)}
        isOffline={false}
        cuestionario={cuestionario}
      />,
    );

  /** Fila enviada antes de GOZS-1523: no trae ninguna columna de experiencia. */
  const cuestionarioAnterior = {
    id: "c-viejo",
    alumno_id: ALUMNO,
    objetivo_principal: "Fuerza",
    objetivo_detalle: null,
    experiencia_previa: null,
    dias_disponibles_semana: 3,
    minutos_por_sesion: 60,
    tiene_lesiones: false,
    zonas_lesion: [],
    molestias_o_lesiones_previas: null,
    equipamiento_disponible: null,
    lugar_entrenamiento: "GYM",
    lugar_detalle: null,
    respuestas_extra: {},
    completado_at: "2026-12-10T10:00:00Z",
    updated_at: "2026-12-10T10:00:00Z",
  } as unknown as AlumnoCuestionarioInicial;

  beforeEach(() => {
    sb.upserts.length = 0;
    sb.servidor = null;
    sb.porTabla = {};
    resetBackoffCola();
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useCoachStudioStore.setState({ isLiveDatabase: true });
  });
  afterEach(() => vi.restoreAllMocks());

  it("GIVEN completa el cuestionario WHEN no elige experiencia THEN no puede enviarlo", async () => {
    alumnoConPedido(true);
    const r = render(<CuestionarioInicialGate />);
    await flush();
    fireEvent.click(r.getByTestId("opt-objetivo-Fuerza"));
    fireEvent.click(r.getByTestId("opt-dias-3"));
    fireEvent.click(r.getByTestId("opt-minutos-60"));
    fireEvent.click(r.getByTestId("opt-lesiones-no"));
    fireEvent.click(r.getByTestId("opt-lugar-GYM"));
    // Tildar la casilla o escribir la disciplina no reemplaza elegir una opción.
    fireEvent.change(r.getByTestId("checkbox-entrena-fuerza"), { target: { value: "on", checked: true } });
    fireEvent.change(r.getByTestId("input-disciplina"), { target: { value: "Fútbol" } });
    await enviar(r);
    await flush();

    expect(r.getByTestId("cuestionario-error-experiencia").textContent).toBe("Elegí cuánta experiencia tenés entrenando.");
    expect(sb.upserts).toHaveLength(0);
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
    expect(useAthleteStore.getState().cuestionarioInicial).toBeNull();
    expect(r.getByTestId("cuestionario-gate")).toBeTruthy();
  });

  it("GIVEN lo envió con experiencia, casilla y disciplina THEN se guarda con el resto y el coach lo ve en la ficha", async () => {
    alumnoConPedido(true);
    const r = render(<CuestionarioInicialGate />);
    await flush();
    contestar(r, { lesiones: "no" });
    fireEvent.click(r.getByTestId("opt-experiencia-DE_6_MESES_A_2_ANOS"));
    fireEvent.change(r.getByTestId("checkbox-entrena-fuerza"), { target: { value: "on", checked: true } });
    fireEvent.change(r.getByTestId("input-disciplina"), { target: { value: "  Boxeo  " } });
    await enviar(r);
    await flush();

    expect(sb.upserts).toHaveLength(1);
    expect(sb.upserts[0]?.fila).toMatchObject({
      alumno_id: ALUMNO,
      objetivo_principal: "Fuerza",
      experiencia_nivel: "DE_6_MESES_A_2_ANOS",
      entrena_fuerza_actualmente: true,
      experiencia_disciplina: "Boxeo",
      lugar_entrenamiento: "GYM",
    });

    const enviado = useAthleteStore.getState().cuestionarioInicial as AlumnoCuestionarioInicial;
    const f = ficha(enviado);
    await flush();
    expect(f.getByTestId("coach-cuestionario-experiencia-entrenando").textContent).toBe(
      "6 meses a 2 años · entrena fuerza actualmente · Boxeo",
    );
  });

  it("sin casilla ni disciplina se guarda false/null y la ficha lo dice", async () => {
    alumnoConPedido(false);
    const r = render(<CuestionarioInicialGate />);
    useAthleteStore.setState({ cuestionarioInicial: null });
    await useAthleteStore.getState().saveCuestionarioInicial({
      objetivo_principal: "Salud",
      experiencia_nivel: "NUNCA",
      entrena_fuerza_actualmente: false,
      experiencia_disciplina: null,
    });
    await flush();
    expect(sb.upserts[0]?.fila).toMatchObject({ experiencia_nivel: "NUNCA", entrena_fuerza_actualmente: false, experiencia_disciplina: null });
    r.unmount();
    const f = ficha(useAthleteStore.getState().cuestionarioInicial as AlumnoCuestionarioInicial);
    await flush();
    expect(f.getByTestId("coach-cuestionario-experiencia-entrenando").textContent).toBe("Nunca entrené · no entrena fuerza actualmente");
  });

  it("trampa: completó el cuestionario antes de este cambio → no se le vuelve a pedir y la ficha dice 'Sin dato'", async () => {
    alumnoConPedido(true);
    useAthleteStore.setState({ cuestionarioInicial: cuestionarioAnterior });
    sb.servidor = cuestionarioAnterior as unknown as Record<string, unknown>;
    const r = render(<CuestionarioInicialGate />);
    await flush();
    expect(r.queryByTestId("cuestionario-gate")).toBeNull();
    expect(r.queryByTestId("opt-experiencia-NUNCA")).toBeNull();

    const f = ficha(cuestionarioAnterior);
    await flush();
    expect(f.getByTestId("coach-cuestionario-experiencia-entrenando").textContent).toBe("Sin dato");
    expect(f.getByTestId("coach-cuestionario-objetivo").textContent).toBe("Fuerza");
  });
});
