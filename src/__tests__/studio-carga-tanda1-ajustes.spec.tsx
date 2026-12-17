import * as React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1402 · Cobertura de comportamiento UI/DOM para los 4 ajustes críticos de Tanda 1:
// - Ajuste 1.2: recargar(true) en RutinasLibrary persiste el catálogo fresco en Cache API con su versión.
// - Ajuste 3: prefetch={false} en <Link> de Ranking en Agenda y enlaces faltantes en Studio.
// - Ajuste 4: micro-delay (~80 ms) cancelable en pointerleave/pointerout para hover sobre Agenda
//   en StudioShell y RielVidrio, manteniendo 0 ms en focus y pointerdown.

const estado = vi.hoisted(() => {
  const red = {
    ejercicios: [] as Array<"version" | "catalogo" | "conteo">,
    tablas: [] as string[],
    rpc: [] as string[],
    catalogo: [] as Array<Record<string, unknown>>,
    version: { count: 3, updated_at: "2026-12-12T10:00:00+00:00" },
    userId: "00000000-0000-4000-8000-00000000c0ac",
    routerPrefetch: vi.fn(),
    routerPush: vi.fn(),
    pathname: "/studio",
    vidrio: false,
  };
  const builder = (tabla: string) => {
    let esVersion = false;
    let registrado = false;
    const registrar = () => {
      if (registrado) return;
      registrado = true;
      red.tablas.push(tabla);
      if (tabla === "ejercicios") red.ejercicios.push(esVersion ? "conteo" : "catalogo");
    };
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
              registrar();
              let respuesta: unknown = { data: [], error: null };
              if (tabla === "ejercicios" && esVersion) {
                respuesta = {
                  data: [{ updated_at: red.version.updated_at }],
                  count: red.version.count,
                  error: null,
                };
              } else if (tabla === "ejercicios") {
                respuesta = { data: red.catalogo, error: null };
              }
              return Promise.resolve(respuesta).then(res, rej);
            };
          }
          return (...args: unknown[]) => {
            if (prop === "select" && (args[1] as { count?: string } | undefined)?.count === "exact") esVersion = true;
            return b;
          };
        },
      },
    );
    return b;
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: (nombre: string) => {
      red.rpc.push(nombre);
      // GOZS-1565: la versión del catálogo es una RPC (sin `count: "exact"` sobre la tabla).
      if (nombre === "version_catalogo_ejercicios") {
        red.ejercicios.push("version");
        return Promise.resolve({ data: `g${red.version.count}:p0:${red.version.updated_at}`, error: null });
      }
      // GOZS-1407: la grilla es 1 llamada a `obtener_agenda_rango`; se cuenta también entre las lecturas.
      if (nombre === "obtener_agenda_rango") {
        red.tablas.push(`rpc:${nombre}`);
        return Promise.resolve({ data: { clases: [], reservas: [], profesores: [], feedbacks: [] }, error: null });
      }
      return Promise.resolve({ data: [], error: null });
    },
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: red.userId, email: "coach@gozster.test" } } },
      }),
      getUser: async () => ({
        data: { user: { id: red.userId, email: "coach@gozster.test" } },
        error: null,
      }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { red, cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: estado.cliente, createClient: () => estado.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => estado.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: estado.red.routerPush,
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: estado.red.routerPrefetch,
    refresh: vi.fn(),
  }),
  usePathname: () => estado.red.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({
    href,
    prefetch,
    children,
    ...rest
  }: {
    href: string;
    prefetch?: boolean;
    children: React.ReactNode;
    [k: string]: unknown;
  }) => (
    <a href={href} data-prefetch={prefetch === undefined ? "default" : String(prefetch)} {...rest}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/components/liquid-glass/glass-button-group", () => ({
  GlassButtonGroup: ({ children, ...rest }: any) => <div {...rest}>{children}</div>,
  GlassButtonGroupItem: ({ children, reveal, ...rest }: any) => (
    <button type="button" aria-label={reveal} {...rest}>
      {children}
    </button>
  ),
}));
vi.mock("@/components/liquid-glass/glass-button", () => ({
  GlassButton: ({ children, material: _m, size: _s, ...rest }: any) => (
    <button type="button" {...rest}>
      {children}
    </button>
  ),
}));
vi.mock("@/components/liquid-glass/glass-dropdown-menu", () => ({
  GlassDropdownMenu: ({ children }: any) => <div>{children}</div>,
  GlassDropdownMenuTrigger: ({ children }: any) => <div>{children}</div>,
  GlassDropdownMenuContent: ({ children }: any) => <div>{children}</div>,
  GlassDropdownMenuItem: ({ children, destructive: _d, onSelect, ...rest }: any) => (
    <button type="button" onClick={onSelect} {...rest}>
      {children}
    </button>
  ),
  GlassDropdownMenuSeparator: () => <hr />,
}));
vi.mock("@/components/liquid-glass/glass-layer", () => ({
  GlassSwap: ({ children }: any) => <span>{children}</span>,
}));
vi.mock("@/components/coach/glass/vidrio/estilo", () => ({
  HojaVidrio: () => null,
}));
vi.mock("@/components/coach/glass/contexto", async () => {
  const actual = await vi.importActual<typeof import("@/components/coach/glass/contexto")>(
    "@/components/coach/glass/contexto",
  );
  const armazon = await import("@/components/coach/glass/vidrio/armazon");
  return {
    ...actual,
    useVidrio: () => estado.red.vidrio,
    useModuloVidrio: () =>
      estado.red.vidrio
        ? {
            RielVidrio: armazon.RielVidrio,
            BotonIconoVidrio: armazon.BotonIconoVidrio,
            TemaVidrio: armazon.TemaVidrio,
            BuscadorVidrio: () => null,
            AvisosVidrio: () => null,
          }
        : null,
  };
});

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { ClasesHoyAtajosChat } from "@/components/coach/clases-hoy-atajos-chat";
import { CoachDashboardView } from "@/components/coach/coach-dashboard-view";
import { RutinasLibrary } from "@/components/coach/rutinas-library";
import { StudioShell } from "@/components/coach/studio-shell";
import { RielVidrio } from "@/components/coach/glass/vidrio/armazon";
import { leerCatalogoGuardado, olvidarVigiliaCatalogo } from "@/lib/catalogo-ejercicios-cache";
import { limpiarCacheFeriados } from "@/lib/feriados";
import { olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";
import {
  HOVER_AGENDA_DELAY_MS,
  cancelarIntencionPendiente,
  olvidarIntencionStudio,
  programarIntencionHover,
} from "@/lib/intencion-studio";
import { cargarCatalogoEjercicios, useRestoDatasetStudio } from "@/lib/studio-hidratacion";
import { fetchVersionCatalogoEjercicios, type LiveSupabaseDataset } from "@/services/alumnos-service";
import { useClasesStore } from "@/store/use-clases-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { Ejercicio } from "@/types/database.types";

(globalThis as any).React = React;

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const ej = (n: number, nombre: string) =>
  ({ id: `e0000000-0000-4000-8000-00000000000${n}`, nombre, archivado: false }) as unknown as Ejercicio;
const SENTADILLA = ej(1, "Sentadilla");
const REMO = ej(2, "Remo");
const PRESS = ej(3, "Press");

function instalarCacheApi() {
  const cajas = new Map<string, Map<string, string>>();
  (globalThis as any).caches = {
    has: async (nombre: string) => cajas.has(nombre),
    keys: async () => [...cajas.keys()],
    delete: async (nombre: string) => cajas.delete(nombre),
    open: async (nombre: string) => {
      if (!cajas.has(nombre)) cajas.set(nombre, new Map());
      const caja = cajas.get(nombre)!;
      return {
        keys: async () => [...caja.keys()].map((k) => ({ url: `https://gozster.local${k}` })),
        delete: async (req: string | { url: string }) => {
          const url = typeof req === "string" ? req : req.url;
          return caja.delete(new URL(url, "https://gozster.local").pathname);
        },
        match: async (clave: string) => (caja.has(clave) ? new Response(caja.get(clave)!) : undefined),
        put: async (clave: string, respuesta: Response) => void caja.set(clave, await respuesta.text()),
      };
    },
  };
  return cajas;
}

class FakeNode {}
class FakeElement extends FakeNode {
  private readonly attrs: Record<string, string>;
  private readonly childrenSet = new Set<FakeNode>();
  constructor(attrs: Record<string, string>) {
    super();
    this.attrs = attrs;
  }
  addChild(child: FakeNode) {
    this.childrenSet.add(child);
    return child;
  }
  getAttribute(name: string) {
    return this.attrs[name] ?? null;
  }
  closest(selector: string): FakeElement | null {
    return selector === "a[href]" && this.attrs.href ? this : null;
  }
  contains(node: FakeNode | null) {
    return node === this || (node !== null && this.childrenSet.has(node));
  }
}

/** Adapta un TestHTMLElement renderizado a Element con `closest()` sobre su cadena real de ancestros. */
class FakeDomNode extends FakeElement {
  private readonly el: any;
  constructor(el: any) {
    super({});
    this.el = el;
  }
  override getAttribute(name: string) {
    return this.el.getAttribute?.(name) ?? null;
  }
  override closest(selector: string): FakeElement | null {
    let curr = this.el;
    while (curr) {
      if (typeof curr.matches === "function" && curr.matches(selector)) {
        return new FakeDomNode(curr);
      }
      curr = curr.parentElement ?? null;
    }
    return null;
  }
  override contains(node: FakeNode | null) {
    if (!(node instanceof FakeDomNode)) return false;
    return Boolean(this.el.contains?.(node.el));
  }
}

/** Despacha un evento burbujeante desde `objetivo` hasta la raíz del árbol renderizado. */
function despacharConBurbujeo(objetivo: any, propReact: string, tipo: string, extra: Record<string, unknown> = {}) {
  const target = new FakeDomNode(objetivo);
  let detenido = false;
  let curr = objetivo;
  while (curr && !detenido) {
    const handler = curr.__reactProps?.[propReact];
    if (typeof handler === "function") {
      handler({
        type: tipo,
        target,
        currentTarget: new FakeDomNode(curr),
        stopPropagation: () => {
          detenido = true;
        },
        preventDefault: () => {},
        ...extra,
      });
    }
    curr = curr.parentElement ?? null;
  }
}

function instalarEntornoBrowser() {
  const matchMedia = () => ({
    matches: true,
    media: "",
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal("window", {
    matchMedia,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    scrollY: 0,
    location: { search: "", pathname: "/studio", replace: vi.fn() },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  });
  vi.stubGlobal("document", {
    getElementById: () => null,
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
    documentElement: {
      classList: { add: () => {}, remove: () => {} },
      dataset: {},
    },
    cookie: "",
  });
  vi.stubGlobal("navigator", { onLine: true, userAgent: "Mozilla/5.0 Chrome/130.0" });
  vi.stubGlobal("CSS", { supports: () => false });
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("Element", FakeElement);
}

function datasetBase(extra: Partial<LiveSupabaseDataset> = {}): LiveSupabaseDataset {
  return {
    alumnos: [],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    ejerciciosError: null,
    datasetError: null,
    planesError: null,
    currentUserId: COACH,
    currentUserRol: "ENTRENADOR",
    ...extra,
  };
}

/** Recorre el árbol de TestHTMLElement producido por render() y junta todos los nodos con un prop/tag. */
function buscarTodos(raiz: any, predicado: (el: any) => boolean): any[] {
  const hallados: any[] = [];
  const visitar = (n: any) => {
    if (!n || typeof n !== "object") return;
    if (predicado(n)) hallados.push(n);
    if (Array.isArray(n.children)) for (const hijo of n.children) visitar(hijo);
  };
  visitar(raiz);
  return hallados;
}

beforeEach(() => {
  estado.red.ejercicios = [];
  estado.red.tablas = [];
  estado.red.rpc = [];
  estado.red.catalogo = [SENTADILLA, REMO, PRESS] as unknown as Array<Record<string, unknown>>;
  estado.red.version = { count: 3, updated_at: "2026-12-12T10:00:00+00:00" };
  estado.red.userId = COACH;
  estado.red.pathname = "/studio";
  estado.red.vidrio = false;
  estado.red.routerPrefetch.mockReset();
  estado.red.routerPush.mockReset();
  olvidarVigiliaCatalogo();
  olvidarIntencionStudio();
  olvidarIdentidadAlumno();
  limpiarCacheFeriados();
  instalarCacheApi();
  instalarEntornoBrowser();
  useCoachStudioStore.setState({ ejercicios: [], alumnos: [], planes: [], isLiveDatabase: false });
  useRestoDatasetStudio.setState({ resto: null });
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState({
    vista: "semana",
    clases: [],
    agendaReservas: [],
    profesoresPorClase: {},
    feedbacksPorReserva: {},
    rangoAgenda: null,
    actualizadoAt: null,
    testAhora: null,
    cargando: false,
    error: null,
  });
  publicarIdentidadValidada(estado.cliente as any, COACH);
});

afterEach(() => {
  delete (globalThis as any).caches;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("GOZS-1402 · Ajuste 1.2: recargar(true) en RutinasLibrary persiste el catálogo en Cache API", () => {
  it("GIVEN la Biblioteca de Ejercicios dispara onRecargar (recargar(true)) WHEN trae el catálogo fresco THEN lo guarda en Cache API con su versión y la siguiente carga solo pide versión", async () => {
    const versionEsperada = await fetchVersionCatalogoEjercicios(estado.cliente as any);
    estado.red.ejercicios = [];

    const vista = render(
      <RutinasLibrary
        initialDataset={datasetBase({
          ejercicios: [],
          ejerciciosError: "Error transitorio",
        })}
      />,
    );

    fireEvent.click(vista.getByTestId("tab-biblioteca-ejercicios"));
    const btnReintentar = await vi.waitFor(() =>
      vista.getByTestId("btn-reintentar-carga-ejercicios"),
    );
    fireEvent.click(btnReintentar);

    await vi.waitFor(async () => {
      const guardado = await leerCatalogoGuardado(COACH);
      expect(guardado).not.toBeNull();
      expect(guardado?.version).toBe(versionEsperada);
      expect(guardado?.ejercicios).toHaveLength(3);
    });
    vista.unmount();

    // En la siguiente carga completa (store limpio), solo pide la versión y reutiliza la copia.
    useCoachStudioStore.setState({ ejercicios: [] });
    estado.red.ejercicios = [];
    await cargarCatalogoEjercicios();
    expect(estado.red.ejercicios).toEqual(["version"]);
    expect(useCoachStudioStore.getState().ejercicios).toHaveLength(3);
  });
});

describe("GOZS-1402 · Ajuste 3: todos los <Link> objetivo llevan prefetch={false}", () => {
  it("GIVEN ClasesHoyAtajosChat, CoachDashboardView, StudioShell y RielVidrio THEN los enlaces renderizados llevan prefetch={false}", () => {
    const vClases = render(<ClasesHoyAtajosChat clases={[]} reservas={[]} isLiveMode />);
    const linkAgenda = buscarTodos(vClases.container, (el) => el.getAttribute?.("href") === "/studio/agenda");
    expect(linkAgenda).toHaveLength(1);
    expect(linkAgenda[0].getAttribute("data-prefetch")).toBe("false");
    vClases.unmount();

    const vDash = render(
      <CoachDashboardView
        initialDataset={datasetBase()}
        estancados={[]}
        kpis={{
          totalAlumnos: 0,
          activos: 0,
          vencidos: 0,
          bajas: 0,
          ingresosMesActual: 0,
          ingresosMesAnterior: 0,
          tasaCobranza: 0,
          rol: "ENTRENADOR",
        } as any}
        errorKpis={null}
      />,
    );
    const linkStudio = buscarTodos(vDash.container, (el) => el.getAttribute?.("href") === "/studio");
    expect(linkStudio).toHaveLength(1);
    expect(linkStudio[0].getAttribute("data-prefetch")).toBe("false");
    vDash.unmount();

    const vShell = render(
      <StudioShell isLiveMode>
        <div>Contenido</div>
      </StudioShell>,
    );
    const enlacesMarca = buscarTodos(vShell.container, (el) => el.getAttribute?.("href") === "/");
    expect(enlacesMarca.length).toBeGreaterThanOrEqual(1);
    for (const a of enlacesMarca) {
      expect(a.getAttribute("data-prefetch"), "/").toBe("false");
    }
    vShell.unmount();

    const vRiel = render(
      <RielVidrio
        grupos={[]}
        cuenta={{ iniciales: "CO", nombre: "Coach", estado: "Sincronizado", onCerrarSesion: () => {} }}
        fijo={false}
        onFijoChange={() => {}}
        puedeFijar={false}
      />,
    );
    const linkMarca = buscarTodos(vRiel.container, (el) => el.getAttribute?.("href") === "/");
    expect(linkMarca).toHaveLength(1);
    expect(linkMarca[0].getAttribute("data-prefetch")).toBe("false");
    vRiel.unmount();
  });

  it("GIVEN los 5 archivos del Ajuste 3 THEN todos los <Link> objetivo llevan prefetch={false} (conservando estáticas de GOZS-1057)", () => {
    const archivosCompletos = [
      "src/components/coach/class-agenda.tsx",
      "src/components/coach/glass/vidrio/armazon.tsx",
      "src/components/coach/clases-hoy-atajos-chat.tsx",
      "src/components/coach/coach-dashboard-view.tsx",
    ];
    for (const ruta of archivosCompletos) {
      const codigo = readFileSync(join(process.cwd(), ruta), "utf8");
      const aperturas = [...codigo.matchAll(/<Link\b[\s\S]*?>/g)].map((m) => m[0]);
      expect(aperturas.length, ruta).toBeGreaterThanOrEqual(1);
      for (const tag of aperturas) {
        expect(tag, `${ruta}: ${tag}`).toContain("prefetch={false}");
      }
    }
    // En studio-shell.tsx, GOZS-1057 mantiene prefetch en las rutas estáticas /studio/documentacion y /athlete;
    // todos los demás <Link> (incluido "/") llevan prefetch={false}.
    const shell = readFileSync(join(process.cwd(), "src/components/coach/studio-shell.tsx"), "utf8");
    const tagsShell = [...shell.matchAll(/<Link\b[\s\S]*?>/g)].map((m) => m[0]);
    for (const tag of tagsShell) {
      if (tag.includes('href="/studio/documentacion"') || tag.includes('href="/athlete"')) continue;
      expect(tag, `studio-shell.tsx: ${tag}`).toContain("prefetch={false}");
    }
    const agenda = readFileSync(join(process.cwd(), "src/components/coach/class-agenda.tsx"), "utf8");
    expect(agenda).toMatch(/<Link[\s\S]*?\/studio\/ranking-funcional\?claseId=[\s\S]*?prefetch=\{false\}/);
  });
});

describe("GOZS-1402 · Ajuste 4: anti sobre-disparo en hover de Agenda en StudioShell y RielVidrio", () => {
  it("GIVEN StudioShell en /studio WHEN el cursor cruza Agenda (< 80 ms) THEN no prefetch ni queries; >= 80 ms sí dispara; focus y pointerdown disparan a 0 ms", async () => {
    vi.useFakeTimers();
    const vista = render(
      <StudioShell isLiveMode>
        <div>Inicio</div>
      </StudioShell>,
    );
    const raizShell = buscarTodos(vista.container, (el) => typeof el.__reactProps?.onPointerOver === "function")[0];
    const linkAgendaEl = buscarTodos(
      vista.container,
      (el) => el.getAttribute?.("href") === "/studio/agenda" && typeof el.__reactProps?.onPointerLeave === "function",
    )[0];
    expect(raizShell).toBeTruthy();
    expect(linkAgendaEl).toBeTruthy();

    const nodoAgenda = new FakeElement({ href: "/studio/agenda" });
    const hijoAgenda = nodoAgenda.addChild(new FakeElement({}));
    const nodoRanking = new FakeElement({ href: "/studio/ranking-funcional" });

    // 1) Hover fugaz cancelado por pointerLeave en el <Link> antes de 80 ms -> 0 llamadas.
    raizShell.__reactProps.onPointerOver({ type: "pointerover", target: nodoAgenda });
    vi.advanceTimersByTime(50);
    linkAgendaEl.__reactProps.onPointerLeave({ type: "pointerleave", target: nodoAgenda });
    vi.advanceTimersByTime(300);
    expect(estado.red.routerPrefetch).not.toHaveBeenCalled();
    expect(estado.red.tablas).toEqual([]);

    // 2) Hover fugaz cancelado por pointerOut hacia otro enlace antes de 80 ms -> 0 llamadas.
    raizShell.__reactProps.onPointerOver({ type: "pointerover", target: nodoAgenda });
    vi.advanceTimersByTime(40);
    raizShell.__reactProps.onPointerOut({ type: "pointerout", target: nodoAgenda, relatedTarget: nodoRanking });
    vi.advanceTimersByTime(300);
    expect(estado.red.routerPrefetch).not.toHaveBeenCalled();
    expect(estado.red.tablas).toEqual([]);

    // 3) Hover sostenido >= 80 ms (aunque pointerout pase a un hijo interno) -> dispara prefetch y queries.
    raizShell.__reactProps.onPointerOver({ type: "pointerover", target: nodoAgenda });
    vi.advanceTimersByTime(30);
    raizShell.__reactProps.onPointerOut({ type: "pointerout", target: nodoAgenda, relatedTarget: hijoAgenda });
    vi.advanceTimersByTime(HOVER_AGENDA_DELAY_MS - 31);
    expect(estado.red.routerPrefetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(estado.red.routerPrefetch).toHaveBeenCalledWith("/studio/agenda", { kind: "full" });
    // GOZS-1449: la lectura de la grilla sale de un módulo que se importa al señalar Agenda.
    await vi.waitFor(() => expect(estado.red.tablas).toContain("rpc:obtener_agenda_rango"));

    // 4) Focus dispara a 0 ms.
    olvidarIntencionStudio();
    estado.red.routerPrefetch.mockReset();
    raizShell.__reactProps.onFocus({ type: "focus", target: nodoAgenda });
    expect(estado.red.routerPrefetch).toHaveBeenCalledWith("/studio/agenda", { kind: "full" });

    // 5) PointerDown dispara a 0 ms.
    olvidarIntencionStudio();
    estado.red.routerPrefetch.mockReset();
    raizShell.__reactProps.onPointerDown({ type: "pointerdown", target: nodoAgenda });
    expect(estado.red.routerPrefetch).toHaveBeenCalledWith("/studio/agenda", { kind: "full" });

    vista.unmount();
  });

  it("GIVEN RielVidrio WHEN el cursor entra y sale del botón Agenda antes de 80 ms THEN cancela el timer; sostenido >= 80 ms o pointerdown/focus sí disparan", () => {
    vi.useFakeTimers();
    const r = { prefetch: vi.fn() };
    const vista = render(
      <RielVidrio
        grupos={[
          {
            rotulo: "Operación",
            destinos: [
              {
                id: "agenda",
                etiqueta: "Agenda",
                icono: <span />,
                onSelect: () => {},
                onIntencion: (e) => {
                  if (e?.type === "pointerenter" || e?.type === "pointerover") {
                    programarIntencionHover("/studio/agenda", "/studio", r);
                  } else {
                    cancelarIntencionPendiente("/studio/agenda");
                    r.prefetch("/studio/agenda", { kind: "full" });
                  }
                },
                onCancelarIntencion: () => cancelarIntencionPendiente("/studio/agenda"),
                "data-testid": "riel-agenda-btn",
              },
            ],
          },
        ]}
        cuenta={{ iniciales: "CO", nombre: "Coach", estado: "Sincronizado", onCerrarSesion: () => {} }}
        fijo={false}
        onFijoChange={() => {}}
        puedeFijar={false}
      />,
    );

    const btn = vista.getByTestId("riel-agenda-btn") as any;
    // Hover fugaz (< 80 ms) cancelado en pointerLeave.
    btn.__reactProps.onPointerEnter({ type: "pointerenter" });
    vi.advanceTimersByTime(50);
    btn.__reactProps.onPointerLeave({ type: "pointerleave" });
    vi.advanceTimersByTime(300);
    expect(r.prefetch).not.toHaveBeenCalled();

    // Hover sostenido (>= 80 ms).
    btn.__reactProps.onPointerEnter({ type: "pointerenter" });
    vi.advanceTimersByTime(HOVER_AGENDA_DELAY_MS);
    expect(r.prefetch).toHaveBeenCalledTimes(1);

    // Focus / pointerDown a 0 ms.
    r.prefetch.mockReset();
    btn.__reactProps.onFocus({ type: "focus" });
    expect(r.prefetch).toHaveBeenCalledTimes(1);
    btn.__reactProps.onPointerDown({ type: "pointerdown" });
    expect(r.prefetch).toHaveBeenCalledTimes(2);

    vista.unmount();
  });

  it("GIVEN StudioShell con RielVidrio activo WHEN pointerenter en Agenda burbujea pointerover hasta la raíz THEN < 80 ms + pointerleave = 0 llamadas, >= 80 ms dispara prefetch + grilla, y focus/pointerdown disparan a 0 ms", async () => {
    vi.useFakeTimers();
    estado.red.vidrio = true;
    estado.red.pathname = "/studio/rutinas";

    const vista = render(
      <StudioShell isLiveMode>
        <div>Rutinas</div>
      </StudioShell>,
    );

    const btnAgenda = buscarTodos(
      vista.container,
      (el) => el.tagName === "BUTTON" && el.getAttribute?.("aria-label") === "Agenda",
    )[0];
    const btnInicio = buscarTodos(
      vista.container,
      (el) => el.tagName === "BUTTON" && el.getAttribute?.("aria-label") === "Inicio",
    )[0];
    // GOZS-1554: Cobros ya tiene intención propia; Ranking sigue sin ella.
    const btnSinIntencion = vista.getByTestId("sidebar-ranking-link") as any;
    expect(btnAgenda).toBeTruthy();
    expect(btnInicio).toBeTruthy();
    expect(btnSinIntencion).toBeTruthy();

    const iconoAgenda = buscarTodos(btnAgenda, (el) => el.className?.includes("s-rielv__icono"))[0] ?? btnAgenda;

    const entrarEnAgenda = () => {
      btnAgenda.__reactProps.onPointerEnter({
        type: "pointerenter",
        target: new FakeDomNode(iconoAgenda),
        currentTarget: new FakeDomNode(btnAgenda),
      });
      despacharConBurbujeo(iconoAgenda, "onPointerOver", "pointerover");
    };

    // 1) Hover fugaz (< 80 ms) cancelado en pointerleave -> 0 prefetch y 0 queries.
    entrarEnAgenda();
    vi.advanceTimersByTime(50);
    btnAgenda.__reactProps.onPointerLeave({
      type: "pointerleave",
      target: new FakeDomNode(btnAgenda),
      currentTarget: new FakeDomNode(btnAgenda),
    });
    vi.advanceTimersByTime(300);
    expect(estado.red.routerPrefetch).not.toHaveBeenCalled();
    expect(estado.red.tablas).toEqual([]);

    // 2) Hover fugaz (< 80 ms) al pasar a otro ítem sin intención propia (Ranking) -> cancela y 0 llamadas.
    entrarEnAgenda();
    vi.advanceTimersByTime(40);
    despacharConBurbujeo(btnSinIntencion, "onPointerOver", "pointerover");
    vi.advanceTimersByTime(300);
    expect(estado.red.routerPrefetch).not.toHaveBeenCalled();
    expect(estado.red.tablas).toEqual([]);

    // 3) Hover sostenido (>= 80 ms) con burbujeo de pointerover sobre el ícono interno -> dispara prefetch + grilla.
    entrarEnAgenda();
    vi.advanceTimersByTime(40);
    despacharConBurbujeo(iconoAgenda, "onPointerOver", "pointerover");
    vi.advanceTimersByTime(HOVER_AGENDA_DELAY_MS - 41);
    expect(estado.red.routerPrefetch).not.toHaveBeenCalled();
    expect(estado.red.tablas).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(estado.red.routerPrefetch).toHaveBeenCalledWith("/studio/agenda", { kind: "full" });
    // GOZS-1449: la lectura de la grilla sale de un módulo que se importa al señalar Agenda.
    await vi.waitFor(() => expect(estado.red.tablas).toContain("rpc:obtener_agenda_rango"));
    expect(estado.red.tablas).toContain("clases_fijas");
    expect(estado.red.rpc).toContain("feriados_en_rango");

    // 4) Hover fugaz sobre Agenda seguido de entrada en otro ítem con intención (Inicio) -> cancela Agenda y adelanta Inicio.
    olvidarIntencionStudio();
    estado.red.routerPrefetch.mockReset();
    estado.red.tablas = [];
    entrarEnAgenda();
    vi.advanceTimersByTime(30);
    btnAgenda.__reactProps.onPointerLeave({
      type: "pointerleave",
      target: new FakeDomNode(btnAgenda),
      currentTarget: new FakeDomNode(btnAgenda),
    });
    btnInicio.__reactProps.onPointerEnter({
      type: "pointerenter",
      target: new FakeDomNode(btnInicio),
      currentTarget: new FakeDomNode(btnInicio),
    });
    despacharConBurbujeo(btnInicio, "onPointerOver", "pointerover");
    vi.advanceTimersByTime(300);
    expect(estado.red.routerPrefetch).toHaveBeenCalledWith("/studio", { kind: "full" });
    expect(estado.red.routerPrefetch).not.toHaveBeenCalledWith("/studio/agenda", { kind: "full" });
    expect(estado.red.tablas).toEqual([]);

    // 5) Focus y pointerdown en Agenda (burbujeando hasta StudioShell) disparan a 0 ms.
    olvidarIntencionStudio();
    estado.red.routerPrefetch.mockReset();
    despacharConBurbujeo(btnAgenda, "onFocus", "focus");
    expect(estado.red.routerPrefetch).toHaveBeenCalledWith("/studio/agenda", { kind: "full" });

    olvidarIntencionStudio();
    estado.red.routerPrefetch.mockReset();
    despacharConBurbujeo(btnAgenda, "onPointerDown", "pointerdown");
    expect(estado.red.routerPrefetch).toHaveBeenCalledWith("/studio/agenda", { kind: "full" });

    vista.unmount();
  });
});
