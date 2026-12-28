import { fuentePantalla } from "@/__tests__/helpers/fuente-pantallas";
import * as React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Carga de Studio · pedir en la intención: al señalar un destino del riel se precarga su ruta y,
// en Agenda, arranca la lectura de la grilla. Solo para secciones cuya página no trae datos del
// servidor; las que sí traen (Cobros, Ranking, Dashboard, Métricas) no se precargan.

const red = vi.hoisted(() => {
  const estado = { tablas: [] as string[], rpc: [] as string[], getUser: 0 };
  const builder = (tabla: string) => {
    estado.tablas.push(tabla);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: [], error: null }).then(res, rej);
          }
          return () => b;
        },
      },
    );
    return b;
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: (nombre: string) => {
      estado.rpc.push(nombre);
      // GOZS-1407: la grilla es 1 llamada a `obtener_agenda_rango`; se cuenta también entre las lecturas.
      if (nombre === "obtener_agenda_rango") {
        estado.tablas.push(`rpc:${nombre}`);
        return Promise.resolve({ data: { clases: [], reservas: [], profesores: [], feedbacks: [] }, error: null });
      }
      return Promise.resolve({ data: [], error: null });
    },
    auth: {
      getUser: async () => {
        estado.getUser++;
        return { data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null };
      },
    },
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
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/agenda",
  useSearchParams: () => new URLSearchParams(),
}));

import { render } from "@/test-utils/no-demo-literals";
import { StudioDatosProvider, type DatosStudio } from "@/components/coach/studio-datos";
import { AgendaStudio } from "@/components/coach/secciones/agenda-studio";
import { diasDeLaSemana, diasDelMes, rangoDeClavesAgenda, rangoInicialAgenda } from "@/lib/clases";
import { limpiarCacheFeriados } from "@/lib/feriados";
import { olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";
import {
  HOVER_AGENDA_DELAY_MS,
  cancelarIntencionPendiente,
  olvidarIntencionStudio,
  pedirEnLaIntencion,
  programarIntencionHover,
  seAdelanta,
} from "@/lib/intencion-studio";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

(globalThis as any).React = React;

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const AGENDA = "rpc:obtener_agenda_rango";
const TABLAS_AGENDA = [AGENDA, "clases_fijas"];
// GOZS-1780: reloj de Agenda congelado en una semana y un mes que no cruzan de año. Con el reloj real,
// a fin de diciembre la grilla abarca dos años y se piden con razón dos lecturas de feriados.
const AHORA = "2026-06-10T15:00:00-03:00";

function datosDelLayout(): DatosStudio {
  const dataset: LiveSupabaseDataset = {
    alumnos: [],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    alumnoActividades: [],
    contrataciones: [],
    planesMembresia: [],
    cobros: [],
    currentUserId: COACH,
    currentUserRol: "ENTRENADOR",
    planesCompartidos: [],
    entrenadoresStaff: [],
    datasetError: null,
    planesError: null,
    arbolRutinasPendiente: true,
  };
  return { coachName: "Coach Prueba", userRole: "ENTRENADOR", userId: COACH, dataset };
}

const pedidos = (tabla: string) => red.estado.tablas.filter((t) => t === tabla).length;
const feriados = () => red.estado.rpc.filter((n) => n === "feriados_en_rango").length;
const router = () => ({ prefetch: vi.fn() });

beforeEach(() => {
  red.estado.tablas = [];
  red.estado.rpc = [];
  red.estado.getUser = 0;
  olvidarIntencionStudio();
  olvidarIdentidadAlumno();
  limpiarCacheFeriados();
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState({
    vista: "semana",
    clases: [],
    agendaReservas: [],
    profesoresPorClase: {},
    feedbacksPorReserva: {},
    rangoAgenda: null,
    actualizadoAt: null,
    testAhora: AHORA,
    cargando: false,
    error: null,
  });
  // En Studio, la sección abierta ya publicó la identidad que validó el servidor.
  publicarIdentidadValidada(red.cliente as any, COACH);
});

describe("Carga de Studio · pedir en la intención: qué destinos se adelantan", () => {
  it("GIVEN el coach en Inicio WHEN señala Agenda THEN se precarga la ruta completa y arranca la lectura de la grilla", async () => {
    const r = router();
    pedirEnLaIntencion("/studio/agenda", "/studio", r);

    expect(r.prefetch).toHaveBeenCalledTimes(1);
    expect(r.prefetch).toHaveBeenCalledWith("/studio/agenda", { kind: "full" });
    await vi.waitFor(() => expect(pedidos(AGENDA)).toBe(1));
    for (const tabla of TABLAS_AGENDA) expect(pedidos(tabla), tabla).toBe(1);
    expect(feriados()).toBe(1);
    expect(red.estado.getUser).toBe(0);
  });

  it("GIVEN el coach en Agenda WHEN señala Inicio o Rutinas THEN se precarga la ruta y no se lee la grilla", () => {
    const r = router();
    pedirEnLaIntencion("/studio", "/studio/agenda", r);
    pedirEnLaIntencion("/studio/rutinas", "/studio/agenda", r);

    expect(r.prefetch.mock.calls).toEqual([
      ["/studio", { kind: "full" }],
      ["/studio/rutinas", { kind: "full" }],
    ]);
    expect(pedidos(AGENDA)).toBe(0);
    expect(feriados()).toBe(0);
  });

  it("GIVEN un enlace a Alumnos (/studio#alumnos-directory) desde otra sección WHEN se lo señala THEN se precarga /studio", () => {
    const r = router();
    pedirEnLaIntencion("/studio#alumnos-directory", "/studio/rutinas", r);
    expect(r.prefetch.mock.calls).toEqual([["/studio", { kind: "full" }]]);
  });

  // GOZS-1554: Cobros y Auditoría salieron de esta lista (sus datos ya no vienen con la página).
  it.each(["/studio/ranking-funcional", "/studio/dashboard", "/studio/metricas", "/studio/ingresos", "/studio/documentacion", "/athlete", "/"])(
    "GIVEN %s (su página trae datos del servidor o no es de Studio) WHEN se lo señala THEN no se precarga ni se pide nada",
    (href) => {
      const r = router();
      pedirEnLaIntencion(href, "/studio", r);
      expect(r.prefetch).not.toHaveBeenCalled();
      expect(red.estado.tablas).toEqual([]);
      expect(red.estado.rpc).toEqual([]);
    },
  );

  it("GIVEN el destino de la sección abierta, un enlace con parámetros o sin destino WHEN se lo señala THEN no se hace nada", () => {
    const r = router();
    pedirEnLaIntencion("/studio/agenda", "/studio/agenda", r);
    pedirEnLaIntencion("/studio#alumnos-directory", "/studio", r);
    pedirEnLaIntencion("/studio?estado=VENCIDA", "/studio/agenda", r);
    pedirEnLaIntencion(null, "/studio", r);
    pedirEnLaIntencion(undefined, "/studio", r);
    pedirEnLaIntencion("", "/studio", r);

    expect(r.prefetch).not.toHaveBeenCalled();
    expect(red.estado.tablas).toEqual([]);
  });

  it("GIVEN el puntero se mueve sobre el mismo destino WHEN dispara muchos eventos THEN se pide una vez; a los 2 s vuelve a contar", async () => {
    const r = router();
    const t0 = 1_000_000;
    for (let i = 0; i < 25; i++) pedirEnLaIntencion("/studio/agenda", "/studio", r, t0 + i * 40);
    expect(r.prefetch).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(pedidos(AGENDA)).toBe(1));

    pedirEnLaIntencion("/studio/agenda", "/studio", r, t0 + 2_000);
    expect(r.prefetch).toHaveBeenCalledTimes(2);
    // La lectura de la grilla sigue fresca: no se repite aunque se vuelva a señalar.
    await vi.waitFor(() => expect(useClasesStore.getState().cargando).toBe(false));
    expect(pedidos(AGENDA)).toBe(1);
  });

  it("GIVEN el coach señala Agenda y después Rutinas WHEN vuelve a Agenda THEN cada cambio de destino cuenta", () => {
    const r = router();
    const t0 = 1_000_000;
    pedirEnLaIntencion("/studio/agenda", "/studio", r, t0);
    pedirEnLaIntencion("/studio/rutinas", "/studio", r, t0 + 100);
    pedirEnLaIntencion("/studio/agenda", "/studio", r, t0 + 200);
    expect(r.prefetch.mock.calls.map(([href]) => href)).toEqual(["/studio/agenda", "/studio/rutinas", "/studio/agenda"]);
  });
});

describe("Carga de Studio · pedir en la intención: Agenda encuentra la lectura hecha", () => {
  it("GIVEN el coach señaló Agenda WHEN la sección se abre THEN no vuelve a leer la grilla ni viaja a Auth", async () => {
    pedirEnLaIntencion("/studio/agenda", "/studio", router());
    await vi.waitFor(() => expect(pedidos(AGENDA)).toBe(1));

    const vista = render(
      <StudioDatosProvider datos={datosDelLayout()}>
        <AgendaStudio />
      </StudioDatosProvider>,
    );
    await vi.waitFor(() => expect(useClasesStore.getState().cargando).toBe(false));
    for (let i = 0; i < 20; i++) await Promise.resolve();

    for (const tabla of TABLAS_AGENDA) expect(pedidos(tabla), tabla).toBe(1);
    expect(feriados()).toBe(1);
    expect(red.estado.getUser).toBe(0);
    vista.unmount();
  });

  it("GIVEN la vista guardada es «mes» WHEN el coach señala Agenda THEN se lee el mes, que es lo que abre la sección", async () => {
    useClasesStore.setState({ vista: "mes" });
    pedirEnLaIntencion("/studio/agenda", "/studio", router());
    await vi.waitFor(() => expect(useClasesStore.getState().rangoMes).not.toBeNull());
    expect(useClasesStore.getState().rangoMes).toEqual(rangoInicialAgenda("mes", new Date(AHORA)));

    const vista = render(
      <StudioDatosProvider datos={datosDelLayout()}>
        <AgendaStudio />
      </StudioDatosProvider>,
    );
    await vi.waitFor(() => expect(useClasesStore.getState().cargando).toBe(false));
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(pedidos(AGENDA)).toBe(1);
    // GOZS-1670: el mes se lee sin detalle; las clases fijas las pide Semana.
    expect(pedidos("clases_fijas")).toBe(0);
    vista.unmount();
  });

  it("GIVEN una fecha WHEN se calcula el rango inicial THEN va de las 00:00 del primer día visible a las 00:00 del siguiente al último", () => {
    const miercoles = new Date("2026-12-09T15:00:00-03:00");
    const semana = diasDeLaSemana(miercoles);
    expect(rangoInicialAgenda("semana", miercoles)).toEqual({
      desde: "2026-12-07T03:00:00.000Z",
      hasta: "2026-12-14T03:00:00.000Z",
    });
    expect(rangoInicialAgenda("dia", miercoles)).toEqual(rangoDeClavesAgenda(semana[0]!.clave, semana[6]!.clave));

    const mes = diasDelMes(miercoles);
    expect(rangoInicialAgenda("mes", miercoles)).toEqual(rangoDeClavesAgenda(mes[0]!.clave, mes.at(-1)!.clave));
    // Fin de mes y de año: el día siguiente al último cae en el mes que sigue.
    expect(rangoDeClavesAgenda("2026-12-28", "2026-12-31")).toEqual({
      desde: "2026-12-28T03:00:00.000Z",
      hasta: "2027-01-01T03:00:00.000Z",
    });
  });
});

describe("Carga de Studio · pedir en la intención: enganche en el armazón", () => {
  const fuente = (ruta: string) => readFileSync(join(process.cwd(), ruta), "utf8");

  it("GIVEN el armazón de Studio THEN atiende señalar, enfocar y presionar enlaces desde la raíz, y los enlaces del riel siguen sin precarga automática", () => {
    const shell = fuentePantalla("studio-shell.tsx");
    for (const evento of ["onPointerOver", "onFocus", "onPointerDown"]) {
      expect(shell, evento).toContain(`${evento}={adelantarDesdeEnlace}`);
    }
    // La precarga es por intención, no por estar a la vista: ningún enlace del armazón la prende sola.
    // GOZS-1449: la hoja «Más» del armazón vive en su propio módulo diferido; sus enlaces cuentan igual.
    const armazonCompleto = shell + fuente("src/components/coach/studio-shell-mas.tsx");
    expect(armazonCompleto).not.toMatch(/prefetch=\{true\}|prefetch="(auto|full)"/);
    // Los destinos salen de un registro: lo que se cuenta es que todo <Link> escrito lo lleve.
    const enlaces = armazonCompleto.match(/<Link\b[\s\S]*?>/g) ?? [];
    expect(enlaces.length).toBeGreaterThanOrEqual(5);
    for (const enlace of enlaces) expect(enlace).toContain("prefetch={false}");
  });

  it("GIVEN el riel de vidrio THEN Inicio, Rutinas, Agenda, Cobros y Auditoría avisan la intención y el botón la escucha", () => {
    const shell = fuentePantalla("studio-shell.tsx");
    for (const href of ["/studio", "/studio/rutinas", "/studio/agenda", "/studio/cobros", "/studio/auditoria"]) {
      expect(seAdelanta(href), href).toBe(true);
    }
    for (const href of ["/studio/dashboard", "/studio/ranking-funcional"]) {
      expect(seAdelanta(href), href).toBe(false);
    }
    expect(shell).toContain("onIntencion: seAdelanta(s.ruta) ? adelantar(s.ruta) : undefined");
    const armazon = fuente("src/components/coach/glass/vidrio/armazon.tsx");
    // El destino está memorizado: escucha con `alSenalar`, que llama a la última `onIntencion` (studio-glass-riel-memo).
    expect(armazon).toContain("const alSenalar = destino.onIntencion ? ");
    for (const evento of ["onPointerEnter", "onFocus", "onPointerDown"]) {
      expect(armazon, evento).toContain(`${evento}={alSenalar}`);
    }
    // El botón memorizado avisa por `acciones`, que llama a la última función de ese destino; sin intención no escucha.
    expect(armazon).toContain("const alSenalar = destino.onIntencion ? (e: React.SyntheticEvent) => acciones.intencion(destino.id, e) : undefined;");
    expect(armazon).toContain("intencion: (id, e) => ultimos.current.get(id)?.onIntencion?.(e)");
  });

  it("GIVEN la regla de no precargar páginas con datos THEN Studio no tiene loading.tsx y staleTimes.dynamic sigue en 0", () => {
    const config = fuente("next.config.ts");
    expect(config).toMatch(/dynamic:\s*0\b/);
    expect(() => fuente("src/app/(coach)/studio/loading.tsx")).toThrow();
  });
});

describe("Carga de Studio · Ajuste 4: micro-delay en hover de Agenda (0 ms en focus/pointerdown)", () => {
  it("GIVEN cursor fugaz (< 80 ms) sobre Agenda WHEN sale antes del micro-delay THEN no dispara prefetch ni queries de grilla", () => {
    vi.useFakeTimers();
    try {
      const r = router();
      programarIntencionHover("/studio/agenda", "/studio", r);
      vi.advanceTimersByTime(HOVER_AGENDA_DELAY_MS - 1);
      expect(r.prefetch).not.toHaveBeenCalled();
      expect(red.estado.tablas).toEqual([]);

      cancelarIntencionPendiente("/studio/agenda");
      vi.advanceTimersByTime(500);
      expect(r.prefetch).not.toHaveBeenCalled();
      expect(red.estado.tablas).toEqual([]);
      expect(feriados()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("GIVEN hover sostenido (>= 80 ms) sobre Agenda WHEN se cumple el micro-delay THEN dispara prefetch y queries de grilla (sin reiniciar por pointerover internos)", async () => {
    vi.useFakeTimers();
    try {
      const r = router();
      programarIntencionHover("/studio/agenda", "/studio", r);
      vi.advanceTimersByTime(40);
      // Un segundo pointerover interno no reinicia el temporizador original.
      programarIntencionHover("/studio/agenda", "/studio", r);
      vi.advanceTimersByTime(HOVER_AGENDA_DELAY_MS - 41);
      expect(r.prefetch).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(r.prefetch).toHaveBeenCalledTimes(1);
      expect(r.prefetch).toHaveBeenCalledWith("/studio/agenda", { kind: "full" });
      await vi.waitFor(() => expect(pedidos(AGENDA)).toBe(1));
      for (const tabla of TABLAS_AGENDA) expect(pedidos(tabla), tabla).toBe(1);
      expect(feriados()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("GIVEN hover sobre Inicio o Rutinas THEN dispara a 0 ms sin delay", () => {
    vi.useFakeTimers();
    try {
      const r = router();
      programarIntencionHover("/studio", "/studio/agenda", r);
      programarIntencionHover("/studio/rutinas", "/studio/agenda", r);
      expect(r.prefetch.mock.calls).toEqual([
        ["/studio", { kind: "full" }],
        ["/studio/rutinas", { kind: "full" }],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("GIVEN hover recién iniciado en Agenda WHEN llega focus o pointerdown (pedirEnLaIntencion) a los 20 ms THEN dispara inmediato y cancela el timer pendiente", () => {
    vi.useFakeTimers();
    try {
      const r = router();
      programarIntencionHover("/studio/agenda", "/studio", r);
      vi.advanceTimersByTime(20);
      expect(r.prefetch).not.toHaveBeenCalled();

      pedirEnLaIntencion("/studio/agenda", "/studio", r);
      expect(r.prefetch).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(500);
      expect(r.prefetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
