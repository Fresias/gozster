import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({}),
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCobrosStore.getState()) : mod.useCobrosStore.getState(),
    mod.useCobrosStore,
  );
  return { ...mod, useCobrosStore: hook };
});

vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCoachStudioStore.getState()) : mod.useCoachStudioStore.getState(),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});

vi.mock("@/store/use-kpis-negocio-cache", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-kpis-negocio-cache")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useKpisNegocioCache.getState()) : mod.useKpisNegocioCache.getState(),
    mod.useKpisNegocioCache,
  );
  return { ...mod, useKpisNegocioCache: hook };
});

import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { semillaDirectorio } from "@/__tests__/fixtures/semilla-directorio";
import { StudioShell } from "@/components/coach/studio-shell";
import { claveDia } from "@/lib/clases";
import { mapearRpcAKpis } from "@/lib/kpis-negocio";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { claveKpisMesEnCurso, useKpisNegocioCache } from "@/store/use-kpis-negocio-cache";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Cobro, Perfil } from "@/types/database.types";

/**
 * GOZS-1423, ronda 1 de QA: sesión nueva (o después de cerrar sesión). El store de cobros arranca sin
 * las cuotas del servidor: vacío o con lo que quedó en el navegador de otra visita. Inicio y el sidebar
 * no pueden caer en el conteo del RPC ni en cuotas viejas: cuentan las cuotas del dataset de esta carga.
 */

const HOY = claveDia(new Date());
const COACH = "99999999-9999-4999-8999-999999991423";
const ANA = "11111111-1111-4111-8111-111111111423";
const BETO = "22222222-2222-4222-8222-222222221423";
const CARLA = "33333333-3333-4333-8333-333333331423";

function sumarDias(iso: string, dias: number): string {
  const [a = 2026, m = 1, d = 1] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
}

const alumno = (id: string, nombre: string): Perfil =>
  ({
    id,
    nombre_completo: nombre,
    email: `${nombre.split(" ")[0]!.toLowerCase()}@ejemplo.test`,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: COACH,
    profesor_apoyo_id: null,
    apoyo_acceso_financiero: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  }) as unknown as Perfil;

const cobroDb = (id: string, alumnoId: string, fecha: string, estado: string): Cobro =>
  ({
    id,
    contratacion_id: `con-${id}`,
    alumno_id: alumnoId,
    monto: 25000,
    fecha_vencimiento: fecha,
    estado,
    concepto: "Funcional",
    notas: null,
  }) as unknown as Cobro;

/** Cuotas del servidor en esta carga: 2 impagas vencidas (Ana y Beto) y 1 pagada (Carla). */
const DATASET: LiveSupabaseDataset = {
  // GOZS-1412: el servidor solo manda cuotas a quien tiene permiso financiero.
  accesoFinanciero: true,
  alumnos: [alumno(ANA, "Ana Mora"), alumno(BETO, "Beto Mora"), alumno(CARLA, "Carla AlDia")],
  planes: [],
  dias: [],
  ejerciciosEnRutina: [],
  ejercicios: [],
  contrataciones: [],
  cobros: [
    cobroDb("c-ana", ANA, sumarDias(HOY, -6), "PENDIENTE"),
    cobroDb("c-beto", BETO, sumarDias(HOY, -2), "VENCIDO"),
    cobroDb("c-carla", CARLA, HOY, "PAGADO"),
  ],
};

/** Lo que quedó en localStorage de una visita anterior: 3 cuotas vencidas que ya no existen. */
const VIEJAS: CobroItem[] = ["v1", "v2", "v3"].map((id) => ({
  id,
  alumnoId: `alu-${id}`,
  alumnoNombre: `Viejo ${id}`,
  alumnoEmail: "",
  alumnoTelefono: null,
  contratacionId: `con-${id}`,
  servicioNombre: "Funcional",
  actividad: "FUNCIONAL",
  monto: 1000,
  diaVencimiento: 1,
  fechaVencimiento: sumarDias(HOY, -40),
  estado: "VENCIDO",
}));

/** obtener_kpis_negocio de un ENTRENADOR con 5 cuotas (incluye contrataciones legacy sin cuotas). */
const FILA_RPC = {
  ingresos: null,
  ingresos_6m: null,
  ingresos_periodo_anterior: null,
  cobranza_esperada: null,
  cobranza_pendiente_monto: null,
  cobranza_vencidas_cant: 5,
  sin_entrenar_7d_ids: [],
  activos_fin: 3,
  altas: 0,
  bajas: 0,
  ingresos_presencial: null,
  ingresos_online: null,
  cobranza_vencida_monto: null,
  cobranza_por_vencer_monto: null,
  alumnos_al_dia: 1,
  alumnos_morosos: 2,
};

function textoVisible(html: string): string {
  return html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

const renderInicio = () =>
  renderToStaticMarkup(
    <CoachStudioView
      initialDataset={DATASET}
      coachName="Coach"
      userId={COACH}
      userRole="ENTRENADOR"
      semillaDirectorio={semillaDirectorio(COACH, DATASET.alumnos)}
    />,
  );

const renderSidebar = () =>
  renderToStaticMarkup(
    <StudioShell isLiveMode>
      <div>Inicio</div>
    </StudioShell>,
  );

describe("GOZS-1423 · Inicio y sidebar en una sesión nueva cuentan las cuotas del servidor", () => {
  beforeEach(() => {
    // Sesión nueva: estado inicial del store (como tras el reset del logout) con cuotas viejas persistidas.
    useCobrosStore.setState(useCobrosStore.getInitialState(), true);
    useCobrosStore.setState({ cobros: VIEJAS });
    useCoachStudioStore.setState({ isLiveDatabase: false, alumnos: DATASET.alumnos });
    useKpisNegocioCache.setState({ porClave: {} });
    useKpisNegocioCache.getState().guardar(claveKpisMesEnCurso(COACH, "ENTRENADOR"), mapearRpcAKpis(FILA_RPC, "dic.", "ENTRENADOR"));
  });

  it("GIVEN una sesión nueva sin pasar por Cobros WHEN se abre Inicio THEN «cuotas vencidas» sale de las cuotas del dataset, no del RPC ni del navegador", () => {
    const texto = textoVisible(renderInicio());
    expect(texto).toContain("2 cuotas vencidas");
    expect(texto).not.toContain("5 cuotas vencidas");
    expect(texto).not.toContain("3 cuotas vencidas");
  });

  it("GIVEN una sesión nueva WHEN el store todavía no trae cuotas del servidor THEN el sidebar no muestra las cuotas viejas del navegador", () => {
    const html = renderSidebar();
    expect(html).not.toContain("3 cuotas vencidas");
    expect(html).not.toContain("cuotas vencidas");
  });

  it("GIVEN el dataset de esta carga hidratado WHEN se miran el sidebar, Inicio y el directorio THEN coinciden en 2 cuotas vencidas", () => {
    useCobrosStore.getState().hidratarDesdeSyncStudio(DATASET);

    expect(renderSidebar()).toContain('aria-label="2 cuotas vencidas"');
    expect(textoVisible(renderInicio())).toContain("2 cuotas vencidas");

    // Directorio: los dos alumnos de las cuotas vencidas figuran con cuota vencida; la alumna al día, no.
    const inicio = renderInicio();
    // Solo las filas de la tabla: el filtro «Vencida» también lleva la palabra.
    const badgesVencida = textoVisible(inicio.slice(inicio.indexOf("<tbody"))).match(/ Vencida /g) ?? [];
    expect(badgesVencida).toHaveLength(2);
  });
});
