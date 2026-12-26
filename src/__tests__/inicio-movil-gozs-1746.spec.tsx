import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { HojaCobrado, InicioMovil, type InicioMovilProps } from "@/components/coach/inicio/inicio-movil";
import { useResumenSeccion } from "@/lib/resumen-cabecera-movil";

/**
 * GOZS-1746 · Inicio móvil, disposición de la imagen de Gabriel (GOZS-1744: `lamina7` y `lamina8`). Se
 * renderiza el componente y se verifica lo que ve el coach: el cobrado del mes como héroe, las 4 fichas en
 * una sola barra (sin ✕ al activarse), «Para hoy · N alumnos» con hasta 4 filas, tope de números y los
 * estados vacío, carga y sin conexión.
 */
function alumnos(n: number, prefijo: string) {
  return Array.from({ length: n }, (_, i) => ({ alumnoId: `${prefijo}-${i}`, alumnoNombre: `${prefijo} ${i}` }));
}

function props(over: Partial<InicioMovilProps> = {}): InicioMovilProps {
  return {
    cargando: false,
    enLinea: true,
    molestias: [],
    cuotas: [
      { alumnoId: "v1", alumnoNombre: "Vera Uno", fechaVencimiento: "2026-12-01" },
      { alumnoId: "v2", alumnoNombre: "Vito Dos", fechaVencimiento: "2026-12-10" },
    ],
    sinRutina: [{ alumnoId: "r1", alumnoNombre: "Rita Sinplan" }],
    sinEntrenar: [{ alumnoId: "e1", alumnoNombre: "Eze Quieto", ultimoEntreno: "2026-12-01" }],
    alDia: alumnos(120, "Aldia"),
    activos: 150,
    veCuotas: true,
    cobrado: 75_000,
    porCobrar: 50_000,
    cobrosPorCobrar: [],
    cobrosCobrados: [],
    onSelectAlumno: vi.fn(),
    onRenovar: vi.fn(),
    onAsignarRutina: vi.fn(),
    onEscribirle: vi.fn(),
    onVerAlumnos: vi.fn(),
    ...over,
  };
}

const $ = <T extends Element = HTMLElement>(c: HTMLElement, sel: string) => c.querySelector<T>(sel);
const texto = (c: HTMLElement, id: string) => $(c, `[data-testid="${id}"]`)?.textContent ?? null;
const ficha = (c: HTMLElement, f: string) => $<HTMLButtonElement>(c, `[data-testid="inicio-ficha-${f}"]`)!;
const fichasDelGrupo = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('[data-testid="inicio-fichas"] button'), (b) => b.getAttribute("data-testid"));
const filas = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('[data-testid="inicio-movil-lista"] .s-inicio-fila')).filter((f) =>
    /^inicio-fila-(?!nada$)/.test(f.getAttribute("data-testid") ?? ""),
  );
const nombres = (c: HTMLElement) => filas(c).map((f) => f.querySelector(".s-inicio-fila__nombre")!.textContent);
/** Ancho dibujado de la barra de avance (el DOM liviano de los tests guarda el `style` en las props). */
const anchoBarra = (raiz: Element) =>
  (raiz.querySelector(".s-inicio-barra span") as unknown as { __reactProps: { style?: { inlineSize?: string } } }).__reactProps.style
    ?.inlineSize;
const accion = (f: Element) =>
  Array.from(f.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.getAttribute("data-testid")?.startsWith("inicio-accion-"))!;

describe("GOZS-1746 · disposición (lamina7)", () => {
  it("GIVEN pendientes WHEN se abre THEN dinero héroe arriba, las 4 fichas en una sola barra y «Para hoy · 4 alumnos», sin lista de alumnos, «+» ni título «Inicio»", () => {
    const { container } = render(<InicioMovil {...props()} />);
    // 1. Dinero como héroe: rótulo, monto grande, barra y «60% del mes · faltan $…».
    const dinero = $(container, '[data-testid="inicio-dinero"]')!;
    expect(dinero.querySelector(".s-inicio-dinero__rotulo")!.textContent).toMatch(/^Cobrado en [a-záéíóú]+$/);
    expect(texto(container, "inicio-dinero-monto")).toBe("$75.000");
    expect(anchoBarra(dinero)).toBe("60%");
    expect(texto(container, "inicio-dinero-avance")).toBe("60% del mes");
    expect(texto(container, "inicio-dinero-falta")).toBe("faltan $50.000");
    // 2. Las 4 fichas, «Al día» incluida y en %, en un mismo grupo.
    expect(fichasDelGrupo(container)).toEqual([
      "inicio-ficha-cuota",
      "inicio-ficha-sin_rutina",
      "inicio-ficha-sin_entrenar",
      "inicio-ficha-al_dia",
    ]);
    expect(ficha(container, "cuota").textContent).toBe("2Vencida");
    expect(ficha(container, "sin_rutina").textContent).toBe("1Sin rutina");
    expect(ficha(container, "sin_entrenar").textContent).toBe("1Sin entrenar");
    expect(ficha(container, "al_dia").textContent).toBe("80%Al día");
    // 3. «Para hoy» con su conteo.
    expect(texto(container, "inicio-titulo")).toBe("Para hoy");
    expect(texto(container, "inicio-titulo-conteo")).toBe("4 alumnos");
    // Orden de arriba abajo: dinero, fichas, lista.
    const html = container.innerHTML;
    expect(html.indexOf('data-testid="inicio-dinero"')).toBeLessThan(html.indexOf('data-testid="inicio-fichas"'));
    expect(html.indexOf('data-testid="inicio-fichas"')).toBeLessThan(html.indexOf('data-testid="inicio-movil-lista"'));
    // Sin lista de alumnos, alta, «+» ni título «Inicio».
    expect(container.textContent).not.toMatch(/Alta de alumno|Inicio\b/);
    expect(container.querySelector('[data-testid="alumnos-directory"]')).toBeNull();
    expect(Array.from(container.querySelectorAll("button")).filter((b) => b.textContent?.trim() === "+")).toHaveLength(0);
  });

  it("GIVEN el dinero WHEN lo toco THEN se abre la hoja de Cobrado", () => {
    const { container, queryByTestId } = render(<InicioMovil {...props()} />);
    expect(queryByTestId("inicio-hoja-cobrado")).toBeNull();
    fireEvent.click($(container, '[data-testid="inicio-dinero"]')!);
    expect(queryByTestId("inicio-hoja-cobrado")).not.toBeNull();
  });

  it("GIVEN nada por cobrar THEN el pie dice «100% del mes» y «nada por cobrar»", () => {
    const { container } = render(<InicioMovil {...props({ porCobrar: 0 })} />);
    expect(texto(container, "inicio-dinero-avance")).toBe("100% del mes");
    expect(texto(container, "inicio-dinero-falta")).toBe("nada por cobrar");
  });

  it("GIVEN Inicio montado THEN no publica título ni resumen en la cabecera (la fila de arriba queda con G, 💡 y 🔍)", () => {
    let resumen: string | null = "sin leer";
    function Cabecera() {
      resumen = useResumenSeccion("inicio");
      return null;
    }
    render(
      <>
        <Cabecera />
        <InicioMovil {...props()} />
      </>,
    );
    expect(resumen).toBeNull();
  });
});

describe("GOZS-1746 · los números son el filtro (sin ✕)", () => {
  it("GIVEN toco «Vencida» THEN se ilumina sin ✕, el título pasa a «Vencida · 2 alumnos» y la lista al filtro; AND tocarla otra vez la desactiva", () => {
    const { container } = render(<InicioMovil {...props()} />);
    fireEvent.click(ficha(container, "cuota"));
    const activa = ficha(container, "cuota");
    expect(activa.getAttribute("aria-pressed")).toBe("true");
    expect(activa.querySelector("svg")).toBeNull();
    expect(activa.textContent).toBe("2Vencida");
    expect(activa.getAttribute("aria-label")).toBe("Vencida: 2. Tocá de nuevo para quitar el filtro");
    expect(ficha(container, "sin_rutina").getAttribute("aria-pressed")).toBe("false");
    expect(texto(container, "inicio-titulo")).toBe("Vencida");
    expect(texto(container, "inicio-titulo-conteo")).toBe("2 alumnos");
    expect(nombres(container)).toEqual(["Vera Uno", "Vito Dos"]);

    fireEvent.click(ficha(container, "cuota"));
    expect(ficha(container, "cuota").getAttribute("aria-pressed")).toBe("false");
    expect(texto(container, "inicio-titulo")).toBe("Para hoy");
    expect(texto(container, "inicio-titulo-conteo")).toBe("4 alumnos");
    expect(nombres(container)).toHaveLength(4);
  });

  it("GIVEN toco otra ficha con una activa THEN cambia el filtro (una sola activa)", () => {
    const { container } = render(<InicioMovil {...props()} />);
    fireEvent.click(ficha(container, "cuota"));
    fireEvent.click(ficha(container, "sin_entrenar"));
    expect(ficha(container, "cuota").getAttribute("aria-pressed")).toBe("false");
    expect(ficha(container, "sin_entrenar").getAttribute("aria-pressed")).toBe("true");
    expect(texto(container, "inicio-titulo")).toBe("Sin entrenar");
    expect(texto(container, "inicio-titulo-conteo")).toBe("1 alumno");
    expect(nombres(container)).toEqual(["Eze Quieto"]);
  });

  it("GIVEN toco «Al día» THEN se ilumina sin ✕ y la lista muestra los alumnos al día con «Ver»", () => {
    const p = props();
    const { container } = render(<InicioMovil {...p} />);
    fireEvent.click(ficha(container, "al_dia"));
    expect(ficha(container, "al_dia").getAttribute("aria-pressed")).toBe("true");
    expect(ficha(container, "al_dia").querySelector("svg")).toBeNull();
    expect(texto(container, "inicio-titulo")).toBe("Al día");
    expect(texto(container, "inicio-titulo-conteo")).toBe("120 alumnos");
    expect(container.querySelectorAll('[data-testid="inicio-fila-al_dia"]')).toHaveLength(4);
    const ver = $<HTMLButtonElement>(container, '[data-testid="inicio-accion-al_dia"]')!;
    expect(ver.textContent).toBe("Ver");
    fireEvent.click(ver);
    expect(p.onSelectAlumno).toHaveBeenCalledWith("Aldia-0");
    expect(texto(container, "inicio-ver-mas")).toBe("Ver todos (120)");
    fireEvent.click(ficha(container, "al_dia"));
    expect(texto(container, "inicio-titulo")).toBe("Para hoy");
  });
});

describe("GOZS-1746 · «Para hoy»", () => {
  it("GIVEN 4 pendientes THEN se ven todas; la primera lleva «Renovar» en blanco (primario) y el resto botones grises, sin «Ver todos»", () => {
    const { container } = render(<InicioMovil {...props()} />);
    expect(nombres(container)).toEqual(["Vera Uno", "Vito Dos", "Rita Sinplan", "Eze Quieto"]);
    const [primera, ...resto] = filas(container);
    expect(primera!.hasAttribute("data-principal")).toBe(true);
    expect(accion(primera!).textContent).toBe("Renovar");
    expect(accion(primera!).className).toContain("s-btn--primario");
    expect(resto.map((f) => accion(f).textContent)).toEqual(["Renovar", "Asignar", "Escribir"]);
    for (const f of resto) {
      expect(accion(f).className).toContain("s-btn--secundario");
      expect(accion(f).className).not.toContain("s-btn--primario");
    }
    expect(filas(container).map((f) => f.querySelector('[data-testid="inicio-fila-motivo"]')!.textContent)).toEqual([
      "Vencida",
      "Vencida",
      "Sin rutina",
      expect.stringMatching(/^Sin entrenar · \d+ días?$/),
    ]);
    expect($(container, '[data-testid="inicio-ver-mas"]')).toBeNull();
  });

  it("GIVEN 1 pendiente THEN una sola fila con su acción en primario y «1 alumno»", () => {
    const { container } = render(
      <InicioMovil {...props({ cuotas: [], sinRutina: [], sinEntrenar: [{ alumnoId: "e1", alumnoNombre: "Eze Quieto", ultimoEntreno: null }] })} />,
    );
    expect(filas(container)).toHaveLength(1);
    expect(texto(container, "inicio-titulo-conteo")).toBe("1 alumno");
    expect(filas(container)[0]!.querySelector('[data-testid="inicio-fila-motivo"]')!.textContent).toBe("Nunca entrenó");
    expect(accion(filas(container)[0]!).className).toContain("s-btn--primario");
  });

  it("GIVEN 20 pendientes THEN 4 filas y «Ver todos (20)»; al tocarlo se ven todas", () => {
    const { container } = render(<InicioMovil {...props({ cuotas: [], sinEntrenar: [], sinRutina: alumnos(20, "R") })} />);
    expect(filas(container)).toHaveLength(4);
    expect(texto(container, "inicio-titulo-conteo")).toBe("20 alumnos");
    const mas = $<HTMLButtonElement>(container, '[data-testid="inicio-ver-mas"]')!;
    expect(mas.textContent).toBe("Ver todos (20)");
    fireEvent.click(mas);
    expect(filas(container)).toHaveLength(20);
  });

  it("GIVEN cada acción THEN dispara lo que pide el motivo (Renovar, Asignar, Escribir)", () => {
    const p = props();
    const { container } = render(<InicioMovil {...p} />);
    fireEvent.click($<HTMLButtonElement>(container, '[data-testid="inicio-accion-cuota"]')!);
    fireEvent.click($<HTMLButtonElement>(container, '[data-testid="inicio-accion-sin_rutina"]')!);
    fireEvent.click($<HTMLButtonElement>(container, '[data-testid="inicio-accion-sin_entrenar"]')!);
    expect(p.onRenovar).toHaveBeenCalledWith("v1");
    expect(p.onAsignarRutina).toHaveBeenCalledWith("r1");
    expect(p.onEscribirle).toHaveBeenCalledWith("e1");
  });
});

describe("GOZS-1746 · dos motivos y tope de números", () => {
  it("TRAMPA GIVEN un alumno Vencido y Sin rutina THEN su fila muestra «Vencida» + «+1» y «Para hoy» lo cuenta una vez (fichas 2 + 2 + 1, 4 alumnos)", () => {
    const { container } = render(
      <InicioMovil {...props({ sinRutina: [{ alumnoId: "v1", alumnoNombre: "Vera Uno" }, { alumnoId: "r1", alumnoNombre: "Rita Sinplan" }] })} />,
    );
    expect(ficha(container, "sin_rutina").textContent).toBe("2Sin rutina");
    expect(texto(container, "inicio-titulo-conteo")).toBe("4 alumnos");
    expect(nombres(container)).toEqual(["Vera Uno", "Vito Dos", "Rita Sinplan", "Eze Quieto"]);
    const vera = filas(container)[0]!;
    expect(vera.querySelector('[data-testid="inicio-fila-motivo"]')!.textContent).toBe("Vencida");
    expect(vera.querySelector('[data-testid="inicio-fila-mas"]')!.textContent).toBe("+1");
    expect(vera.querySelector(".s-inicio-fila__motivos")!.textContent).toBe("Vencida+1, y un motivo más");
    expect(filas(container)[2]!.querySelector('[data-testid="inicio-fila-mas"]')).toBeNull();
  });

  it("GIVEN Sin rutina y Sin entrenar a la vez THEN la insignia es «Sin rutina» (más grave) con «+1»", () => {
    const { container } = render(
      <InicioMovil {...props({ cuotas: [], sinRutina: [{ alumnoId: "e1", alumnoNombre: "Eze Quieto" }] })} />,
    );
    const eze = filas(container)[0]!;
    expect(eze.querySelector('[data-testid="inicio-fila-motivo"]')!.textContent).toBe("Sin rutina");
    expect(eze.querySelector('[data-testid="inicio-fila-mas"]')!.textContent).toBe("+1");
    expect(texto(container, "inicio-titulo-conteo")).toBe("1 alumno");
  });

  it("GIVEN 1.250 de 2.000 alumnos con pendientes y cobrado de 7 cifras THEN cada ficha aplica el tope por número, el dinero va compacto y «Ver todos» sin cifra", () => {
    const { container } = render(
      <InicioMovil
        {...props({
          sinRutina: alumnos(30, "R"),
          activos: 2000,
          alDia: alumnos(1420, "A"),
          totalesServidor: { sin_rutina: 1250, sin_entrenar: 480 },
          cobrado: 3_400_000,
          porCobrar: 1_250_000,
        })}
      />,
    );
    expect(ficha(container, "cuota").textContent).toBe("2Vencida");
    expect(ficha(container, "sin_rutina").textContent).toBe("62%Sin rutina");
    expect(ficha(container, "sin_entrenar").textContent).toBe("480Sin entrenar");
    expect(ficha(container, "al_dia").textContent).toBe("71%Al día");
    expect(texto(container, "inicio-dinero-monto")).toBe("$3,4 M");
    expect(texto(container, "inicio-dinero-falta")).toBe("faltan $1,2 M");
    expect(texto(container, "inicio-dinero-avance")).toBe("73% del mes");
    expect(texto(container, "inicio-ver-mas")).toBe("Ver todos");
    expect($(container, '[data-testid="inicio-titulo-conteo"]')).toBeNull();
  });
});

describe("GOZS-1746 · estados (lamina8)", () => {
  it("GIVEN 0 pendientes THEN dinero y fichas siguen arriba (0 · 0 · 0 · 100%) y en lugar de la lista «Todo al día» con «Ver alumnos»", () => {
    const p = props({ cuotas: [], sinRutina: [], sinEntrenar: [], alDia: alumnos(7, "A"), activos: 7 });
    const { container } = render(<InicioMovil {...p} />);
    expect(texto(container, "inicio-dinero-monto")).toBe("$75.000");
    expect(fichasDelGrupo(container)).toHaveLength(4);
    expect(ficha(container, "cuota").textContent).toBe("0Vencida");
    expect(ficha(container, "al_dia").textContent).toBe("100%Al día");
    const vacio = $(container, '[data-testid="inicio-movil-vacio"]')!;
    expect(vacio.querySelector("h2")!.textContent).toBe("Todo al día");
    expect($(container, '[data-testid="inicio-movil-lista"]')).toBeNull();
    fireEvent.click(Array.from(vacio.querySelectorAll("button")).find((b) => b.textContent === "Ver alumnos")!);
    expect(p.onVerAlumnos).toHaveBeenCalled();
    // Las fichas siguen filtrando: «Al día» muestra la lista.
    fireEvent.click(ficha(container, "al_dia"));
    expect($(container, '[data-testid="inicio-movil-vacio"]')).toBeNull();
    expect(container.querySelectorAll('[data-testid="inicio-fila-al_dia"]')).toHaveLength(4);
  });

  it("GIVEN la primera carga THEN esqueleto con la forma final (dinero, barra de fichas, título y 4 filas), sin números", () => {
    const { container } = render(<InicioMovil {...props({ cargando: true })} />);
    expect($(container, '[data-testid="inicio-movil-cargando"]')).not.toBeNull();
    expect(container.querySelector(".s-inicio-dinero--esqueleto .s-inicio-esqueleto--monto")).not.toBeNull();
    expect(container.querySelector(".s-inicio-esqueleto--fichas")).not.toBeNull();
    expect(container.querySelector(".s-inicio-esqueleto--titulo")).not.toBeNull();
    expect(container.querySelectorAll(".s-inicio-fila--esqueleto")).toHaveLength(4);
    expect(container.querySelectorAll(".s-inicio-esqueleto--boton")).toHaveLength(4);
    expect(container.textContent).not.toMatch(/\d/);
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("GIVEN sin conexión THEN aviso dorado con la hora de los datos sobre el dinero, acciones que escriben inertes y las fichas filtran lo guardado", () => {
    const p = props({ enLinea: false });
    const { container } = render(<InicioMovil {...p} />);
    const aviso = $(container, '[data-testid="inicio-movil-offline"]')!;
    expect(aviso.textContent).toMatch(/^Sin conexión · datos de las \d{2}:\d{2}$/);
    expect(container.innerHTML.indexOf("inicio-movil-offline")).toBeLessThan(container.innerHTML.indexOf('data-testid="inicio-dinero"'));
    const renovar = $<HTMLButtonElement>(container, '[data-testid="inicio-accion-cuota"]')!;
    expect(renovar.disabled).toBe(true);
    fireEvent.click(renovar);
    expect(p.onRenovar).not.toHaveBeenCalled();
    fireEvent.click(ficha(container, "sin_entrenar"));
    expect(nombres(container)).toEqual(["Eze Quieto"]);
  });

  it("GIVEN sin permiso de montos THEN no hay dinero, ni ficha «Vencida» ni «Al día»", () => {
    const { container } = render(<InicioMovil {...props({ cobrado: null, porCobrar: null, veCuotas: false })} />);
    expect($(container, '[data-testid="inicio-dinero"]')).toBeNull();
    expect(fichasDelGrupo(container)).toEqual(["inicio-ficha-sin_rutina", "inicio-ficha-sin_entrenar"]);
    expect(container.textContent).not.toContain("$");
  });
});

describe("GOZS-1746 · hoja de Cobrado", () => {
  it("GIVEN la hoja abierta THEN se titula «Cobrado» (el mes para el lector) y lista lo por cobrar", () => {
    const hoja = render(
      <HojaCobrado
        abierta
        onAbiertaChange={() => {}}
        mesLargo="diciembre"
        cobrado={75000}
        total={125000}
        porCobrar={[{ id: "c1", alumnoId: "v1", alumnoNombre: "Vera Uno", monto: 50000, fecha: "2026-12-01", vencida: true }]}
        cobrados={[]}
        enLinea
        onRenovar={() => {}}
      />,
    );
    const raiz = hoja.getByTestId("inicio-hoja-cobrado");
    const encabezado = raiz.querySelector("#inicio-hoja-cobrado-t")!;
    expect(encabezado.textContent).toBe("Cobrado en diciembre");
    expect(encabezado.querySelector(".sr-only")!.textContent).toBe(" en diciembre");
    expect(anchoBarra(raiz)).toBe("60%");
    expect(raiz.textContent).toContain("Vera Uno");
  });
});
