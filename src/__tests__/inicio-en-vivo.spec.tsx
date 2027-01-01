// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import fs from "node:fs";
import path from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Inicio · «Entrenando ahora» y «Actividad», con React de verdad sobre jsdom:
 *  A. «Entrenando ahora»: una sesión, varias (una clase de 12), ninguna, dato viejo, carga, error y series al desplegar;
 *  B. «Actividad»: pago informado según rol (sin Confirmar ni Rechazar), descartar con foco estable, «ver más»;
 *  C. el contenedor: lee los bloques de `sync_studio`, no repite lo que vive en otra parte, descarta por persona;
 *  D. el reloj único de 60 s: pide la resincronización de siempre y se apaga con la pestaña oculta;
 *  E. la hoja 28 y el código: sin capas numéricas, sin flotar, sin temporizadores propios.
 */

const red = vi.hoisted(() => ({
  rpc: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  respuestas: {} as Record<string, (args: Record<string, unknown>) => { data: unknown; error: unknown }>,
  finanzas: "completo" as "completo" | "lectura" | "ninguno",
  copiaLocal: [] as string[],
  fichas: [] as string[],
  sync: {
    listo: true,
    sincronizando: false,
    error: null as string | null,
    snapshot: null,
    resincronizar: (() => Promise.resolve()) as () => Promise<void>,
  },
}));

vi.mock("@/lib/supabase/perezoso", () => {
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      red.rpc.push({ fn, args });
      return red.respuestas[fn]?.(args) ?? { data: null, error: null };
    },
  };
  return { supabaseSiCargado: () => client, obtenerSupabase: async () => client };
});
vi.mock("@/lib/studio-snapshot-cache", () => ({
  actualizarSnapshotStudioLocal: async (userId: string) => {
    red.copiaLocal.push(userId);
    return true;
  },
}));
vi.mock("@/components/coach/studio-local-first-provider", () => ({ useStudioLocalFirst: () => red.sync }));
vi.mock("@/store/use-organizacion", () => ({ usePermisosStudio: () => ({ finanzas: red.finanzas }) }));
vi.mock("@/lib/ficha-en-url", () => ({ abrirFichaEnUrl: (id: string) => void red.fichas.push(id) }));

import { leerCssStudioV3, partesCssStudioV3, reglasCss } from "@/__tests__/helpers/studio-v3-css";
import { ActividadInicio } from "@/components/coach/inicio/actividad-inicio";
import { EntrenandoAhora } from "@/components/coach/inicio/entrenando-ahora";
import { InicioEnVivo } from "@/components/coach/inicio/inicio-en-vivo";
import { reiniciarArranqueStudio } from "@/lib/arranque-studio";
import { horaLocal } from "@/lib/hora-gimnasio";
import {
  leerActividad,
  leerEntrenandoAhora,
  type AvisoActividad,
  type SeriesSesionEnVivo,
  type SesionEnVivo,
} from "@/lib/inicio-en-vivo";
import { olvidarBloquesInicio, publicarBloquesInicio } from "@/store/use-inicio-studio-sync";

const AHORA = Date.parse("2026-12-30T15:00:20.000Z");
const MIN = 60_000;
const hace = (ms: number) => new Date(AHORA - ms).toISOString();
const USUARIO = "00000000-0000-4000-8000-000000002660";
const id = (letra: string, n: number) => `00000000-0000-4000-8000-0000000${letra}${String(n).padStart(4, "0")}`;

const sesionCruda = (n: number, extra: Record<string, unknown> = {}) => ({
  sesion_id: id("a", n),
  alumno_id: id("b", n),
  alumno_nombre: `Alumno ${n}`,
  dia_nombre: "Día A",
  rutina_nombre: "Fuerza",
  empezo_at: hace(40 * MIN),
  ultimo_dato_at: hace(2 * MIN),
  ejercicios_total: 6,
  ejercicios_hechos: 2,
  series_hechas: 7,
  ejercicio_actual: "Sentadilla",
  dolor: null,
  ...extra,
});
const pagoCrudo = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `pago:${id("c", n)}`,
  tipo: "pago_informado",
  ref_id: id("c", n),
  alumno_id: id("b", n),
  alumno_nombre: `Alumno ${n}`,
  cuando: hace(30 * MIN),
  monto: 45000,
  ...extra,
});
const terminadaCruda = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `sesion:${id("d", n)}`,
  tipo: "sesion_terminada",
  ref_id: id("d", n),
  alumno_id: id("b", n),
  alumno_nombre: `Alumno ${n}`,
  cuando: hace(50 * MIN),
  dia_nombre: "Día A",
  duracion_min: 62,
  cierre_automatico: false,
  ...extra,
});

const sesiones = (crudas: unknown[]): SesionEnVivo[] => leerEntrenandoAhora({ total: crudas.length, sesiones: crudas }).sesiones;
const avisos = (crudos: unknown[]): AvisoActividad[] => leerActividad({ avisos: crudos });

const SERIES: SeriesSesionEnVivo = {
  sesionId: id("a", 1),
  ejercicios: [
    {
      ejercicioId: "e1",
      nombre: "Sentadilla",
      seriesPrevistas: 4,
      seriesHechas: 2,
      esActual: true,
      series: [
        { numero: 1, pesoKg: 80, reps: 8, rpe: 7 },
        { numero: 2, pesoKg: 82.5, reps: 8, rpe: 8 },
      ],
    },
    { ejercicioId: "e2", nombre: "Remo", seriesPrevistas: 3, seriesHechas: 0, esActual: false, series: [] },
  ],
};

let raiz: Root | null = null;
let caja: HTMLDivElement | null = null;

function montar(nodo: React.ReactNode): HTMLDivElement {
  caja = document.createElement("div");
  caja.className = "theme-studio";
  caja.setAttribute("data-v3", "");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
  act(() => raiz!.render(nodo));
  return caja;
}
const uno = (testid: string, base: ParentNode = document) => base.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
const todos = (prefijo: string, base: ParentNode = document) =>
  Array.from(base.querySelectorAll<HTMLElement>(`[data-testid^="${prefijo}"]`));
const texto = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const clic = (el: Element | null | undefined) => {
  if (!el) throw new Error("No está el elemento a tocar");
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
};
/** Deja correr promesas e `import()` pendientes. */
async function asentar(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled();
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}
function fijarVisibilidad(estado: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => estado });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(AHORA);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  reiniciarArranqueStudio();
  olvidarBloquesInicio();
  red.rpc.length = 0;
  red.copiaLocal.length = 0;
  red.fichas.length = 0;
  red.respuestas = {};
  red.finanzas = "completo";
  red.sync = { listo: true, sincronizando: false, error: null, snapshot: null, resincronizar: vi.fn(async () => {}) };
});

afterEach(async () => {
  // Un pedido de series que quedó en vuelo termina acá y no se cuela en la prueba siguiente.
  await asentar();
  act(() => raiz?.unmount());
  caja?.remove();
  raiz = null;
  caja = null;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ─────────────────────────────── A. Entrenando ahora ───────────────────────────────

function entrenando(props: Partial<React.ComponentProps<typeof EntrenandoAhora>> = {}) {
  const leerSeries = vi.fn(async () => SERIES);
  const onReintentar = vi.fn();
  const onVerFicha = vi.fn();
  const onEscribirle = vi.fn();
  const lista = props.sesiones === undefined ? sesiones([sesionCruda(1)]) : props.sesiones;
  montar(
    <EntrenandoAhora
      total={lista?.length ?? 0}
      ahoraMs={AHORA}
      cargando={false}
      error={false}
      onReintentar={onReintentar}
      onVerFicha={onVerFicha}
      onEscribirle={onEscribirle}
      leerSeries={leerSeries}
      {...props}
      sesiones={lista}
    />,
  );
  return { leerSeries, onReintentar, onVerFicha, onEscribirle };
}
const disparador = (n: number) => uno(`sesion-viva-${id("b", n)}-plegable-disparador`);
const panel = (n: number) => uno(`sesion-viva-${id("b", n)}-plegable-panel`);

describe("Entrenando ahora · una sesión", () => {
  it("llega desplegada, con el resumen y las series pedidas una sola vez", async () => {
    const { leerSeries } = entrenando();
    expect(texto(uno("entrenando-cuenta"))).toBe("1 alumno");
    expect(disparador(1)?.getAttribute("aria-expanded")).toBe("true");
    expect(texto(uno("sesion-viva-avance"))).toBe("Día A · 2 de 6 ejercicios · Ahora: Sentadilla");
    expect(texto(uno("sesion-viva-ultimo-dato"))).toBe(`Último dato: Hoy, ${horaLocal(hace(2 * MIN))}`);
    expect(uno("sesion-viva-series-cargando")).not.toBeNull();
    await asentar();
    expect(leerSeries).toHaveBeenCalledTimes(1);
    expect(leerSeries).toHaveBeenCalledWith(id("a", 1));
    const ejercicios = uno("sesion-viva-ejercicios")!;
    expect(texto(ejercicios)).toContain("Sentadilla");
    expect(texto(ejercicios)).toContain("En curso · 2 de 4 series");
    expect(texto(ejercicios)).toContain("Serie 2 · 82,5 kg × 8 · RPE 8");
    expect(texto(ejercicios)).toContain("Pendiente · Sin empezar");
    expect(uno("sesion-viva-series-cargando")).toBeNull();
  });

  it("«Ver ficha» y «Escribirle» llevan al alumno de esa sesión", async () => {
    const { onVerFicha, onEscribirle } = entrenando();
    await asentar();
    clic(uno("sesion-viva-ficha"));
    clic(uno("sesion-viva-escribirle"));
    expect(onVerFicha).toHaveBeenCalledWith(id("b", 1));
    expect(onEscribirle).toHaveBeenCalledWith(id("b", 1));
  });

  it("si las series no llegan, lo dice y deja reintentar", async () => {
    const leerSeries = vi.fn<(sesionId: string) => Promise<SeriesSesionEnVivo>>();
    leerSeries.mockRejectedValueOnce(new Error("P0002")).mockResolvedValue(SERIES);
    entrenando({ leerSeries });
    await asentar();
    expect(texto(uno("sesion-viva-series-error"))).toContain("No pudimos cargar las series.");
    clic(uno("sesion-viva-series-reintentar"));
    await asentar();
    expect(leerSeries).toHaveBeenCalledTimes(2);
    expect(uno("sesion-viva-ejercicios")).not.toBeNull();
  });

  it("cuando llega un dato nuevo a la sesión abierta, vuelve a pedir sus series", async () => {
    const leerSeries = vi.fn(async () => SERIES);
    const props = { total: 1, ahoraMs: AHORA, cargando: false, error: false, onReintentar: () => {}, onVerFicha: () => {}, leerSeries };
    montar(<EntrenandoAhora {...props} sesiones={sesiones([sesionCruda(1)])} />);
    await asentar();
    act(() => raiz!.render(<EntrenandoAhora {...props} sesiones={sesiones([sesionCruda(1, { ultimo_dato_at: hace(0) })])} />));
    await asentar();
    expect(leerSeries).toHaveBeenCalledTimes(2);
  });
});

describe("Entrenando ahora · varias sesiones", () => {
  const doce = () => sesiones(Array.from({ length: 12 }, (_, i) => sesionCruda(i + 1)));

  it("una clase de 12 se lee: todas plegadas y sin pedir ninguna serie", async () => {
    const { leerSeries } = entrenando({ sesiones: doce() });
    await asentar();
    expect(texto(uno("entrenando-cuenta"))).toBe("12 alumnos");
    const filas = uno("entrenando-lista")!.querySelectorAll(":scope > li");
    expect(filas).toHaveLength(12);
    for (let n = 1; n <= 12; n += 1) {
      expect(disparador(n)?.getAttribute("aria-expanded")).toBe("false");
      expect(panel(n)?.hasAttribute("inert")).toBe(true);
    }
    expect(leerSeries).not.toHaveBeenCalled();
  });

  it("al desplegar una fila pide las series de esa sesión, y solo de esa", async () => {
    const { leerSeries } = entrenando({ sesiones: doce() });
    clic(disparador(5));
    await asentar();
    expect(disparador(5)?.getAttribute("aria-expanded")).toBe("true");
    expect(leerSeries).toHaveBeenCalledTimes(1);
    expect(leerSeries).toHaveBeenCalledWith(id("a", 5));
    expect(uno("sesion-viva-ejercicios", panel(5)!)).not.toBeNull();
  });

  it("si hay más en curso que las listadas, lo dice", () => {
    entrenando({ sesiones: doce(), total: 31 });
    expect(texto(uno("entrenando-tope"))).toBe("Hay 31 en curso: se listan las 12 con datos más recientes.");
  });
});

describe("Entrenando ahora · ninguna, dato viejo, carga y error", () => {
  it("nadie entrenando: un vacío discreto", () => {
    entrenando({ sesiones: [] });
    expect(texto(uno("entrenando-vacio"))).toContain("Nadie está entrenando ahora.");
    expect(uno("entrenando-cuenta")).toBeNull();
    expect(uno("entrenando-lista")).toBeNull();
  });

  it("sin datos desde hace un rato: lo marca con texto y avisa que puede ser falta de señal", async () => {
    entrenando({ sesiones: sesiones([sesionCruda(1, { ultimo_dato_at: hace(25 * MIN) })]) });
    await asentar();
    expect(texto(uno("sesion-viva-sin-datos"))).toBe("Sin datos recientes");
    expect(texto(uno("sesion-viva-nota-senal"))).toContain("Puede estar sin señal");
    expect(uno(`sesion-viva-${id("b", 1)}`)?.hasAttribute("data-sin-datos")).toBe(true);
  });

  it("al día no lleva la marca", () => {
    entrenando();
    expect(uno("sesion-viva-sin-datos")).toBeNull();
    expect(uno("sesion-viva-nota-senal")).toBeNull();
  });

  it("pasadas las 3 horas sin datos ya no cuenta como entrenando (regla de la app del alumno)", () => {
    entrenando({
      sesiones: sesiones([sesionCruda(1, { ultimo_dato_at: hace(181 * MIN) }), sesionCruda(2, { ultimo_dato_at: hace(179 * MIN) })]),
    });
    expect(uno(`sesion-viva-${id("b", 1)}`)).toBeNull();
    expect(uno(`sesion-viva-${id("b", 2)}`)).not.toBeNull();
    expect(texto(uno("entrenando-cuenta"))).toBe("1 alumno");
  });

  it("el dolor va con el rojo del sistema y solo el nivel: sin zona, sin escala y nunca en oro", () => {
    entrenando({ sesiones: sesiones([sesionCruda(1, { dolor: "alto" }), sesionCruda(2, { dolor: "medio" }), sesionCruda(3)]) });
    const [alto, medio] = todos("sesion-viva-dolor");
    expect(texto(alto)).toBe("Dolor alto");
    expect(alto!.className).toContain("s-chip--error");
    expect(texto(medio)).toBe("Dolor moderado");
    expect(medio!.className).toContain("s-chip--aviso");
    expect(todos("sesion-viva-dolor")).toHaveLength(2);
    expect(texto(uno("entrenando-ahora"))).not.toMatch(/EVA|lumbar|rodilla|hombro/i);
  });

  it("primera carga: esqueleto con nombre para lector", () => {
    entrenando({ sesiones: null, cargando: true });
    expect(uno("entrenando-cargando")?.getAttribute("role")).toBe("status");
    expect(uno("entrenando-vacio")).toBeNull();
  });

  it("sin dato y con error: lo dice y deja reintentar", () => {
    const { onReintentar } = entrenando({ sesiones: null, cargando: false, error: true });
    expect(texto(uno("entrenando-error"))).toContain("No pudimos cargar quién está entrenando.");
    clic(uno("entrenando-reintentar"));
    expect(onReintentar).toHaveBeenCalledTimes(1);
  });

  it("con error y copia local: muestra lo último y avisa que no pudo actualizar", () => {
    entrenando({ error: true });
    expect(texto(uno("entrenando-desactualizado"))).toContain("No pudimos actualizar quién está entrenando.");
    expect(uno("entrenando-lista")).not.toBeNull();
  });
});

// ─────────────────────────────── B. Actividad ───────────────────────────────

function actividad(props: Partial<React.ComponentProps<typeof ActividadInicio>> = {}) {
  const onDescartar = vi.fn();
  const onIrACobros = vi.fn();
  const onVerFicha = vi.fn();
  const onReintentar = vi.fn();
  const lista = props.avisos === undefined ? avisos([pagoCrudo(1), terminadaCruda(2)]) : props.avisos;
  montar(
    <ActividadInicio
      ahoraMs={AHORA}
      finanzas="completo"
      cargando={false}
      error={false}
      onReintentar={onReintentar}
      onDescartar={onDescartar}
      onVerFicha={onVerFicha}
      onIrACobros={onIrACobros}
      {...props}
      avisos={lista}
    />,
  );
  return { onDescartar, onIrACobros, onVerFicha, onReintentar };
}
const aviso = (crudo: { id: string }) => uno(`actividad-aviso-${crudo.id}`);

describe("Actividad · pago informado según rol", () => {
  it("head coach: ve el monto, se dice con texto que espera y el aviso lleva a Cobros (sin Confirmar ni Rechazar)", () => {
    const { onIrACobros } = actividad();
    const fila = aviso(pagoCrudo(1))!;
    expect(texto(uno("actividad-aviso-texto", fila))).toMatch(/^Informó un pago de \$\s?45\.000/);
    expect(texto(uno("actividad-aviso-estado", fila))).toBe("Espera tu confirmación");
    expect(texto(uno("actividad-cuenta"))).toBe("2 avisos · 1 espera tu confirmación");
    clic(uno("actividad-ir-a-cobros", fila));
    expect(onIrACobros).toHaveBeenCalledTimes(1);
    const botones = Array.from(uno("actividad-inicio")!.querySelectorAll("button")).map((b) => texto(b) || b.getAttribute("aria-label"));
    expect(botones.join("|")).not.toMatch(/Confirmar|Rechazar/);
  });

  it("coach con finanzas en lectura: lee que lo confirma el head coach y no tiene a dónde ir a resolverlo", () => {
    actividad({ finanzas: "lectura" });
    const fila = aviso(pagoCrudo(1))!;
    expect(texto(uno("actividad-aviso-estado", fila))).toBe("Lo confirma el head coach");
    expect(uno("actividad-ir-a-cobros", fila)).toBeNull();
    expect(texto(uno("actividad-cuenta"))).toBe("2 avisos");
  });

  it("monto oculto (llegó NULL): el aviso va sin monto", () => {
    actividad({ avisos: avisos([pagoCrudo(1, { monto: null })]) });
    expect(texto(uno("actividad-aviso-texto"))).toBe("Informó un pago");
    expect(texto(uno("actividad-inicio"))).not.toContain("$");
  });

  it("sesión terminada: lleva a la ficha y no espera respuesta", () => {
    const { onVerFicha } = actividad();
    const fila = aviso(terminadaCruda(2))!;
    expect(texto(uno("actividad-aviso-texto", fila))).toBe("Terminó Día A · 62 min");
    expect(uno("actividad-aviso-estado", fila)).toBeNull();
    clic(uno("actividad-ver-ficha", fila));
    expect(onVerFicha).toHaveBeenCalledWith(id("b", 2));
  });
});

describe("Actividad · descartar y «ver más»", () => {
  it("dice qué hace descartar: lo oculta solo para vos y no borra nada", () => {
    actividad();
    expect(texto(uno("actividad-nota-descartar"))).toBe(
      "Descartar un aviso lo oculta solo para vos. No borra nada: el pago sigue en Cobros y la sesión, en la ficha.",
    );
  });

  it("descartar avisa cuál y deja el foco en el aviso que sigue; con el último, en el título", () => {
    const crudos = [terminadaCruda(1), terminadaCruda(2), terminadaCruda(3)];
    function Caja() {
      const [lista, setLista] = React.useState(() => avisos(crudos));
      return (
        <ActividadInicio
          avisos={lista}
          ahoraMs={AHORA}
          finanzas="completo"
          cargando={false}
          error={false}
          onReintentar={() => {}}
          onDescartar={(a) => setLista((previa) => previa.filter((x) => x.id !== a.id))}
          onVerFicha={() => {}}
          onIrACobros={() => {}}
        />
      );
    }
    montar(<Caja />);
    const descartar = (c: { id: string }) => uno(`actividad-descartar-${c.id}`);
    expect(descartar(crudos[0]!)?.getAttribute("aria-label")).toBe("Descartar el aviso de Alumno 1");
    clic(descartar(crudos[0]!));
    expect(aviso(crudos[0]!)).toBeNull();
    expect(document.activeElement).toBe(descartar(crudos[1]!));
    clic(descartar(crudos[2]!));
    expect(document.activeElement).toBe(descartar(crudos[1]!));
    clic(descartar(crudos[1]!));
    expect(uno("actividad-vacia")).not.toBeNull();
    expect(document.activeElement?.id).toBe("actividad-t");
  });

  it("hasta 4 a la vista; «ver más» muestra todos y lo dice con aria-expanded", () => {
    actividad({ avisos: avisos(Array.from({ length: 7 }, (_, i) => terminadaCruda(i + 1))) });
    const lista = uno("actividad-lista")!;
    expect(lista.querySelectorAll(":scope > li")).toHaveLength(4);
    const verMas = uno("actividad-ver-mas")!;
    expect(texto(verMas)).toBe("Ver los 7 avisos");
    expect(verMas.getAttribute("aria-expanded")).toBe("false");
    expect(verMas.getAttribute("aria-controls")).toBe(lista.id);
    clic(verMas);
    expect(lista.querySelectorAll(":scope > li")).toHaveLength(7);
    expect(lista.getAttribute("data-todos")).toBe("true");
    expect(texto(verMas)).toBe("Ver menos");
    expect(verMas.getAttribute("aria-expanded")).toBe("true");
  });

  it("con 4 o menos no hay «ver más»", () => {
    actividad();
    expect(uno("actividad-ver-mas")).toBeNull();
  });

  it("vacía, carga y error", () => {
    actividad({ avisos: [] });
    expect(texto(uno("actividad-vacia"))).toContain("No hay actividad nueva.");
    act(() => raiz!.unmount());
    caja!.remove();
    actividad({ avisos: null, cargando: true });
    expect(uno("actividad-cargando")?.getAttribute("role")).toBe("status");
    act(() => raiz!.unmount());
    caja!.remove();
    const { onReintentar } = actividad({ avisos: null, cargando: false, error: true });
    expect(texto(uno("actividad-error"))).toContain("No pudimos cargar la actividad.");
    clic(uno("actividad-reintentar"));
    expect(onReintentar).toHaveBeenCalledTimes(1);
  });
});

// ─────────────────────────────── C. El contenedor ───────────────────────────────

function publicar(bloques: { entrenando_ahora?: unknown[]; actividad?: unknown[] } | null, userId = USUARIO) {
  publicarBloquesInicio({
    userId,
    rol: "HEAD_COACH",
    tambienEntrena: null,
    bloques: bloques
      ? {
          ...(bloques.entrenando_ahora && {
            entrenando_ahora: { total: bloques.entrenando_ahora.length, sesiones: bloques.entrenando_ahora },
          }),
          ...(bloques.actividad && { actividad: { avisos: bloques.actividad } }),
        }
      : {},
  });
}

function contenedor(props: Partial<React.ComponentProps<typeof InicioEnVivo>> = {}) {
  const navegar = vi.fn();
  const onEscribirle = vi.fn();
  montar(<InicioEnVivo userId={USUARIO} isLiveMode isOnline navegar={navegar} onEscribirle={onEscribirle} {...props} />);
  return { navegar, onEscribirle };
}

describe("Inicio en vivo · lee los bloques de sync_studio", () => {
  it("dibuja las dos secciones con lo que trajo el viaje del arranque, sin pedir nada más", async () => {
    publicar({ entrenando_ahora: [sesionCruda(1), sesionCruda(2)], actividad: [pagoCrudo(3), terminadaCruda(4)] });
    contenedor();
    await asentar();
    expect(texto(uno("entrenando-cuenta"))).toBe("2 alumnos");
    expect(texto(uno("actividad-cuenta"))).toBe("2 avisos · 1 espera tu confirmación");
    // Dos sesiones: plegadas, no se pidió ninguna serie; el reloj no dispara nada al montar.
    expect(red.rpc).toEqual([]);
    expect(red.sync.resincronizar).not.toHaveBeenCalled();
  });

  it("no repite lo que vive en otra parte: en curso solo en «Entrenando ahora»; dolor y alta, en ninguna de las dos", () => {
    publicar({
      entrenando_ahora: [sesionCruda(1, { dolor: "alto" })],
      actividad: [
        terminadaCruda(2),
        { ...terminadaCruda(1), id: "dolor:1", tipo: "ALERTA_DOLOR" },
        { ...terminadaCruda(5), id: "alta:5", tipo: "ALTA_ALUMNO" },
        { ...terminadaCruda(1), id: "curso:1", tipo: "sesion_en_curso" },
      ],
    });
    contenedor();
    const lista = uno("actividad-lista")!;
    expect(lista.querySelectorAll(":scope > li")).toHaveLength(1);
    expect(texto(lista)).not.toContain("Alumno 1");
    expect(texto(lista)).not.toContain("Alumno 5");
    expect(todos("sesion-viva-dolor")).toHaveLength(1);
  });

  it("los bloques de otra cuenta no se muestran", () => {
    publicar({ entrenando_ahora: [sesionCruda(1)], actividad: [terminadaCruda(2)] }, "00000000-0000-4000-8000-00000000ffff");
    contenedor();
    expect(uno("entrenando-lista")).toBeNull();
    expect(uno("actividad-lista")).toBeNull();
    expect(uno("entrenando-cargando")).not.toBeNull();
  });

  it("en modo demostración no se dibuja", () => {
    publicar({ entrenando_ahora: [sesionCruda(1)], actividad: [terminadaCruda(2)] });
    contenedor({ isLiveMode: false });
    expect(uno("inicio-en-vivo")).toBeNull();
  });

  it("si el viaje falló y no hay copia, las dos secciones dejan reintentar el mismo viaje", () => {
    red.sync.error = "No pudimos sincronizar Studio.";
    contenedor();
    clic(uno("entrenando-reintentar"));
    clic(uno("actividad-reintentar"));
    expect(red.sync.resincronizar).toHaveBeenCalledTimes(2);
    expect(red.rpc).toEqual([]);
  });
});

describe("Inicio en vivo · por rol", () => {
  const bloques = { entrenando_ahora: [sesionCruda(1)], actividad: [pagoCrudo(3), terminadaCruda(4)] };

  it("head coach: el pago informado lleva a Cobros", () => {
    publicar(bloques);
    const { navegar } = contenedor();
    clic(uno("actividad-ir-a-cobros"));
    expect(navegar).toHaveBeenCalledWith("/studio/cobros");
  });

  it("coach sin finanzas: el pago no se dibuja aunque llegara; la sesión terminada sí", () => {
    red.finanzas = "ninguno";
    publicar(bloques);
    contenedor();
    expect(aviso(pagoCrudo(3))).toBeNull();
    expect(aviso(terminadaCruda(4))).not.toBeNull();
    expect(texto(uno("actividad-inicio"))).not.toContain("$");
    expect(texto(uno("actividad-cuenta"))).toBe("1 aviso");
  });

  it("coach con finanzas: lo lee sin acción", () => {
    red.finanzas = "lectura";
    publicar(bloques);
    contenedor();
    expect(texto(uno("actividad-aviso-estado"))).toBe("Lo confirma el head coach");
    expect(uno("actividad-ir-a-cobros")).toBeNull();
  });
});

describe("Inicio en vivo · descartar por persona", () => {
  const bloques = { entrenando_ahora: [], actividad: [pagoCrudo(3), terminadaCruda(4)] };

  it("oculta el aviso en el acto, lo guarda en la base con tipo de lista cerrada e id, y lo saca de la copia local", async () => {
    publicar(bloques);
    contenedor();
    clic(uno(`actividad-descartar-${pagoCrudo(3).id}`));
    expect(aviso(pagoCrudo(3))).toBeNull();
    expect(aviso(terminadaCruda(4))).not.toBeNull();
    await asentar();
    expect(red.rpc).toEqual([{ fn: "descartar_actividad", args: { p_tipo: "PAGO_INFORMADO", p_id: id("c", 3) } }]);
    expect(red.copiaLocal).toEqual([USUARIO]);
    expect(uno("actividad-error-descarte")).toBeNull();
  });

  it("un viaje que salió antes y todavía trae el aviso no lo hace reaparecer", async () => {
    publicar(bloques);
    contenedor();
    clic(uno(`actividad-descartar-${terminadaCruda(4).id}`));
    await asentar();
    act(() => publicar({ entrenando_ahora: [], actividad: [pagoCrudo(3), terminadaCruda(4), terminadaCruda(5)] }));
    expect(aviso(terminadaCruda(4))).toBeNull();
    expect(aviso(terminadaCruda(5))).not.toBeNull();
    expect(red.rpc[0]).toEqual({ fn: "descartar_actividad", args: { p_tipo: "SESION_TERMINADA", p_id: id("d", 4) } });
  });

  it("si la base no lo guarda, el aviso vuelve y lo decimos", async () => {
    red.respuestas.descartar_actividad = () => ({ data: null, error: { code: "42501", message: "sin permiso" } });
    publicar(bloques);
    contenedor();
    clic(uno(`actividad-descartar-${pagoCrudo(3).id}`));
    await asentar();
    expect(aviso(pagoCrudo(3))).not.toBeNull();
    expect(texto(uno("actividad-error-descarte"))).toContain("No pudimos descartar el aviso.");
    expect(red.copiaLocal).toEqual([]);
  });

  it("al cambiar de cuenta no quedan descartes de la anterior", async () => {
    publicar(bloques);
    contenedor();
    clic(uno(`actividad-descartar-${pagoCrudo(3).id}`));
    await asentar();
    act(() => raiz!.unmount());
    caja!.remove();
    const OTRA = "00000000-0000-4000-8000-00000000eeee";
    act(() => publicar(bloques, OTRA));
    contenedor({ userId: OTRA });
    expect(aviso(pagoCrudo(3))).not.toBeNull();
  });
});

describe("Inicio en vivo · series bajo demanda", () => {
  it("con una sola sesión las pide a `sesion_en_vivo_series` con el id; nada de series viaja en el bloque", async () => {
    red.respuestas.sesion_en_vivo_series = () => ({
      data: {
        sesion_id: id("a", 1),
        ejercicios: [
          { ejercicio_id: "e1", nombre: "Sentadilla", series_previstas: 4, series_hechas: 1, es_actual: true, series: [{ numero: 1, peso_kg: 80, reps: 8, rpe: 7 }] },
        ],
      },
      error: null,
    });
    publicar({ entrenando_ahora: [sesionCruda(1)], actividad: [] });
    contenedor();
    await asentar();
    expect(red.rpc).toEqual([{ fn: "sesion_en_vivo_series", args: { p_sesion_id: id("a", 1) } }]);
    expect(texto(uno("sesion-viva-ejercicios"))).toContain("Serie 1 · 80 kg × 8 · RPE 7");
  });
});

// ─────────────────────────────── D. El reloj de 60 s ───────────────────────────────

describe("Inicio en vivo · un reloj de 60 s, pausado con la pestaña oculta", () => {
  const avanzar = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });

  it("no pide nada al montar; cada minuto pide la resincronización de siempre, una vez", () => {
    publicar({ entrenando_ahora: [], actividad: [] });
    contenedor();
    expect(vi.getTimerCount()).toBe(1);
    expect(red.sync.resincronizar).not.toHaveBeenCalled();
    avanzar(30_000);
    expect(red.sync.resincronizar).not.toHaveBeenCalled();
    avanzar(31_000);
    expect(red.sync.resincronizar).toHaveBeenCalledTimes(1);
    avanzar(60_000);
    expect(red.sync.resincronizar).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
    expect(red.rpc).toEqual([]);
  });

  it("con la pestaña oculta no queda ningún temporizador ni pide nada; al volver se pone al día en el momento", () => {
    publicar({ entrenando_ahora: [], actividad: [] });
    contenedor();
    fijarVisibilidad("hidden");
    expect(vi.getTimerCount()).toBe(0);
    avanzar(5 * MIN);
    expect(red.sync.resincronizar).not.toHaveBeenCalled();
    fijarVisibilidad("visible");
    expect(red.sync.resincronizar).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("sin conexión el reloj sigue moviendo las horas pero no pide nada", () => {
    publicar({ entrenando_ahora: [], actividad: [] });
    contenedor({ isOnline: false });
    avanzar(3 * MIN);
    expect(red.sync.resincronizar).not.toHaveBeenCalled();
  });

  it("al desmontar se suelta el temporizador", () => {
    publicar({ entrenando_ahora: [], actividad: [] });
    contenedor();
    act(() => raiz!.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });

  it("el paso del reloj vence la sesión sin datos aunque no llegue nada nuevo", () => {
    publicar({ entrenando_ahora: [sesionCruda(1, { ultimo_dato_at: hace(178 * MIN) }), sesionCruda(2)], actividad: [] });
    contenedor({ isOnline: false });
    expect(texto(uno("entrenando-cuenta"))).toBe("2 alumnos");
    avanzar(3 * MIN);
    expect(texto(uno("entrenando-cuenta"))).toBe("1 alumno");
  });
});

// ─────────────────────────────── E. Hoja 28 y código ───────────────────────────────

describe("Inicio en vivo · hoja 28 y contratos", () => {
  const RUTA = path.resolve(__dirname, "../app/(coach)/studio/v3/28-inicio-en-vivo.css");
  const FUENTES = ["inicio-en-vivo.tsx", "entrenando-ahora.tsx", "actividad-inicio.tsx", "use-minuto-en-vivo.ts"].map((f) =>
    fs.readFileSync(path.resolve(__dirname, "../components/coach/inicio", f), "utf8"),
  );

  it("la hoja 28 está importada y va antes de la de movimiento reducido", () => {
    const partes = partesCssStudioV3().map((p) => path.basename(p));
    expect(partes).toContain("28-inicio-en-vivo.css");
    expect(partes.indexOf("28-inicio-en-vivo.css")).toBeLessThan(partes.indexOf("09-movimiento-reducido.css"));
    expect(leerCssStudioV3()).toContain(".s-actividad__lista");
  });

  it("no flota ni usa capas: sin position fija o absoluta, sin z-index, sin :hover que abra nada, sin animaciones", () => {
    const css = fs.readFileSync(RUTA, "utf8");
    const reglas = reglasCss(css);
    expect(reglas.length).toBeGreaterThan(10);
    for (const regla of reglas) {
      for (const selector of regla.selectores) expect(selector.startsWith(".theme-studio[data-v3] ")).toBe(true);
    }
    const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(sinComentarios).not.toMatch(/position\s*:\s*(fixed|absolute|sticky)/);
    expect(sinComentarios).not.toMatch(/z-index/);
    expect(sinComentarios).not.toMatch(/:hover|animation|transition|@keyframes/);
    expect(sinComentarios).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/);
  });

  it("las dos listas tienen tope de alto y se recorren adentro", () => {
    const reglas = reglasCss(fs.readFileSync(RUTA, "utf8"));
    const de = (selector: string) => reglas.find((r) => r.selectores.includes(`.theme-studio[data-v3] ${selector}`))?.cuerpo ?? "";
    expect(de(".s-vivo__lista")).toMatch(/max-height:[^;]+;\s*overflow-y:\s*auto/);
    expect(de('.s-actividad__lista[data-todos="true"]')).toMatch(/max-height:[^;]+;\s*overflow-y:\s*auto/);
  });

  it("los componentes no traen temporizadores, relojes ni Realtime propios", () => {
    for (const fuente of FUENTES) {
      expect(fuente).not.toMatch(/setTimeout|setInterval|requestAnimationFrame/);
      expect(fuente).not.toMatch(/Date\.now\(|new Date\(\)/);
      expect(fuente).not.toMatch(/realtime|\.channel\(|postgres_changes/i);
      expect(fuente).not.toMatch(/onMouseEnter|onMouseOver|onFocus=/);
    }
  });

  it("el reloj es el compartido de Studio (un solo temporizador), no uno nuevo", () => {
    expect(FUENTES[3]).toContain('from "@/components/coach/agenda/use-reloj"');
  });

  it("el servicio no viaja en el JS inicial: el contenedor lo trae con import()", () => {
    expect(FUENTES[0]).toContain('import("@/services/inicio-en-vivo-service")');
    expect(FUENTES[0]).not.toMatch(/^import .*inicio-en-vivo-service/m);
  });

  it("Inicio dibuja las dos secciones en la página, antes del directorio", () => {
    const vista = fs.readFileSync(path.resolve(__dirname, "../components/coach/coach-studio-view.tsx"), "utf8");
    expect(vista.indexOf("<InicioEnVivo")).toBeGreaterThan(vista.indexOf("<ResumenInicio"));
    expect(vista.indexOf("<InicioEnVivo")).toBeLessThan(vista.indexOf("<DirectorioInicio"));
  });

  it("el contenedor no suma JS inicial a /studio: Inicio lo carga con next/dynamic", () => {
    const vista = fs.readFileSync(path.resolve(__dirname, "../components/coach/coach-studio-view.tsx"), "utf8");
    expect(vista).toContain('import("@/components/coach/inicio/inicio-en-vivo")');
    expect(vista).not.toMatch(/^import .*inicio\/inicio-en-vivo"/m);
  });
});
