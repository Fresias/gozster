import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// GOZS-1846: Athlete v10, piezas 01 (RPE), 02 (Racha) y 03 (Terminar sesión con hold).

vi.mock("next/navigation", () => ({
  usePathname: () => "/athlete",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } } }) },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState()),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});

vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState()),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

vi.mock("@/store/use-chat-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-chat-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useChatStore.getState()) : mod.useChatStore.getState()),
    mod.useChatStore,
  );
  return { ...mod, useChatStore: hook };
});

import { HojaEjercicio } from "@/components/athlete/ejercicio-activo/hoja-ejercicio";
import type { EjercicioActivoVM } from "@/components/athlete/ejercicio-activo/use-ejercicio-activo";
import { IndicadorRachaSemanas, textoFaltaRacha } from "@/components/athlete/inicio-mis-dias";
import { BotonMantener, MANTENER_MS } from "@/components/athlete/boton-mantener";
import { RutinaDelDia } from "@/components/athlete/rutina-del-dia";
import { especificacionRacha } from "@/components/athlete/icons";
import { rachaEnRiesgo } from "@/lib/athlete-dias";
import { formatearPorcentaje } from "@/lib/formato";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useChatStore, DEFAULT_ATHLETE_SENDER } from "@/store/use-chat-store";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { leerCssAthleteV7 } from "./helpers/athlete-v7-css";
import fs from "node:fs";
import path from "node:path";

afterEach(() => {
  vi.useRealTimers();
});

/** El renderer de test-utils re-evalúa sincrónicamente; esto deja correr las promesas pendientes. */
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

/** test-utils no trae pointerUp/keyUp: se invoca el handler React del elemento. */
function disparar(el: HTMLElement, prop: string, init: Record<string, unknown> = {}) {
  const handler = (el as unknown as { __reactProps?: Record<string, (e: unknown) => void> }).__reactProps?.[prop];
  expect(handler, `${prop} en el elemento`).toBeTypeOf("function");
  handler!({ target: el, currentTarget: el, preventDefault: () => {}, stopPropagation: () => {}, ...init });
}

// ───────────────────────── 01 · RPE ─────────────────────────

type HojaRpe = { exId: string; nombre: string; num: number; valor: number; objetivo: number | null };

function HojaConEstado({
  inicial,
  isOnline = true,
  updateSetField,
}: {
  inicial: HojaRpe;
  isOnline?: boolean;
  updateSetField: (...args: unknown[]) => unknown;
}) {
  const [rpeSheetSS, setRpeSheetSS] = React.useState<HojaRpe | null>(inicial);
  const [rpeAyuda, setRpeAyuda] = React.useState(false);
  const vm = {
    updateSetField,
    rpeSheetSS,
    setRpeSheetSS,
    rpeAyuda,
    setRpeAyuda,
    clearRpeValidationError: () => undefined,
    isOnline,
  } as unknown as EjercicioActivoVM;
  return <HojaEjercicio vm={vm} />;
}

const HOJA: HojaRpe = { exId: "sq", nombre: "Sentadilla", num: 3, valor: 8.5, objetivo: 8 };

describe("GOZS-1846 · 01 RPE v10", () => {
  it("muestra valor grande, objetivo del plan y enciende los tramos hasta el valor con la marca en el objetivo", () => {
    const ui = render(<HojaConEstado inicial={HOJA} updateSetField={vi.fn()} />);
    expect(ui.getByText("Sentí la serie · Sentadilla, serie 3")).toBeTruthy();
    expect(ui.getByTestId("ss-rpe-sheet-valor").textContent).toBe("8,5");
    expect(ui.getByTestId("ss-rpe-sheet-valor").className).toContain("a-rpe-num");
    expect(ui.getByTestId("ss-rpe-objetivo").textContent).toBe("Objetivo del plan: RPE 8");
    const tramos = [...ui.getByTestId("ss-rpe-tramos").querySelectorAll("i")];
    expect(tramos).toHaveLength(9);
    // 6, 6,5, 7, 7,5, 8, 8,5 encendidos; 9, 9,5, 10 apagados.
    expect(tramos.map((t) => t.getAttribute("data-on"))).toEqual([
      "true", "true", "true", "true", "true", "true", "false", "false", "false",
    ]);
    expect(tramos.findIndex((t) => t.getAttribute("data-objetivo") === "true")).toBe(4);
    expect(ui.getByRole("button", { name: "Guardar RPE" })).toBeTruthy();
  });

  it("sin objetivo: la línea queda vacía y no hay marca; la fila rápida 6–10 elige el valor", () => {
    const ui = render(<HojaConEstado inicial={{ ...HOJA, objetivo: null }} updateSetField={vi.fn()} />);
    expect(ui.getByTestId("ss-rpe-objetivo").textContent).toBe("");
    expect(ui.getByTestId("ss-rpe-tramos").querySelector('[data-objetivo="true"]')).toBeNull();
    const rapido = ui.getByRole("group", { name: "Atajos de RPE" });
    const botones = [...rapido.querySelectorAll("button")].map((b) => b.textContent);
    expect(botones).toEqual(["6", "7", "8", "9", "10"]);
    fireEvent.click(ui.getByRole("button", { name: "9" }));
    expect(ui.getByTestId("ss-rpe-sheet-valor").textContent).toBe("9");
    expect(ui.getByRole("button", { name: "9" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("sin conexión: aviso de estado y el botón dice «Guardar en el teléfono»", () => {
    const ui = render(<HojaConEstado inicial={HOJA} isOnline={false} updateSetField={vi.fn()} />);
    const aviso = ui.getByRole("status");
    expect(aviso.textContent).toContain("Sin conexión");
    expect(aviso.textContent).toContain("Se guarda en el teléfono y se sincroniza solo.");
    expect(ui.getByTestId("ss-rpe-guardar").textContent).toBe("Guardar en el teléfono");
  });

  it("guardando: isSaving atómico, botón deshabilitado con «Guardando…» y un solo envío ante doble toque", async () => {
    let resolver: () => void = () => undefined;
    const update = vi.fn(() => new Promise<void>((r) => { resolver = r; }));
    const ui = render(<HojaConEstado inicial={HOJA} updateSetField={update} />);
    const boton = ui.getByTestId("ss-rpe-guardar");
    // Dos toques sobre el mismo nodo antes de que se pinte «Guardando…»: el ref corta el segundo.
    disparar(boton, "onClick");
    disparar(boton, "onClick");
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith("sq", 3, "rpe_real", 8.5);
    const guardando = ui.getByTestId("ss-rpe-guardar") as HTMLButtonElement;
    expect(guardando.disabled).toBe(true);
    expect(guardando.textContent).toBe("Guardando…");
    expect(guardando.getAttribute("aria-busy")).toBe("true");
    resolver();
    await flush();
    expect(ui.queryByTestId("ss-rpe-guardar")).toBeNull();
  });

  it("error: aviso role=alert con el valor, el valor sigue en la hoja y el botón ofrece «Reintentar»", async () => {
    const update = vi.fn(() => { throw new Error("cuota de almacenamiento"); });
    const ui = render(<HojaConEstado inicial={HOJA} updateSetField={update} />);
    fireEvent.click(ui.getByTestId("ss-rpe-guardar"));
    await flush();
    const alerta = ui.getByRole("alert");
    expect(alerta.textContent).toContain("No se guardó el RPE 8,5.");
    expect(alerta.textContent).toContain("Tu valor sigue acá. Reintentá cuando quieras.");
    expect(ui.getByTestId("ss-rpe-sheet-valor").textContent).toBe("8,5");
    expect(ui.getByTestId("ss-rpe-guardar").textContent).toBe("Reintentar");
    update.mockImplementation(() => undefined as never);
    fireEvent.click(ui.getByTestId("ss-rpe-guardar"));
    await flush();
    expect(update).toHaveBeenCalledTimes(2);
    expect(ui.queryByTestId("ss-rpe-guardar")).toBeNull();
  });
});

// ───────────────────────── 02 · Racha ─────────────────────────

describe("GOZS-1846 · 02 Racha v10", () => {
  it("categoría: porcentaje con formatearPorcentaje, medidor y semanas que faltan para la siguiente", () => {
    const spec = especificacionRacha(30, 0);
    const ui = render(<IndicadorRachaSemanas semanas={30} initialPopoverOpen />);
    const cat = ui.getByTestId("racha-popover-categoria");
    expect(cat.textContent).toContain("Categoría Oro");
    expect(cat.textContent).toContain(formatearPorcentaje(spec.porcentajeLlenado));
    expect(cat.textContent).toMatch(/\d+(,\d)? %/);
    expect(cat.textContent).toContain("Faltan 19 semanas para Diamante.");
    expect(cat.querySelector("meter")?.getAttribute("value")).toBe(String(spec.porcentajeLlenado));
    expect(ui.getByTestId("racha-popover-num").textContent).toBe("30");
    expect(ui.getByText("semanas seguidas")).toBeTruthy();
  });

  it("textoFaltaRacha cuenta hasta el inicio de la categoría siguiente", () => {
    expect(textoFaltaRacha(1)).toBe("Faltan 4 semanas para Bronce.");
    expect(textoFaltaRacha(4)).toBe("Falta 1 semana para Bronce.");
    expect(textoFaltaRacha(24)).toBe("Falta 1 semana para Oro.");
    expect(textoFaltaRacha(50)).toBe("Faltan 3 semanas para el logro Llama Diamante.");
  });

  it("en riesgo: aviso con la fecha de cierre en formato «3 ene 2027»", () => {
    const ui = render(
      <IndicadorRachaSemanas semanas={4} initialPopoverOpen riesgoCierra={new Date(2027, 0, 3, 23, 59)} />,
    );
    const aviso = ui.getByTestId("racha-riesgo");
    expect(aviso.textContent).toContain("Tu racha está en riesgo");
    expect(aviso.textContent).toContain("Te falta 1 sesión esta semana. Cierra el domingo 3 ene 2027.");
    expect(ui.getByTestId("racha-popover").getAttribute("data-estado")).toBe("riesgo");
  });

  it("vacío: «0» y «Empezá hoy tu racha», sin tarjeta de categoría", () => {
    const ui = render(<IndicadorRachaSemanas semanas={0} initialPopoverOpen />);
    expect(ui.getByTestId("racha-popover-num").textContent).toBe("0");
    expect(ui.getByText("Empezá hoy tu racha")).toBeTruthy();
    expect(ui.queryByTestId("racha-popover-categoria")).toBeNull();
  });

  it("sin conexión: «Mostramos tu última racha guardada.»", () => {
    const ui = render(<IndicadorRachaSemanas semanas={4} initialPopoverOpen sinConexion />);
    const aviso = ui.getByTestId("racha-offline");
    expect(aviso.getAttribute("role")).toBe("status");
    expect(aviso.textContent).toContain("Mostramos tu última racha guardada.");
  });

  it("días de la semana: hecho con chip «Entrenaste», hoy marcado", () => {
    const ui = render(
      <IndicadorRachaSemanas
        semanas={2}
        initialPopoverOpen
        dias={[
          { id: "d1", etiqueta: "Día 1", estado: "hecho" },
          { id: "d2", etiqueta: "Día 2", estado: "hoy" },
          { id: "d3", etiqueta: "Día 3", estado: "pendiente" },
        ]}
      />,
    );
    const filas = [...ui.getByTestId("racha-popover-dias").querySelectorAll("li")];
    expect(filas.map((f) => f.getAttribute("data-estado"))).toEqual(["hecho", "hoy", "pendiente"]);
    expect(filas[0]!.textContent).toContain("Entrenaste");
    expect(filas[2]!.textContent).not.toContain("Entrenaste");
  });

  it("rachaEnRiesgo: racha viva sin sesión esta semana → cierre del domingo; con sesión o sin racha → null", () => {
    // Instantes en hora argentina (-03:00), igual que `semanaEnCurso`: no dependen de la zona del runner.
    const hoy = new Date("2026-12-30T10:00:00-03:00"); // miércoles
    const semanaPasada = "2026-12-23T10:00:00-03:00";
    const riesgo = rachaEnRiesgo([semanaPasada], hoy);
    expect(riesgo).not.toBeNull();
    // Cierre: domingo 3/1/2027 23:59:59.999 en Buenos Aires.
    expect(riesgo!.cierra.toISOString()).toBe(new Date("2027-01-03T23:59:59.999-03:00").toISOString());
    expect(rachaEnRiesgo([semanaPasada, "2026-12-29T09:00:00-03:00"], hoy)).toBeNull();
    expect(rachaEnRiesgo(["2026-11-01T00:00:00-03:00"], hoy)).toBeNull();
  });
});

// ───────────────────────── 03 · Mantener para terminar ─────────────────────────

describe("GOZS-1846 · 03 BotonMantener", () => {
  function montarBoton() {
    const onCompletar = vi.fn();
    const ui = render(
      <BotonMantener onCompletar={onCompletar} testId="hold">
        Mantené para terminar
      </BotonMantener>,
    );
    return { onCompletar, boton: () => ui.getByTestId("hold") };
  }

  it("mantener 1,2 s con el puntero confirma una sola vez", () => {
    vi.useFakeTimers();
    const { onCompletar, boton } = montarBoton();
    fireEvent.pointerDown(boton(), { button: 0, pointerId: 1 });
    expect(boton().getAttribute("data-manteniendo")).toBe("true");
    vi.advanceTimersByTime(MANTENER_MS - 1);
    expect(onCompletar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onCompletar).toHaveBeenCalledTimes(1);
    expect(boton().getAttribute("data-manteniendo")).toBe("false");
    vi.advanceTimersByTime(MANTENER_MS * 3);
    expect(onCompletar).toHaveBeenCalledTimes(1);
  });

  it("soltar antes de 1,2 s cancela (pointerup, pointerleave y pointercancel)", () => {
    vi.useFakeTimers();
    const { onCompletar, boton } = montarBoton();
    for (const soltar of ["onPointerUp", "onPointerLeave", "onPointerCancel"]) {
      fireEvent.pointerDown(boton(), { button: 0, pointerId: 1 });
      vi.advanceTimersByTime(600);
      disparar(boton(), soltar, { pointerId: 1 });
      expect(boton().getAttribute("data-manteniendo")).toBe("false");
      vi.advanceTimersByTime(MANTENER_MS * 2);
    }
    expect(onCompletar).not.toHaveBeenCalled();
  });

  it("un click de mouse sin mantener no confirma", () => {
    const { onCompletar, boton } = montarBoton();
    fireEvent.click(boton(), { detail: 1 });
    expect(onCompletar).not.toHaveBeenCalled();
  });

  it("teclado: Enter mantenido confirma; soltarlo antes cancela", () => {
    vi.useFakeTimers();
    const { onCompletar, boton } = montarBoton();
    fireEvent.keyDown(boton(), { key: "Enter" });
    vi.advanceTimersByTime(500);
    disparar(boton(), "onKeyUp", { key: "Enter" });
    vi.advanceTimersByTime(MANTENER_MS);
    expect(onCompletar).not.toHaveBeenCalled();
    fireEvent.keyDown(boton(), { key: "Enter" });
    fireEvent.keyDown(boton(), { key: "Enter", repeat: true });
    vi.advanceTimersByTime(MANTENER_MS);
    expect(onCompletar).toHaveBeenCalledTimes(1);
  });

  it("activación sin puntero (lector de pantalla): doble confirmación", () => {
    const { onCompletar, boton } = montarBoton();
    fireEvent.click(boton(), { detail: 0 });
    expect(onCompletar).not.toHaveBeenCalled();
    expect(boton().textContent).toBe("Confirmá otra vez");
    fireEvent.click(boton(), { detail: 0 });
    expect(onCompletar).toHaveBeenCalledTimes(1);
    expect(boton().textContent).toBe("Mantené para terminar");
  });
});

describe("GOZS-1846 · 03 Terminar sesión en la rutina", () => {
  const DIA_ID = "33333333-3333-4333-8333-333333333333";
  type Ej = LiveWorkoutSession["ejercicios"][number];
  const serie = (n: number, completada = false) => ({
    numero_serie: n, peso_kg: 40, reps_hechas: 10, rpe_real: null, completada, estimated1RM: 50,
  });
  const ej = (id: string, nombre: string, series = [serie(1, true), serie(2), serie(3)]): Ej => ({
    id,
    ejercicio_id: `cat-${id}`,
    nombre,
    musculos_principales: ["Piernas"],
    descanso_segundos: 90,
    rpe_objetivo: 8,
    repeticiones_objetivo: "8-10",
    series,
  });

  function montar(isOnline: boolean, extra: Record<string, unknown> = {}) {
    useChatStore.getState().resetToDefaults();
    useChatStore.getState().markAsRead(DEFAULT_ATHLETE_SENDER.id);
    useOfflineQueueStore.setState({ isOnline, pendingEvents: [], syncError: null });
    useAthleteStore.setState({
      onboardingCompletado: true,
      diaActivoId: DIA_ID,
      ejercicioAbiertoId: null,
      sessionStartedAt: Date.now() - 60_000,
      nivelVistaAlumno: "SIMPLE",
      vistaRecomendadaCoach: "SIMPLE",
      vistaElegidaPorAlumno: "SIMPLE",
      mostrarTimerDescanso: false,
      toastSesion: null,
      ultimaVez: {},
      sesionesCompletadas: [],
      currentSession: {
        id: "11111111-1111-4111-8111-111111111111",
        nombre_rutina: "Lucía Fernández: DÍA 1",
        fecha: new Date().toISOString().slice(0, 10),
        studentId: "22222222-2222-4222-8222-222222222222",
        studentName: "Lucía Fernández",
        dia_id: DIA_ID,
        molestias: [],
        ejercicios: [ej("ej-sq", "Sentadilla"), ej("ej-bp", "Press banca", [serie(1), serie(2), serie(3)])],
      },
      restTimer: { isActive: false, isPaused: false, secondsRemaining: 0, totalSeconds: 0, exerciseName: "", setNumber: 0 },
      ...extra,
    });
  }

  it("paso 1 → paso 2: «¿Terminás ahora?», resumen, hold y «Cancelar» que vuelve al paso 1", () => {
    montar(true);
    const ui = render(<RutinaDelDia />);
    fireEvent.click(ui.getByTestId("terminar-entrenamiento-btn-entrenar"));
    const card = ui.getByTestId("confirmar-terminar-card");
    expect(card.textContent).toContain("¿Terminás ahora?");
    expect(card.textContent).toContain("Te faltan 5 series.");
    expect(card.textContent).toContain("Lo que registraste se guarda igual.");
    expect(ui.getByTestId("terminar-confirmar-btn").textContent).toContain("Mantené para terminar");
    expect(ui.getByTestId("terminar-confirmar-btn").className).toContain("a-mantener");
    expect(ui.queryByTestId("terminar-offline")).toBeNull();
    fireEvent.click(ui.getByTestId("terminar-seguir-btn"));
    expect(ui.queryByTestId("confirmar-terminar-card")).toBeNull();
    expect(ui.getByTestId("terminar-entrenamiento-btn-entrenar")).toBeTruthy();
  });

  it("sin conexión: avisa que la sesión se cierra en el teléfono y sube después", () => {
    montar(false);
    const ui = render(<RutinaDelDia />);
    fireEvent.click(ui.getByTestId("terminar-entrenamiento-btn-entrenar"));
    expect(ui.getByTestId("terminar-offline").textContent).toContain(
      "La sesión se cierra en el teléfono y sube después.",
    );
  });

  it("error al cerrar: la tarjeta queda con «No se pudo cerrar la sesión» y las series intactas", async () => {
    montar(false, {
      marcarDiaCompletado: () => {
        throw new Error("almacenamiento lleno");
      },
    });
    const ui = render(<RutinaDelDia />);
    fireEvent.click(ui.getByTestId("terminar-entrenamiento-btn-entrenar"));
    fireEvent.click(ui.getByTestId("terminar-confirmar-btn"), { detail: 0 });
    fireEvent.click(ui.getByTestId("terminar-confirmar-btn"), { detail: 0 });
    await flush();
    const error = ui.getByTestId("terminar-error");
    expect(error.textContent).toContain("No se pudo cerrar la sesión");
    expect(error.textContent).toContain("Tus series están a salvo. Reintentá.");
    expect(ui.getByTestId("terminar-confirmar-btn").textContent).toContain("Mantené para reintentar");
    const series = useAthleteStore.getState().currentSession.ejercicios[0]!.series;
    expect(series[0]!.completada).toBe(true);
  });
});

// ───────────────────────── Hoja de estilos 15 ─────────────────────────

describe("GOZS-1846 · hoja v10 sin valores sueltos", () => {
  const hoja = fs.readFileSync(
    path.resolve(__dirname, "../app/(athlete)/athlete/v7/15-v10-rpe-racha-terminar.css"),
    "utf8",
  );
  const sinComentarios = hoja.replace(/\/\*[\s\S]*?\*\//g, "");

  it("está importada en el tema Athlete v7", () => {
    expect(leerCssAthleteV7()).toContain(".a-rpe-tramos");
    expect(leerCssAthleteV7()).toContain(".a-mantener-llena");
  });

  it("sin hex, rgba ni px: todo sale de tokens --a-* y rem", () => {
    expect(sinComentarios).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(sinComentarios).not.toMatch(/rgba?\(/i);
    expect(sinComentarios).not.toMatch(/\d+px\b/);
  });

  it("cada @keyframes tiene su par prefers-reduced-motion que apaga esa animación", () => {
    const keyframes = [...sinComentarios.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]!);
    expect(keyframes.length).toBeGreaterThanOrEqual(3);
    const bloquesReduce = [...sinComentarios.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\}\s*\}/g)]
      .map((m) => m[1]!)
      .join("\n");
    for (const nombre of keyframes) {
      const regla = new RegExp(`[^{}]*\\{[^}]*animation:\\s*[^;]*${nombre}`);
      const selector = sinComentarios.match(regla)?.[0].split("{")[0]!.trim().split("\n").pop()!.trim();
      expect(selector, `selector que usa ${nombre}`).toBeTruthy();
      expect(bloquesReduce, `${nombre} sin par reduced-motion`).toContain(`${selector} { animation: none`);
    }
  });
});
