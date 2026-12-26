import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { HojaCobrado, InicioMovil, type InicioMovilProps } from "@/components/coach/inicio/inicio-movil";
import { useResumenSeccion, useTituloSeccion } from "@/lib/resumen-cabecera-movil";

/**
 * GOZS-1746 · Inicio móvil B1 «lo pendiente primero» (diseño GOZS-1744). Se renderiza el componente y se
 * verifica lo que ve el coach: tarjeta héroe con 3 fichas, «Al día» aparte en %, «Qué hacer» con la fila
 * principal, tope de filas, filtros que cambian héroe y título, y los estados vacío, carga y sin conexión.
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

const $ = <T extends Element = HTMLElement>(c: HTMLElement, sel: string) => c.querySelector<T>(sel);
const ficha = (c: HTMLElement, f: string) => $<HTMLButtonElement>(c, `[data-testid="inicio-ficha-${f}"]`)!;
const heroe = (c: HTMLElement) =>
  `${$(c, '[data-testid="inicio-heroe-valor"]')!.textContent} ${$(c, '[data-testid="inicio-heroe-texto"]')!.textContent}`;
const titulo = (c: HTMLElement) => $(c, '[data-testid="inicio-titulo"]')!.textContent;
const filas = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('[data-testid="inicio-movil-lista"] .s-inicio-fila')).filter((f) =>
    /^inicio-fila-(?!nada$)/.test(f.getAttribute("data-testid") ?? ""),
  );
const nombres = (c: HTMLElement) => filas(c).map((f) => f.querySelector(".s-inicio-fila__nombre")!.textContent);

describe("GOZS-1746 · Inicio móvil B1: contenido", () => {
  it("GIVEN pendientes WHEN se abre THEN el héroe y las 3 fichas están en una sola tarjeta, «Al día» va aparte en % y no hay lista de alumnos, alta ni título «Inicio»", () => {
    const { container } = render(<InicioMovil {...props()} />);
    const tarjeta = $(container, '[data-testid="inicio-heroe"]')!;
    expect(heroe(container)).toBe("4 alumnos necesitan algo");
    const fichas = tarjeta.querySelectorAll('[role="group"] button.s-inicio-ficha');
    expect(Array.from(fichas, (f) => f.getAttribute("data-testid"))).toEqual([
      "inicio-ficha-cuota",
      "inicio-ficha-sin_rutina",
      "inicio-ficha-sin_entrenar",
    ]);
    expect(ficha(container, "cuota").textContent).toBe("2Vencida");
    // «Al día»: fuera del grupo de fichas, en %, y no suma al héroe (120 al día, héroe 4).
    const alDia = ficha(container, "al_dia");
    expect(alDia.closest('[role="group"]')).toBeNull();
    expect(alDia.textContent).toBe("80%al día");
    expect(titulo(container)).toBe("Qué hacer");
    expect(container.textContent).not.toMatch(/Alta de alumno|Inicio\b/);
    expect(container.querySelector('[data-testid="alumnos-directory"]')).toBeNull();
  });

  it("GIVEN una ficha en 0 THEN su número va apagado y sin punto de color", () => {
    const { container } = render(<InicioMovil {...props({ sinRutina: [] })} />);
    expect(ficha(container, "sin_rutina").hasAttribute("data-cero")).toBe(true);
    expect(ficha(container, "sin_rutina").querySelector(".s-inicio-ficha__punto")).toBeNull();
    expect(ficha(container, "cuota").querySelector(".s-inicio-ficha__punto")).not.toBeNull();
  });

  it("TRAMPA GIVEN un alumno Vencido y Sin rutina THEN el héroe lo cuenta una vez, las fichas suman más y su fila muestra «Vencida» + «+1» («Vencida, y un motivo más»)", () => {
    const { container } = render(
      <InicioMovil {...props({ sinRutina: [{ alumnoId: "v1", alumnoNombre: "Vera Uno" }, { alumnoId: "r1", alumnoNombre: "Rita Sinplan" }] })} />,
    );
    // 2 + 2 + 1 = 5 en fichas, pero 4 alumnos distintos.
    expect(ficha(container, "sin_rutina").textContent).toBe("2Sin rutina");
    expect(heroe(container)).toBe("4 alumnos necesitan algo");
    const vera = filas(container)[0]!;
    expect(vera.querySelector(".s-inicio-fila__nombre")!.textContent).toBe("Vera Uno");
    expect(vera.querySelector('[data-testid="inicio-fila-motivo"]')!.textContent).toBe("Vencida");
    expect(vera.querySelector('[data-testid="inicio-fila-mas"]')!.textContent).toBe("+1");
    expect(vera.querySelector(".s-inicio-fila__motivos")!.textContent).toBe("Vencida+1, y un motivo más");
    // Rita tiene un solo motivo: sin «+1».
    expect(filas(container)[2]!.querySelector('[data-testid="inicio-fila-mas"]')).toBeNull();
  });
});

describe("GOZS-1746 · «Qué hacer»", () => {
  it("GIVEN 4 pendientes THEN la primera fila (la más urgente) trae botón de ancho completo y las demás son compactas, sin «Ver todos»", () => {
    const { container } = render(<InicioMovil {...props()} />);
    expect(nombres(container)).toEqual(["Vera Uno", "Vito Dos", "Rita Sinplan", "Eze Quieto"]);
    const [principal, ...compactas] = filas(container);
    expect(principal!.hasAttribute("data-principal")).toBe(true);
    expect(principal!.querySelector(".s-inicio-fila__accion--principal")!.textContent).toBe("Renovar");
    expect(principal!.querySelector(".s-inicio-insignia")).not.toBeNull();
    for (const f of compactas) {
      expect(f.hasAttribute("data-principal")).toBe(false);
      expect(f.querySelector(".s-inicio-fila__accion--principal")).toBeNull();
    }
    expect(compactas.map((f) => f.querySelector(".s-inicio-fila__accion")!.textContent)).toEqual(["Renovar", "Asignar", "Escribir"]);
    expect($(container, '[data-testid="inicio-ver-mas"]')).toBeNull();
  });

  it("GIVEN 20 pendientes THEN 4 filas y «Ver todos (20)»; al tocarlo se ven todas", () => {
    const { container } = render(<InicioMovil {...props({ cuotas: [], sinEntrenar: [], sinRutina: alumnos(20, "R") })} />);
    expect(filas(container)).toHaveLength(4);
    const mas = $<HTMLButtonElement>(container, '[data-testid="inicio-ver-mas"]')!;
    expect(mas.textContent).toBe("Ver todos (20)");
    fireEvent.click(mas);
    expect(filas(container)).toHaveLength(20);
  });

  it("GIVEN 1.250 de 2.000 alumnos con pendientes THEN el héroe dice 62 %, cada ficha aplica el tope por número y «Ver todos» va sin cifra", () => {
    const { container } = render(
      <InicioMovil
        {...props({
          sinRutina: alumnos(30, "R"),
          activos: 2000,
          totalesServidor: { sin_rutina: 1250, sin_entrenar: 480 },
        })}
      />,
    );
    expect(heroe(container)).toBe("62% de tus alumnos necesitan algo");
    expect(ficha(container, "sin_rutina").textContent).toBe("62%Sin rutina");
    expect(ficha(container, "sin_entrenar").textContent).toBe("480Sin entrenar");
    expect(ficha(container, "cuota").textContent).toBe("2Vencida");
    expect($(container, '[data-testid="inicio-ver-mas"]')!.textContent).toBe("Ver todos");
  });

  it("GIVEN 1 pendiente THEN solo la fila principal y un cierre", () => {
    const { container } = render(<InicioMovil {...props({ cuotas: [], sinRutina: [], sinEntrenar: [{ alumnoId: "e1", alumnoNombre: "Eze Quieto", ultimoEntreno: null }] })} />);
    expect(heroe(container)).toBe("1 alumno necesita algo");
    expect(filas(container)).toHaveLength(1);
    expect(filas(container)[0]!.querySelector('[data-testid="inicio-fila-motivo"]')!.textContent).toBe("Nunca entrenó");
    expect($(container, '[data-testid="inicio-cierre"]')!.textContent).toBe("Nada más por hoy. El resto de tus alumnos está bien.");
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

describe("GOZS-1746 · los números son el filtro", () => {
  it("GIVEN toco «Vencida» THEN queda activa con ✕, el héroe y el título reflejan el filtro; AND tocarla otra vez la desactiva", () => {
    const { container } = render(<InicioMovil {...props()} />);
    fireEvent.click(ficha(container, "cuota"));
    expect(ficha(container, "cuota").getAttribute("aria-pressed")).toBe("true");
    expect(ficha(container, "cuota").querySelector(".s-inicio-quitar")).not.toBeNull();
    expect(heroe(container)).toBe("2 alumnos con cuota vencida");
    expect(titulo(container)).toBe("Vencida");
    expect(nombres(container)).toEqual(["Vera Uno", "Vito Dos"]);

    fireEvent.click(ficha(container, "cuota"));
    expect(ficha(container, "cuota").getAttribute("aria-pressed")).toBe("false");
    expect(heroe(container)).toBe("4 alumnos necesitan algo");
    expect(titulo(container)).toBe("Qué hacer");
    expect(nombres(container)).toHaveLength(4);
  });

  it("GIVEN una sola vencida THEN el héroe va en singular («1 alumno con cuota vencida»)", () => {
    const { container } = render(<InicioMovil {...props({ cuotas: [{ alumnoId: "v1", alumnoNombre: "Vera Uno" }] })} />);
    fireEvent.click(ficha(container, "cuota"));
    expect(heroe(container)).toBe("1 alumno con cuota vencida");
  });

  it("GIVEN toco «Al día» THEN queda activa con ✕, el héroe pasa a «80% de tus alumnos al día» y la lista muestra alumnos al día con «Ver»", () => {
    const p = props();
    const { container } = render(<InicioMovil {...p} />);
    fireEvent.click(ficha(container, "al_dia"));
    expect(ficha(container, "al_dia").getAttribute("aria-pressed")).toBe("true");
    expect(ficha(container, "al_dia").querySelector(".s-inicio-quitar")).not.toBeNull();
    expect(heroe(container)).toBe("80% de tus alumnos al día");
    expect(titulo(container)).toBe("Al día");
    expect(container.querySelectorAll('[data-testid="inicio-fila-al_dia"]')).toHaveLength(4);
    const ver = $<HTMLButtonElement>(container, '[data-testid="inicio-accion-al_dia"]')!;
    expect(ver.textContent).toBe("Ver");
    fireEvent.click(ver);
    expect(p.onSelectAlumno).toHaveBeenCalledWith("Aldia-0");
    expect($(container, '[data-testid="inicio-ver-mas"]')!.textContent).toBe("Ver todos (120)");
    fireEvent.click(ficha(container, "al_dia"));
    expect(heroe(container)).toBe("4 alumnos necesitan algo");
  });
});

describe("GOZS-1746 · estados (lamina5)", () => {
  it("GIVEN 0 pendientes THEN «Todo al día» con «Ver alumnos» y la línea «100% al día», sin fichas ni lista", () => {
    const p = props({ cuotas: [], sinRutina: [], sinEntrenar: [], alDia: alumnos(7, "A"), activos: 7 });
    const { container } = render(<InicioMovil {...p} />);
    const vacio = $(container, '[data-testid="inicio-movil-vacio"]')!;
    expect(vacio.querySelector("h2")!.textContent).toBe("Todo al día");
    expect(ficha(container, "al_dia").textContent).toBe("100%al día");
    expect(container.querySelectorAll("button.s-inicio-ficha")).toHaveLength(0);
    expect($(container, '[data-testid="inicio-movil-lista"]')).toBeNull();
    fireEvent.click(Array.from(vacio.querySelectorAll("button")).find((b) => b.textContent === "Ver alumnos")!);
    expect(p.onVerAlumnos).toHaveBeenCalled();
  });

  it("GIVEN la primera carga THEN esqueleto con la forma final (héroe, 3 fichas, título y lista), sin números", () => {
    const { container } = render(<InicioMovil {...props({ cargando: true })} />);
    expect($(container, '[data-testid="inicio-movil-cargando"]')).not.toBeNull();
    expect(container.querySelector(".s-inicio-heroe .s-inicio-esqueleto--heroe")).not.toBeNull();
    expect(container.querySelectorAll(".s-inicio-ficha.s-inicio-esqueleto")).toHaveLength(3);
    expect(container.querySelector(".s-inicio-esqueleto--titulo")).not.toBeNull();
    expect(container.querySelectorAll(".s-inicio-fila--esqueleto")).toHaveLength(4);
    expect(container.textContent).not.toMatch(/\d/);
  });

  it("GIVEN sin conexión THEN aviso dorado con la hora de los datos sobre la tarjeta, acciones que escriben inertes y las fichas filtran lo guardado", () => {
    const p = props({ enLinea: false });
    const { container } = render(<InicioMovil {...p} />);
    const aviso = $(container, '[data-testid="inicio-movil-offline"]')!;
    expect(aviso.textContent).toMatch(/^Sin conexión · datos de las \d{2}:\d{2}$/);
    expect(container.innerHTML.indexOf("inicio-movil-offline")).toBeLessThan(container.innerHTML.indexOf('data-testid="inicio-heroe"'));
    const renovar = $<HTMLButtonElement>(container, '[data-testid="inicio-accion-cuota"]')!;
    expect(renovar.disabled).toBe(true);
    fireEvent.click(renovar);
    expect(p.onRenovar).not.toHaveBeenCalled();
    fireEvent.click(ficha(container, "sin_entrenar"));
    expect(nombres(container)).toEqual(["Eze Quieto"]);
  });
});

describe("GOZS-1746 · cabecera y hoja de Cobrado", () => {
  it("GIVEN el cobrado del mes THEN es el título (compacto desde 7 cifras) con «<mes> · faltan $…» y la hoja se titula «Cobrado»", () => {
    let t: ReturnType<typeof useTituloSeccion> = null;
    let resumen: string | null = null;
    function Cabecera() {
      t = useTituloSeccion("inicio");
      resumen = useResumenSeccion("inicio");
      return null;
    }
    render(
      <>
        <Cabecera />
        <InicioMovil {...props()} />
      </>,
    );
    expect(t!.titulo).toBe("$3,4 M");
    expect(resumen).toMatch(/^\S+ · faltan \$520\.000$/);
    expect(resumen).not.toContain("Cobrado");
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
    const encabezado = hoja.getByTestId("inicio-hoja-cobrado").querySelector("#inicio-hoja-cobrado-t")!;
    // Se ve «Cobrado»; el mes queda solo para el lector de pantalla.
    expect(encabezado.textContent).toBe("Cobrado en diciembre");
    expect(encabezado.querySelector(".sr-only")!.textContent).toBe(" en diciembre");
    expect(hoja.getByTestId("inicio-hoja-cobrado").textContent).toContain("Vera Uno");
  });

  it("GIVEN sin permiso de montos THEN no se publica dinero, no hay ficha «Vencida» ni «Al día»", () => {
    let t: ReturnType<typeof useTituloSeccion> = null;
    function Cabecera() {
      t = useTituloSeccion("inicio");
      return null;
    }
    const { container } = render(
      <>
        <Cabecera />
        <InicioMovil {...props({ cobrado: null, porCobrar: null, veCuotas: false })} />
      </>,
    );
    expect(t).toBeNull();
    expect(container.querySelectorAll("button.s-inicio-ficha")).toHaveLength(2);
    expect($(container, '[data-testid="inicio-ficha-al_dia"]')).toBeNull();
    expect(container.textContent).not.toContain("$");
  });
});
