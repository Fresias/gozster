import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1724 B-2 (dogfood GOZS-1723): con un plan asignado «Por cobrar» el 25/12, la ficha y su hoja decían
 * «vence 25 ene 2027» y la tabla de Cuotas y su hoja «25 dic 2026 · hoy». La base (asignar_suscripcion_y_cobro)
 * crea la primera cuota con vencimiento el día del alta y la vigencia hasta un período después: esa es la fecha
 * correcta, y las cuatro vistas tienen que leerla igual.
 */
const mocks = vi.hoisted(() => ({
  fetchEstadosAlumno: vi.fn(),
  asignarSuscripcionYCobro: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/services/alumnos-service", async (orig) => ({
  ...(await orig<object>()),
  fetchEstadosAlumno: mocks.fetchEstadosAlumno,
}));
vi.mock("@/services/cobros-service", async (orig) => ({
  ...(await orig<object>()),
  asignarSuscripcionYCobro: mocks.asignarSuscripcionYCobro,
}));
vi.mock("@/lib/supabase/client", async (orig) => {
  const real = await orig<{ supabase: object }>();
  return { ...real, supabase: { ...real.supabase, auth: { getUser: mocks.getUser } } };
});

import { elegirPagoFicha } from "@/lib/cuota-a-pagar";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore, vencimientoVisible } from "@/store/use-cobros-store";
import type { PlanMembresiaConVigencia } from "@/lib/planes";

const ALUMNO = "11111111-1111-4111-8111-111111111111";
const PLAN = "22222222-2222-4222-8222-222222222222";
const CONTRATACION = "44444444-4444-4444-8444-444444444444";
const COBRO = "55555555-5555-4555-8555-555555555555";

const plan = {
  id: PLAN,
  nombre: "dogfood Funcional",
  precio: 25000,
  duracion_meses: 1,
  limite_semanal: 2,
  cantidad_actividades: 1,
  notas: null,
  activo: true,
  actividad_tipo: "FUNCIONAL",
} as PlanMembresiaConVigencia;

async function asignar(pagado: boolean) {
  mocks.asignarSuscripcionYCobro.mockResolvedValue({
    contratacion_id: CONTRATACION,
    cobro_id: COBRO,
    estado_cobro: pagado ? "PAGADO" : "PENDIENTE",
    concepto: plan.nombre,
    monto: 25000,
  });
  await useCoachStudioStore.getState().vincularPlanMembresiaAlumno({
    alumnoId: ALUMNO,
    planId: PLAN,
    actividad: "FUNCIONAL",
    monto: 25000,
    pagado,
    esAdicional: false,
  });
  const cuota = useCobrosStore.getState().cobros.find((c) => c.contratacionId === CONTRATACION)!;
  const contratacion = useCoachStudioStore.getState().contrataciones.find((c) => c.id === CONTRATACION)!;
  return { cuota, contratacion };
}

describe("GOZS-1724 B-2 · vencimiento consistente tras asignar un plan", () => {
  beforeEach(() => {
    // 25/12/2026 21:30 en Buenos Aires: ya es 26/12 en UTC. El día del gimnasio manda.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T00:30:00Z"));
    mocks.getUser.mockResolvedValue({ data: { user: { id: "coach-1" } }, error: null });
    mocks.fetchEstadosAlumno.mockResolvedValue(undefined);
    useCobrosStore.setState({ cobros: [], planes: [plan], isLiveMode: true });
    useCoachStudioStore.setState({
      contrataciones: [],
      alumnoActividades: [],
      alumnos: [{ id: ALUMNO, nombre_completo: "Alumno Dogfood", email: "a@ejemplo.test" } as never],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("GIVEN un plan asignado «Por cobrar» WHEN se mira la tabla de Cuotas, su hoja, la ficha y su hoja THEN las cuatro muestran el mismo vencimiento (el día del alta)", async () => {
    const { cuota, contratacion } = await asignar(false);

    // Tabla de Cuotas (columna Vence) y hoja de pago de Cobros (`vence: cobroSeleccionado.fechaVencimiento`).
    const tablaCuotas = vencimientoVisible(cuota);
    const hojaCobros = cuota.fechaVencimiento.slice(0, 10);
    // Tarjeta «Membresía» de la ficha y su hoja de pago: las dos leen el `vence` de elegirPagoFicha.
    const ficha = elegirPagoFicha(
      useCobrosStore.getState().cobros.filter((c) => c.alumnoId === ALUMNO),
      [contratacion],
      [plan],
    );

    expect(ficha?.tipo).toBe("CUOTA");
    expect(tablaCuotas).toBe("2026-12-25");
    expect(hojaCobros).toBe("2026-12-25");
    expect(ficha?.vence).toBe("2026-12-25");
    // La vigencia termina un período después, anclada al día del alta (igual que la base).
    expect(contratacion.fecha_fin).toBe("2027-01-25");
    expect(contratacion.dia_vencimiento).toBe(25);
  });

  it("GIVEN un plan asignado «Pagó» THEN la cuota pagada muestra el fin de la vigencia en todas las vistas", async () => {
    const { cuota, contratacion } = await asignar(true);
    expect(vencimientoVisible(cuota)).toBe("2027-01-25");
    expect(contratacion.fecha_fin).toBe("2027-01-25");
  });
});
