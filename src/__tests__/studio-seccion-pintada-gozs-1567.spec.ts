/**
 * ADR-007 T10d (GOZS-1567) · La sección nueva se pinta en el mismo cuadro del clic, no solo la URL.
 *
 * Re-dogfood T08b (`48929bc`): la URL cambiaba a los 11–43 ms, pero la sección nueva se pintaba a
 * los 143–295 ms. `SeccionCliente` seguía a `usePathname`, que Next actualiza como transición (baja
 * prioridad), y cada cambio desmontaba la sección anterior y montaba la nueva de cero.
 *
 * Ahora la ruta visible sale de la URL avisada en el mismo manejador del clic (`useSyncExternalStore`
 * → prioridad de evento discreto), las secciones quedan montadas en `<Activity>` y cada una conserva
 * su scroll. La pintura previa de T10b ignora las secciones ocultas. El tiempo real (click → `h1`
 * nuevo visible < 30 ms, sin tareas largas) lo mide `tests/e2e/studio-instant-nav.e2e.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  marcarSeccionClienteMontada,
  navegarEnCliente,
  olvidarNavegacionStudio,
  rutaPendienteAlcanzada,
  rutaPendienteStudio,
  scrollGuardado,
  suscribirRutaStudio,
} from "@/lib/navegacion-studio";
import { contenidoRealCompleto } from "@/components/coach/use-prepintado-studio";
import { ID_PREPINTADO_STUDIO, serializarMainStudio } from "@/lib/studio-prepintado";

// Los módulos de las secciones no importan acá (solo se pide su carga al navegar).
vi.mock("@/components/coach/secciones/inicio-studio", () => ({ InicioStudio: () => null }));
vi.mock("@/components/coach/secciones/agenda-studio", () => ({ AgendaStudio: () => null }));
vi.mock("@/components/coach/secciones/rutinas-studio", () => ({ RutinasStudio: () => null }));
vi.mock("@/components/coach/secciones/cobros-studio", () => ({ CobrosStudioCliente: () => null }));
vi.mock("@/components/coach/secciones/auditoria-studio", () => ({ AuditoriaStudio: () => null }));

type Oyente = () => void;

interface VentanaFalsa {
  location: { pathname: string };
  scrollY: number;
  history: { pushState: ReturnType<typeof vi.fn> };
  scrollTo: ReturnType<typeof vi.fn>;
  addEventListener: (tipo: string, f: Oyente) => void;
  removeEventListener: (tipo: string, f: Oyente) => void;
  oyentes: Map<string, Set<Oyente>>;
}

const ventanaPrevia = (globalThis as { window?: unknown }).window;
let ventana: VentanaFalsa;

beforeEach(() => {
  olvidarNavegacionStudio();
  const oyentes = new Map<string, Set<Oyente>>();
  ventana = {
    location: { pathname: "/studio" },
    scrollY: 0,
    history: {
      pushState: vi.fn((_estado: unknown, _titulo: string, url: string) => {
        ventana.location.pathname = url;
      }),
    },
    scrollTo: vi.fn(),
    addEventListener: (tipo, f) => {
      if (!oyentes.has(tipo)) oyentes.set(tipo, new Set());
      oyentes.get(tipo)!.add(f);
    },
    removeEventListener: (tipo, f) => oyentes.get(tipo)?.delete(f),
    oyentes,
  };
  (globalThis as { window?: unknown }).window = ventana;
});

afterEach(() => {
  (globalThis as { window?: unknown }).window = ventanaPrevia;
  olvidarNavegacionStudio();
});

describe("GOZS-1567 · ruta visible urgente", () => {
  it("GIVEN una sección cliente montada WHEN el coach hace clic en Cobros THEN avisa en el mismo manejador, ya con la URL nueva", () => {
    marcarSeccionClienteMontada();
    const vistas: unknown[] = [];
    const desuscribir = suscribirRutaStudio(() => vistas.push({ ...rutaPendienteStudio(), url: ventana.location.pathname }));

    navegarEnCliente("/studio/cobros");

    // Síncrono: sin esperar microtareas ni la transición de Next.
    expect(vistas).toEqual([{ ruta: "/studio/cobros", desde: "/studio", url: "/studio/cobros" }]);
    expect(ventana.history.pushState).toHaveBeenCalledWith(null, "", "/studio/cobros");
    desuscribir();
  });

  it("GIVEN dos clics antes de que Next aplique el primero THEN el pendiente conserva la ruta de Next (`desde`)", () => {
    marcarSeccionClienteMontada();
    navegarEnCliente("/studio/cobros");
    navegarEnCliente("/studio/auditoria");
    expect(rutaPendienteStudio()).toEqual({ ruta: "/studio/auditoria", desde: "/studio" });
  });

  it("GIVEN Next ya aplicó el cambio THEN el pendiente se descarta y manda usePathname", () => {
    marcarSeccionClienteMontada();
    navegarEnCliente("/studio/cobros");
    rutaPendienteAlcanzada("/studio/auditoria");
    expect(rutaPendienteStudio()).not.toBeNull();
    rutaPendienteAlcanzada("/studio/cobros");
    expect(rutaPendienteStudio()).toBeNull();
    // El clic siguiente parte de la URL que ya tiene Next.
    navegarEnCliente("/studio");
    expect(rutaPendienteStudio()).toEqual({ ruta: "/studio", desde: "/studio/cobros" });
  });

  it("GIVEN atrás/adelante del navegador WHEN llega popstate THEN lo resuelve Next (sin pendiente) y se avisa", () => {
    marcarSeccionClienteMontada();
    navegarEnCliente("/studio/cobros");
    const aviso = vi.fn();
    const desuscribir = suscribirRutaStudio(aviso);
    for (const f of ventana.oyentes.get("popstate") ?? []) f();
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(rutaPendienteStudio()).toBeNull();
    desuscribir();
    expect(ventana.oyentes.get("popstate")?.size ?? 0).toBe(0);
  });
});

describe("GOZS-1567 · cada sección conserva su scroll", () => {
  it("GIVEN Inicio con scroll WHEN va a Cobros y vuelve THEN Inicio recupera su scroll y Cobros arranca arriba", () => {
    marcarSeccionClienteMontada();
    ventana.scrollY = 640;
    navegarEnCliente("/studio/cobros");
    expect(scrollGuardado("/studio")).toBe(640);
    expect(scrollGuardado("/studio/cobros")).toBe(0);
    // El scroll lo aplica `SeccionCliente` después de mostrar la sección, no antes de cambiarla.
    expect(ventana.scrollTo).not.toHaveBeenCalled();

    ventana.scrollY = 120;
    navegarEnCliente("/studio");
    expect(scrollGuardado("/studio/cobros")).toBe(120);
    expect(scrollGuardado("/studio")).toBe(640);
  });

  it("GIVEN una página nueva del árbol de Next THEN sus secciones arrancan sin el scroll de la visita anterior", () => {
    const desmontar = marcarSeccionClienteMontada();
    ventana.scrollY = 300;
    navegarEnCliente("/studio/cobros");
    desmontar();
    marcarSeccionClienteMontada();
    expect(scrollGuardado("/studio")).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// DOM mínimo para la pintura previa: solo los selectores que usa `studio-prepintado`.
// ---------------------------------------------------------------------------------------------

class Nodo {
  padre: Nodo | null = null;
  hijos: Nodo[] = [];
  constructor(
    public tagName: string,
    public attrs: Record<string, string> = {},
    public texto = "",
  ) {}
  get id() {
    return this.attrs.id ?? "";
  }
  get children() {
    return this.hijos;
  }
  get childElementCount() {
    return this.hijos.length;
  }
  get textContent(): string {
    return this.texto + this.hijos.map((h) => h.textContent).join("");
  }
  get innerHTML(): string {
    return this.hijos.map((h) => h.outerHTML).join("");
  }
  get outerHTML(): string {
    const a = Object.entries(this.attrs)
      .map(([k, v]) => ` ${k}="${v}"`)
      .join("");
    return `<${this.tagName.toLowerCase()}${a}>${this.texto}${this.innerHTML}</${this.tagName.toLowerCase()}>`;
  }
  agregar(...hijos: Nodo[]) {
    for (const h of hijos) {
      h.padre = this;
      this.hijos.push(h);
    }
    return this;
  }
  matches(selector: string): boolean {
    return selector.split(",").some((s) => coincide(this, s.trim()));
  }
  closest(selector: string): Nodo | null {
    for (let n: Nodo | null = this; n; n = n.padre) if (n.matches(selector)) return n;
    return null;
  }
  querySelectorAll(selector: string): Nodo[] {
    const out: Nodo[] = [];
    const recorrer = (n: Nodo) => {
      for (const h of n.hijos) {
        if (h.matches(selector)) out.push(h);
        recorrer(h);
      }
    };
    recorrer(this);
    return out;
  }
  querySelector(selector: string): Nodo | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  remove() {
    if (this.padre) this.padre.hijos = this.padre.hijos.filter((h) => h !== this);
    this.padre = null;
  }
  removeAttribute(n: string) {
    delete this.attrs[n];
  }
  cloneNode(): Nodo {
    const c = new Nodo(this.tagName, { ...this.attrs }, this.texto);
    c.agregar(...this.hijos.map((h) => h.cloneNode()));
    return c;
  }
}

function coincide(n: Nodo, s: string): boolean {
  if (s.startsWith("#")) return n.attrs.id === s.slice(1);
  if (s.startsWith(".")) return (n.attrs.class ?? "").split(/\s+/).includes(s.slice(1));
  const attr = /^\[([\w-]+)(?:(\*?=)"([^"]*)")?\]$/.exec(s);
  if (attr) {
    const [, nombre, op, valor] = attr;
    const v = n.attrs[nombre!];
    if (v === undefined) return false;
    if (!op) return true;
    return op === "=" ? v === valor : v.includes(valor!);
  }
  return n.tagName.toLowerCase() === s.toLowerCase();
}

const OCULTA = { style: "display: none !important;" };

function mainConSecciones({ ocultaCargando, visibleCargando = false }: { ocultaCargando: boolean; visibleCargando?: boolean }) {
  const inicio = new Nodo("DIV", visibleCargando ? { "aria-busy": "true" } : {}).agregar(new Nodo("H1", {}, "Hola, Profe"));
  const cobros = new Nodo("DIV", OCULTA).agregar(
    new Nodo("H1", {}, "Cobros"),
    new Nodo("DIV", ocultaCargando ? { "aria-busy": "true", class: "s-carga animate-pulse" } : {}, "tabla"),
  );
  return new Nodo("MAIN").agregar(new Nodo("DIV", { id: ID_PREPINTADO_STUDIO }), inicio, cobros) as unknown as HTMLElement;
}

describe("GOZS-1567 · la pintura previa (T10b) ignora las secciones ocultas", () => {
  it("TRAMPA · GIVEN Inicio completo y Cobros oculto todavía cargando THEN el contenido real está completo (la pintura se retira)", () => {
    expect(contenidoRealCompleto(mainConSecciones({ ocultaCargando: true }))).toBe(true);
  });

  it("GIVEN la sección visible cargando THEN no está completo", () => {
    expect(contenidoRealCompleto(mainConSecciones({ ocultaCargando: false, visibleCargando: true }))).toBe(false);
  });

  it("TRAMPA · GIVEN Cobros oculto cargando THEN se guarda solo lo visible (Inicio), sin la sección oculta", () => {
    const html = serializarMainStudio(mainConSecciones({ ocultaCargando: true }));
    expect(html).not.toBeNull();
    expect(html).toContain("Hola, Profe");
    expect(html).not.toContain("Cobros");
  });
});
