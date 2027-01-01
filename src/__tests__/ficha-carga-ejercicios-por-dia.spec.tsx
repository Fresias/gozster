// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Integración de «Ficha · ejercicios por día» con «Ficha · carga por paneles».
 *
 * El panel «Ejercicios por día» sale de `ficha_alumno` (bloque `cargas_por_ejercicio`) y trae su propia
 * silueta y su propio error. En la ficha, el cuerpo del panel (`IslaCardShell`) ya muestra la silueta y la
 * falla de la fuente `ficha`. Este spec fija el reparto, con la ficha entera sobre jsdom:
 *  - mientras `ficha_alumno` no llegó nunca (primera lectura, falla, reintento, sin acceso) habla **solo** el
 *    cuerpo del panel: una silueta o un error, y el panel real no se dibuja debajo;
 *  - desde que llegó habla **solo** el panel: su contenido, o su propio estado cuando la respuesta vino sin el
 *    bloque (migración sin aplicar) o se está releyendo sin él.
 * En ningún estado hay dos siluetas ni dos errores a la vista en el mismo panel.
 */

// Red falsa: nada responde con datos. El estado de `ficha_alumno` se pone a mano en el store.
const red = vi.hoisted(() => {
  const builder = () => {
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
    from: () => builder(),
    rpc: () => Promise.resolve({ data: null, error: null }),
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente, createClient: () => red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn(async () => undefined) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));
// Sin sesión: el orden de los paneles sale de la caché local y no se lee ni se guarda en la base.
vi.mock("@/lib/session-scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session-scope")>()),
  resolverUsuarioSesionLocal: vi.fn(async () => null),
}));

import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import type { CargasPorEjercicio } from "@/lib/cargas-por-ejercicio";
import { alLlegar, fuentesDePanel } from "@/lib/ficha-carga";
import { purgarAltosFicha } from "@/lib/ficha-altos-cache";
import { PANELES_FICHA } from "@/lib/ficha-paneles-registro";
import { useCoachStudioStore, type FichaAlumnoEstado } from "@/store/use-coach-studio";
import type { DiaRutina, Perfil, PlanEntrenamiento } from "@/types/database.types";
import { storageEnMemoria } from "./helpers/storage-en-memoria";

const PANEL = "ejercicios_por_dia";
const ALUMNA = "e1c4b000-0000-4000-8000-00000000000a";
const COACH = "e1c4b000-0000-4000-8000-0000000000c1";
const PLAN = "e1c4b000-0000-4000-8000-0000000000d1";

let raiz: Root | null = null;
let caja: HTMLDivElement;

const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
const tarjeta = () => caja.querySelector<HTMLElement>(`#isla-${PANEL}`)!;
const en = (testId: string) => [...tarjeta().querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
/** El primero con ese `data-testid` dentro del panel (el test ya contó que hay uno). */
const primero = (testId: string) => en(testId)[0]!;
/** Las dos siluetas posibles: la del cuerpo del panel (carga de la ficha) y la del panel mismo. */
const siluetas = () => ({ cuerpo: en(`isla-silueta-${PANEL}`).length, panel: en("ejercicios-dia-cargando").length });
/** Los dos errores posibles: la falla de la fuente en el cuerpo y el error propio del panel. */
const errores = () => ({ cuerpo: en(`isla-falla-${PANEL}`).length, panel: en("ejercicios-dia-error").length });
const botonesReintentar = () =>
  [...tarjeta().querySelectorAll<HTMLButtonElement>("button")].filter((b) => /Reintenta/.test(b.textContent ?? ""));
/** El cuerpo visible del panel (no el resumen de plegado, que queda montado y oculto). */
const cuerpoVisible = () =>
  [...tarjeta().children].filter((h) => !h.classList.contains("hidden") && !h.classList.contains("s-isla-cab"));

async function montar(nodo: React.ReactElement) {
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
  await act(async () => {
    raiz!.render(nodo);
    await flush();
  });
}

const alumna = {
  id: ALUMNA,
  nombre_completo: "Alumna Cruce Paneles",
  email: null,
  telefono: null,
  estado_membresia: "ACTIVA",
  created_at: "2026-07-01T10:00:00Z",
  updated_at: "2026-07-01T10:00:00Z",
  profesor_asignado_id: COACH,
  rol: "ALUMNO",
  fecha_baja: null,
} as unknown as Perfil;

const rutina = {
  id: PLAN,
  alumno_id: ALUMNA,
  profesor_id: COACH,
  nombre: "Rutina Cruce Paneles",
  estado: "ACTIVO",
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
} as unknown as PlanEntrenamiento;

const dias = [{ id: "e1c4b000-0000-4000-8000-0000000000e1", plan_id: PLAN, nombre: "Día 1", orden: 1 }] as unknown as DiaRutina[];

const BLOQUE: CargasPorEjercicio = { plan_id: PLAN, ejercicios: [], destacados: [] };

const fichaLista = (cambios: Partial<FichaAlumnoEstado> = {}): FichaAlumnoEstado => ({
  estado: "listo",
  llego: true,
  adherencia: { fechas: [], primera: null },
  cuestionario: null,
  cuestionarioRequerido: false,
  totalSesiones: 0,
  siguiente: null,
  ...cambios,
});

const props: StudentDetailProps = {
  alumno: alumna,
  activeTab: "rutina_actual",
  onTabChange: vi.fn(),
  onBack: vi.fn(),
  rutinaActiva: rutina,
  historialPlanes: [],
  dias,
  ejerciciosEnRutina: [],
  ejerciciosCatalogo: [],
  onOpenHistoricalLoads: vi.fn(),
  onClonarUltimaRutina: vi.fn().mockResolvedValue(null),
  isOffline: false,
  onOpenChat: vi.fn(),
  currentUserId: null,
  currentUserRole: null,
  // Lo que pasa la vista de Studio en vivo: pide las fuentes al abrir.
  fuentesPedidas: true,
  cargaMolestias: alLlegar(),
  onReintentarMolestias: vi.fn(),
};

describe("«Ejercicios por día» dentro de la carga de la ficha: una sola silueta y un solo error por panel", () => {
  const cargarFichaAlumno = vi.fn(async (_id: string) => {});
  let consola: ReturnType<typeof vi.spyOn>;

  const ponerFicha = (ficha: FichaAlumnoEstado | undefined) => {
    const s = useCoachStudioStore.getState();
    const fichaAlumno = { ...s.fichaAlumno };
    if (ficha) fichaAlumno[ALUMNA] = ficha;
    else delete fichaAlumno[ALUMNA];
    return { fichaAlumno, cargaComercialFicha: { ...s.cargaComercialFicha, [ALUMNA]: alLlegar() } };
  };
  const abrirCon = async (ficha: FichaAlumnoEstado | undefined) => {
    useCoachStudioStore.setState(ponerFicha(ficha));
    await montar(<StudentDetail {...props} />);
  };
  const pasarA = async (ficha: FichaAlumnoEstado) => {
    await act(async () => {
      useCoachStudioStore.setState(ponerFicha(ficha));
      await flush();
    });
  };

  beforeAll(async () => {
    await precargarSupabaseDiferido();
  });

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.matchMedia = ((consulta: string) => ({
      matches: consulta === "(min-width: 960px)",
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    })) as unknown as typeof window.matchMedia;
    vi.stubGlobal("localStorage", storageEnMemoria());
    localStorage.clear();
    purgarAltosFicha();
    cargarFichaAlumno.mockClear();
    useCoachStudioStore.setState({
      ...useCoachStudioStore.getInitialState(),
      isLiveDatabase: true,
      cargarFichaAlumno,
      cargarFichaAlumnoLazy: vi.fn(async (_id: string) => {}),
    });
    consola = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    consola.mockRestore();
    await act(async () => {
      raiz?.unmount();
      await flush();
    });
    raiz = null;
    caja?.remove();
    vi.unstubAllGlobals();
  });

  it("el panel está en la ficha y sale de `ficha_alumno` (no declara fuentes propias)", () => {
    expect(PANELES_FICHA).toContain(PANEL);
    expect(PANELES_FICHA).toHaveLength(8);
    expect(fuentesDePanel(PANEL)).toEqual(["ficha"]);
  });

  it.each<[string, FichaAlumnoEstado | undefined]>([
    ["todavía no se anotó el pedido", undefined],
    ["primera lectura en curso", { estado: "cargando", llego: false, siguiente: null }],
  ])("primera apertura (%s): una sola silueta, la del cuerpo del panel; la del panel no se dibuja debajo", async (_caso, ficha) => {
    await abrirCon(ficha);
    expect(siluetas()).toEqual({ cuerpo: 1, panel: 0 });
    expect(errores()).toEqual({ cuerpo: 0, panel: 0 });
    expect(tarjeta().getAttribute("aria-busy")).toBe("true");
    expect(primero(`isla-silueta-${PANEL}`).textContent).toBe("Cargando Ejercicios por día");
    // Un solo texto de carga para lectores de pantalla en el cuerpo, y ningún otro `aria-busy` adentro.
    expect(cuerpoVisible()).toHaveLength(1);
    expect(cuerpoVisible()[0]!.textContent).not.toContain("Cargando las cargas por ejercicio");
    expect(tarjeta().querySelectorAll("[aria-busy='true']")).toHaveLength(0);
    expect(en("ejercicios-dia-dias")).toHaveLength(0);
  });

  it("falla la primera lectura: un solo error con un solo «Reintentar», que vuelve a pedir `ficha_alumno`", async () => {
    await abrirCon({ estado: "error", llego: false, siguiente: null });
    expect(errores()).toEqual({ cuerpo: 1, panel: 0 });
    expect(siluetas()).toEqual({ cuerpo: 0, panel: 0 });
    const bloque = primero(`isla-falla-${PANEL}`);
    expect(bloque.querySelector("h3")?.textContent).toBe("No pudimos cargar el panel Ejercicios por día.");
    expect(tarjeta().textContent).not.toContain("No pudimos cargar las cargas por ejercicio.");
    // La falla la anuncia la ficha una sola vez: el panel no suma su `role="alert"`.
    expect(tarjeta().querySelector('[role="alert"]')).toBeNull();
    expect(botonesReintentar()).toHaveLength(1);
    act(() => botonesReintentar()[0]!.click());
    expect(cargarFichaAlumno).toHaveBeenCalledTimes(1);
    expect(cargarFichaAlumno).toHaveBeenCalledWith(ALUMNA);
  });

  it("reintento en curso: el mismo error con «Reintentando…», sin silueta del panel al lado", async () => {
    await abrirCon({ estado: "error", llego: false, siguiente: null });
    await pasarA({ estado: "cargando", llego: false, reintentando: true, siguiente: null });
    expect(errores()).toEqual({ cuerpo: 1, panel: 0 });
    expect(siluetas()).toEqual({ cuerpo: 0, panel: 0 });
    expect(botonesReintentar()).toHaveLength(1);
    expect(botonesReintentar()[0]!.textContent).toContain("Reintentando…");
    expect(botonesReintentar()[0]!.disabled).toBe(true);

    // Llega con su bloque: se ve el panel, sin restos de la falla.
    await pasarA(fichaLista({ cargasPorEjercicio: BLOQUE }));
    expect(errores()).toEqual({ cuerpo: 0, panel: 0 });
    expect(siluetas()).toEqual({ cuerpo: 0, panel: 0 });
    expect(en("ejercicios-dia-dias")).toHaveLength(1);
  });

  it("sin acceso (42501): un solo aviso y ningún «Reintentar» (tampoco el del panel)", async () => {
    await abrirCon({ estado: "error", sinAcceso: true, llego: false, siguiente: null });
    expect(errores()).toEqual({ cuerpo: 1, panel: 0 });
    expect(primero(`isla-falla-${PANEL}`).querySelector("h3")?.textContent).toBe("No tenés acceso a la ficha de este alumno.");
    expect(botonesReintentar()).toHaveLength(0);
  });

  it("llegó con su bloque: el contenido del panel, sin ninguna silueta ni error; el encabezado vuelve a decir su dato", async () => {
    await abrirCon({ estado: "cargando", llego: false, siguiente: null });
    await pasarA(fichaLista({ cargasPorEjercicio: BLOQUE }));
    expect(siluetas()).toEqual({ cuerpo: 0, panel: 0 });
    expect(errores()).toEqual({ cuerpo: 0, panel: 0 });
    expect(tarjeta().hasAttribute("aria-busy")).toBe(false);
    expect(tarjeta().querySelectorAll("[aria-busy='true']")).toHaveLength(0);
    expect(en("ejercicios-dia-dias")).toHaveLength(1);
    expect(tarjeta().querySelector(".s-isla-cab")!.textContent).toContain("mejor carga por sesión");
  });

  it("llegó sin el bloque (migración sin aplicar): lo dice el panel, una sola vez, y su «Reintentar» pide `ficha_alumno`", async () => {
    await abrirCon(fichaLista());
    // La fuente llegó: el cuerpo no muestra falla; el error es de este panel y de nadie más.
    expect(errores()).toEqual({ cuerpo: 0, panel: 1 });
    expect(siluetas()).toEqual({ cuerpo: 0, panel: 0 });
    expect(tarjeta().hasAttribute("data-carga")).toBe(false);
    expect(tarjeta().textContent).toContain("No pudimos cargar las cargas por ejercicio.");
    expect(tarjeta().textContent).not.toContain("No pudimos cargar el panel");
    expect(botonesReintentar()).toHaveLength(1);
    act(() => botonesReintentar()[0]!.click());
    expect(cargarFichaAlumno).toHaveBeenCalledTimes(1);
    expect(cargarFichaAlumno).toHaveBeenCalledWith(ALUMNA);

    // Mientras se relee sin bloque espera el panel (su silueta, una sola): el cuerpo no vuelve a la suya.
    await pasarA(fichaLista({ estado: "cargando" }));
    expect(siluetas()).toEqual({ cuerpo: 0, panel: 1 });
    expect(errores()).toEqual({ cuerpo: 0, panel: 0 });

    // Y si esa relectura falla, vuelve a decirlo el panel (la fuente ya había llegado: el cuerpo no falla).
    await pasarA(fichaLista({ estado: "error" }));
    expect(errores()).toEqual({ cuerpo: 0, panel: 1 });
    expect(siluetas()).toEqual({ cuerpo: 0, panel: 0 });
  });

  it("relectura con el bloque ya llegado (en curso o fallida): se sigue viendo el contenido, sin silueta ni error", async () => {
    await abrirCon(fichaLista({ cargasPorEjercicio: BLOQUE }));
    expect(en("ejercicios-dia-dias")).toHaveLength(1);

    await pasarA(fichaLista({ estado: "cargando", cargasPorEjercicio: BLOQUE }));
    expect(siluetas()).toEqual({ cuerpo: 0, panel: 0 });
    expect(errores()).toEqual({ cuerpo: 0, panel: 0 });
    expect(en("ejercicios-dia-dias")).toHaveLength(1);

    await pasarA(fichaLista({ estado: "error", cargasPorEjercicio: BLOQUE }));
    expect(siluetas()).toEqual({ cuerpo: 0, panel: 0 });
    expect(errores()).toEqual({ cuerpo: 0, panel: 0 });
    expect(en("ejercicios-dia-dias")).toHaveLength(1);
  });

  it("plegado: el resumen dice una sola cosa en cada estado (carga, falla, error del panel)", async () => {
    const resumen = () => primero(`isla-collapsed-summary-${PANEL}`);
    await abrirCon({ estado: "cargando", llego: false, siguiente: null });
    act(() => tarjeta().querySelector<HTMLButtonElement>(`[data-testid="collapse-btn-${PANEL}"]`)!.click());
    expect(resumen().classList.contains("hidden")).toBe(false);
    expect(resumen().textContent).toBe("Cargando Ejercicios por día");

    await pasarA({ estado: "error", llego: false, siguiente: null });
    expect(resumen().textContent).toBe("No pudimos cargar el panel Ejercicios por día.");

    await pasarA(fichaLista());
    expect(resumen().textContent).toBe("No pudimos cargar las cargas por ejercicio.");

    await pasarA(fichaLista({ cargasPorEjercicio: BLOQUE }));
    expect(resumen().textContent).not.toMatch(/Cargando|No pudimos/);
  });
});
