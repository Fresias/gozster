import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1588: Ranking de Studio en el celular (mockup de GOZS-1587). El ranking de cada actividad muestra a
// los alumnos que la tienen; la carga de un récord de un alumno sin la actividad avisa que se lo inscribe y
// manda la actividad a `registrar_marca_ranking`, que lo inscribe. Solo se cargan alumnos existentes.

const MARTIN = "00000000-0000-4000-8000-000000158811"; // Funcional
const LUCIA = "00000000-0000-4000-8000-000000158812"; // Funcional y Boxeo
const SOFIA = "00000000-0000-4000-8000-000000158813"; // Boxeo, sin sexo en el perfil
const PRESS = "00000000-0000-4000-8000-0000000e1588";
const SENTADILLA = "00000000-0000-4000-8000-0000000e1589";

const m = vi.hoisted(() => ({
  vprs: [] as Array<Record<string, any>>,
  rpcs: [] as Array<{ fn: string; args: Record<string, any> }>,
  respuestaMarca: { data: { inscripto: false } as any, error: null as any },
}));

vi.mock("@/lib/supabase/client", () => {
  const cliente = {
    auth: {
      getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-0000000c1588" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    from() {
      const b: any = { then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok) };
      for (const op of ["select", "eq", "in", "neq", "order"]) b[op] = () => b;
      return b;
    },
    rpc: async (fn: string, args: Record<string, any>) => {
      m.rpcs.push({ fn, args });
      if (fn === "registrar_marca_ranking") return m.respuestaMarca;
      if (fn !== "vista_ranking") return { data: null, error: null };
      const ejercicio = args.p_ejercicio_id ?? PRESS;
      return {
        data: { modo: "general", ejercicio_id: ejercicio, reservas: [], filas: m.vprs.filter((f) => f.ejercicio_id === ejercicio), cursor: null },
        error: null,
      };
    },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: () => {},
  };
  return { supabase: cliente, createClient: () => cliente };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/studio/ranking-funcional",
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { RankingMovil, textoInscripcion } from "@/components/coach/ranking-movil";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useRankingStore } from "@/store/use-ranking-store";
import { getRegisteredScopedStores } from "@/lib/session-store-registry";
import type { Ejercicio, Perfil } from "@/types/database.types";

const alumno = (id: string, nombre: string, sexo: "M" | "F" | null, peso: number, actividades: string[]) =>
  ({ id, nombre_completo: nombre, rol: "ALUMNO", sexo, peso_corporal_kg: peso, actividades }) as unknown as Perfil;
const EJERCICIOS = [
  { id: PRESS, nombre: "Press de banca" },
  { id: SENTADILLA, nombre: "Sentadilla trasera" },
] as unknown as Ejercicio[];
const fila = (alumno_id: string, peso_kg: number) => ({
  alumno_id,
  ejercicio_id: PRESS,
  peso_kg,
  reps: 1,
  fecha: "2026-12-01",
  serie_id: `s-${alumno_id}`,
});

// La pantalla real lee los alumnos del store de Studio: así se ve la actividad nueva tras inscribir.
function Pantalla() {
  const alumnos = useCoachStudioStore((s) => s.alumnos);
  return <RankingMovil isLiveMode alumnosDisponibles={alumnos} ejerciciosDisponibles={EJERCICIOS} clasesDisponibles={[]} />;
}

const montados: Array<() => void> = [];
afterEach(() => {
  while (montados.length > 0) montados.pop()!();
});
// Las RPC del mock resuelven en microtareas: se vacía la cola, sin esperar un tiempo fijo.
const esperar = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

async function abrir() {
  const r = render(<Pantalla />);
  montados.push(r.unmount);
  await esperar();
  return r;
}

const marcas = () => m.rpcs.filter((c) => c.fn === "registrar_marca_ranking");

describe("GOZS-1588 · Ranking móvil por actividad", () => {
  beforeEach(() => {
    m.rpcs.length = 0;
    m.vprs = [fila(MARTIN, 140), fila(LUCIA, 95), fila(SOFIA, 60)];
    m.respuestaMarca = { data: { inscripto: false }, error: null };
    useOfflineQueueStore.setState({ isOnline: true });
    getRegisteredScopedStores().find((e) => e.id === "ranking")!.reset();
    useCoachStudioStore.setState({
      alumnos: [
        alumno(MARTIN, "Martín Gómez", "M", 84, ["FUNCIONAL"]),
        alumno(LUCIA, "Lucía Fernández", "F", 58, ["FUNCIONAL", "BOXEO"]),
        alumno(SOFIA, "Sofía Benítez", null, 60, ["BOXEO"]),
      ],
    });
  });

  it("GIVEN el ranking en el celular WHEN se abre THEN tiene un solo h1, como el resto de las pantallas de Studio (GOZS-1598)", async () => {
    const { getByTestId } = await abrir();
    const h1 = [...getByTestId("ranking-funcional-view").querySelectorAll("h1")];
    expect(h1.map((h) => h.textContent)).toEqual(["Ranking"]);
  });

  it("GIVEN marcas de alumnos de varias actividades WHEN cambio de pestaña THEN cada ranking muestra solo a los alumnos de esa actividad", async () => {
    const { queryByTestId, getByTestId } = await abrir();
    expect(queryByTestId(`ranking-movil-fila-${MARTIN}`)).not.toBeNull();
    expect(queryByTestId(`ranking-movil-fila-${LUCIA}`)).not.toBeNull();
    expect(queryByTestId(`ranking-movil-fila-${SOFIA}`)).toBeNull();
    expect(getByTestId("ranking-movil-total").textContent).toContain("2 con récord");

    fireEvent.click(getByTestId("ranking-actividad-boxeo"));
    await esperar();
    expect(queryByTestId(`ranking-movil-fila-${MARTIN}`)).toBeNull();
    expect(queryByTestId(`ranking-movil-fila-${LUCIA}`)).not.toBeNull();
    // A Sofía le falta la categoría: figura en Boxeo, pendiente de completar.
    expect(getByTestId("ranking-movil-sin-clasificar").textContent).toContain("Sofía Benítez");
  });

  it("GIVEN un alumno sin Boxeo WHEN cargo su récord de Boxeo THEN veo el aviso, se envía con la actividad y pasa a figurar en el ranking de Boxeo", async () => {
    m.respuestaMarca = { data: { inscripto: true, plan_nombre: "Boxeo x1" }, error: null };
    const { getByTestId, queryByTestId } = await abrir();
    fireEvent.click(getByTestId("ranking-actividad-boxeo"));
    await esperar();
    fireEvent.click(getByTestId("ranking-movil-cargar"));
    await esperar();

    expect(queryByTestId(`ranking-movil-sin-actividad-${MARTIN}`)?.textContent).toBe("Sin Boxeo");
    expect(queryByTestId(`ranking-movil-sin-actividad-${LUCIA}`)).toBeNull();
    fireEvent.click(getByTestId(`ranking-movil-alumno-${MARTIN}`));
    await esperar();

    expect(getByTestId("ranking-movil-aviso-inscripcion").textContent).toContain("Martín no tiene Boxeo");
    expect(getByTestId("ranking-movil-aviso-inscripcion").textContent).toContain(textoInscripcion("BOXEO"));
    // Ya tiene la categoría en el perfil: no se pide.
    expect(queryByTestId("ranking-movil-sexo")).toBeNull();

    fireEvent.change(getByTestId("ranking-movil-carga"), { target: { value: "100" } });
    await esperar();
    fireEvent.click(getByTestId("ranking-movil-carga-mas"));
    await esperar();
    expect((getByTestId("ranking-movil-carga") as HTMLInputElement).value).toBe("102.5");
    fireEvent.click(getByTestId("ranking-movil-reps-mas"));
    await esperar();
    fireEvent.click(getByTestId("ranking-movil-guardar"));
    await esperar();

    expect(marcas()).toHaveLength(1);
    expect(marcas()[0]!.args).toMatchObject({
      p_alumno_id: MARTIN,
      p_ejercicio_id: PRESS,
      p_actividad: "BOXEO",
      p_peso_kg: 102.5,
      p_reps: 2,
      p_peso_corporal_kg: 84,
    });
    expect(getByTestId("ranking-movil-confirmacion").textContent).toContain("Quedó inscripto en Boxeo");
    expect(queryByTestId(`ranking-movil-fila-${MARTIN}`)).not.toBeNull();
  });

  it("GIVEN un alumno que ya tiene la actividad WHEN cargo su récord THEN no aparece el aviso de inscripción", async () => {
    const { getByTestId, queryByTestId } = await abrir();
    fireEvent.click(getByTestId(`ranking-movil-fila-${LUCIA}`));
    await esperar();
    expect(getByTestId("ranking-movil-alumno-elegido").textContent).toBe("Lucía Fernández");
    expect(queryByTestId("ranking-movil-aviso-inscripcion")).toBeNull();
    // Viene completa con su marca anterior.
    expect((getByTestId("ranking-movil-carga") as HTMLInputElement).value).toBe("95");
    fireEvent.click(getByTestId("ranking-movil-guardar"));
    await esperar();
    expect(marcas()[0]!.args.p_actividad).toBe("FUNCIONAL");
    expect(getByTestId("ranking-movil-confirmacion").textContent).not.toContain("inscripto");
  });

  it("GIVEN una persona que no es alumno WHEN la busco para cargar THEN no aparece y se explica que primero hay que darla de alta", async () => {
    const { getByTestId, queryByTestId } = await abrir();
    fireEvent.click(getByTestId("ranking-movil-cargar"));
    await esperar();
    fireEvent.change(getByTestId("ranking-movil-buscar").querySelector("input") ?? getByTestId("ranking-movil-buscar"), {
      target: { value: "Pedro Visitante" },
    });
    await esperar();
    expect(getByTestId("ranking-movil-no-alumno").textContent).toContain("primero dalo de alta");
    expect(queryByTestId(`ranking-movil-alumno-${MARTIN}`)).toBeNull();
    expect(marcas()).toHaveLength(0);
  });

  it("GIVEN la carga vacía WHEN toco Guardar THEN no se envía nada (vacío no es 0)", async () => {
    const { getByTestId } = await abrir();
    fireEvent.click(getByTestId("ranking-movil-cargar"));
    await esperar();
    fireEvent.click(getByTestId(`ranking-movil-alumno-${MARTIN}`));
    await esperar();
    fireEvent.change(getByTestId("ranking-movil-carga"), { target: { value: "" } });
    await esperar();
    fireEvent.click(getByTestId("ranking-movil-guardar"));
    await esperar();
    expect(getByTestId("ranking-movil-error").textContent).toContain("Ingresá la carga");
    expect(marcas()).toHaveLength(0);
  });

  it("GIVEN un alumno sin categoría en el perfil WHEN cargo su récord THEN se pide la categoría y se envía", async () => {
    const { getByTestId } = await abrir();
    fireEvent.click(getByTestId("ranking-actividad-boxeo"));
    await esperar();
    fireEvent.click(getByTestId("ranking-movil-cargar"));
    await esperar();
    fireEvent.click(getByTestId(`ranking-movil-alumno-${SOFIA}`));
    await esperar();
    fireEvent.change(getByTestId("ranking-movil-carga"), { target: { value: "62,5" } });
    await esperar();
    fireEvent.click(getByTestId("ranking-movil-guardar"));
    await esperar();
    expect(getByTestId("ranking-movil-error").textContent).toContain("categoría");
    expect(marcas()).toHaveLength(0);

    fireEvent.change(getByTestId("ranking-movil-sexo"), { target: { value: "F" } });
    await esperar();
    fireEvent.click(getByTestId("ranking-movil-guardar"));
    await esperar();
    expect(marcas()[0]!.args).toMatchObject({ p_alumno_id: SOFIA, p_actividad: "BOXEO", p_peso_kg: 62.5, p_sexo: "F" });
  });

  it("GIVEN el servidor rechaza el récord WHEN guardo THEN la hoja muestra el error y no se encola", async () => {
    m.respuestaMarca = { data: null, error: { code: "42501", message: "No autorizado para asignar suscripciones o cobros a este alumno" } };
    const { getByTestId } = await abrir();
    fireEvent.click(getByTestId("ranking-actividad-boxeo"));
    await esperar();
    fireEvent.click(getByTestId("ranking-movil-cargar"));
    await esperar();
    fireEvent.click(getByTestId(`ranking-movil-alumno-${MARTIN}`));
    await esperar();
    fireEvent.change(getByTestId("ranking-movil-carga"), { target: { value: "80" } });
    await esperar();
    fireEvent.click(getByTestId("ranking-movil-guardar"));
    await esperar();
    expect(getByTestId("ranking-movil-error").textContent).toContain("No autorizado");
    expect(useRankingStore.getState().pendientesMarcas).toHaveLength(0);
  });

  it("GIVEN sin conexión WHEN guardo un récord THEN queda en la cola local con la actividad y se ve en el ranking", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    try {
      const { getByTestId, queryByTestId } = await abrir();
      fireEvent.click(getByTestId(`ranking-movil-fila-${MARTIN}`));
      await esperar();
      fireEvent.change(getByTestId("ranking-movil-carga"), { target: { value: "150" } });
      await esperar();
      fireEvent.click(getByTestId("ranking-movil-guardar"));
      await esperar();
      expect(marcas()).toHaveLength(0);
      expect(useRankingStore.getState().pendientesMarcas).toMatchObject([
        { alumno_id: MARTIN, ejercicio_id: PRESS, peso_kg: 150, actividad: "FUNCIONAL" },
      ]);
      expect(getByTestId("ranking-movil-confirmacion").textContent).toContain("sin conexión");
      expect(queryByTestId(`ranking-movil-fila-${MARTIN}`)?.textContent).toContain("150 kg");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("GOZS-1588 · corte móvil / web", () => {
  it("el hook elige la vista móvil solo por debajo de 768 px y en el servidor elige la web", async () => {
    const { useEsAnchoMovil } = await import("@/components/coach/secciones/ranking-studio");
    let ancho = 360;
    vi.stubGlobal("matchMedia", (q: string) => ({
        get matches() {
          return q === "(max-width: 767px)" && ancho <= 767;
        },
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
    try {
      const Sonda = () => <span data-testid="sonda">{useEsAnchoMovil() ? "movil" : "web"}</span>;
      const r = render(<Sonda />);
      montados.push(r.unmount);
      await esperar();
      expect(r.getByTestId("sonda").textContent).toBe("movil");
      ancho = 1024;
      const r2 = render(<Sonda />);
      montados.push(r2.unmount);
      await esperar();
      expect(r2.getByTestId("sonda").textContent).toBe("web");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
