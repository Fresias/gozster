// @vitest-environment jsdom
// «Alumno · días y calendario»: hoja «¿Qué días vas a entrenar?», su entrada en Inicio y en Configuración
// y la parte 20 del CSS. Cubre lo que la auditoría pidió corregir del prototipo: guardar es lo primero y
// exportar viene después, la hoja no promete avisos (ni «tu calendario te avisa»), el archivo es un enlace
// de verdad que no afirma «Agregado», una sola forma de cerrar, y la cantidad de días sale de la rutina.
import * as React from "react";
import { act } from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sb = vi.hoisted(() => ({
  upsert: vi.fn(),
  borrarEq: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) },
    from: () => ({ select: () => Promise.resolve({ data: [], error: null }) }),
    rpc: async () => ({ data: null, error: null }),
  },
}));
vi.mock("@/lib/supabase/browser", () => ({
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANON_KEY: "anon",
  createClient: () => ({ from: () => ({ select: () => Promise.resolve({ data: [], error: null }) }) }),
}));
vi.mock("@/lib/supabase/perezoso", () => {
  const client = { from: () => ({ upsert: sb.upsert, delete: () => ({ eq: sb.borrarEq }) }), auth: {} };
  return { supabaseSiCargado: () => client, obtenerSupabase: async () => client };
});
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/athlete",
  useSearchParams: () => new URLSearchParams(),
}));

import { ConfiguracionAlumnoSheet } from "@/components/athlete/configuracion-alumno-sheet";
import { DiasEntrenoEntrada } from "@/components/athlete/dias-entreno-entrada";
import { DiasEntrenoSheet } from "@/components/athlete/dias-entreno-sheet";
import { setStorageUser } from "@/lib/user-storage";
import { useAthleteStore } from "@/store/use-athlete-store";
import { GUARDAR_DIAS_ENTRENO_ACTION, useDiasEntrenoStore } from "@/store/use-dias-entreno-store";
import { resetBackoffCola, useOfflineQueueStore } from "@/store/use-offline-queue";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALUMNO = "00000000-0000-4000-8000-000000269021";
const PLAN = "00000000-0000-4000-8000-000000269022";
const LMV = { dias: [1, 3, 5], hora: "19:00" };

let root: Root;
let host: HTMLDivElement;

const q = <T extends HTMLElement = HTMLElement>(testId: string) => document.querySelector<T>(`[data-testid="${testId}"]`);
const pedir = <T extends HTMLElement = HTMLElement>(testId: string) => {
  const el = q<T>(testId);
  if (!el) throw new Error(`No está [data-testid="${testId}"]`);
  return el;
};
const texto = (testId: string) => pedir(testId).textContent ?? "";
const tocar = (testId: string) => act(() => pedir(testId).click());
const boton = () => pedir<HTMLButtonElement>("dias-entreno-guardar");
const hoja = () => q("dias-entreno-hoja");
const dias = () => useDiasEntrenoStore.getState();
const cola = () => useOfflineQueueStore.getState().pendingEvents;

function montar(ui: React.ReactElement) {
  act(() => root.render(ui));
}

/** La rutina activa del alumno con `n` días de secuencia (y, si se pide, días repetibles aparte). */
function conRutina(n: number, repetibles = 0, estado = "ACTIVO") {
  const dia = (i: number, repetible: boolean) => ({ id: `d-${i}`, plan_id: PLAN, orden: i, nombre: `Día ${i}`, repetible });
  act(() =>
    useAthleteStore.setState({
      planAlumno: {
        alumnos: [{ id: ALUMNO, nombre_completo: "Alumna Real" }],
        planes: [{ id: PLAN, alumno_id: ALUMNO, nombre: "Plan", estado }],
        dias: [
          ...Array.from({ length: n }, (_, i) => dia(i + 1, false)),
          ...Array.from({ length: repetibles }, (_, i) => dia(n + i + 1, true)),
        ],
        ejerciciosEnRutina: [],
        ejercicios: [],
      } as never,
    }),
  );
}

/** El servidor ya mandó el bloque de este alumno (con días o sin ellos). */
function conBloque(elegidos: { dias: number[]; hora: string } | null) {
  act(() => dias().aplicarBloque(ALUMNO, { version: "v1", elegidos }));
}

async function abrirHoja() {
  montar(<DiasEntrenoSheet />);
  await act(async () => {
    dias().abrirHoja();
  });
}

/** Toca «Guardar» y deja terminar el envío (store, cola y su `import()` diferido). */
async function guardar() {
  await act(async () => {
    boton().click();
  });
  await vi.waitFor(() => expect(boton().getAttribute("aria-busy")).toBe("false"));
  await act(async () => {});
}

const movimiento = (reducido: boolean) =>
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: reducido && media.includes("prefers-reduced-motion"),
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));

beforeEach(() => {
  movimiento(true);
  sb.upsert.mockReset().mockResolvedValue({ error: null });
  sb.borrarEq.mockReset().mockResolvedValue({ error: null });
  setStorageUser(ALUMNO);
  resetBackoffCola();
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useDiasEntrenoStore.setState(useDiasEntrenoStore.getInitialState(), true);
  useAthleteStore.getState().resetSessionToDefaults();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  conRutina(3);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setStorageUser(null);
  vi.unstubAllGlobals();
});

describe("días de entrenamiento · entrada en Inicio", () => {
  it("no se dibuja hasta que el servidor mandó el bloque de días de este alumno", () => {
    montar(<DiasEntrenoEntrada />);
    expect(q("dias-entreno-entrada")).toBeNull();

    conBloque(null);
    expect(texto("dias-entreno-entrada")).toContain("¿Qué días vas a entrenar?");
    expect(texto("dias-entreno-entrada")).toContain("Elegilos y tu coach los ve");
    expect(pedir("dias-entreno-entrada").getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("los días de otro alumno guardados en el teléfono no se muestran", () => {
    act(() => useDiasEntrenoStore.setState({ usuario: "00000000-0000-4000-8000-000000269099", elegidos: LMV, confirmados: LMV }));
    montar(<DiasEntrenoEntrada />);
    expect(q("dias-entreno-entrada")).toBeNull();
  });

  it("con días elegidos dice cuáles y a qué hora", () => {
    conBloque(LMV);
    montar(<DiasEntrenoEntrada />);
    expect(texto("dias-entreno-entrada")).toContain("Tus días de entrenamiento");
    expect(texto("dias-entreno-entrada")).toContain("Lun, mié y vie · 19:00");
    expect(texto("dias-entreno-entrada")).not.toContain("tu rutina tiene");
  });

  it("si la rutina activa pasa a tener más días que los elegidos lo avisa; los días del alumno no cambian solos", () => {
    conBloque(LMV);
    montar(<DiasEntrenoEntrada />);
    conRutina(4);
    expect(texto("dias-entreno-entrada")).toContain("Lun, mié y vie · 19:00 · tu rutina tiene 4 días");
    conRutina(2);
    expect(texto("dias-entreno-entrada")).not.toContain("tu rutina tiene");
    expect(dias().elegidos).toEqual(LMV);
  });

  it("lo que todavía no viajó lo dice", () => {
    conBloque(null);
    act(() => useDiasEntrenoStore.setState({ elegidos: LMV }));
    montar(<DiasEntrenoEntrada />);
    expect(texto("dias-entreno-entrada")).toContain("se envía cuando vuelva la señal");
  });

  it("tocarla abre la hoja", () => {
    conBloque(null);
    montar(
      <>
        <DiasEntrenoEntrada />
        <DiasEntrenoSheet />
      </>,
    );
    expect(hoja()).toBeNull();
    tocar("dias-entreno-entrada");
    expect(hoja()).not.toBeNull();
    expect(dias().hojaAbierta).toBe(true);
  });
});

describe("días de entrenamiento · entrada en Configuración (sin hoja sobre hoja)", () => {
  it("el renglón de Configuración no abre la hoja encima: le avisa al armazón, que cierra Configuración primero", () => {
    conBloque(LMV);
    const onAbrir = vi.fn();
    montar(<ConfiguracionAlumnoSheet isOpen onClose={() => {}} onCerrarSesion={() => {}} onAbrirDiasEntreno={onAbrir} />);

    expect(texto("config-dias-entreno-btn")).toContain("Lun, mié y vie · 19:00");
    tocar("config-dias-entreno-btn");
    expect(onAbrir).toHaveBeenCalledTimes(1);
    expect(dias().hojaAbierta).toBe(false);
  });

  it("sin el bloque del servidor, o sin quien la abra, Configuración no la ofrece", () => {
    montar(<ConfiguracionAlumnoSheet isOpen onClose={() => {}} onCerrarSesion={() => {}} onAbrirDiasEntreno={() => {}} />);
    expect(q("config-dias-entreno-btn")).toBeNull();
    conBloque(null);
    expect(q("config-dias-entreno-btn")).not.toBeNull();
    montar(<ConfiguracionAlumnoSheet isOpen onClose={() => {}} onCerrarSesion={() => {}} />);
    expect(q("config-dias-entreno-btn")).toBeNull();
  });

  it("el armazón cierra Configuración, devuelve el foco a su botón y recién ahí abre la hoja de días", () => {
    const fuente = fs.readFileSync(path.resolve(__dirname, "../components/athlete/athlete-shell.tsx"), "utf8");
    const bloque = fuente.slice(fuente.indexOf("onAbrirDiasEntreno={"), fuente.indexOf("<DiasEntrenoSheet />"));
    expect(bloque.indexOf("setConfigAbierta(false)")).toBeGreaterThan(-1);
    expect(bloque.indexOf("setConfigAbierta(false)")).toBeLessThan(bloque.indexOf("abrirHoja()"));
    expect(bloque).toContain("configBtnRef.current?.focus()");
    // Una sola hoja de días en toda la app, montada en el armazón.
    expect(fuente.match(/<DiasEntrenoSheet \/>/g)).toHaveLength(1);
    const inicio = fs.readFileSync(path.resolve(__dirname, "../components/athlete/inicio-mis-dias.tsx"), "utf8");
    expect(inicio).toContain("<DiasEntrenoEntrada />");
    expect(inicio).not.toContain("DiasEntrenoSheet");
  });
});

describe("días de entrenamiento · la hoja", () => {
  it("es una hoja de la app: diálogo modal con su título, foco en el título y una sola forma de cerrar a la vista", async () => {
    conBloque(null);
    await abrirHoja();

    const dialogo = hoja()!;
    expect(dialogo.getAttribute("role")).toBe("dialog");
    expect(dialogo.getAttribute("aria-modal")).toBe("true");
    const titulo = document.getElementById(dialogo.getAttribute("aria-labelledby")!)!;
    expect(titulo.textContent).toBe("¿Qué días vas a entrenar?");
    expect(document.activeElement).toBe(titulo);
    const cierres = [...dialogo.querySelectorAll("button")].filter((b) => /cerrar|listo/i.test(`${b.getAttribute("aria-label") ?? ""} ${b.textContent ?? ""}`));
    expect(cierres).toHaveLength(1);
    expect(cierres[0]!.getAttribute("data-testid")).toBe("dias-entreno-cerrar");

    tocar("dias-entreno-cerrar");
    expect(hoja()).toBeNull();
    expect(dias().hojaAbierta).toBe(false);
  });

  it("Escape la cierra", async () => {
    conBloque(null);
    await abrirHoja();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(hoja()).toBeNull();
  });

  it("sin días, guardar está deshabilitado y el motivo está a la vista, atado al botón", async () => {
    conBloque(null);
    await abrirHoja();

    expect(boton().disabled).toBe(true);
    expect(boton().textContent).toBe("Guardar mis días");
    const resumen = pedir("dias-entreno-resumen");
    expect(resumen.textContent).toContain("Elegí al menos un día");
    expect(resumen.textContent).toContain("Tu rutina tiene 3 días por semana.");
    expect(resumen.getAttribute("aria-live")).toBe("polite");
    expect(boton().getAttribute("aria-describedby")).toBe(resumen.id);
    // Nada de exportar antes de guardar.
    expect(q("dias-entreno-exportar")).toBeNull();
    expect(q("dias-entreno-archivo")).toBeNull();
  });

  it("los siete días son botones con su nombre completo y su estado", async () => {
    conBloque(null);
    await abrirHoja();
    const grupo = document.querySelector('[role="group"][aria-label="Días de la semana"]')!;
    const botones = [...grupo.querySelectorAll("button")];
    expect(botones.map((b) => b.textContent)).toEqual(["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]);
    expect(botones.map((b) => b.getAttribute("aria-label"))).toEqual(["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]);
    expect(botones.every((b) => b.getAttribute("aria-pressed") === "false")).toBe(true);
    tocar("dias-entreno-dia-3");
    expect(pedir("dias-entreno-dia-3").getAttribute("aria-pressed")).toBe("true");
  });

  it("el resumen dice el evento antes de guardarlo y lo compara con la rutina activa", async () => {
    conBloque(null);
    await abrirHoja();
    tocar("dias-entreno-dia-5");
    tocar("dias-entreno-dia-1");
    tocar("dias-entreno-dia-3");

    expect(texto("dias-entreno-resumen")).toContain("Lunes, miércoles y viernes a las 19:00");
    expect(texto("dias-entreno-resumen")).toContain("Los 3 días de tu rutina · cada semana");
    expect(boton().disabled).toBe(false);

    tocar("dias-entreno-dia-1");
    expect(texto("dias-entreno-resumen")).toContain("Miércoles y viernes a las 19:00");
    expect(texto("dias-entreno-resumen")).toContain("2 de los 3 días de tu rutina · cada semana");
  });

  it("la cantidad de días sale de la rutina activa: si cambia, el texto cambia; sin rutina activa no la nombra", async () => {
    conBloque(null);
    await abrirHoja();
    for (const d of [1, 3, 5]) tocar(`dias-entreno-dia-${d}`);

    conRutina(4, 2);
    expect(texto("dias-entreno-resumen")).toContain("3 de los 4 días de tu rutina · cada semana");
    conRutina(2);
    expect(texto("dias-entreno-resumen")).toContain("Los 2 días de tu rutina y 1 más · cada semana");
    conRutina(3, 0, "INACTIVO");
    expect(texto("dias-entreno-resumen")).toContain("Cada semana");
    expect(texto("dias-entreno-resumen")).not.toContain("rutina");
  });

  it("la hora: cuatro de un toque y «Otra», que se corre de a media hora", async () => {
    conBloque(null);
    await abrirHoja();
    tocar("dias-entreno-dia-2");
    const horas = () => [...document.querySelectorAll('[aria-labelledby="dias-entreno-hora"] button')];
    expect(horas().map((b) => b.textContent)).toEqual(["07:00", "18:00", "19:00", "20:00", "Otra"]);
    expect(horas().find((b) => b.getAttribute("aria-pressed") === "true")!.textContent).toBe("19:00");
    expect(q("dias-entreno-hora-valor")).toBeNull();

    act(() => (horas()[0] as HTMLButtonElement).click());
    expect(texto("dias-entreno-resumen")).toContain("Martes a las 07:00");

    tocar("dias-entreno-otra-hora");
    expect(pedir("dias-entreno-otra-hora").getAttribute("aria-pressed")).toBe("true");
    expect(texto("dias-entreno-hora-valor")).toBe("07:00");
    expect(pedir("dias-entreno-hora-valor").getAttribute("aria-live")).toBe("polite");
    tocar("dias-entreno-hora-mas");
    tocar("dias-entreno-hora-mas");
    tocar("dias-entreno-hora-mas");
    expect(texto("dias-entreno-hora-valor")).toBe("08:30");
    expect(texto("dias-entreno-resumen")).toContain("Martes a las 08:30");
    tocar("dias-entreno-hora-menos");
    expect(texto("dias-entreno-hora-valor")).toBe("08:00");
    expect(pedir("dias-entreno-hora-menos").getAttribute("aria-label")).toBe("Media hora antes");
    expect(pedir("dias-entreno-hora-mas").getAttribute("aria-label")).toBe("Media hora después");

    // Volver a una hora de un toque saca el control de «Otra».
    act(() => (horas()[2] as HTMLButtonElement).click());
    expect(q("dias-entreno-hora-valor")).toBeNull();
    expect(texto("dias-entreno-resumen")).toContain("Martes a las 19:00");
  });

  it("con una hora guardada que no es de las de un toque, abre en «Otra» con esa hora", async () => {
    conBloque({ dias: [6], hora: "10:30" });
    await abrirHoja();
    expect(pedir("dias-entreno-otra-hora").getAttribute("aria-pressed")).toBe("true");
    expect(texto("dias-entreno-hora-valor")).toBe("10:30");
  });
});

describe("días de entrenamiento · guardar primero, exportar después", () => {
  it("guardar manda los días por la cola y recién entonces ofrece el archivo de calendario", async () => {
    conBloque(null);
    await abrirHoja();
    for (const d of [1, 3, 5]) tocar(`dias-entreno-dia-${d}`);
    expect(q("dias-entreno-archivo")).toBeNull();

    await guardar();

    expect(sb.upsert).toHaveBeenCalledTimes(1);
    expect(sb.upsert).toHaveBeenCalledWith({ alumno_id: ALUMNO, dias: [1, 3, 5], hora: "19:00" }, { onConflict: "alumno_id" });
    expect(cola()).toHaveLength(0);
    expect(dias().elegidos).toEqual(LMV);
    expect(boton().textContent).toBe("Días guardados");
    expect(boton().disabled).toBe(true);
    const novedad = pedir("dias-entreno-novedad");
    expect(novedad.getAttribute("role")).toBe("status");
    expect(novedad.textContent).toMatch(/^Días guardados\. Tu coach ya los ve\. Vale desde el \d{1,2} [a-z]{3} \d{4}\.$/);

    // El archivo aparece después del botón de guardar, como acción secundaria.
    const archivo = pedir<HTMLAnchorElement>("dias-entreno-archivo");
    expect(boton().compareDocumentPosition(archivo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(archivo.className).toContain("a-soft");
    expect(boton().className).toContain("a-gym");
  });

  it("el archivo es un enlace de descarga de verdad, armado en el teléfono, con la regla semanal y sin datos de la cuenta", async () => {
    conBloque(LMV);
    await abrirHoja();

    const archivo = pedir<HTMLAnchorElement>("dias-entreno-archivo");
    expect(archivo.tagName).toBe("A");
    expect(archivo.getAttribute("download")).toBe("entrenamiento-gozster.ics");
    const href = archivo.getAttribute("href")!;
    expect(href.startsWith("data:text/calendar;charset=utf-8,")).toBe(true);
    const ics = decodeURIComponent(href.slice(href.indexOf(",") + 1));
    expect(ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR");
    expect(ics).toContain("SUMMARY:Entrenamiento");
    expect(ics).toMatch(/DTSTART;TZID=America\/Argentina\/Buenos_Aires:\d{8}T190000/);
    expect(ics).toContain(`UID:${dias().uidCalendario}`);
    // Nada de la cuenta ni de la sesión: ni el id del alumno, ni su nombre, ni enlaces, ni alarmas.
    expect(ics).not.toContain(ALUMNO);
    expect(ics).not.toMatch(/Alumna|https?:|VALARM|ATTENDEE|ORGANIZER/);
    // No es un interruptor ni afirma que ya está en el calendario.
    expect(archivo.hasAttribute("aria-pressed")).toBe(false);
    expect(archivo.textContent).toBe("Guardar archivo de calendario");
    expect(texto("dias-entreno-contenido")).not.toMatch(/agregado/i);
  });

  it("dice que el calendario externo no se actualiza solo y no promete que avise", async () => {
    conBloque(LMV);
    await abrirHoja();
    expect(texto("dias-entreno-exportar")).toContain("tu calendario no se actualiza solo");
    expect(texto("dias-entreno-exportar")).toContain("borrá el evento anterior");
    expect(texto("dias-entreno-contenido")).not.toMatch(/calendario te avisa/i);
  });

  it("con cambios sin guardar el archivo se retira: nunca se exporta algo distinto de lo guardado", async () => {
    conBloque(LMV);
    await abrirHoja();
    expect(boton().textContent).toBe("Días guardados");
    expect(boton().disabled).toBe(true);
    expect(q("dias-entreno-archivo")).not.toBeNull();

    tocar("dias-entreno-dia-2");
    expect(boton().textContent).toBe("Guardar cambios");
    expect(boton().disabled).toBe(false);
    expect(q("dias-entreno-archivo")).toBeNull();

    tocar("dias-entreno-dia-2");
    expect(boton().textContent).toBe("Días guardados");
    expect(q("dias-entreno-archivo")).not.toBeNull();
  });

  it("mientras guarda, el botón está ocupado y un segundo toque no manda nada más", async () => {
    conBloque(null);
    let soltar: (v: { error: null }) => void = () => {};
    sb.upsert.mockReturnValue(new Promise((res) => (soltar = res)));
    await abrirHoja();
    tocar("dias-entreno-dia-1");

    await act(async () => {
      boton().click();
    });
    expect(boton().getAttribute("aria-busy")).toBe("true");
    expect(boton().disabled).toBe(true);
    expect(boton().textContent).toBe("Guardando…");
    await act(async () => {
      boton().click();
    });
    await vi.waitFor(() => expect(sb.upsert).toHaveBeenCalledTimes(1));

    await act(async () => {
      soltar({ error: null });
    });
    await vi.waitFor(() => expect(boton().textContent).toBe("Días guardados"));
    expect(sb.upsert).toHaveBeenCalledTimes(1);
  });

  it("si el servidor lo rechaza, lo dice con «No pudimos…», deja reintentar y no ofrece el archivo", async () => {
    conBloque(null);
    sb.upsert.mockResolvedValue({ error: { code: "42501", message: "rls" } });
    await abrirHoja();
    tocar("dias-entreno-dia-1");
    await guardar();

    const error = pedir("dias-entreno-error");
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent).toBe("No pudimos guardar tus días. Probá de nuevo.Reintentar");
    expect(boton().disabled).toBe(false);
    expect(boton().textContent).toBe("Guardar mis días");
    expect(q("dias-entreno-archivo")).toBeNull();
    expect(dias().elegidos).toBeNull();

    // Tocar algo limpia el error.
    tocar("dias-entreno-dia-2");
    expect(q("dias-entreno-error")).toBeNull();
  });

  it("quitar los días: sin ninguno elegido y con días guardados, el botón los quita y dice qué pasa", async () => {
    conBloque(LMV);
    await abrirHoja();
    for (const d of [1, 3, 5]) tocar(`dias-entreno-dia-${d}`);

    expect(boton().textContent).toBe("Quitar mis días");
    expect(boton().disabled).toBe(false);
    expect(texto("dias-entreno-resumen")).toContain("Sin días elegidos");
    expect(texto("dias-entreno-resumen")).toContain("Si los quitás, tu coach deja de verlos.");

    await guardar();
    expect(sb.borrarEq).toHaveBeenCalledWith("alumno_id", ALUMNO);
    expect(sb.upsert).not.toHaveBeenCalled();
    expect(dias().elegidos).toBeNull();
    expect(texto("dias-entreno-novedad")).toBe("Listo, quitamos tus días.");
    expect(boton().textContent).toBe("Guardar mis días");
    expect(boton().disabled).toBe(true);
    expect(q("dias-entreno-archivo")).toBeNull();
  });
});

describe("días de entrenamiento · sin señal", () => {
  it("avisa antes de guardar, guarda en el teléfono, encola un solo evento y lo dice", async () => {
    conBloque(null);
    act(() => useOfflineQueueStore.setState({ isOnline: false }));
    await abrirHoja();
    tocar("dias-entreno-dia-1");
    expect(texto("dias-entreno-novedad")).toBe("Sin señal: lo guardamos en este teléfono y lo enviamos después.");

    await guardar();

    expect(sb.upsert).not.toHaveBeenCalled();
    expect(cola().map((e) => e.action)).toEqual([GUARDAR_DIAS_ENTRENO_ACTION]);
    expect(texto("dias-entreno-novedad")).toBe("Guardado en este teléfono. Lo enviamos cuando vuelva la señal.");
    expect(boton().textContent).toBe("Días guardados");
    // El archivo se arma en el teléfono: también está sin señal.
    expect(q("dias-entreno-archivo")).not.toBeNull();
  });

  it("al reabrir la hoja con el guardado todavía en la cola, lo sigue diciendo", async () => {
    conBloque(null);
    act(() => useOfflineQueueStore.setState({ isOnline: false }));
    await abrirHoja();
    tocar("dias-entreno-dia-1");
    await guardar();
    tocar("dias-entreno-cerrar");

    await act(async () => {
      dias().abrirHoja();
    });
    expect(texto("dias-entreno-novedad")).toBe("Guardado en este teléfono. Lo enviamos cuando vuelva la señal.");
    expect(pedir("dias-entreno-dia-1").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("días de entrenamiento · v10 pieza 05: aviso ok con fecha, reintentar y sin promesas de aviso", () => {
  it("«Días guardados» es un aviso ok (.v-aviso--ok) con la fecha del primer día en formato «4 ene 2027»", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-31T15:00:00-03:00")); // jueves
    try {
      conBloque(null);
      await abrirHoja();
      tocar("dias-entreno-dia-1");
      await guardar();
      const ok = pedir("dias-entreno-ok");
      expect(ok.className.split(/\s+/)).toEqual(expect.arrayContaining(["v-aviso", "v-aviso--ok"]));
      expect(ok.querySelector("svg")).not.toBeNull();
      expect(texto("dias-entreno-desde")).toBe("Vale desde el 4 ene 2027.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("si falla, «Reintentar» vuelve a mandar lo elegido sin perderlo", async () => {
    conBloque(null);
    sb.upsert.mockResolvedValueOnce({ error: { code: "42501", message: "rls" } });
    await abrirHoja();
    tocar("dias-entreno-dia-2");
    await guardar();
    expect(q("dias-entreno-error")).not.toBeNull();
    expect(pedir("dias-entreno-dia-2").getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      pedir("dias-entreno-reintentar").click();
    });
    await vi.waitFor(() => expect(boton().textContent).toBe("Días guardados"));
    expect(sb.upsert).toHaveBeenCalledTimes(2);
    expect(sb.upsert).toHaveBeenLastCalledWith({ alumno_id: ALUMNO, dias: [2], hora: "19:00" }, { onConflict: "alumno_id" });
    expect(q("dias-entreno-error")).toBeNull();
  });

  it("no promete avisos ni ofrece activarlos: la bajada solo dice que el coach los ve", async () => {
    conBloque(null);
    await abrirHoja();
    expect(texto("dias-entreno-bajada")).toBe("Tu coach los ve.");
    expect(q("dias-entreno-activar-aviso")).toBeNull();
    expect(hoja()!.textContent).not.toMatch(/te avisamos|Activar avisos/);
  });
});

describe("días de entrenamiento · salidas con usePresencia", () => {
  it("con movimiento, «Otra» sale marcada con data-saliendo en vez de desaparecer de golpe", async () => {
    movimiento(false);
    conBloque(null);
    await abrirHoja();
    tocar("dias-entreno-otra-hora");
    const control = () => document.querySelector<HTMLElement>(".a-agenda-dias__otra");
    expect(control()!.hasAttribute("data-saliendo")).toBe(false);

    const horas = [...document.querySelectorAll<HTMLButtonElement>('[aria-labelledby="dias-entreno-hora"] button')];
    act(() => horas[1]!.click());
    expect(control()).not.toBeNull();
    expect(control()!.hasAttribute("data-saliendo")).toBe(true);
  });

  it("el componente no anima con relojes: usa AthleteSheet y usePresencia", () => {
    const fuente = fs.readFileSync(path.resolve(__dirname, "../components/athlete/dias-entreno-sheet.tsx"), "utf8");
    expect(fuente).toContain("<AthleteSheet");
    expect(fuente).toContain("usePresencia(");
    expect(fuente).not.toMatch(/setTimeout|setInterval|Date\.now\(\)|new Date\(\)/);
    expect(fuente).not.toMatch(/aria-pressed=\{[^}]*\}[^>]*href|target="_blank"/);
    // Sin enlaces a calendarios web: lo único que sale del teléfono es el archivo que arma la app.
    expect(fuente).not.toMatch(/calendar\.google|outlook\.|https?:\/\//);
  });
});

describe("días de entrenamiento · hoja 20-dias-calendario.css", () => {
  const raiz = path.resolve(__dirname, "..");
  const dirV7 = path.join(raiz, "app/(athlete)/athlete/v7");
  const css = fs.readFileSync(path.join(dirV7, "20-dias-calendario.css"), "utf8");
  const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const fuentes = ["dias-entreno-sheet.tsx", "dias-entreno-entrada.tsx"]
    .map((f) => fs.readFileSync(path.join(raiz, "components/athlete", f), "utf8"))
    .join("\n");

  it("se importa en athlete-v7.css después de las partes 01 a 14 y no pasa de 600 líneas", () => {
    const entrada = fs.readFileSync(path.resolve(dirV7, "../athlete-v7.css"), "utf8");
    const imports = [...entrada.matchAll(/^@import "\.\/v7\/([^"]+)";$/gm)].map((m) => m[1]!);
    expect(imports).toContain("20-dias-calendario.css");
    expect(imports.indexOf("20-dias-calendario.css")).toBeGreaterThan(imports.findIndex((n) => n.startsWith("14-")));
    expect(css.split("\n").length - 1).toBeLessThanOrEqual(600);
  });

  it("todo selector vive en .theme-athlete[data-v7] .a-agenda-dias y no trae reglas «solo lienzo» ni el velo del prototipo", () => {
    const selectores = [...sinComentarios.matchAll(/(^|\})\s*([^{}@]+)\{/g)]
      .map((m) => m[2]!.trim())
      .filter((s) => s && !/^(from|to|\d+%)$/.test(s));
    expect(selectores.length).toBeGreaterThan(12);
    for (const grupo of selectores) {
      for (const sel of grupo.split(",")) {
        expect(sel.trim(), sel).toMatch(/^\.theme-athlete\[data-v7\] \.a-agenda-dias/);
      }
    }
    expect(css).not.toContain("a-lz-quieto");
    expect(sinComentarios).not.toMatch(/a-agenda-dias__velo|data-sale=|data-entra=|\[aria-pressed="true"\]/);
    expect(sinComentarios).not.toMatch(/\.a-(app|route|view|scroll|sheet-wrap)\b/);
    expect(sinComentarios).not.toMatch(/844px|position:\s*fixed/);
  });

  it("solo transform y opacity, tiempos por token, sin tamaños de texto propios ni colores literales", () => {
    const keyframes = [...sinComentarios.matchAll(/@keyframes [\w-]+\s*\{([\s\S]*?\})\s*\}/g)].map((m) => m[1]!);
    expect(keyframes).toHaveLength(1);
    for (const cuerpo of keyframes) {
      const propiedades = [...cuerpo.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
      expect(new Set(propiedades)).toEqual(new Set(["opacity", "transform"]));
    }
    expect(sinComentarios).not.toMatch(/\btransition\b/);
    const animaciones = sinComentarios.split("\n").filter((l) => /animation/.test(l));
    expect(animaciones.length).toBeGreaterThan(0);
    for (const linea of animaciones) expect(linea, linea).not.toMatch(/(?<![\w.-])\d*\.?\d+m?s\b/);
    expect([...new Set([...sinComentarios.matchAll(/animation: ([\w-]+)/g)].map((m) => m[1]))].filter((n) => n !== "none").sort()).toEqual([
      "a-agenda-dias-sale",
      "a-brota",
      "a-pop",
      "a-sube",
    ]);
    // Los dos tamaños fuera de escala del prototipo (0.8125rem y 0.9375rem) no se portaron.
    expect(sinComentarios).not.toMatch(/font-size|font:/);
    expect(sinComentarios).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|\b(white|black)\b/);
  });

  it("toda clase a-agenda-dias* del componente tiene regla y toda regla se usa", () => {
    const enCss = new Set([...sinComentarios.matchAll(/\.(a-agenda-dias[\w-]*)/g)].map((m) => m[1]!));
    const enFuente = new Set([...fuentes.matchAll(/\b(a-agenda-dias[\w-]*)/g)].map((m) => m[1]!));
    expect([...enFuente].sort()).toEqual([...enCss].sort());
  });

  it("táctil: días, horas, − y + y «Reintentar» miden 48 px con cualquier puntero, y los días van en cuatro columnas", () => {
    expect(sinComentarios).not.toContain("pointer: coarse");
    expect(sinComentarios).toMatch(/\.a-agenda-dias \.a-chips button\s*\{[^}]*min-width: 48px;[^}]*min-height: 48px;/);
    expect(sinComentarios).toMatch(/\.a-agenda-dias__otra button\s*\{[^}]*width: 48px;[^}]*height: 48px;/);
    expect(sinComentarios).toMatch(/\.a-agenda-dias__error \.a-link\s*\{[^}]*min-width: 48px;[^}]*min-height: 48px;/);
    expect(sinComentarios).toMatch(/\.a-agenda-dias__semana\s*\{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
    expect(sinComentarios).not.toMatch(/repeat\(7,/);
    // La regla de los días solo suelta el ancho mínimo (lo da la grilla); no vuelve a bajar el alto.
    const semana = sinComentarios.match(/\.a-agenda-dias \.a-agenda-dias__semana button\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(semana).toContain("min-width: 0;");
    expect(semana).not.toContain("min-height");
    expect(sinComentarios).not.toMatch(/44px/);
  });

  it("v10: «Días guardados» usa .v-aviso--ok con los tokens --a-ok-* y hay par prefers-reduced-motion que apaga cada animación", () => {
    const ok = sinComentarios.match(/\.v-aviso--ok\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(ok).toContain("background: var(--a-ok-bg);");
    expect(ok).toContain("color: var(--a-ok-fg);");
    expect(ok).toContain("border: 1px solid var(--a-ok-line);");
    const reducido = sinComentarios.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\}\s*\}/)?.[1] ?? "";
    expect(reducido).toContain("animation: none;");
    for (const clase of ["a-agenda-dias__otra", "a-agenda-dias__exportar", "a-agenda-dias__novedad > span", "a-agenda-dias > .a-btn .a-i"]) {
      expect(reducido, clase).toContain(clase);
    }
  });

  it("los textos usan las clases de la escala a-t-*", () => {
    const clases = [...fuentes.matchAll(/className="([^"]+)"/g)].flatMap((m) => m[1]!.split(/\s+/));
    const deTexto = clases.filter((c) => c.startsWith("a-t-"));
    expect(deTexto.length).toBeGreaterThan(8);
    for (const c of deTexto) expect(["a-t-sec", "a-t-bs", "a-t-label"]).toContain(c);
    expect(fuentes).not.toMatch(/text-\[|text-(xs|sm|base|lg|xl)\b|style=\{\{[^}]*fontSize/);
  });
});
