import { describe, expect, it } from "vitest";
import {
  anchosDe,
  armarDisposicion,
  cambiarAnchoPanel,
  columnasDe,
  esAnchoPanel,
  moverPanel,
  soltarDebajoDe,
  tramosDe,
  type AnchoPanel,
  type PanelFicha,
} from "@/lib/canvas-paneles-ficha";

/**
 * Ficha · personalizar paneles: la disposición con ancho por panel (función pura).
 * Dos columnas; un panel «medio» ocupa la suya y uno «entero» las dos. Lo que se dibuja sale de `tramosDe`,
 * en el orden en que se lee: no hay grilla libre, ni filas de alto fijo, ni huecos que rellenar.
 */

const COLUMNAS = { left: ["rutina", "cargas"], right: ["puesta", "salud", "gestion", "actividad"] };

/** Notación corta para leer una disposición: `rutina cargas | puesta salud` es un bloque; `[cargas]`, un entero. */
const ver = (paneles: readonly PanelFicha[], aLaVista?: (id: string) => boolean) =>
  tramosDe(paneles, aLaVista)
    .map((t) => (t.tipo === "entero" ? `[${t.id}]` : `${t.left.join(" ")} | ${t.right.join(" ")}`))
    .join(" / ");

const base = (anchos: Record<string, AnchoPanel> = {}, orden?: string[]) => armarDisposicion(COLUMNAS, anchos, orden);
const ancho = (paneles: readonly PanelFicha[] | null, id: string, a: AnchoPanel, aLaVista?: (id: string) => boolean) => {
  const salida = cambiarAnchoPanel(paneles!, id, a, aLaVista);
  if (!salida) throw new Error(`no cambió el ancho de ${id}`);
  return salida;
};
const mover = (paneles: readonly PanelFicha[], id: string, dir: Parameters<typeof moverPanel>[2], aLaVista?: (id: string) => boolean) => {
  const salida = moverPanel(paneles, id, dir, aLaVista);
  if (!salida) throw new Error(`no se movió ${id} hacia ${dir}`);
  return salida;
};

describe("Paneles de la ficha · armar la disposición", () => {
  it("sin paneles enteros es la ficha de dos columnas de siempre: un solo bloque", () => {
    expect(ver(base())).toBe("rutina cargas | puesta salud gestion actividad");
    expect(columnasDe(base())).toEqual(COLUMNAS);
    expect(Object.values(anchosDe(base())).every((a) => a === "medio")).toBe(true);
  });

  it("un panel entero corta la ficha en bloques, según el orden de lectura guardado", () => {
    const orden = ["timeline", "rutina", "puesta", "salud", "cargas", "gestion", "actividad"];
    expect(ver(base({ cargas: "entero" }, orden))).toBe("rutina | puesta salud / [cargas] /  | gestion actividad");
  });

  it("el panel entero sigue figurando en su columna de origen: un cliente v2 lo encuentra ahí", () => {
    const d = base({ cargas: "entero", puesta: "entero" }, ["puesta", "rutina", "cargas", "salud", "gestion", "actividad"]);
    expect(columnasDe(d)).toEqual(COLUMNAS);
    expect(anchosDe(d)).toMatchObject({ cargas: "entero", puesta: "entero", rutina: "medio" });
  });

  it("un orden viejo o roto no desordena una columna ni pierde un panel: solo corre el corte", () => {
    for (const orden of [undefined, [], ["actividad", "gestion", "salud", "puesta", "cargas", "rutina"], ["no_existe", "cargas"]]) {
      const d = base({ gestion: "entero" }, orden);
      expect(columnasDe(d), String(orden)).toEqual(COLUMNAS);
      expect(d.map((p) => p.id).sort(), String(orden)).toEqual([...COLUMNAS.left, ...COLUMNAS.right].sort());
    }
    // Sin orden guardado: izquierda y después derecha, como sin paneles enteros.
    expect(ver(base({ gestion: "entero" }))).toBe("rutina cargas | puesta salud / [gestion] /  | actividad");
  });

  it("un panel que no figura en el orden guardado (nuevo, recién reconciliado) queda pegado a su vecino de columna", () => {
    const columnas = { left: ["nuevo_izq", "rutina", "cargas"], right: ["puesta", "nuevo_der", "salud"] };
    const orden = ["rutina", "puesta", "cargas", "salud"];
    const d = armarDisposicion(columnas, { cargas: "entero" }, orden);
    // `nuevo_izq` va con `rutina` (el que le sigue) y `nuevo_der` con `salud`: ninguno arrastra a otro de bloque.
    expect(ver(d)).toBe("nuevo_izq rutina | puesta / [cargas] /  | nuevo_der salud");
  });

  it("un id repetido se queda con su primera aparición y un ancho que no es de la lista cuenta como medio", () => {
    const d = armarDisposicion({ left: ["a", "b", "a"], right: ["b", "c"] }, { c: "gigante" as AnchoPanel });
    expect(d).toEqual([
      { id: "a", lado: "left", ancho: "medio" },
      { id: "b", lado: "left", ancho: "medio" },
      { id: "c", lado: "right", ancho: "medio" },
    ]);
    expect(esAnchoPanel("medio") && esAnchoPanel("entero")).toBe(true);
    expect([4, "8", "completo", null, undefined].some(esAnchoPanel)).toBe(false);
  });
});

describe("Paneles de la ficha · lo que se dibuja (tramos)", () => {
  it("el orden de los tramos es el orden de lectura: arriba del entero, el entero, abajo del entero", () => {
    const d = ancho(base(), "salud", "entero");
    const tramos = tramosDe(d);
    expect(tramos.map((t) => t.tipo)).toEqual(["columnas", "entero", "columnas"]);
    // Aplanado (izquierda y después derecha en cada bloque) da el mismo orden en que está guardado.
    const aplanado = tramos.flatMap((t) => (t.tipo === "entero" ? [t.id] : [...t.left, ...t.right]));
    expect(aplanado).toEqual(d.map((p) => p.id));
  });

  it("un panel oculto no se dibuja, y un entero oculto no corta nada", () => {
    const d = ancho(base(), "salud", "entero");
    expect(ver(d)).toBe("rutina cargas | puesta / [salud] /  | gestion actividad");
    expect(ver(d, (id) => id !== "salud")).toBe("rutina cargas | puesta gestion actividad");
    expect(ver(d, (id) => id !== "puesta")).toBe("rutina cargas |  / [salud] /  | gestion actividad");
  });

  it("dos enteros seguidos no dejan un bloque vacío entre ellos", () => {
    const d = ancho(ancho(base(), "rutina", "entero"), "cargas", "entero");
    expect(ver(d)).toBe("[rutina] / [cargas] /  | puesta salud gestion actividad");
  });
});

describe("Paneles de la ficha · cambiar el ancho", () => {
  it("el primero de su columna sube arriba del bloque: no deja media columna vacía encima", () => {
    expect(ver(ancho(base(), "rutina", "entero"))).toBe("[rutina] / cargas | puesta salud gestion actividad");
    expect(ver(ancho(base(), "puesta", "entero"))).toBe("[puesta] / rutina cargas | salud gestion actividad");
  });

  it("uno del medio se queda en su lugar de su columna y la otra columna queda arriba", () => {
    expect(ver(ancho(base(), "cargas", "entero"))).toBe("rutina | puesta salud gestion actividad / [cargas]");
    expect(ver(ancho(base(), "gestion", "entero"))).toBe("rutina cargas | puesta salud / [gestion] /  | actividad");
  });

  it("ir y volver deja la ficha como estaba", () => {
    for (const id of [...COLUMNAS.left, ...COLUMNAS.right]) {
      const ida = ancho(base(), id, "entero");
      expect(ida.find((p) => p.id === id)).toMatchObject({ ancho: "entero" });
      expect(ancho(ida, id, "medio"), id).toEqual(base());
    }
  });

  it("al volver a medio vuelve a su columna de origen, entre lo que tenía arriba y abajo", () => {
    const d = ancho(base(), "salud", "entero");
    expect(d.find((p) => p.id === "salud")?.lado).toBe("right");
    expect(columnasDe(ancho(d, "salud", "medio")).right).toEqual(COLUMNAS.right);
  });

  it("pedir el ancho que ya tiene, o el de un panel que no está, no cambia nada", () => {
    expect(cambiarAnchoPanel(base(), "rutina", "medio")).toBeNull();
    expect(cambiarAnchoPanel(ancho(base(), "rutina", "entero"), "rutina", "entero")).toBeNull();
    expect(cambiarAnchoPanel(base(), "no_existe", "entero")).toBeNull();
  });

  it("con el de arriba oculto cuenta como primero de su columna", () => {
    const sinRutina = (id: string) => id !== "rutina";
    expect(ver(ancho(base(), "cargas", "entero", sinRutina), sinRutina)).toBe("[cargas] /  | puesta salud gestion actividad");
  });

  it("no cambia la disposición que recibe", () => {
    const d = base();
    const copia = structuredClone(d);
    ancho(d, "cargas", "entero");
    mover(d, "cargas", "arriba");
    soltarDebajoDe(d, "rutina", "salud");
    expect(d).toEqual(copia);
  });
});

describe("Paneles de la ficha · mover con las flechas", () => {
  it("sin paneles enteros se mueve como siempre: dentro de su columna y a la otra, al final", () => {
    expect(columnasDe(mover(base(), "cargas", "arriba")).left).toEqual(["cargas", "rutina"]);
    expect(columnasDe(mover(base(), "puesta", "abajo")).right).toEqual(["salud", "puesta", "gestion", "actividad"]);
    expect(columnasDe(mover(base(), "rutina", "derecha"))).toEqual({ left: ["cargas"], right: [...COLUMNAS.right, "rutina"] });
    expect(columnasDe(mover(base(), "salud", "izquierda"))).toEqual({ left: [...COLUMNAS.left, "salud"], right: ["puesta", "gestion", "actividad"] });
  });

  it("en el borde no hay adónde ir", () => {
    expect(moverPanel(base(), "rutina", "arriba")).toBeNull();
    expect(moverPanel(base(), "cargas", "abajo")).toBeNull();
    expect(moverPanel(base(), "puesta", "arriba")).toBeNull();
    expect(moverPanel(base(), "actividad", "abajo")).toBeNull();
    expect(moverPanel(base(), "rutina", "izquierda")).toBeNull();
    expect(moverPanel(base(), "salud", "derecha")).toBeNull();
    expect(moverPanel(base(), "no_existe", "arriba")).toBeNull();
  });

  it("un panel medio salta al panel entero que tiene al lado y queda en el otro bloque", () => {
    const d = ancho(base(), "gestion", "entero"); // rutina cargas | puesta salud / [gestion] /  | actividad
    expect(ver(mover(d, "actividad", "arriba"))).toBe("rutina cargas | puesta salud actividad / [gestion]");
    expect(ver(mover(d, "salud", "abajo"))).toBe("rutina cargas | puesta / [gestion] /  | salud actividad");
    expect(ver(mover(d, "cargas", "abajo"))).toBe("rutina | puesta salud / [gestion] / cargas | actividad");
  });

  it("un panel entero pasa de un salto el bloque de dos columnas, o cambia de lugar con otro entero", () => {
    const d = ancho(base(), "gestion", "entero");
    expect(ver(mover(d, "gestion", "arriba"))).toBe("[gestion] / rutina cargas | puesta salud actividad");
    expect(ver(mover(d, "gestion", "abajo"))).toBe("rutina cargas | puesta salud actividad / [gestion]");
    const dos = ancho(mover(d, "gestion", "arriba"), "rutina", "entero"); // [gestion] / [rutina] / cargas | …
    expect(ver(dos)).toBe("[gestion] / [rutina] / cargas | puesta salud actividad");
    expect(ver(mover(dos, "rutina", "arriba"))).toBe("[rutina] / [gestion] / cargas | puesta salud actividad");
    expect(moverPanel(dos, "gestion", "arriba")).toBeNull();
  });

  it("un panel entero no cambia de columna: ya ocupa las dos", () => {
    const d = ancho(base(), "cargas", "entero");
    expect(moverPanel(d, "cargas", "izquierda")).toBeNull();
    expect(moverPanel(d, "cargas", "derecha")).toBeNull();
  });

  it("al cambiar de columna va al final de la otra dentro de su bloque, no al final de la ficha", () => {
    const d = ancho(base(), "gestion", "entero"); // rutina cargas | puesta salud / [gestion] /  | actividad
    expect(ver(mover(d, "rutina", "derecha"))).toBe("cargas | puesta salud rutina / [gestion] /  | actividad");
    expect(ver(mover(d, "actividad", "izquierda"))).toBe("rutina cargas | puesta salud / [gestion] / actividad | ");
  });

  it("los paneles ocultos no cuentan como vecinos: mover siempre cambia algo que se ve", () => {
    const sinSalud = (id: string) => id !== "salud";
    const d = mover(base(), "gestion", "arriba", sinSalud);
    expect(ver(d, sinSalud)).toBe("rutina cargas | gestion puesta actividad");
    expect(moverPanel(base(), "puesta", "arriba", sinSalud)).toBeNull();
    // Y el oculto sigue en la ficha, en su columna.
    expect(columnasDe(d).right).toContain("salud");
  });

  it("un panel medio que sube y baja vuelve al mismo lugar; uno entero que baja deja el bloque junto arriba", () => {
    const d = ancho(base(), "gestion", "entero");
    expect(mover(mover(d, "actividad", "arriba"), "actividad", "abajo")).toEqual(d);
    // El entero que sube y vuelve a bajar pasa todo el bloque: lo que tenía abajo ya quedó arriba de él.
    expect(ver(mover(mover(d, "gestion", "arriba"), "gestion", "abajo"))).toBe("rutina cargas | puesta salud actividad / [gestion]");
  });
});

describe("Paneles de la ficha · soltar un panel sobre otro (o apoyarlo con el asa)", () => {
  it("queda justo debajo del destino y pasa a su columna, como siempre", () => {
    expect(columnasDe(soltarDebajoDe(base(), "actividad", "rutina")!)).toEqual({
      left: ["rutina", "actividad", "cargas"],
      right: ["puesta", "salud", "gestion"],
    });
    expect(columnasDe(soltarDebajoDe(base(), "rutina", "actividad")!).right).toEqual([...COLUMNAS.right, "rutina"]);
  });

  it("sobre un panel entero queda debajo de él y conserva su columna", () => {
    const d = ancho(base(), "gestion", "entero");
    expect(ver(soltarDebajoDe(d, "rutina", "gestion")!)).toBe("cargas | puesta salud / [gestion] / rutina | actividad");
  });

  it("un panel entero no parte el bloque: queda debajo del bloque del destino", () => {
    const d = ancho(base(), "rutina", "entero"); // [rutina] / cargas | puesta salud gestion actividad
    expect(ver(soltarDebajoDe(d, "rutina", "puesta")!)).toBe("cargas | puesta salud gestion actividad / [rutina]");
  });

  it("soltarlo sobre sí mismo, sobre algo que no existe o donde ya está no cambia nada", () => {
    expect(soltarDebajoDe(base(), "rutina", "rutina")).toBeNull();
    expect(soltarDebajoDe(base(), "rutina", "no_existe")).toBeNull();
    expect(soltarDebajoDe(base(), "no_existe", "rutina")).toBeNull();
    expect(soltarDebajoDe(base(), "cargas", "rutina")).toBeNull();
  });
});

describe("Paneles de la ficha · ninguna operación pierde ni duplica paneles", () => {
  it("después de una tanda larga de cambios siguen estando los mismos, una vez cada uno", () => {
    const ids = [...COLUMNAS.left, ...COLUMNAS.right];
    let d = base();
    const pasos: Array<(x: PanelFicha[]) => PanelFicha[] | null> = [];
    for (const id of ids) {
      pasos.push((x) => cambiarAnchoPanel(x, id, "entero"));
      for (const dir of ["arriba", "abajo", "izquierda", "derecha"] as const) pasos.push((x) => moverPanel(x, id, dir));
      for (const otro of ids) pasos.push((x) => soltarDebajoDe(x, id, otro));
      pasos.push((x) => cambiarAnchoPanel(x, id, "medio"));
    }
    for (let vuelta = 0; vuelta < 3; vuelta += 1) {
      for (const paso of pasos) {
        d = paso(d) ?? d;
        expect(d.map((p) => p.id).sort()).toEqual([...ids].sort());
        // Lo guardado siempre se puede volver a armar igual: columnas, anchos y orden de lectura alcanzan.
        expect(armarDisposicion(columnasDe(d), anchosDe(d), d.map((p) => p.id))).toEqual(d);
      }
    }
  });
});
