import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1438 (T-05): después de escribir, Studio recarga el dataset con la RPC de 1 viaje
// (`obtener_dataset_studio`), pide el árbol de rutinas aparte solo donde hace falta, aplica la fila
// que devuelve el guardado de una rutina sin releer el dataset, y registrar un pago no hace el viaje
// a Auth. Un cliente Supabase simulado cuenta cada `from(tabla)`, cada `rpc()` y cada `getUser()`.

const red = vi.hoisted(() => {
  const estado = {
    tablas: [] as string[],
    rpcs: [] as Array<{ fn: string; args: unknown }>,
    getUser: 0,
    /** Ids pedidos a `dias_rutina` con `.in("plan_id", ids)`, una entrada por lectura. */
    arbolPedido: [] as string[][],
    filas: {} as Record<string, unknown[]>,
    /** Respuesta de `obtener_dataset_studio`; `PGRST202` simula la RPC sin desplegar. */
    dataset: null as unknown,
    datasetPgrst202: false,
    respuestasRpc: {} as Record<string, unknown>,
  };
  const builder = (tabla: string) => {
    estado.tablas.push(tabla);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: estado.filas[tabla] ?? [], error: null }).then(res, rej);
          }
          if (prop === "in") {
            return (col: string, valores: string[]) => {
              if (tabla === "dias_rutina" && col === "plan_id") {
                estado.arbolPedido.push([...valores]);
                const dias = (estado.filas.dias_rutina ?? []) as Array<{ plan_id: string }>;
                const filtradas = dias.filter((d) => valores.includes(d.plan_id));
                const sub: any = new Proxy(
                  {},
                  {
                    get(_s, p) {
                      if (p === "then") {
                        return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
                          Promise.resolve({ data: filtradas, error: null }).then(res, rej);
                      }
                      return () => sub;
                    },
                  },
                );
                return sub;
              }
              return b;
            };
          }
          return () => b;
        },
      },
    );
    return b;
  };
  const rpc = (fn: string, args?: unknown) => {
    estado.rpcs.push({ fn, args });
    if (fn === "obtener_dataset_studio") {
      if (estado.datasetPgrst202) {
        return Promise.resolve({ data: null, error: { code: "PGRST202", message: "no existe" } });
      }
      return Promise.resolve({ data: estado.dataset, error: null });
    }
    return Promise.resolve({ data: estado.respuestasRpc[fn] ?? [], error: null });
  };
  const auth = {
    getUser: async () => {
      estado.getUser += 1;
      return { data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null };
    },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc,
    auth,
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { estado, cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente, createClient: () => red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/rutinas",
  useSearchParams: () => new URLSearchParams(),
}));
// El constructor real es pesado: este doble solo devuelve la fila que deja `guardar_rutina`.
const constructor = vi.hoisted(() => ({ fila: null as unknown }));
vi.mock("@/components/coach/routine-builder/routine-builder-modal", async () => {
  const React = await import("react");
  return {
    // Como el real: avisa el guardado y después cierra (vuelve a la Biblioteca).
    RoutineBuilderModal: ({ onRoutineSaved, onClose }: { onRoutineSaved?: (p: unknown) => void; onClose: () => void }) =>
      React.createElement(
        "button",
        {
          type: "button",
          "data-testid": "doble-guardar-rutina",
          onClick: () => {
            onRoutineSaved?.(constructor.fila);
            onClose();
          },
        },
        "Guardar",
      ),
  };
});

import * as React from "react";
import { RutinasLibrary } from "@/components/coach/rutinas-library";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import { olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";
import type { Contratacion, PlanEntrenamiento } from "@/types/database.types";

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const ALUMNO = "11111111-1111-4111-8111-111111111101";
const ALUMNO_NUEVO = "11111111-1111-4111-8111-111111111102";
const PLAN_A = "30000000-0000-4000-8000-00000000000a";
const PLAN_B = "30000000-0000-4000-8000-00000000000b";
const PLANTILLA = "30000000-0000-4000-8000-0000000000f1";
const PLAN_CLON = "30000000-0000-4000-8000-0000000000c1";
const PLAN_V2 = "30000000-0000-4000-8000-0000000000a2";
const CONTRATO = "40000000-0000-4000-8000-000000000001";
const CUOTA = "50000000-0000-4000-8000-000000000001";

/** Lecturas sueltas que la RPC de 1 viaje reemplaza. */
const LECTURAS_SUELTAS = ["perfiles", "planes_entrenamiento", "cobros", "contrataciones", "v_estado_alumno"];

const perfil = (id: string, nombre: string) => ({
  id,
  email: `${id.slice(-3)}@gozster.test`,
  nombre_completo: nombre,
  rol: "ALUMNO",
  estado_membresia: "ACTIVA",
  profesor_asignado_id: COACH,
  fecha_baja: null,
  created_at: "2026-12-01T00:00:00+00:00",
  updated_at: "2026-12-01T00:00:00+00:00",
});

const plan = (id: string, extra: Partial<PlanEntrenamiento> = {}): PlanEntrenamiento =>
  ({
    id,
    profesor_id: COACH,
    alumno_id: ALUMNO,
    nombre: `Plan ${id.slice(-2)}`,
    estado: "ACTIVO",
    comentarios: null,
    fecha_inicio: "2026-12-01T00:00:00+00:00",
    fecha_fin: null,
    tipo: "DE_ALUMNO",
    etiqueta: null,
    tags: [],
    plan_origen_id: null,
    created_at: "2026-12-01T00:00:00+00:00",
    updated_at: "2026-12-01T00:00:00+00:00",
    ...extra,
  }) as PlanEntrenamiento;

const dia = (id: string, planId: string, orden = 1) => ({
  id,
  plan_id: planId,
  nombre: `Día ${orden}`,
  orden,
  ejercicios_en_rutina: [
    { id: `eer-${id}`, dia_id: id, ejercicio_id: "e-1", orden: 1, series: 3, repeticiones: "10" },
  ],
});

const cobroFila = {
  id: CUOTA,
  contratacion_id: CONTRATO,
  alumno_id: ALUMNO,
  monto: 20000,
  estado: "PENDIENTE",
  fecha_vencimiento: "2026-12-10",
  created_at: "2026-11-10T00:00:00+00:00",
  updated_at: "2026-11-10T00:00:00+00:00",
};

const datasetRpc = (extra: Record<string, unknown> = {}) => ({
  rol: "ENTRENADOR",
  acceso_financiero: true,
  alumnos: [perfil(ALUMNO, "Ana Pérez"), perfil(ALUMNO_NUEVO, "Bruno Alta")],
  planes: [plan(PLAN_A), plan(PLAN_B, { alumno_id: ALUMNO_NUEVO })],
  alumno_actividades: [],
  contrataciones: [],
  planes_membresia: [],
  cobros: [],
  estados_alumno: [{ alumno_id: ALUMNO_NUEVO, estado: "AL_DIA" }],
  planes_compartidos: [],
  entrenadores_staff: [],
  ...extra,
});

const lecturasSueltas = () => red.estado.tablas.filter((t) => LECTURAS_SUELTAS.includes(t));
const llamadas = (fn: string) => red.estado.rpcs.filter((r) => r.fn === fn).length;

beforeEach(() => {
  Object.assign(red.estado, {
    tablas: [],
    rpcs: [],
    getUser: 0,
    arbolPedido: [],
    filas: {
      perfiles: [perfil(ALUMNO, "Ana Pérez"), perfil(ALUMNO_NUEVO, "Bruno Alta")],
      planes_entrenamiento: [plan(PLAN_A), plan(PLAN_B, { alumno_id: ALUMNO_NUEVO })],
      cobros: [cobroFila],
      dias_rutina: [dia("d-a1", PLAN_A), dia("d-b1", PLAN_B)],
    },
    dataset: datasetRpc(),
    datasetPgrst202: false,
    respuestasRpc: {},
  });
  useCoachStudioStore.setState({
    alumnos: [perfil(ALUMNO, "Ana Pérez")] as never,
    planes: [plan(PLAN_A)],
    dias: [{ id: "d-a1", plan_id: PLAN_A, nombre: "Día 1", orden: 1 }] as never,
    ejerciciosEnRutina: [],
    arbolRutinasPendiente: false,
    isLiveDatabase: true,
    currentUserId: COACH,
    currentUserRol: "ENTRENADOR",
  });
});

afterEach(() => {
  olvidarIdentidadAlumno();
  vi.restoreAllMocks();
});

describe("GOZS-1438 · recarga después de un alta", () => {
  it("GIVEN un alta de alumno terminada WHEN se recarga el dataset THEN sale 1 `rpc/obtener_dataset_studio` y ninguna lectura suelta", async () => {
    await useCoachStudioStore.getState().loadLiveSupabaseData();

    expect(llamadas("obtener_dataset_studio")).toBe(1);
    expect(lecturasSueltas()).toEqual([]);
    // El usuario ya está en el store: no hace falta preguntarle a Auth.
    expect(red.estado.getUser).toBe(0);
    expect(useCoachStudioStore.getState().alumnos.map((a) => a.nombre_completo)).toContain("Bruno Alta");
  });

  it("GIVEN el árbol de rutinas ya estaba a la vista WHEN se recarga THEN se pide aparte (dias_rutina) y vuelve a estar completo", async () => {
    await useCoachStudioStore.getState().loadLiveSupabaseData();

    await vi.waitFor(() => expect(useCoachStudioStore.getState().arbolRutinasPendiente).toBe(false));
    expect(red.estado.arbolPedido).toEqual([[PLAN_A, PLAN_B]]);
    expect(useCoachStudioStore.getState().dias.map((d) => d.id).sort()).toEqual(["d-a1", "d-b1"]);
    expect(lecturasSueltas()).toEqual([]);
  });

  it("TRAMPA · GIVEN `obtener_dataset_studio` responde PGRST202 WHEN se recarga después de escribir THEN el respaldo por lecturas sueltas trae el dato nuevo", async () => {
    red.estado.datasetPgrst202 = true;

    await useCoachStudioStore.getState().loadLiveSupabaseData();

    expect(llamadas("obtener_dataset_studio")).toBe(1);
    expect(red.estado.tablas).toContain("perfiles");
    expect(useCoachStudioStore.getState().alumnos.map((a) => a.nombre_completo)).toContain("Bruno Alta");
    expect(useCoachStudioStore.getState().datasetError).toBeNull();
  });

  it("TRAMPA · GIVEN un auxiliar sin permiso financiero WHEN recarga THEN sigue sin ver cobros", async () => {
    red.estado.dataset = datasetRpc({ rol: "ENTRENADOR", acceso_financiero: false, cobros: [] });
    useCobrosStore.setState({ cobros: [] });

    await useCoachStudioStore.getState().loadLiveSupabaseData();

    expect(red.estado.tablas).not.toContain("cobros");
    expect(useCobrosStore.getState().cobros.filter((c) => c.id === CUOTA)).toEqual([]);
  });
});

describe("GOZS-1438 · renovación de cobro y asignación desde plantilla", () => {
  it("GIVEN una renovación confirmada WHEN se releen cuotas y estados THEN es 1 viaje por RPC, sin lecturas sueltas", async () => {
    red.estado.respuestasRpc.renovar_contratacion = [{ fecha_fin: "2027-01-10", estado: "ACTIVA" }];
    const contratacion = {
      id: CONTRATO,
      alumno_id: ALUMNO_NUEVO,
      estado: "ACTIVA",
      fecha_fin: "2026-12-10",
    } as unknown as Contratacion;
    useCoachStudioStore.setState({ contrataciones: [contratacion], estadosAlumno: [] as never });

    await useCoachStudioStore
      .getState()
      .registrarRenovacionManual({ contratacion, monto: 20000, medioPago: "EFECTIVO" });

    expect(llamadas("renovar_contratacion")).toBe(1);
    expect(llamadas("obtener_dataset_studio")).toBe(1);
    expect(lecturasSueltas()).toEqual([]);
    expect(useCoachStudioStore.getState().estadosAlumno).toEqual([{ alumno_id: ALUMNO_NUEVO, estado: "AL_DIA" }]);
  });

  it("GIVEN una rutina asignada desde plantilla WHEN se recarga THEN planes por RPC y solo el árbol del clon", async () => {
    red.estado.respuestasRpc.asignar_rutina_a_alumno = PLAN_CLON;
    red.estado.dataset = datasetRpc({
      planes: [plan(PLAN_CLON, { plan_origen_id: PLANTILLA }), plan(PLAN_A), plan(PLANTILLA, { alumno_id: null, tipo: "PLANTILLA" })],
    });
    red.estado.filas.dias_rutina = [dia("d-a1", PLAN_A), dia("d-c1", PLAN_CLON)];

    const nuevo = await useCoachStudioStore.getState().asignarPlanDesdePlantilla(ALUMNO, PLANTILLA);

    expect(nuevo?.id).toBe(PLAN_CLON);
    expect(llamadas("obtener_dataset_studio")).toBe(1);
    expect(lecturasSueltas()).toEqual([]);
    expect(red.estado.arbolPedido).toEqual([[PLAN_CLON]]);
    const st = useCoachStudioStore.getState();
    expect(st.planes.map((p) => p.id)).toContain(PLAN_CLON);
    // El árbol de los otros planes que ya estaba a la vista se conserva.
    expect(st.dias.map((d) => d.id).sort()).toEqual(["d-a1", "d-c1"]);
  });
});

describe("GOZS-1438 · guardar una rutina desde el constructor (Studio)", () => {
  it("GIVEN `guardar_rutina` devolvió la fila WHEN se aplica THEN entra al store sin releer planes ni el dataset", async () => {
    const guardado = plan(PLAN_A, { nombre: "Fuerza editada", updated_at: "2026-12-12T10:00:00+00:00" });
    red.estado.filas.dias_rutina = [dia("d-a1-nuevo", PLAN_A)];

    await useCoachStudioStore.getState().aplicarRutinaGuardada(guardado);

    expect(llamadas("obtener_dataset_studio")).toBe(0);
    expect(lecturasSueltas()).toEqual([]);
    expect(red.estado.arbolPedido).toEqual([[PLAN_A]]);
    const st = useCoachStudioStore.getState();
    expect(st.planes.find((p) => p.id === PLAN_A)?.nombre).toBe("Fuerza editada");
    expect(st.dias.map((d) => d.id)).toEqual(["d-a1-nuevo"]);
  });

  it("GIVEN una versión nueva de un plan ACTIVO WHEN se aplica THEN la anterior queda INACTIVO como en `guardar_rutina`", async () => {
    const v2 = plan(PLAN_V2, { plan_origen_id: PLAN_A, created_at: "2026-12-12T10:00:00+00:00" });
    red.estado.filas.dias_rutina = [dia("d-v2", PLAN_V2)];

    await useCoachStudioStore.getState().aplicarRutinaGuardada(v2);

    const st = useCoachStudioStore.getState();
    expect(st.planes[0]?.id).toBe(PLAN_V2);
    expect(st.planes.find((p) => p.id === PLAN_A)?.estado).toBe("INACTIVO");
    expect(st.dias.map((d) => d.id).sort()).toEqual(["d-a1", "d-v2"]);
    expect(lecturasSueltas()).toEqual([]);
  });

  it("GIVEN una plantilla nueva creada desde un plan de alumno WHEN se aplica THEN el plan de origen no cambia de estado", async () => {
    const copia = plan(PLANTILLA, { alumno_id: null, tipo: "PLANTILLA", plan_origen_id: PLAN_A });

    await useCoachStudioStore.getState().aplicarRutinaGuardada(copia);

    expect(useCoachStudioStore.getState().planes.find((p) => p.id === PLAN_A)?.estado).toBe("ACTIVO");
  });
});

describe("GOZS-1438 · registrar un pago sin viaje a Auth", () => {
  beforeEach(() => {
    useCobrosStore.setState({
      isLiveMode: true,
      cobros: [
        {
          id: CUOTA,
          contratacionId: CONTRATO,
          alumnoId: ALUMNO,
          alumnoNombre: "Ana Pérez",
          alumnoEmail: "a@gozster.test",
          servicioNombre: "Musculación",
          monto: 20000,
          montoLista: 20000,
          estado: "PENDIENTE",
          fechaVencimiento: "2026-12-10",
          diaVencimiento: 10,
        },
      ] as never,
    });
    red.estado.respuestasRpc.registrar_pago = { ...cobroFila, estado: "PAGADO", fecha_vencimiento: "2027-01-10" };
  });

  it("GIVEN la identidad ya publicada WHEN se registra un pago THEN no hay `GET /auth/v1/user` antes de `rpc/registrar_pago`", async () => {
    publicarIdentidadValidada(red.cliente, COACH);

    await useCobrosStore.getState().registrarPago({ contratacionId: CONTRATO, cobroId: CUOTA, monto: 20000, medioPago: "EFECTIVO" });

    expect(red.estado.getUser).toBe(0);
    expect(llamadas("registrar_pago")).toBe(1);
    expect(useCobrosStore.getState().cobros.find((c) => c.id === CUOTA)?.estado).toBe("PAGADO");
  });

  it("GIVEN la identidad sin publicar WHEN se registra un pago THEN se valida una sola vez y el pago llega a la RPC", async () => {
    await useCobrosStore.getState().registrarPago({ contratacionId: CONTRATO, cobroId: CUOTA, monto: 20000, medioPago: "EFECTIVO" });

    expect(red.estado.getUser).toBe(1);
    expect(llamadas("registrar_pago")).toBe(1);
  });
});

describe("GOZS-1438 · Biblioteca de rutinas", () => {
  const datasetBiblioteca = (extra: Partial<LiveSupabaseDataset> = {}): LiveSupabaseDataset => ({
    alumnos: [perfil(ALUMNO, "Ana Pérez")] as never,
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [{ id: "e-1", nombre: "Sentadilla" }] as never,
    currentUserId: COACH,
    currentUserRol: "ENTRENADOR",
    planesError: null,
    ...extra,
  });

  beforeEach(() => {
    // Fuera del dataset compartido de Studio: la Biblioteca usa su copia local.
    useCoachStudioStore.setState({ isLiveDatabase: false });
  });

  it("GIVEN las rutinas no cargaron WHEN se reintenta (`recargar`) THEN 1 RPC + el árbol aparte, sin lecturas sueltas, y se ve la rutina", async () => {
    red.estado.dataset = datasetRpc({
      planes: [plan(PLANTILLA, { alumno_id: null, tipo: "PLANTILLA", nombre: "Hipertrofia base" })],
    });
    red.estado.filas.dias_rutina = [dia("d-p1", PLANTILLA)];
    const { getByTestId, getByText } = render(
      React.createElement(RutinasLibrary, {
        initialDataset: datasetBiblioteca({ planesError: "No se pudieron cargar las rutinas." }),
        defaultSubTab: "plantillas",
      }),
    );

    fireEvent.click(getByTestId("btn-reintentar-carga-rutinas"));

    await vi.waitFor(() => expect(getByText("Hipertrofia base")).toBeTruthy());
    await vi.waitFor(() => expect(red.estado.arbolPedido).toEqual([[PLANTILLA]]));
    expect(llamadas("obtener_dataset_studio")).toBe(1);
    expect(lecturasSueltas()).toEqual([]);
  });

  it("GIVEN una rutina guardada desde el constructor WHEN termina THEN la Biblioteca muestra el cambio sin recargar el dataset completo", async () => {
    constructor.fila = plan(PLANTILLA, { alumno_id: null, tipo: "PLANTILLA", nombre: "Plantilla recién guardada" });
    red.estado.filas.dias_rutina = [dia("d-p1", PLANTILLA)];
    const { getByTestId, getByText } = render(
      React.createElement(RutinasLibrary, { initialDataset: datasetBiblioteca(), defaultSubTab: "plantillas" }),
    );

    fireEvent.click(getByTestId("btn-crear-plantilla"));
    await vi.waitFor(() => expect(getByTestId("doble-guardar-rutina")).toBeTruthy());
    fireEvent.click(getByTestId("doble-guardar-rutina"));

    await vi.waitFor(() => expect(getByText("Plantilla recién guardada")).toBeTruthy());
    await vi.waitFor(() => expect(red.estado.arbolPedido).toEqual([[PLANTILLA]]));
    expect(llamadas("obtener_dataset_studio")).toBe(0);
    expect(lecturasSueltas()).toEqual([]);
  });
});
