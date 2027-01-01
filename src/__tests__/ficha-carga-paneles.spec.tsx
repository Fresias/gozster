// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * «Ficha · carga por paneles», con React de verdad sobre jsdom:
 *  A. el cuerpo de un panel (`IslaCardShell`): silueta con el nombre del panel y `aria-busy`, falla con
 *     `ErrorSeccion` en forma `bloque` («Reintentar», «Reintentando…», sin acceso) y contenido;
 *  B. el hook de la ficha (`useCargaFicha`): al cambiar de alumno no queda a la vista el estado del anterior;
 *  C. la ficha entera: primera apertura, llegada por fuente, reapertura, cambio de alumno, falla de una
 *     fuente con el resto usable, 42501 sin «Reintentar», reintento en curso, molestias, alto recordado y
 *     el único aviso (sin banda).
 */

// Red falsa: nada responde con datos. El estado de cada fuente se pone a mano en el store.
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
const informe = vi.hoisted(() => ({ reportarErrorApp: vi.fn(async (_e: unknown) => undefined) }));

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente, createClient: () => red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: informe.reportarErrorApp }));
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
import { CargaFichaContexto, type CargaFicha } from "@/components/coach/student-detail/carga-ficha-contexto";
import { IslaCardShell } from "@/components/coach/student-detail/islas";
import { useCargaFicha } from "@/components/coach/student-detail/use-carga-ficha";
import { CLAVE_ALTOS_FICHA, purgarAltosFicha } from "@/lib/ficha-altos-cache";
import {
  alFallar,
  alLlegar,
  alPedir,
  altoTipicoDe,
  AVISO_FICHA_CARGADA,
  AVISO_FICHA_CON_FALLA,
  AVISO_FICHA_SIN_ACCESO,
  type EstadoFuente,
  type VistaPanel,
} from "@/lib/ficha-carga";
import { useCoachStudioStore, type FichaAlumnoEstado } from "@/store/use-coach-studio";
import type { Perfil, PlanEntrenamiento } from "@/types/database.types";
import { storageEnMemoria } from "./helpers/storage-en-memoria";

let raiz: Root | null = null;
let caja: HTMLDivElement;

const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
const uno = (testId: string) => caja.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const tarjeta = (id: string) => caja.querySelector<HTMLElement>(`#isla-${id}`)!;
const silueta = (id: string) => uno(`isla-silueta-${id}`);
const falla = (id: string) => uno(`isla-falla-${id}`);
const reintentar = (id: string) => uno(`isla-reintentar-${id}`) as HTMLButtonElement | null;

async function montar(nodo: React.ReactElement) {
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
  await act(async () => {
    raiz!.render(nodo);
    await flush();
  });
}
async function redibujar(nodo: React.ReactElement) {
  await act(async () => {
    raiz!.render(nodo);
    await flush();
  });
}
async function desmontar() {
  await act(async () => {
    raiz?.unmount();
    await flush();
  });
  raiz = null;
  caja?.remove();
}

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
  informe.reportarErrorApp.mockClear();
});

afterEach(async () => {
  await desmontar();
  vi.unstubAllGlobals();
});

/* ─────────────────────────── A · el cuerpo de un panel ─────────────────────────── */

const SILUETA: VistaPanel = { tipo: "silueta" };
const CONTENIDO: VistaPanel = { tipo: "contenido" };
const fallaDe = (cambios: Partial<Extract<VistaPanel, { tipo: "falla" }>> = {}): VistaPanel => ({
  tipo: "falla",
  fuente: "ficha",
  sinAcceso: false,
  reintentando: false,
  ...cambios,
});

function cargaFalsa(vista: VistaPanel, cambios: Partial<CargaFicha> = {}): CargaFicha {
  return { vistaDe: vi.fn(() => vista), altoDe: () => 321, alMedir: vi.fn(), reintentar: vi.fn(), ...cambios };
}

function Panel({
  carga,
  ...props
}: { carga: CargaFicha | null } & Partial<React.ComponentProps<typeof IslaCardShell>>) {
  return (
    <CargaFichaContexto.Provider value={carga}>
      <IslaCardShell
        id="routine_workbench"
        title="Rutina"
        isCollapsed={false}
        onToggleCollapse={() => {}}
        meta="12 sesiones"
        badge={<span data-testid="insignia">3</span>}
        compactSummary={<span data-testid="resumen-real">resumen real</span>}
        {...props}
      >
        <p data-testid="cuerpo-real">cuerpo real</p>
      </IslaCardShell>
    </CargaFichaContexto.Provider>
  );
}

describe("A · El cuerpo de un panel según su fuente (IslaCardShell)", () => {
  it("silueta: el panel dice su nombre, está `aria-busy` y dibuja huecos de `Skeleton` con el alto reservado", async () => {
    await montar(<Panel carga={cargaFalsa(SILUETA)} />);
    const card = tarjeta("routine_workbench");
    expect(card.getAttribute("aria-busy")).toBe("true");
    expect(card.getAttribute("data-carga")).toBe("silueta");
    // El nombre del panel sigue en su encabezado, y la silueta lo dice para quien no ve.
    expect(card.querySelector("h2")?.textContent).toBe("Rutina");
    expect(silueta("routine_workbench")?.textContent).toBe("Cargando Rutina");
    // Los huecos son el `Skeleton` de siempre (brillo de `.s-esq`), ocultos al lector.
    const huecos = [...silueta("routine_workbench")!.querySelectorAll(".s-esq")];
    expect(huecos.length).toBeGreaterThanOrEqual(3);
    for (const hueco of huecos) expect(hueco.getAttribute("aria-hidden")).toBe("true");
    expect(silueta("routine_workbench")!.style.minHeight).toBe("321px");
  });

  it("silueta: el panel real NO se dibuja debajo, ni su dato, su insignia o sus pestañas en el encabezado", async () => {
    await montar(<Panel carga={cargaFalsa(SILUETA)} accion={<span data-testid="pestanas">pestañas</span>} />);
    expect(uno("cuerpo-real")).toBeNull();
    expect(uno("insignia")).toBeNull();
    expect(uno("pestanas")).toBeNull();
    expect(caja.textContent).not.toContain("12 sesiones");
    // El cuerpo tiene un solo hijo: la silueta.
    expect(silueta("routine_workbench")!.parentElement!.children).toHaveLength(1);
  });

  it("silueta sin anchos fijos: no desborda en el celular", async () => {
    await montar(<Panel carga={cargaFalsa(SILUETA)} />);
    for (const hueco of silueta("routine_workbench")!.querySelectorAll<HTMLElement>(".s-esq")) {
      expect(hueco.style.width === "" || hueco.style.width.endsWith("%"), hueco.style.width).toBe(true);
    }
  });

  it("contenido: va el panel de siempre, sin `aria-busy` ni alto reservado", async () => {
    await montar(<Panel carga={cargaFalsa(CONTENIDO)} />);
    const card = tarjeta("routine_workbench");
    expect(card.hasAttribute("aria-busy")).toBe(false);
    expect(card.hasAttribute("data-carga")).toBe(false);
    expect(uno("cuerpo-real")).not.toBeNull();
    expect(uno("insignia")).not.toBeNull();
    expect(caja.textContent).toContain("12 sesiones");
    expect(silueta("routine_workbench")).toBeNull();
    expect(uno("cuerpo-real")!.parentElement!.style.minHeight).toBe("");
  });

  it("falla: `ErrorSeccion` en forma `bloque` con «No pudimos…», que el resto se puede usar y «Reintentar»", async () => {
    const carga = cargaFalsa(fallaDe());
    await montar(<Panel carga={carga} />);
    const bloque = falla("routine_workbench")!;
    expect(tarjeta("routine_workbench").getAttribute("data-carga")).toBe("falla");
    expect(tarjeta("routine_workbench").hasAttribute("aria-busy")).toBe(false);
    // v10 (GOZS-1856): banda de estado arriba y la silueta del panel debajo.
    expect(bloque.querySelector(".s-isla-banda.s-aviso--error")).not.toBeNull();
    expect(bloque.textContent).toContain("Tus datos están a salvo.");
    expect(bloque.querySelector("h3")?.textContent).toBe("No pudimos cargar el panel Rutina.");
    expect(bloque.textContent).toContain("El resto de la ficha se puede usar.");
    expect(bloque.style.minHeight).toBe("321px");
    // Tampoco acá se dibuja el panel real.
    expect(uno("cuerpo-real")).toBeNull();
    expect(uno("insignia")).toBeNull();

    const boton = reintentar("routine_workbench")!;
    expect(boton.textContent).toBe("Reintentar");
    expect(boton.disabled).toBe(false);
    act(() => boton.click());
    expect(carga.reintentar).toHaveBeenCalledTimes(1);
    expect(carga.reintentar).toHaveBeenCalledWith("ficha");
  });

  it("v10 · falla: banda arriba, silueta quieta debajo (oculta al lector) y un único «Reintentar»", async () => {
    await montar(<Panel carga={cargaFalsa(fallaDe())} />);
    const bloque = falla("routine_workbench")!;
    const [banda, silueta] = Array.from(bloque.children) as [HTMLElement, HTMLElement];
    expect(banda.getAttribute("data-testid")).toBe("isla-banda-routine_workbench");
    expect(silueta.getAttribute("data-testid")).toBe("isla-falla-silueta-routine_workbench");
    expect(silueta.getAttribute("aria-hidden")).toBe("true");
    expect(silueta.querySelectorAll(".s-esq").length).toBeGreaterThanOrEqual(3);
    for (const hueco of silueta.querySelectorAll<HTMLElement>(".s-esq")) expect(hueco.getAttribute("style")).toBeNull();
    expect(bloque.querySelectorAll("button")).toHaveLength(1);
    expect(reintentar("routine_workbench")!.className).toContain("s-btn");
  });

  it("v10 · falla sin conexión: banda de aviso, lo dice y «Reintentar» espera a la red", async () => {
    const carga = cargaFalsa(fallaDe(), { sinConexion: true });
    await montar(<Panel carga={carga} />);
    const banda = uno("isla-banda-routine_workbench")!;
    expect(banda.className).toContain("s-aviso--aviso");
    expect(banda.className).not.toContain("s-aviso--error");
    expect(banda.getAttribute("data-red")).toBe("sin-conexion");
    expect(banda.textContent).toContain("Sin conexión");
    expect(banda.textContent).toContain("Tus datos están a salvo.");
    const boton = reintentar("routine_workbench")!;
    expect(boton.disabled).toBe(true);
    act(() => boton.click());
    expect(carga.reintentar).not.toHaveBeenCalled();
  });

  it("falla: no lleva `role=\"alert\"` propio (la ficha lo anuncia una sola vez, no una por panel)", async () => {
    await montar(<Panel carga={cargaFalsa(fallaDe())} />);
    expect(caja.querySelector('[role="alert"]')).toBeNull();
  });

  it("falla de cobros y de molestias: cada una dice lo suyo y reintenta su fuente", async () => {
    const cobros = cargaFalsa(fallaDe({ fuente: "cobros" }));
    await montar(<Panel carga={cobros} id="administracion" title="Gestión administrativa" />);
    expect(falla("administracion")!.querySelector("h3")?.textContent).toBe("No pudimos cargar las cuotas y la membresía.");
    act(() => reintentar("administracion")!.click());
    expect(cobros.reintentar).toHaveBeenCalledWith("cobros");

    const molestias = cargaFalsa(fallaDe({ fuente: "molestias" }));
    await redibujar(<Panel carga={molestias} id="salud_anamnesis" title="Salud y molestias" />);
    expect(falla("salud_anamnesis")!.querySelector("h3")?.textContent).toBe("No pudimos cargar las molestias.");
    act(() => reintentar("salud_anamnesis")!.click());
    expect(molestias.reintentar).toHaveBeenCalledWith("molestias");
  });

  it("reintento en curso: el botón dice «Reintentando…» y no se puede volver a tocar", async () => {
    const carga = cargaFalsa(fallaDe({ reintentando: true }));
    await montar(<Panel carga={carga} />);
    const boton = reintentar("routine_workbench")!;
    expect(boton.textContent).toContain("Reintentando…");
    expect(boton.disabled).toBe(true);
    act(() => boton.click());
    expect(carga.reintentar).not.toHaveBeenCalled();
    // Sigue siendo la falla: no vuelve la silueta.
    expect(silueta("routine_workbench")).toBeNull();
  });

  it("sin acceso (42501): lo dice, explica quién la ve y NO ofrece «Reintentar»", async () => {
    await montar(<Panel carga={cargaFalsa(fallaDe({ sinAcceso: true }))} />);
    const bloque = falla("routine_workbench")!;
    expect(bloque.querySelector("h3")?.textContent).toBe("No tenés acceso a la ficha de este alumno.");
    expect(bloque.textContent).toContain("head coach");
    expect(reintentar("routine_workbench")).toBeNull();
    expect(bloque.querySelector("button")).toBeNull();
    expect(bloque.textContent).not.toMatch(/Reintentar|42501/);
  });

  it("plegado: el resumen dice que está cargando (o la falla), no el resumen real", async () => {
    await montar(<Panel carga={cargaFalsa(SILUETA)} isCollapsed />);
    const resumen = uno("isla-collapsed-summary-routine_workbench")!;
    expect(resumen.textContent).toBe("Cargando Rutina");
    expect(uno("resumen-real")).toBeNull();

    await redibujar(<Panel carga={cargaFalsa(fallaDe())} isCollapsed />);
    expect(uno("isla-collapsed-summary-routine_workbench")!.textContent).toBe("No pudimos cargar el panel Rutina.");

    await redibujar(<Panel carga={cargaFalsa(CONTENIDO)} isCollapsed />);
    expect(uno("resumen-real")).not.toBeNull();
  });

  it("el panel pregunta por su id; si declara sus fuentes, se las pasa (un panel que lee por su cuenta: `[]`)", async () => {
    const carga = cargaFalsa(CONTENIDO);
    await montar(<Panel carga={carga} />);
    expect(carga.vistaDe).toHaveBeenLastCalledWith("routine_workbench", undefined);
    const propias: [] = [];
    await redibujar(<Panel carga={carga} fuentes={propias} />);
    expect(carga.vistaDe).toHaveBeenLastCalledWith("routine_workbench", propias);
  });

  it("fuera de la ficha (sin proveedor) el panel muestra siempre su contenido, como antes", async () => {
    await montar(<Panel carga={null} />);
    expect(uno("cuerpo-real")).not.toBeNull();
    expect(tarjeta("routine_workbench").hasAttribute("aria-busy")).toBe(false);
    expect(uno("insignia")).not.toBeNull();
  });

  describe("alto recordado", () => {
    let observados: { el: Element; avisar: () => void }[];
    let altoFalso: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      observados = [];
      class ObservadorFalso {
        constructor(private readonly cb: () => void) {}
        observe(el: Element) {
          observados.push({ el, avisar: this.cb });
        }
        disconnect() {
          observados = observados.filter((o) => o.avisar !== this.cb);
        }
      }
      vi.stubGlobal("ResizeObserver", ObservadorFalso);
      altoFalso = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(412);
    });
    afterEach(() => altoFalso.mockRestore());

    it("con el contenido a la vista mide el cuerpo y lo avisa con el id del panel", async () => {
      const carga = cargaFalsa(CONTENIDO);
      await montar(<Panel carga={carga} />);
      expect(observados).toHaveLength(1);
      expect(observados[0]!.el.contains(uno("cuerpo-real"))).toBe(true);
      act(() => observados[0]!.avisar());
      expect(carga.alMedir).toHaveBeenCalledWith("routine_workbench", 412);
    });

    it("no mide una silueta, una falla ni un panel plegado: no son el alto del panel", async () => {
      await montar(<Panel carga={cargaFalsa(SILUETA)} />);
      expect(observados).toHaveLength(0);
      await redibujar(<Panel carga={cargaFalsa(fallaDe())} />);
      expect(observados).toHaveLength(0);
      await redibujar(<Panel carga={cargaFalsa(CONTENIDO)} isCollapsed />);
      expect(observados).toHaveLength(0);
    });

    it("al pasar de contenido a silueta (otro alumno) deja de medir", async () => {
      await montar(<Panel carga={cargaFalsa(CONTENIDO)} />);
      expect(observados).toHaveLength(1);
      await redibujar(<Panel carga={cargaFalsa(SILUETA)} />);
      expect(observados).toHaveLength(0);
    });
  });
});

/* ─────────────────────────── B · el hook de la ficha ─────────────────────────── */

const ANA = "f1c4b000-0000-4000-8000-00000000000a";
const BRUNO = "f1c4b000-0000-4000-8000-00000000000b";
const COACH = "f1c4b000-0000-4000-8000-0000000000c1";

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

const ponerStore = async (cambios: Partial<ReturnType<typeof useCoachStudioStore.getState>>) => {
  await act(async () => {
    useCoachStudioStore.setState(cambios);
    await flush();
  });
};

describe("B · useCargaFicha: lo que se ve es siempre del alumno de este dibujo", () => {
  /** Cada dibujo: de qué alumno era y qué mostraba el panel Rutina. */
  let dibujos: { alumnoId: string; vista: VistaPanel["tipo"]; aviso: string }[];

  function Sonda({ alumnoId }: { alumnoId: string }) {
    const { carga, avisoCarga } = useCargaFicha({ alumnoId, fuentesPedidas: true, userId: null });
    dibujos.push({ alumnoId, vista: carga.vistaDe("routine_workbench").tipo, aviso: avisoCarga });
    return null;
  }

  beforeEach(() => {
    dibujos = [];
    useCoachStudioStore.setState({
      ...useCoachStudioStore.getInitialState(),
      isLiveDatabase: true,
      fichaAlumno: { [ANA]: fichaLista() },
      cargaComercialFicha: { [ANA]: alLlegar() },
    });
  });

  it("de un alumno ya cargado a uno sin cargar: ni un solo dibujo del nuevo con «contenido»", async () => {
    await montar(<Sonda alumnoId={ANA} />);
    expect(dibujos.every((d) => d.vista === "contenido")).toBe(true);

    dibujos = [];
    await redibujar(<Sonda alumnoId={BRUNO} />);
    expect(dibujos.length).toBeGreaterThan(0);
    expect(dibujos.every((d) => d.alumnoId === BRUNO)).toBe(true);
    expect(dibujos.map((d) => d.vista)).not.toContain("contenido");
    expect(dibujos.every((d) => d.vista === "silueta")).toBe(true);
  });

  it("de un alumno sin cargar a uno ya cargado: ni un solo dibujo del nuevo con silueta, y no anuncia nada", async () => {
    await montar(<Sonda alumnoId={BRUNO} />);
    expect(dibujos.every((d) => d.vista === "silueta")).toBe(true);

    dibujos = [];
    await redibujar(<Sonda alumnoId={ANA} />);
    expect(dibujos.length).toBeGreaterThan(0);
    expect(dibujos.every((d) => d.vista === "contenido")).toBe(true);
    // Reapertura: no hubo espera, así que no hay nada que anunciar.
    expect(dibujos.every((d) => d.aviso === "")).toBe(true);
  });

  it("al llegar la fuente del alumno a la vista pasa a contenido y lo anuncia una vez", async () => {
    await montar(<Sonda alumnoId={BRUNO} />);
    dibujos = [];
    await ponerStore({
      fichaAlumno: { ...useCoachStudioStore.getState().fichaAlumno, [BRUNO]: fichaLista() },
      cargaComercialFicha: { ...useCoachStudioStore.getState().cargaComercialFicha, [BRUNO]: alLlegar() },
    });
    const ultimo = dibujos[dibujos.length - 1]!;
    expect(ultimo.vista).toBe("contenido");
    expect(ultimo.aviso).toBe(AVISO_FICHA_CARGADA);
    // Lo que llega para OTRO alumno no cambia lo que se ve de este.
    dibujos = [];
    await ponerStore({ fichaAlumno: { ...useCoachStudioStore.getState().fichaAlumno, [ANA]: { estado: "error", siguiente: null } } });
    expect(dibujos.every((d) => d.vista === "contenido")).toBe(true);
  });

  it("una ficha suelta (nadie dice que pide las fuentes) no se queda esperando", async () => {
    function Suelta() {
      const { carga } = useCargaFicha({ alumnoId: BRUNO, userId: null });
      dibujos.push({ alumnoId: BRUNO, vista: carga.vistaDe("routine_workbench").tipo, aviso: "" });
      return null;
    }
    await montar(<Suelta />);
    expect(dibujos.every((d) => d.vista === "contenido")).toBe(true);
  });

  it("un alumno que no es de la base (id que no es uuid) tampoco espera, aunque se pidan las fuentes", async () => {
    await montar(<Sonda alumnoId="alumno-demo" />);
    expect(dibujos.every((d) => d.vista === "contenido")).toBe(true);
  });
});

/* ─────────────────────────── C · la ficha entera ─────────────────────────── */

const alumnoDe = (id: string, nombre: string) =>
  ({
    id,
    nombre_completo: nombre,
    email: null,
    telefono: null,
    estado_membresia: "ACTIVA",
    created_at: "2026-07-01T10:00:00Z",
    updated_at: "2026-07-01T10:00:00Z",
    profesor_asignado_id: COACH,
    rol: "ALUMNO",
    fecha_baja: null,
  }) as unknown as Perfil;

const alumnoAna = alumnoDe(ANA, "Alumna Carga Uno");
const alumnoBruno = alumnoDe(BRUNO, "Alumno Carga Dos");
const MARCA_RUTINA_ANA = "Rutina Marca Carga Uno";
const rutinaAna = {
  id: "f1c4b000-0000-4000-8000-0000000000d1",
  alumno_id: ANA,
  profesor_id: COACH,
  nombre: MARCA_RUTINA_ANA,
  estado: "ACTIVO",
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
} as unknown as PlanEntrenamiento;

const reintentarMolestias = vi.fn();
const propsBase: StudentDetailProps = {
  alumno: alumnoAna,
  activeTab: "rutina_actual",
  onTabChange: vi.fn(),
  onBack: vi.fn(),
  rutinaActiva: null,
  historialPlanes: [],
  dias: [],
  ejerciciosEnRutina: [],
  ejerciciosCatalogo: [],
  onOpenHistoricalLoads: vi.fn(),
  onClonarUltimaRutina: vi.fn().mockResolvedValue(null),
  isOffline: false,
  onOpenChat: vi.fn(),
  currentUserId: null,
  currentUserRole: null,
  // Lo que pasa la vista de Studio en vivo: pide las fuentes al abrir y dice cómo van las molestias.
  fuentesPedidas: true,
  cargaMolestias: alLlegar(),
  onReintentarMolestias: reintentarMolestias,
};

describe("C · La ficha entera: carga por fuente de datos", () => {
  /** Las tarjetas de la grilla, las que haya (el spec no depende de cuántos paneles tiene la ficha). */
  const tarjetas = () =>
    [...uno("student-detail-grid-columns")!.querySelectorAll<HTMLElement>(".s-card[id^='isla-']")].filter((t) =>
      t.parentElement?.hasAttribute("data-vt-cascada"),
    );
  const idDe = (t: HTMLElement) => t.id.replace("isla-", "");
  const enSilueta = () => tarjetas().filter((t) => silueta(idDe(t))).map(idDe);
  const enFalla = () => tarjetas().filter((t) => falla(idDe(t))).map(idDe);
  const conContenido = () => tarjetas().filter((t) => !silueta(idDe(t)) && !falla(idDe(t))).map(idDe);
  const aviso = () => uno("ficha-carga-aviso")!;
  const cargarFichaAlumno = vi.fn(async (_id: string) => {});
  const cargarFichaAlumnoLazy = vi.fn(async (_id: string) => {});
  let errores: ReturnType<typeof vi.spyOn>;

  const fuentes = (id: string, f: { ficha?: FichaAlumnoEstado; cobros?: EstadoFuente }) => {
    const s = useCoachStudioStore.getState();
    return {
      fichaAlumno: f.ficha ? { ...s.fichaAlumno, [id]: f.ficha } : s.fichaAlumno,
      cargaComercialFicha: f.cobros ? { ...s.cargaComercialFicha, [id]: f.cobros } : s.cargaComercialFicha,
    };
  };

  beforeAll(async () => {
    await precargarSupabaseDiferido();
  });

  beforeEach(() => {
    cargarFichaAlumno.mockClear();
    cargarFichaAlumnoLazy.mockClear();
    reintentarMolestias.mockClear();
    useCoachStudioStore.setState({
      ...useCoachStudioStore.getInitialState(),
      isLiveDatabase: true,
      cargarFichaAlumno,
      cargarFichaAlumnoLazy,
    });
    errores = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => errores.mockRestore());

  it("primera apertura: cada panel muestra su silueta con su nombre y `aria-busy`; no hay banda ni anuncio", async () => {
    await montar(<StudentDetail {...propsBase} cargaMolestias={alPedir()} />);
    const todas = tarjetas();
    expect(todas.length).toBeGreaterThan(0);
    expect(enSilueta()).toEqual(todas.map(idDe));
    for (const t of todas) {
      const id = idDe(t);
      expect(t.getAttribute("aria-busy"), id).toBe("true");
      // El nombre es el que el panel muestra en su encabezado (no el del registro: «Fuerza y progreso» se
      // llama «Cargas y 1RM» en `NOMBRE_PANEL` desde antes de esta pieza).
      const nombre = t.querySelector("h2")?.textContent ?? "";
      expect(nombre, id).not.toBe("");
      expect(silueta(id)!.textContent, id).toBe(`Cargando ${nombre}`);
      // Sin panel real dibujado debajo.
      expect(silueta(id)!.parentElement!.children, id).toHaveLength(1);
    }
    // Un solo aviso, vacío mientras carga.
    expect(caja.querySelectorAll('[data-testid="ficha-carga-aviso"]')).toHaveLength(1);
    expect(aviso().getAttribute("role")).toBe("status");
    expect(aviso().textContent).toBe("");
    // Nada de la banda del prototipo.
    expect(caja.textContent).not.toMatch(/paneles están listos|Reproducir la carga|Listo \d|\d,\d s\b/);
    expect(caja.querySelector('[role="alert"]')).toBeNull();
  });

  it("llega por fuente, no por panel: primero lo de cobros, después lo de `ficha_alumno`, al final las molestias", async () => {
    await montar(<StudentDetail {...propsBase} cargaMolestias={alPedir()} />);
    const todas = tarjetas().map(idDe);

    // 1) Cobros: se ve Membresía; el resto sigue en silueta.
    await ponerStore(fuentes(ANA, { cobros: alLlegar() }));
    expect(conContenido()).toEqual(["administracion"]);
    expect(tarjeta("administracion").hasAttribute("aria-busy")).toBe(false);
    expect(aviso().textContent).toBe("");

    // 2) `ficha_alumno`: se ven los paneles que salen solo de ella; Salud y Puesta a punto esperan las molestias.
    await ponerStore(fuentes(ANA, { ficha: fichaLista() }));
    expect(enSilueta().sort()).toEqual(["puesta_a_punto", "salud_anamnesis"]);
    expect(uno("workbench-actual-panel")).not.toBeNull();
    expect(aviso().textContent).toBe("");

    // 3) Molestias: ya no queda ninguna silueta, y recién ahí el aviso (uno solo).
    await redibujar(<StudentDetail {...propsBase} cargaMolestias={alLlegar()} />);
    expect(enSilueta()).toEqual([]);
    expect(conContenido()).toEqual(todas);
    expect(caja.querySelector("[aria-busy='true'][id^='isla-']")).toBeNull();
    expect(aviso().textContent).toBe(AVISO_FICHA_CARGADA);
  });

  it("reapertura: se ve lo que había mientras se relee, sin silueta y sin anuncio", async () => {
    // Las tres fuentes ya habían llegado y la vista las vuelve a pedir al abrir.
    useCoachStudioStore.setState(
      fuentes(ANA, { ficha: fichaLista({ estado: "cargando" }), cobros: alPedir(alLlegar()) }),
    );
    await montar(<StudentDetail {...propsBase} cargaMolestias={alPedir(alLlegar())} />);
    expect(enSilueta()).toEqual([]);
    expect(enFalla()).toEqual([]);
    expect(uno("workbench-actual-panel")).not.toBeNull();
    expect(aviso().textContent).toBe("");

    // Termina la relectura: sigue igual y no anuncia nada (no hubo espera).
    await ponerStore(fuentes(ANA, { ficha: fichaLista(), cobros: alLlegar() }));
    expect(enSilueta()).toEqual([]);
    expect(aviso().textContent).toBe("");
  });

  it("cambio de alumno: el nuevo arranca en silueta y de la ficha anterior no queda nada dibujado", async () => {
    useCoachStudioStore.setState(fuentes(ANA, { ficha: fichaLista(), cobros: alLlegar() }));
    await montar(<StudentDetail {...propsBase} rutinaActiva={rutinaAna} />);
    expect(enSilueta()).toEqual([]);
    const grilla = uno("student-detail-grid-columns")!;
    expect(grilla.textContent).toContain(MARCA_RUTINA_ANA);

    // Pasa a otro alumno que nunca se abrió. Aunque quien dibuja la ficha tardara un dibujo en soltar la
    // rutina del anterior, la silueta no dibuja el panel: no hay dónde quede.
    await redibujar(<StudentDetail {...propsBase} alumno={alumnoBruno} rutinaActiva={rutinaAna} />);
    expect(enSilueta()).toEqual(tarjetas().map(idDe));
    expect(uno("student-detail-grid-columns")!.textContent).not.toContain(MARCA_RUTINA_ANA);
    expect(uno("workbench-actual-panel")).toBeNull();
    for (const t of tarjetas()) expect(silueta(idDe(t))!.parentElement!.children, t.id).toHaveLength(1);

    // Llega lo del nuevo: se ve lo suyo.
    await ponerStore(fuentes(BRUNO, { ficha: fichaLista(), cobros: alLlegar() }));
    await redibujar(<StudentDetail {...propsBase} alumno={alumnoBruno} />);
    expect(enSilueta()).toEqual([]);
    expect(uno("student-detail-grid-columns")!.textContent).not.toContain(MARCA_RUTINA_ANA);

    // Y al volver al primero no hay silueta: ya había llegado.
    await redibujar(<StudentDetail {...propsBase} rutinaActiva={rutinaAna} />);
    expect(enSilueta()).toEqual([]);
    expect(uno("student-detail-grid-columns")!.textContent).toContain(MARCA_RUTINA_ANA);
  });

  it("falla de una fuente: la dicen sus paneles con «Reintentar» y el resto de la ficha se puede usar", async () => {
    useCoachStudioStore.setState(fuentes(ANA, { ficha: fichaLista(), cobros: alFallar(alPedir()) }));
    await montar(<StudentDetail {...propsBase} />);

    // Membresía sale de cobros; Puesta a punto cruza las tres fuentes.
    expect(enFalla().sort()).toEqual(["administracion", "puesta_a_punto"]);
    const bloque = falla("administracion")!;
    expect(bloque.querySelector("h3")?.textContent).toBe("No pudimos cargar las cuotas y la membresía.");
    expect(bloque.textContent).toContain("El resto de la ficha se puede usar.");
    // El resto, usable: con su contenido y sin nada ocupado.
    for (const id of ["routine_workbench", "metricas_1rm", "salud_anamnesis", "activity_feed"]) {
      expect(conContenido(), id).toContain(id);
    }
    expect(uno("workbench-actual-panel")).not.toBeNull();
    expect(enSilueta()).toEqual([]);
    // Un solo anuncio para toda la ficha, sin `role="alert"` por panel.
    expect(aviso().textContent).toBe(AVISO_FICHA_CON_FALLA);
    expect(caja.querySelectorAll("[data-carga='falla'] [role='alert']")).toHaveLength(0);

    // «Reintentar» vuelve a pedir ESA fuente para ESE alumno (y no `ficha_alumno`).
    act(() => reintentar("administracion")!.click());
    expect(cargarFichaAlumnoLazy).toHaveBeenCalledTimes(1);
    expect(cargarFichaAlumnoLazy).toHaveBeenCalledWith(ANA);
    expect(cargarFichaAlumno).not.toHaveBeenCalled();
  });

  it("el detalle técnico de la falla va a `errores_app`, no a la pantalla", async () => {
    useCoachStudioStore.setState(fuentes(ANA, { ficha: fichaLista(), cobros: alFallar(alPedir()) }));
    await montar(<StudentDetail {...propsBase} cargaMolestias={alFallar(alPedir())} />);
    const contextos = informe.reportarErrorApp.mock.calls.map((c) => (c[0] as { contexto: string }).contexto);
    expect(contextos).toContain("coach.student_detail.carga_cobros");
    expect(contextos).toContain("coach.student_detail.carga_molestias");
    // Una vez por falla, no una por dibujo.
    expect(contextos.filter((c) => c === "coach.student_detail.carga_cobros")).toHaveLength(1);
    for (const t of tarjetas().filter((x) => falla(idDe(x)))) {
      expect(t.textContent).not.toMatch(/v_dolor_activo|ficha_alumno|contrataciones|42501|Error:|falló/);
    }
  });

  it("reintento en curso: «Reintentando…» deshabilitado en los paneles de esa fuente, y al llegar se ve el contenido", async () => {
    useCoachStudioStore.setState(
      fuentes(ANA, { ficha: { estado: "error", llego: false, siguiente: null }, cobros: alLlegar() }),
    );
    await montar(<StudentDetail {...propsBase} />);
    expect(enFalla()).toContain("routine_workbench");
    expect(reintentar("routine_workbench")!.textContent).toBe("Reintentar");
    act(() => reintentar("routine_workbench")!.click());
    expect(cargarFichaAlumno).toHaveBeenCalledWith(ANA);

    // El store anota el reintento (lo hace `cargarFichaAlumno`).
    await ponerStore(fuentes(ANA, { ficha: { estado: "cargando", llego: false, reintentando: true, siguiente: null } }));
    for (const id of enFalla().filter((x) => x !== "administracion")) {
      const boton = reintentar(id)!;
      expect(boton.textContent, id).toContain("Reintentando…");
      expect(boton.disabled, id).toBe(true);
    }
    expect(enSilueta()).toEqual([]);
    expect(aviso().textContent).toBe("");

    await ponerStore(fuentes(ANA, { ficha: fichaLista() }));
    expect(enFalla()).toEqual([]);
    expect(enSilueta()).toEqual([]);
    expect(aviso().textContent).toBe(AVISO_FICHA_CARGADA);
  });

  it("sin acceso (42501): los paneles de `ficha_alumno` lo dicen y ninguno ofrece «Reintentar»", async () => {
    useCoachStudioStore.setState(
      fuentes(ANA, { ficha: { estado: "error", sinAcceso: true, llego: false, siguiente: null }, cobros: alLlegar() }),
    );
    await montar(<StudentDetail {...propsBase} />);
    const sinAcceso = enFalla();
    expect(sinAcceso).toContain("routine_workbench");
    expect(sinAcceso).toContain("metricas_1rm");
    for (const id of sinAcceso) {
      expect(falla(id)!.querySelector("h3")?.textContent, id).toBe("No tenés acceso a la ficha de este alumno.");
      expect(reintentar(id), id).toBeNull();
      expect(falla(id)!.querySelector("button"), id).toBeNull();
    }
    expect(aviso().textContent).toBe(AVISO_FICHA_SIN_ACCESO);
    expect(cargarFichaAlumno).not.toHaveBeenCalled();
  });

  it("molestias: si su lectura falla, Salud lo dice y «Reintentar» la vuelve a pedir", async () => {
    useCoachStudioStore.setState(fuentes(ANA, { ficha: fichaLista(), cobros: alLlegar() }));
    await montar(<StudentDetail {...propsBase} cargaMolestias={alFallar(alPedir())} />);
    expect(enFalla().sort()).toEqual(["puesta_a_punto", "salud_anamnesis"]);
    expect(falla("salud_anamnesis")!.querySelector("h3")?.textContent).toBe("No pudimos cargar las molestias.");
    act(() => reintentar("salud_anamnesis")!.click());
    expect(reintentarMolestias).toHaveBeenCalledTimes(1);
    expect(cargarFichaAlumno).not.toHaveBeenCalled();
    expect(cargarFichaAlumnoLazy).not.toHaveBeenCalled();

    await redibujar(<StudentDetail {...propsBase} cargaMolestias={alPedir(alFallar(alPedir()))} />);
    expect(reintentar("salud_anamnesis")!.disabled).toBe(true);
    await redibujar(<StudentDetail {...propsBase} cargaMolestias={alLlegar()} />);
    expect(enFalla()).toEqual([]);
  });

  it("la silueta reserva el último alto de ese panel para esta cuenta, o uno típico", async () => {
    localStorage.setItem(CLAVE_ALTOS_FICHA, JSON.stringify({ u: COACH, a: { "2:routine_workbench": 444, "1:metricas_1rm": 999 } }));
    await montar(<StudentDetail {...propsBase} currentUserId={COACH} />);
    expect(silueta("routine_workbench")!.style.minHeight).toBe("444px");
    // Lo recordado en una columna no vale para dos: va el típico.
    expect(silueta("metricas_1rm")!.style.minHeight).toBe(`${altoTipicoDe("metricas_1rm")}px`);
    expect(silueta("administracion")!.style.minHeight).toBe(`${altoTipicoDe("administracion")}px`);
  });

  it("los altos guardados por otra cuenta no se usan y se borran", async () => {
    localStorage.setItem(CLAVE_ALTOS_FICHA, JSON.stringify({ u: "otra-cuenta", a: { "2:routine_workbench": 444 } }));
    await montar(<StudentDetail {...propsBase} currentUserId={COACH} />);
    expect(silueta("routine_workbench")!.style.minHeight).toBe(`${altoTipicoDe("routine_workbench")}px`);
    expect(localStorage.getItem(CLAVE_ALTOS_FICHA)).toBeNull();
  });

  it("una ficha que nadie carga (sin `fuentesPedidas`) muestra su contenido de entrada, como antes", async () => {
    await montar(<StudentDetail {...propsBase} fuentesPedidas={undefined} cargaMolestias={undefined} />);
    expect(enSilueta()).toEqual([]);
    expect(enFalla()).toEqual([]);
    expect(aviso().textContent).toBe("");
  });
});
