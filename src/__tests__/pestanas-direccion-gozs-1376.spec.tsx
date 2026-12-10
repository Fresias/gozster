import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1376 · pestañas con dirección (fila 13) y control segmentado (fila 17).
 *
 * El entorno de vitest es `node` (sin DOM): acá se prueba la lógica de dirección, que el cambio corre dentro
 * de `startTransition` con su tipo, y el marcado que renderizan los componentes. La transición de vista real
 * (tipos activos, duraciones y curvas) la mide `tests/e2e/studio-pestanas-segmentado-gozs-1376.e2e.ts`.
 */

const registro: string[] = [];
let enTransicion = false;

vi.mock("react", async (importOriginal) => {
  const real = await importOriginal<typeof import("react")>();
  return {
    ...real,
    startTransition: (fn: () => void) => {
      registro.push("startTransition");
      enTransicion = true;
      try {
        fn();
      } finally {
        enTransicion = false;
      }
    },
    addTransitionType: (tipo: string) => {
      registro.push(`tipo:${tipo}${enTransicion ? "" : " (fuera de la transición)"}`);
    },
  };
});

const { cambiarConDireccion, direccionPestana, nombreVt } = await import("@/lib/transicion-pestana");
const { Segmented } = await import("@/components/ui/segmented");
const { Tabs, TabsContent, TabsList, TabsTrigger } = await import("@/components/ui/tabs");
const { useCoachStudioStore } = await import("@/store/use-coach-studio");

beforeEach(() => {
  registro.length = 0;
});

describe("GOZS-1376 · dirección del cambio", () => {
  it("a una opción posterior es `adelante` y a una anterior `atras`, para cualquier orden", () => {
    const orden = ["semana", "mes", "trimestre"];
    expect(direccionPestana(orden, "mes", "semana")).toBe("atras");
    expect(direccionPestana(orden, "mes", "trimestre")).toBe("adelante");
    expect(direccionPestana(orden, "trimestre", "semana")).toBe("atras");
    expect(direccionPestana(["c", "b", "a"], "c", "a")).toBe("adelante");
  });

  it("el cambio se aplica dentro de startTransition, con el tipo de dirección y el extra", () => {
    const aplicar = vi.fn(() => {
      registro.push(enTransicion ? "aplicar" : "aplicar (fuera de la transición)");
    });
    cambiarConDireccion(["a", "b", "c"], "c", "a", aplicar, "segmentado");
    expect(aplicar).toHaveBeenCalledTimes(1);
    expect(registro).toEqual(["startTransition", "tipo:atras", "tipo:segmentado", "aplicar"]);
  });

  it("sin tipo extra solo agrega la dirección", () => {
    cambiarConDireccion(["a", "b"], "a", "b", () => registro.push("aplicar"));
    expect(registro).toEqual(["startTransition", "tipo:adelante", "aplicar"]);
  });

  it("el nombre de la transición no lleva caracteres inválidos de useId", () => {
    expect(nombreVt("«r1:2»")).toBe("r12");
    expect(nombreVt("_R_abc_")).toBe("_R_abc_");
  });
});

describe("GOZS-1376 · marcado de <Segmented> y <Tabs>", () => {
  const opciones = [
    { value: "semana", label: "Semana" },
    { value: "mes", label: "Mes" },
    { value: "trimestre", label: "Trimestre" },
  ];

  it("<Segmented>: la pastilla vive solo en la opción elegida y cada etiqueta lleva su nombre de transición propio", () => {
    const html = renderToStaticMarkup(
      <Segmented value="mes" onChange={() => {}} options={opciones} data-testid="selector-periodo" />,
    );
    expect(html.match(/s-seg__pastilla/g)).toHaveLength(1);
    const elegida = html.slice(html.indexOf('data-value="mes"'), html.indexOf('data-value="trimestre"'));
    expect(elegida).toContain("s-seg__pastilla");
    const nombres = [...html.matchAll(/--s-vt-etq:(s-vt-etq-[\w-]+)/g)].map((m) => m[1]);
    expect(nombres).toHaveLength(3);
    expect(new Set(nombres).size).toBe(3);
    // Se conservan los data-testid de las opciones (los usan los E2E).
    expect(html).toContain('data-testid="selector-periodo-semana"');
  });

  it("<Tabs> subrayado: la tinta va solo en la pestaña activa y el panel es el de esa pestaña", () => {
    const html = renderToStaticMarkup(
      <Tabs defaultValue="ejercicios">
        <TabsList>
          <TabsTrigger value="plantillas">Plantillas</TabsTrigger>
          <TabsTrigger value="ejercicios">Ejercicios</TabsTrigger>
        </TabsList>
        <TabsContent value="plantillas">Panel plantillas</TabsContent>
        <TabsContent value="ejercicios">Panel ejercicios</TabsContent>
      </Tabs>,
    );
    expect(html.match(/s-tab__tinta/g)).toHaveLength(1);
    const activa = html.slice(html.indexOf('data-value="ejercicios"'));
    expect(activa).toContain("s-tab__tinta");
    expect(html).toContain("Panel ejercicios");
    expect(html).not.toContain("Panel plantillas");
  });

  it("<Tabs> segmentado: lleva pastilla (no tinta) y la etiqueta envuelta para capturarla aparte", () => {
    const html = renderToStaticMarkup(
      <Tabs defaultValue="a">
        <TabsList variant="segmented">
          <TabsTrigger value="a">Alumnos</TabsTrigger>
          <TabsTrigger value="b">Borradores</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    expect(html.match(/s-seg__pastilla/g)).toHaveLength(1);
    expect(html).not.toContain("s-tab__tinta");
    expect(html.match(/s-seg__etq/g)).toHaveLength(2);
  });
});

describe("GOZS-1376 · trampa: la pestaña de la ficha ya no vive en Zustand", () => {
  it("el store de Studio no tiene `activeTab` ni `setActiveTab` (un set de Zustand no entra en la Transition)", () => {
    const estado = useCoachStudioStore.getState() as unknown as Record<string, unknown>;
    expect("activeTab" in estado).toBe(false);
    expect("setActiveTab" in estado).toBe(false);
  });
});
