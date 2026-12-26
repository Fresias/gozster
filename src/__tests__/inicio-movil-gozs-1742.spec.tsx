import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { HojaCobrado, InicioMovil, type InicioMovilProps } from "@/components/coach/inicio/inicio-movil";
import { useResumenSeccion, useTituloSeccion } from "@/lib/resumen-cabecera-movil";

/**
 * GOZS-1742 · Studio móvil 3/3: Inicio G1 «los números son el filtro». Se renderiza el componente y se
 * verifica lo que ve el coach: fichas que filtran, ficha activa como título, estados y cabecera.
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
    cobrado: 3_400_000,
    porCobrar: 520_000,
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

const ficha = (c: HTMLElement, f: string) => c.querySelector<HTMLButtonElement>(`[data-testid="inicio-ficha-${f}"]`)!;
const nombresLista = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('[data-testid="inicio-movil-lista"] .s-inicio-fila__nombre')).map((n) => n.textContent);

describe("GOZS-1742 · Inicio móvil G1", () => {
  it("GIVEN 150 alumnos WHEN cargo la vista THEN hay 4 fichas en una fila con su número y «Al día» en porcentaje", () => {
    const { container } = render(<InicioMovil {...props()} />);
    const fichas = container.querySelectorAll("button.s-inicio-ficha");
    expect(fichas).toHaveLength(4);
    expect(ficha(container, "cuota").textContent).toBe("2Vencida");
    expect(ficha(container, "sin_rutina").textContent).toBe("1Sin rutina");
    expect(ficha(container, "sin_entrenar").textContent).toBe("1Sin entrenar");
    expect(ficha(container, "al_dia").textContent).toBe("80%Al día");
    for (const f of fichas) expect(f.getAttribute("aria-pressed")).toBe("false");
  });

  it("GIVEN toco una ficha THEN la lista muestra solo esos alumnos, la ficha queda activa con ✕ y no aparece otro título; AND al tocarla otra vez se limpia", () => {
    const { container } = render(<InicioMovil {...props()} />);
    expect(nombresLista(container)).toEqual(["Vera Uno", "Vito Dos", "Rita Sinplan", "Eze Quieto"]);

    fireEvent.click(ficha(container, "cuota"));
    expect(ficha(container, "cuota").getAttribute("aria-pressed")).toBe("true");
    expect(ficha(container, "cuota").querySelector(".s-inicio-ficha__quitar")).not.toBeNull();
    expect(nombresLista(container)).toEqual(["Vera Uno", "Vito Dos"]);
    // La ficha es el título: no hay encabezado ni contador repetido.
    expect(container.querySelector("h1, h2, h3")).toBeNull();
    expect(container.textContent).not.toContain("Para revisar");
    // El número de la ficha es la cantidad de filas que lista.
    expect(container.querySelectorAll('[data-testid="inicio-fila-cuota"]')).toHaveLength(2);

    fireEvent.click(ficha(container, "cuota"));
    expect(ficha(container, "cuota").getAttribute("aria-pressed")).toBe("false");
    expect(nombresLista(container)).toHaveLength(4);
  });

  it("GIVEN «Al día» activa THEN lista 4 filas sin botón de acción y una fila final «Ver todos al día» (la altura no crece)", () => {
    const { container } = render(<InicioMovil {...props()} />);
    fireEvent.click(ficha(container, "al_dia"));
    expect(container.querySelectorAll('[data-testid="inicio-fila-al_dia"]')).toHaveLength(4);
    expect(container.querySelector('[data-testid^="inicio-accion-"]')).toBeNull();
    const mas = container.querySelector<HTMLButtonElement>('[data-testid="inicio-ver-mas"]')!;
    expect(mas.textContent).toBe("Ver todos al día");
    fireEvent.click(mas);
    expect(container.querySelectorAll('[data-testid="inicio-fila-al_dia"]')).toHaveLength(120);
  });

  it("GIVEN la próxima clase THEN es la primera fila y quedan 3 pendientes + «Ver todos los pendientes»", () => {
    const { container } = render(
      <InicioMovil {...props()} conClase filaClase={<li data-testid="inicio-proxima-clase">Funcional 18:00</li>} />,
    );
    const lista = container.querySelector('[data-testid="inicio-movil-lista"]')!;
    expect(lista.textContent!.startsWith("Funcional 18:00")).toBe(true);
    expect(nombresLista(container)).toEqual(["Vera Uno", "Vito Dos", "Rita Sinplan"]);
    expect(container.querySelector('[data-testid="inicio-ver-mas"]')!.textContent).toBe("Ver todos los pendientes");
    // Con una ficha activa, la clase no va.
    fireEvent.click(ficha(container, "sin_rutina"));
    expect(container.querySelector('[data-testid="inicio-proxima-clase"]')).toBeNull();
  });

  it("GIVEN cada acción THEN dispara lo que pide el motivo (Renovar, Asignar, Escribir)", () => {
    const p = props();
    const { container } = render(<InicioMovil {...p} />);
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-testid="inicio-accion-cuota"]')!);
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-testid="inicio-accion-sin_rutina"]')!);
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-testid="inicio-accion-sin_entrenar"]')!);
    expect(p.onRenovar).toHaveBeenCalledWith("v1");
    expect(p.onAsignarRutina).toHaveBeenCalledWith("r1");
    expect(p.onEscribirle).toHaveBeenCalledWith("e1");
  });

  it("GIVEN sin conexión THEN se ve el aviso con la hora de los datos, las acciones que escriben no responden y las fichas filtran lo guardado", () => {
    const p = props({ enLinea: false });
    const { container } = render(<InicioMovil {...p} />);
    expect(container.querySelector('[data-testid="inicio-movil-offline"]')!.textContent).toMatch(
      /^Sin conexión · datos de las \d{2}:\d{2}$/,
    );
    const renovar = container.querySelector<HTMLButtonElement>('[data-testid="inicio-accion-cuota"]')!;
    expect(renovar.disabled).toBe(true);
    fireEvent.click(renovar);
    expect(p.onRenovar).not.toHaveBeenCalled();
    fireEvent.click(ficha(container, "sin_entrenar"));
    expect(nombresLista(container)).toEqual(["Eze Quieto"]);
  });

  it("GIVEN nada para revisar THEN «Todo al día», fichas en 0 y la vista marca que el botón flotante se oculta", () => {
    const { container } = render(
      <InicioMovil {...props({ cuotas: [], sinRutina: [], sinEntrenar: [], alDia: alumnos(7, "A"), activos: 7 })} />,
    );
    expect(container.querySelector('[data-testid="inicio-movil-vacio"]')!.textContent).toContain("Todo al día");
    expect(ficha(container, "cuota").textContent).toBe("0Vencida");
    expect(ficha(container, "al_dia").textContent).toBe("100%Al día");
    expect(container.querySelector("[data-inicio-vacio]")).not.toBeNull();
  });

  it("GIVEN la primera carga THEN esqueleto con la forma del contenido, sin números", () => {
    const { container } = render(<InicioMovil {...props({ cargando: true })} />);
    expect(container.querySelector('[data-testid="inicio-movil-cargando"]')).not.toBeNull();
    expect(container.querySelectorAll(".s-inicio-ficha.s-inicio-esqueleto")).toHaveLength(4);
    expect(container.textContent).not.toMatch(/\d/);
  });

  it("GIVEN conteos ≥ 1.000 THEN las fichas muestran porcentaje sobre los activos", () => {
    const { container } = render(
      <InicioMovil {...props({ activos: 10_000, totalesServidor: { sin_rutina: 1200 } })} />,
    );
    expect(ficha(container, "sin_rutina").textContent).toBe("12%Sin rutina");
  });

  it("GIVEN el cobrado del mes THEN es el título de la cabecera (compacto desde 7 cifras) con lo que falta debajo, y se toca para abrir la hoja de Cobrado", () => {
    let titulo: ReturnType<typeof useTituloSeccion> = null;
    let resumen: string | null = null;
    function Cabecera() {
      titulo = useTituloSeccion("inicio");
      resumen = useResumenSeccion("inicio");
      return null;
    }
    const { queryByTestId } = render(
      <>
        <Cabecera />
        <InicioMovil
          {...props({
            cobrosPorCobrar: [{ id: "c1", alumnoId: "v1", alumnoNombre: "Vera Uno", monto: 50000, fecha: "2026-12-01", vencida: true }],
          })}
        />
      </>,
    );
    expect(titulo!.titulo).toBe("$3,4 M");
    expect(resumen).toMatch(/ · faltan \$520\.000$/);
    expect(titulo!.avance).toBeCloseTo(3.4 / 3.92, 3);
    expect(queryByTestId("inicio-hoja-cobrado")).toBeNull();
    expect(typeof titulo!.onTocar).toBe("function");
    // La hoja que abre: por cobrar con «Renovar» y lo cobrado del mes.
    const hoja = render(
      <HojaCobrado
        abierta
        onAbiertaChange={() => {}}
        mesLargo="diciembre"
        cobrado={75000}
        total={125000}
        porCobrar={[{ id: "c1", alumnoId: "v1", alumnoNombre: "Vera Uno", monto: 50000, fecha: "2026-12-01", vencida: true }]}
        cobrados={[{ id: "p1", alumnoId: "l1", alumnoNombre: "Lucía Paz", monto: 25000, fecha: "5 dic" }]}
        enLinea
        onRenovar={() => {}}
      />,
    );
    const texto = hoja.getByTestId("inicio-hoja-cobrado").textContent;
    expect(texto).toContain("Cobrado en diciembre");
    expect(texto).toContain("Vera Uno");
    expect(texto).toContain("Renovar");
    expect(texto).toContain("Lucía Paz");
  });

  it("GIVEN sin permiso de montos THEN la cabecera no publica dinero y no hay fichas de cuota", () => {
    let titulo: ReturnType<typeof useTituloSeccion> = null;
    function Cabecera() {
      titulo = useTituloSeccion("inicio");
      return null;
    }
    const { container } = render(
      <>
        <Cabecera />
        <InicioMovil {...props({ cobrado: null, porCobrar: null, veCuotas: false })} />
      </>,
    );
    expect(titulo).toBeNull();
    expect(container.querySelectorAll("button.s-inicio-ficha")).toHaveLength(2);
    expect(container.textContent).not.toContain("$");
  });
});
