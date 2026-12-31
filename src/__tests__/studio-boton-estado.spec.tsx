// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ProveedorVidrio, StudioButton, precargarVidrio } from "@/components/coach/glass";
import { StudioBotonEstado } from "@/components/coach/glass/studio-boton-estado";
import { BotonEstado, type EstadoBoton } from "@/components/ui/boton-estado";
import { Button } from "@/components/ui/button";
import { AMBITO, partesCssStudioV3, reglasCss } from "./helpers/studio-v3-css";

/**
 * K1 · Botón con estado (`BotonEstado` y su envoltorio `StudioBotonEstado`).
 *
 * El mismo botón cuenta lo que pasó: reposo, en curso, hecho o error, y desde error un clic reintenta.
 * Lo que esta prueba sostiene:
 *  - el nombre accesible es la acción; en error, que es cuando se puede apretar con otro texto a la vista, empieza
 *    por ese texto («Reintentar: Enviar invitación», WCAG 2.5.3); el estado se anuncia en una sola región `role="status"`;
 *  - en curso y hecho no se puede volver a enviar; con error sí (es el reintento);
 *  - `error` es un estado de `Button` (`data-error`), con y sin vidrio;
 *  - el movimiento sale de la hoja, solo con `transform` y `opacity`, y al montar no se mueve nada.
 * El primer flujo que la usa («Enviar invitación») tiene su prueba en invitar-miembro-boton-estado.spec.tsx.
 */
const html = (nodo: React.ReactElement) => renderToStaticMarkup(nodo);
const ROTULOS = { reposo: "Enviar invitación", curso: "Enviando…", hecho: "Enviada" };
const ANUNCIOS = { curso: "Enviando la invitación…", hecho: "Invitación enviada.", error: "No pudimos enviar la invitación." };
const ESTADOS: EstadoBoton[] = ["reposo", "curso", "hecho", "error"];
const nada = () => {};

let raiz: Root | null = null;
let caja: HTMLDivElement | null = null;

function montar(nodo: React.ReactElement) {
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
  act(() => raiz!.render(nodo));
  return caja;
}
const redibujar = (nodo: React.ReactElement) => act(() => raiz!.render(nodo));
const boton = (testid = "b") => caja!.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)!;
const rotulo = (testid = "b") => boton(testid).querySelector(".s-btn-estado__rotulo")!;
const regiones = () => [...caja!.querySelectorAll('[role="status"]')];
const clic = (el: Element) => act(() => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
/** Deja correr las promesas ya resueltas (sin temporizadores). */
const asentar = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  act(() => raiz?.unmount());
  caja?.remove();
  raiz = null;
  caja = null;
  vi.unstubAllGlobals();
});

describe("Button · estado error (K1)", () => {
  it("`error` marca `data-error` y no deshabilita: un clic reintenta", () => {
    const m = html(<Button error>Reintentar</Button>);
    expect(m).toContain('data-error="true"');
    expect(m).not.toMatch(/\sdisabled=""/);
    expect(m).not.toContain("aria-busy");
  });

  it("en reposo no deja rastro, y mientras corre el reintento (`loading`) la marca no se pone", () => {
    expect(html(<Button>Guardar</Button>)).not.toContain("data-error");
    const reintentando = html(<Button error loading>Reintentando…</Button>);
    expect(reintentando).not.toContain("data-error");
    expect(reintentando).toContain('aria-busy="true"');
  });

  it("StudioButton lo pasa tal cual, con vidrio apagado y en `plano`", () => {
    expect(html(<StudioButton error>Reintentar</StudioButton>)).toBe(html(<Button error>Reintentar</Button>));
    expect(html(<ProveedorVidrio activo><StudioButton plano error>Reintentar</StudioButton></ProveedorVidrio>)).toBe(
      html(<Button error>Reintentar</Button>),
    );
  });
});

describe("BotonEstado · los cuatro estados", () => {
  const marcado = (estado: EstadoBoton) => html(<BotonEstado estado={estado} rotulos={ROTULOS} anuncios={ANUNCIOS} data-testid="b" />);
  const etiqueta = (m: string) => /<button[^>]*>/.exec(m)![0];

  it("reposo: nombra la acción, sin marcas de estado ni anuncio", () => {
    const m = marcado("reposo");
    expect(etiqueta(m)).toContain('data-estado="reposo"');
    expect(etiqueta(m)).not.toMatch(/aria-busy|data-hecho|data-error|data-antes|\sdisabled=""/);
    expect(m).toContain('<span class="s-btn-estado__rotulo">Enviar invitación</span>');
    expect(m).toContain('<span class="s-sr" role="status"></span>');
  });

  it("en curso: es `loading` (ocupado y deshabilitado), con el verbo en curso y sin un segundo anillo", () => {
    const m = marcado("curso");
    expect(etiqueta(m)).toContain('aria-busy="true"');
    expect(etiqueta(m)).toMatch(/\sdisabled=""/);
    expect(m).toContain('<span class="s-btn-estado__rotulo">Enviando…</span>');
    // El anillo es el de K1 (`.s-btn[aria-busy]::before`): la pieza no dibuja otro ni deja un ícono.
    expect(m).not.toContain("<svg");
    expect(m).not.toMatch(/anillo|s-vidrio-gira/);
  });

  it("hecho: es `done` con el tilde, y queda deshabilitado para no repetir la acción", () => {
    const m = marcado("hecho");
    expect(etiqueta(m)).toContain('data-hecho="true"');
    expect(etiqueta(m)).toMatch(/\sdisabled=""/);
    expect(etiqueta(m)).not.toContain("aria-busy");
    expect(m).toMatch(/<svg[^>]*class="s-ic s-ic-16"[^>]*>.*<\/svg><span class="s-btn-estado__rotulo">Enviada<\/span>/);
    expect(m).toContain("M20 6 9 17l-5-5"); // el tilde de `ui/icons`
  });

  it("error: ícono de reintentar y «Reintentar», con `data-error` y habilitado", () => {
    const m = marcado("error");
    expect(etiqueta(m)).toContain('data-error="true"');
    expect(etiqueta(m)).not.toMatch(/\sdisabled=""|aria-busy|data-hecho/);
    expect(m).toMatch(/<svg[^>]*class="s-ic s-ic-16"[^>]*>.*<\/svg><span class="s-btn-estado__rotulo">Reintentar<\/span>/);
    expect(m).toContain("M3 3v5h5"); // la flecha que vuelve (`RotateCcw`)
    expect(html(<BotonEstado estado="error" rotulos={{ ...ROTULOS, error: "Probar otra vez" }} />)).toContain("Probar otra vez");
  });

  it("el nombre accesible es la acción en reposo, en curso y hecho", () => {
    for (const estado of ["reposo", "curso", "hecho"] as const) {
      expect(etiqueta(marcado(estado)), estado).toContain('aria-label="Enviar invitación"');
      expect(
        etiqueta(html(<BotonEstado estado={estado} rotulos={ROTULOS} aria-label="Enviar invitación a Nora" />)),
        estado,
      ).toContain('aria-label="Enviar invitación a Nora"');
    }
  });

  it("en error el nombre empieza por el texto a la vista: «Reintentar: <acción>» (WCAG 2.5.3)", () => {
    expect(etiqueta(marcado("error"))).toContain('aria-label="Reintentar: Enviar invitación"');
    // Con un nombre propio de la acción, el mismo armado.
    expect(etiqueta(html(<BotonEstado estado="error" rotulos={ROTULOS} aria-label="Enviar invitación a Nora" />))).toContain(
      'aria-label="Reintentar: Enviar invitación a Nora"',
    );
    // Con otro rótulo de error, el nombre lleva ese rótulo y no «Reintentar».
    const propio = etiqueta(html(<BotonEstado estado="error" rotulos={{ ...ROTULOS, error: "Probar otra vez" }} />));
    expect(propio).toContain('aria-label="Probar otra vez: Enviar invitación"');
    expect(propio).not.toContain("Reintentar");
  });

  it("donde el botón se puede apretar, el nombre accesible contiene el texto a la vista", () => {
    // Quien usa control por voz dice lo que lee: en reposo y en error (los dos estados habilitados) tiene que alcanzar.
    for (const rotulos of [ROTULOS, { ...ROTULOS, error: "Probar otra vez" }]) {
      for (const estado of ["reposo", "error"] as const) {
        montar(<BotonEstado estado={estado} rotulos={rotulos} icono={<i data-ic="" />} data-testid="b" />);
        expect(boton().disabled, estado).toBe(false);
        expect(boton().getAttribute("aria-label"), estado).toContain(boton().textContent);
        expect(boton().textContent, estado).not.toBe("");
        act(() => raiz!.unmount());
        caja!.remove();
        raiz = null;
        caja = null;
      }
    }
  });

  it("el estado se anuncia en una sola región `role=\"status\"` (clase `s-sr`), fuera del botón", () => {
    for (const estado of ESTADOS) {
      const m = marcado(estado);
      expect(m.match(/role="status"/g), estado).toHaveLength(1);
      expect(m, estado).toMatch(/<\/button><span class="s-sr" role="status">[^<]*<\/span>$/);
      expect(m, estado).not.toContain("sr-only");
      expect(m, estado).not.toContain("aria-live"); // `status` ya es una región educada: sin doble anuncio
    }
    expect(marcado("curso")).toContain('role="status">Enviando la invitación…<');
    expect(marcado("hecho")).toContain('role="status">Invitación enviada.<');
    expect(marcado("error")).toContain('role="status">No pudimos enviar la invitación.<');
  });

  it("sin anuncios propios se lee el rótulo; el error, con la voz de siempre", () => {
    const m = (estado: EstadoBoton) => html(<BotonEstado estado={estado} rotulos={ROTULOS} />);
    expect(m("curso")).toContain('role="status">Enviando…<');
    expect(m("hecho")).toContain('role="status">Enviada<');
    expect(m("error")).toContain('role="status">No pudimos completar la acción. Probá de nuevo.<');
    expect(m("error")).not.toMatch(/[Nn]o se pud/);
  });

  it("es un `Button`: variante, tamaño, `block`, `type` y `data-testid` pasan, y el ícono del reposo va delante", () => {
    const m = html(
      <BotonEstado estado="reposo" rotulos={ROTULOS} variant="outline" size="sm" block type="submit" data-testid="b" icono={<i data-ic="" />} />,
    );
    const clases = /class="([^"]*)"/.exec(etiqueta(m))![1]!.split(/\s+/);
    expect(clases).toEqual(expect.arrayContaining(["s-btn", "s-btn--contorno", "s-btn--sm", "s-btn--bloque", "s-btn-estado"]));
    expect(etiqueta(m)).toContain('type="submit"');
    expect(etiqueta(m)).toContain('data-testid="b"');
    expect(m).toContain('<i data-ic=""></i><span class="s-btn-estado__rotulo">');
    // Fuera del reposo el ícono es el del estado, no el de la acción.
    expect(html(<BotonEstado estado="curso" rotulos={ROTULOS} icono={<i data-ic="" />} />)).not.toContain("data-ic");
    expect(html(<BotonEstado estado="error" rotulos={ROTULOS} icono={<i data-ic="" />} />)).not.toContain("data-ic");
  });

  it("`disabled` de quien lo usa manda en reposo y en error (sin conexión, por ejemplo)", () => {
    for (const estado of ["reposo", "error"] as const) {
      expect(etiqueta(html(<BotonEstado estado={estado} rotulos={ROTULOS} disabled />)), estado).toMatch(/\sdisabled=""/);
    }
  });
});

describe("BotonEstado · en vivo", () => {
  const Pieza = ({ estado, onClick }: { estado: EstadoBoton; onClick: () => void }) => (
    <BotonEstado estado={estado} rotulos={ROTULOS} anuncios={ANUNCIOS} onClick={onClick} data-testid="b" />
  );

  it("un clic dispara la acción en reposo y la reintenta desde error; en curso y hecho no pasa nada", () => {
    const onClick = vi.fn();
    montar(<Pieza estado="reposo" onClick={onClick} />);
    clic(boton());
    expect(onClick).toHaveBeenCalledTimes(1);

    redibujar(<Pieza estado="curso" onClick={onClick} />);
    expect(boton().disabled).toBe(true);
    clic(boton());
    expect(onClick).toHaveBeenCalledTimes(1);

    redibujar(<Pieza estado="error" onClick={onClick} />);
    expect(boton().disabled).toBe(false);
    clic(boton());
    expect(onClick).toHaveBeenCalledTimes(2);

    redibujar(<Pieza estado="hecho" onClick={onClick} />);
    expect(boton().disabled).toBe(true);
    clic(boton());
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("al montar no hay `data-antes` (nada se mueve); con cada cambio dice de qué estado viene", () => {
    montar(<Pieza estado="reposo" onClick={nada} />);
    expect(boton().hasAttribute("data-antes")).toBe(false);
    const pasos: [EstadoBoton, EstadoBoton][] = [["curso", "reposo"], ["error", "curso"], ["curso", "error"], ["hecho", "curso"], ["reposo", "hecho"]];
    for (const [estado, antes] of pasos) {
      redibujar(<Pieza estado={estado} onClick={nada} />);
      expect(boton().getAttribute("data-estado")).toBe(estado);
      expect(boton().getAttribute("data-antes"), `${antes} → ${estado}`).toBe(antes);
    }
    // Volver a dibujar el mismo estado no cambia de dónde viene.
    redibujar(<Pieza estado="reposo" onClick={vi.fn()} />);
    expect(boton().getAttribute("data-antes")).toBe("hecho");
  });

  it("montado directo en un estado tampoco lleva `data-antes`", () => {
    montar(<Pieza estado="hecho" onClick={nada} />);
    expect(boton().hasAttribute("data-antes")).toBe(false);
  });

  it("el rótulo que llega es un nodo nuevo (así la hoja lo anima una vez); el botón y la región son los mismos", () => {
    montar(<Pieza estado="reposo" onClick={nada} />);
    const [elBoton, elRotulo, laRegion] = [boton(), rotulo(), regiones()[0]!];
    redibujar(<Pieza estado="reposo" onClick={vi.fn()} />);
    expect(rotulo()).toBe(elRotulo); // sin cambio de estado no se remonta: no vuelve a animarse

    redibujar(<Pieza estado="curso" onClick={nada} />);
    expect(boton()).toBe(elBoton);
    expect(rotulo()).not.toBe(elRotulo);
    expect(rotulo().textContent).toBe("Enviando…");
    expect(boton().querySelectorAll(".s-btn-estado__rotulo")).toHaveLength(1);
    expect(regiones()).toEqual([laRegion]);
    expect(laRegion.textContent).toBe("Enviando la invitación…");
  });

  it("cada estado deja su ícono y nada más: los reintentos no acumulan íconos ni rótulos en el botón", () => {
    // El ícono y el rótulo son hermanos con clave: con la misma clave React no sacaba el ícono al cambiar de estado
    // y cada reintento fallido sumaba una flecha (y el éxito, el tilde al lado de las flechas).
    const avisos = vi.spyOn(console, "error").mockImplementation(nada);
    const TILDE = "M20 6 9 17l-5-5";
    const FLECHA = "M3 3v5h5";
    const iconos = () => [...boton().querySelectorAll("svg")].map((svg) => (svg.innerHTML.includes(FLECHA) ? "reintentar" : svg.innerHTML.includes(TILDE) ? "tilde" : "otro"));
    const esperado: Record<EstadoBoton, string[]> = { reposo: [], curso: [], hecho: ["tilde"], error: ["reintentar"] };
    montar(<Pieza estado="reposo" onClick={nada} />);
    const pasos: EstadoBoton[] = ["curso", "error", "curso", "error", "curso", "hecho", "reposo", "curso", "hecho", "error", "reposo"];
    for (const [i, estado] of pasos.entries()) {
      redibujar(<Pieza estado={estado} onClick={nada} />);
      expect(iconos(), `paso ${i}: ${estado}`).toEqual(esperado[estado]);
      expect(boton().querySelectorAll(".s-btn-estado__rotulo"), `paso ${i}: ${estado}`).toHaveLength(1);
      expect(boton().children, `paso ${i}: ${estado}`).toHaveLength(esperado[estado].length + 1);
    }
    // Con ícono propio en reposo: aparece solo en reposo y se va con el primer cambio.
    redibujar(<BotonEstado estado="reposo" rotulos={ROTULOS} icono={<i data-ic="" />} data-testid="b" />);
    expect(boton().querySelectorAll("[data-ic]")).toHaveLength(1);
    redibujar(<BotonEstado estado="error" rotulos={ROTULOS} icono={<i data-ic="" />} data-testid="b" />);
    expect(boton().querySelectorAll("[data-ic]")).toHaveLength(0);
    expect(iconos()).toEqual(["reintentar"]);
    expect(avisos.mock.calls.filter((c) => /same key/i.test(String(c[0])))).toEqual([]);
    avisos.mockRestore();
  });

  it("el nombre accesible sigue al estado (solo en error antepone «Reintentar»), y cada estado se anuncia una sola vez", () => {
    montar(<Pieza estado="reposo" onClick={nada} />);
    const region = regiones()[0]!;
    // Un lector anuncia cuando cambia el texto de la región: se cuentan esos cambios.
    let pendientes = 0;
    const observador = new MutationObserver((cambios) => { pendientes += cambios.length; });
    observador.observe(region, { childList: true, characterData: true, subtree: true });
    const cambios = () => {
      const n = pendientes + observador.takeRecords().length;
      pendientes = 0;
      return n;
    };
    const nombres: (string | null)[] = [boton().getAttribute("aria-label")];
    const leido: string[] = [];
    for (const estado of ["curso", "error", "curso", "hecho"] as const) {
      redibujar(<Pieza estado={estado} onClick={nada} />);
      expect(cambios(), `al pasar a ${estado}`).toBeGreaterThan(0);
      leido.push(region.textContent ?? "");
      redibujar(<Pieza estado={estado} onClick={vi.fn()} />); // otro render con el mismo estado: nada que anunciar
      expect(cambios(), `otro render en ${estado}`).toBe(0);
      nombres.push(boton().getAttribute("aria-label"));
    }
    observador.disconnect();
    expect(leido).toEqual(["Enviando la invitación…", "No pudimos enviar la invitación.", "Enviando la invitación…", "Invitación enviada."]);
    // reposo → curso → error → curso → hecho
    expect(nombres).toEqual([
      "Enviar invitación",
      "Enviar invitación",
      "Reintentar: Enviar invitación",
      "Enviar invitación",
      "Enviar invitación",
    ]);
    expect(regiones()).toEqual([region]);
  });

  it("flujo entero sin relojes: reposo, en curso, error, reintento y hecho", async () => {
    let resolver: (ok: boolean) => void = nada;
    const accion = vi.fn(() => new Promise<boolean>((r) => { resolver = r; }));
    function Flujo() {
      const [estado, setEstado] = React.useState<EstadoBoton>("reposo");
      const enviar = async () => {
        setEstado("curso");
        setEstado((await accion()) ? "hecho" : "error");
      };
      return <BotonEstado estado={estado} rotulos={ROTULOS} anuncios={ANUNCIOS} onClick={() => void enviar()} data-testid="b" />;
    }
    montar(<Flujo />);
    clic(boton());
    expect(boton().getAttribute("data-estado")).toBe("curso");
    expect(boton().getAttribute("aria-busy")).toBe("true");
    clic(boton()); // deshabilitado: no sale un segundo pedido
    expect(accion).toHaveBeenCalledTimes(1);

    resolver(false);
    await asentar();
    expect(boton().getAttribute("data-estado")).toBe("error");
    expect(boton().getAttribute("data-error")).toBe("true");
    expect(rotulo().textContent).toBe("Reintentar");
    expect(boton().getAttribute("aria-label")).toBe("Reintentar: Enviar invitación");
    expect(regiones()[0]!.textContent).toBe("No pudimos enviar la invitación.");

    clic(boton());
    expect(accion).toHaveBeenCalledTimes(2);
    expect(boton().getAttribute("data-estado")).toBe("curso");
    expect(boton().hasAttribute("data-error")).toBe(false);
    expect(boton().getAttribute("aria-label")).toBe("Enviar invitación"); // el reintento en curso vuelve a nombrar la acción

    resolver(true);
    await asentar();
    expect(boton().getAttribute("data-estado")).toBe("hecho");
    expect(boton().getAttribute("data-hecho")).toBe("true");
    expect(boton().disabled).toBe(true);
    expect(boton().getAttribute("aria-label")).toBe("Enviar invitación");
  });

  it("la referencia llega al botón", () => {
    const ref = React.createRef<HTMLButtonElement>();
    montar(<BotonEstado ref={ref} estado="reposo" rotulos={ROTULOS} data-testid="b" />);
    expect(ref.current).toBe(boton());
  });
});

describe("StudioBotonEstado · envoltorio de Studio", () => {
  const sinEstilo = (m: string) => m.replace(/<style[\s\S]*?<\/style>/g, "");
  const conVidrio = (nodo: React.ReactElement) => sinEstilo(html(<ProveedorVidrio activo>{nodo}</ProveedorVidrio>));

  beforeAll(async () => {
    await precargarVidrio();
  });

  it.each(ESTADOS)("con el vidrio apagado es BotonEstado (%s)", (estado) => {
    const props = { estado, rotulos: ROTULOS, anuncios: ANUNCIOS, "data-testid": "b" } as const;
    expect(html(<StudioBotonEstado {...props} />)).toBe(html(<BotonEstado {...props} />));
    expect(html(<StudioBotonEstado {...props} />)).not.toMatch(/s-vidrio|data-glass/);
  });

  it.each(ESTADOS)("con `plano` es BotonEstado aunque el vidrio esté prendido (%s)", (estado) => {
    const props = { estado, rotulos: ROTULOS, "data-testid": "b" } as const;
    expect(conVidrio(<StudioBotonEstado plano {...props} />)).toBe(html(<BotonEstado {...props} />));
  });

  it("con el vidrio prendido es un botón de vidrio con las mismas marcas, el mismo nombre y una sola región", () => {
    for (const estado of ESTADOS) {
      const m = conVidrio(<StudioBotonEstado estado={estado} rotulos={ROTULOS} anuncios={ANUNCIOS} data-testid="b" />);
      const etiqueta = /<button[^>]*>/.exec(m)![0];
      expect(etiqueta, estado).toContain("s-vidrio s-vidrio-boton");
      expect(etiqueta, estado).toContain("s-btn-estado");
      expect(etiqueta, estado).not.toMatch(/class="[^"]*\bs-btn(?![\w-])/);
      expect(etiqueta, estado).toContain('data-testid="b"');
      expect(etiqueta, estado).toContain(`data-estado="${estado}"`);
      expect(etiqueta, estado).toContain(
        estado === "error" ? 'aria-label="Reintentar: Enviar invitación"' : 'aria-label="Enviar invitación"',
      );
      expect(m.match(/role="status"/g), estado).toHaveLength(1);
      expect(m, estado).toMatch(/<\/button><span class="s-sr" role="status">[^<]*<\/span>$/);
    }
  });

  it("vidrio en curso: deshabilitado, ocupado y con el anillo del vidrio, uno solo", () => {
    const m = conVidrio(<StudioBotonEstado estado="curso" rotulos={ROTULOS} />);
    expect(m).toMatch(/<button[^>]*\sdisabled=""/);
    expect(m).toContain('aria-busy="true"');
    expect(m.match(/s-vidrio-gira/g)).toHaveLength(1);
  });

  it("vidrio con error: `data-error` y los colores del error por la clase que tiñe el vidrio; hecho, deshabilitado", () => {
    const error = /<button[^>]*>/.exec(conVidrio(<StudioBotonEstado estado="error" rotulos={ROTULOS} />))![0];
    expect(error).toContain('data-error="true"');
    expect(error).toContain("bg-[var(--s-error-bg)] text-[var(--s-error-fg)]");
    expect(error).not.toContain("bg-[var(--s-primary)]");
    expect(error).not.toMatch(/\sdisabled=""/);
    const reposo = /<button[^>]*>/.exec(conVidrio(<StudioBotonEstado estado="reposo" rotulos={ROTULOS} />))![0];
    expect(reposo).toContain("bg-[var(--s-primary)] text-[var(--s-on-primary)]");
    expect(reposo).not.toContain("data-error");
    const hecho = /<button[^>]*>/.exec(conVidrio(<StudioBotonEstado estado="hecho" rotulos={ROTULOS} />))![0];
    expect(hecho).toContain('data-hecho="true"');
    expect(hecho).toMatch(/\sdisabled=""/);
    // StudioButton solo, con vidrio: la misma marca.
    expect(conVidrio(<StudioButton error>Reintentar</StudioButton>)).toContain('data-error="true"');
    expect(conVidrio(<StudioButton error loading>Reintentando…</StudioButton>)).not.toContain("data-error");
  });
});

describe("Botón con estado · hoja de estilos (K1, 03-controles.css)", () => {
  const partes = partesCssStudioV3();
  const hoja03 = fs.readFileSync(partes.find((p) => /[\\/]03-controles\.css$/.test(p))!, "utf8");
  const reglas = reglasCss(hoja03);
  const cuerpoDe = (sel: string) => reglas.find((r) => r.selectores.includes(`${AMBITO} ${sel}`))?.cuerpo ?? "";
  const propias = reglas.filter((r) => r.selectores.some((s) => /s-btn-estado|data-error/.test(s)));

  it("las reglas de la pieza y del error viven en K1, no en una hoja aparte", () => {
    expect(propias.length).toBeGreaterThanOrEqual(5);
    const enOtraHoja = partes
      .filter((p) => !/[\\/]03-controles\.css$/.test(p))
      .filter((p) => /s-btn-estado|\.s-btn\[data-error/.test(fs.readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")))
      .map((p) => path.basename(p));
    expect(enOtraHoja).toEqual([]);
  });

  it("el error usa los tokens del error y no pinta fondo en el botón de enlace", () => {
    expect(cuerpoDe('.s-btn[data-error="true"]')).toMatch(/color:\s*var\(--s-error-fg\)/);
    const fondo = cuerpoDe('.s-btn[data-error="true"]:not(.s-btn--enlace)');
    expect(fondo).toMatch(/background:\s*var\(--s-error-bg\)/);
    expect(fondo).toMatch(/border-color:\s*var\(--s-error-bg\)/);
  });

  it("hecho toma el color del resultado sin apagarse, solo en la pieza (un `done` suelto sigue como estaba)", () => {
    const hecho = cuerpoDe('.s-btn-estado[data-hecho="true"]');
    expect(hecho).toMatch(/(?:^|[;\s])color:\s*var\(--s-ok-fg\)/);
    expect(hecho).toMatch(/opacity:\s*1/);
    expect(cuerpoDe('.s-btn-estado[data-hecho="true"]:not(.s-btn--enlace)')).toMatch(/background:\s*var\(--s-ok-bg\)/);
    expect(reglas.filter((r) => r.selectores.includes(`${AMBITO} .s-btn[data-hecho="true"]`))).toEqual([]);
  });

  it("el rótulo se mueve solo con una animación que ya existe (transform y opacity) y un token de tiempo", () => {
    const entra = cuerpoDe(".s-btn-estado[data-antes] > .s-btn-estado__rotulo");
    expect(entra).toMatch(/animation:\s*s-sube var\(--s-mo-espacial-rapido\) backwards/);
    expect(cuerpoDe('.s-btn-estado[data-antes="curso"] > .s-btn-estado__rotulo')).toMatch(/--s-dy:\s*-100%/);
    // Sin `data-antes` (al montar) ninguna regla anima el rótulo.
    const animan = propias.filter((r) => /animation/.test(r.cuerpo) && r.selectores.some((s) => s.includes("s-btn-estado__rotulo")));
    for (const r of animan) for (const s of r.selectores) expect(s).toContain("[data-antes");
  });

  it("no se portó nada que deforme o recorte: ni clip-path, ni anchos fijos, ni un segundo anillo, ni keyframes propios", () => {
    for (const r of propias) {
      expect(r.cuerpo, r.selectores.join(", ")).not.toMatch(/clip-path|(?:^|[;\s])(?:min-|max-)?width\s*:|z-index|s-gira/);
      expect(r.selectores.join(", ")).not.toMatch(/:active/);
    }
    expect(hoja03).not.toMatch(/@keyframes/);
    expect(hoja03).not.toMatch(/s-mantener|s-lamina|s-tilde-traza/);
  });
});
