import * as React from "react";
import { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Indicadores de Inicio con más de 50 alumnos y sin permiso de montos: ni cuentas parciales presentadas como
// totales, ni ceros por falta de permiso.

const h = vi.hoisted(() => {
  const COACH = "00000000-0000-4000-8000-00000c0c0241";
  const persona = (n: number, extra: Record<string, unknown> = {}) => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    nombre_completo: `Persona ${String(n).padStart(3, "0")}`,
    email: `p${n}@correo.test`,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    estado_cuenta: "ACTIVO",
    profesor_asignado_id: COACH,
    profesor_apoyo_id: null,
    fecha_baja: null,
    ultimo_entreno_at: new Date().toISOString(),
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    plan_activo: { id: `plan-${n}`, nombre: "Fuerza" },
    cuota: "AL_DIA",
    actividades: ["FUNCIONAL"],
    ...extra,
  });
  // 120 alumnos en tres páginas de 50. Los problemas están casi todos después de la primera.
  const todos = Array.from({ length: 120 }, (_, i) =>
    persona(i + 1, {
      ...((i === 3 || i >= 110) && { cuota: "VENCIDA" }),
      ...((i === 5 || (i >= 60 && i < 66)) && { plan_activo: null }),
    }),
  );
  const sinEntrenar = [todos[7]!, todos[70]!, todos[71]!].map((a) => a.id);
  const pagina = (cursor: { id: string } | null) => {
    const desde = cursor ? todos.findIndex((a) => a.id === cursor.id) + 1 : 0;
    const filas = todos.slice(desde, desde + 50);
    const ultima = filas.at(-1)!;
    return {
      filas,
      siguiente: desde + 50 < todos.length ? { orden: "nombre" as const, nombre: ultima.nombre_completo, id: ultima.id } : null,
    };
  };
  const conteo: Record<string, number> = { todos: 120, al_dia: 109, pendiente: 11, debe: 11, nuevos: 0, activos: 120, inactivos: 3, baja: 0 };
  const filaKpis: Record<string, unknown> = {
    ingresos: 800_000,
    ingresos_6m: [0, 0, 0, 0, 0, 800_000],
    ingresos_periodo_anterior: 0,
    cobranza_esperada: 995_000,
    cobranza_pendiente_monto: 195_000,
    cobranza_vencidas_cant: 14,
    sin_entrenar_7d_ids: sinEntrenar,
    activos_fin: 120,
    altas: 2,
    bajas: 0,
    ingresos_presencial: 800_000,
    ingresos_online: 0,
    cobranza_vencida_monto: 120_000,
    cobranza_por_vencer_monto: 75_000,
    alumnos_al_dia: 109,
    alumnos_morosos: 11,
  };
  const pedidos: Array<[string, Record<string, unknown> | undefined]> = [];
  const builder = (): unknown =>
    new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") return (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
          if (prop === "maybeSingle" || prop === "single") return () => Promise.resolve({ data: null, error: null });
          return () => builder();
        },
      },
    );
  const estado = { kpis: filaKpis, conteo };
  const cliente = {
    from: () => builder(),
    rpc: (nombre: string, args?: Record<string, unknown>) => {
      pedidos.push([nombre, args]);
      if (nombre === "vista_alumnos") return Promise.resolve({ data: pagina(args?.p_cursor as { id: string } | null), error: null });
      if (nombre === "contar_alumnos") return Promise.resolve({ data: estado.conteo, error: null });
      if (nombre === "obtener_kpis_negocio") return Promise.resolve({ data: [estado.kpis], error: null });
      return Promise.resolve({ data: [], error: null });
    },
    auth: {
      getUser: async () => ({ data: { user: { id: COACH } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    channel: () => {
      const ch: Record<string, unknown> = {};
      ch.on = () => ch;
      ch.subscribe = () => ch;
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { COACH, todos, pagina, conteo, filaKpis, pedidos, estado, cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: h.cliente, createClient: () => h.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => h.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { useCobrosStore } from "@/store/use-cobros-store";
import { invalidarVistaAlumnos, useVistaAlumnos } from "@/store/use-vista-alumnos";
import { useKpisNegocioCache } from "@/store/use-kpis-negocio-cache";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { SemillaDirectorio } from "@/services/vista-alumnos-service";

(globalThis as { React?: typeof React }).React = React;

const limpio = (t: string | null | undefined) => (t ?? "").replace(/[\u00a0\s]+/g, " ").trim();

let montada: { unmount: () => void } | null = null;
afterEach(() => {
  montada?.unmount();
  montada = null;
});
beforeAll(async () => {
  await precargarSupabaseDiferido();
});

describe("Inicio", () => {
  const dataset = (accesoFinanciero: boolean): LiveSupabaseDataset =>
    ({
      alumnos: h.pagina(null).filas,
      planes: [],
      dias: [],
      ejerciciosEnRutina: [],
      ejercicios: [],
      planesPendientes: true,
      arbolRutinasPendiente: true,
      accesoFinanciero,
    }) as unknown as LiveSupabaseDataset;
  const montar = async ({ permiso = true, sinRutina }: { permiso?: boolean; sinRutina?: number } = {}) => {
    const conteo = {
      ...h.conteo,
      ...(!permiso && { al_dia: 0, pendiente: 0, debe: 0 }),
      ...(sinRutina !== undefined && { sin_rutina: sinRutina }),
    } as unknown as SemillaDirectorio["conteo"];
    h.estado.conteo = conteo as unknown as typeof h.conteo;
    const montos = ["ingresos", "ingresos_6m", "ingresos_periodo_anterior", "cobranza_esperada", "cobranza_pendiente_monto"];
    const montos2 = ["ingresos_presencial", "ingresos_online", "cobranza_vencida_monto", "cobranza_por_vencer_monto"];
    h.estado.kpis = permiso ? h.filaKpis : { ...h.filaKpis, ...Object.fromEntries([...montos, ...montos2].map((k) => [k, null])) };
    const v = render(
      <CoachStudioView
        initialDataset={dataset(permiso)}
        userId={h.COACH}
        userRole="ENTRENADOR"
        semillaDirectorio={{ userId: h.COACH, filtro: { pestana: "activos" }, pagina: h.pagina(null) as unknown as SemillaDirectorio["pagina"], conteo }}
      />,
    );
    montada = v;
    await act(async () => {
      for (let i = 0; i < 40; i++) await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
    const texto = (id: string) => limpio(v.getByTestId(id).textContent);
    return { v, texto };
  };
  beforeEach(() => {
    invalidarVistaAlumnos();
    useVistaAlumnos.setState({ porClave: {}, conteos: {}, version: 0 });
    useKpisNegocioCache.setState({ porClave: {} });
    useCobrosStore.setState({ cobros: [], cuotasFrescas: false });
    h.pedidos.length = 0;
  });

  it("con 120 alumnos las tarjetas cuentan a todos, no a los 50 leídos", async () => {
    const { texto } = await montar({ sinRutina: 7 });
    expect(texto("kpi-alumnos-al-dia")).toBe("109 de 120");
    expect(texto("kpi-sin-rutina")).toContain("7");
    expect(texto("kpi-sin-entrenar")).toMatch(/\+7 días ?3/);
    expect(texto("kpi-ingresos-a-cobrar")).toContain("14 cuotas vencidas de 11 alumnos");
  });

  it("sin la migración aplicada, «Sin rutina» se muestra como mínimo", async () => {
    const { texto } = await montar();
    expect(texto("kpi-sin-rutina")).toContain("1+");
  });

  it("«Para revisar hoy» dice que la lista es parcial y se completa al pedirlo, sin sumar pedidos al arranque", async () => {
    const { v, texto } = await montar({ sinRutina: 7 });
    const paginas = () => h.pedidos.filter(([n]) => n === "vista_alumnos").length;
    const alArrancar = paginas();
    expect(texto("revisar-parcial")).toContain("Lista de los primeros 50 de 120 alumnos.");
    expect(texto("revisar-filtro")).toMatch(/Todo ?11\+.*Cuota vencida ?11.*Sin rutina ?7.*Sin entrenar ?3/);

    await act(async () => {
      fireEvent.click(v.getByText("Revisar a todos"));
      for (let i = 0; i < 80; i++) await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(paginas() - alArrancar).toBe(2);
    expect(v.queryByTestId("revisar-parcial")).toBeNull();
    // 11 con cuota vencida, 7 sin rutina y 3 sin entrenar, sin nadie repetido.
    expect(texto("revisar-filtro")).toMatch(/Todo ?21.*Cuota vencida ?11.*Sin rutina ?7.*Sin entrenar ?3/);
  });

  it("sin permiso de montos no hay ceros de cuota: ni «0 de N», ni «0 con cuota al día», ni «Sin cuotas vencidas»", async () => {
    // Por RLS, a quien no tiene permiso el store de cuotas le queda leído y vacío.
    useCobrosStore.setState({ cobros: [], cuotasFrescas: true });
    const { v, texto } = await montar({ permiso: false, sinRutina: 7 });
    expect(texto("kpi-activos")).toContain("Alumnos activos");
    expect(texto("kpi-alumnos-al-dia")).toBe("120");
    expect(texto("kpi-sin-entrenar")).not.toContain("con cuota al día");
    expect(texto("kpi-ingresos-a-cobrar")).not.toContain("Sin cuotas vencidas");
    expect(texto("revisar-filtro")).not.toContain("Cuota vencida");
    expect(limpio(v.container.textContent)).not.toMatch(/\$\d/);
  });
});
