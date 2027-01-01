import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/equipo",
}));

// Specs SSR (React 19): los hooks de Zustand leen `getState()` (AGENTS.md).
vi.mock("@/store/use-organizacion", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-organizacion")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useOrganizacion.getState()) : mod.useOrganizacion.getState(),
    mod.useOrganizacion,
  );
  return { ...mod, useOrganizacion: hook, usePermisosStudio: () => mod.permisosDe(mod.useOrganizacion.getState()) };
});

import { CONTEXTO_SIN_ORG, permisosStudio } from "@/lib/permisos-org";
import * as servicio from "@/services/organizacion-service";
import type { EquipoLeido, MiembroEquipo } from "@/services/organizacion-service";
import { useOrganizacion } from "@/store/use-organizacion";
import { EquipoStudio, EquipoVista, type EquipoVistaProps } from "@/components/coach/organizacion/equipo-studio";
import { render } from "@/test-utils/no-demo-literals";

const HEAD_A: MiembroEquipo = { perfilId: "hc-a", nombre: "Gonzalo S.", email: "g@ficticio.ar", rol: "HEAD_COACH", veFinanzas: false, tambienEntrena: true, alumnos: 2 };
const HEAD_B: MiembroEquipo = { perfilId: "hc-b", nombre: "Marcos R.", email: "m@ficticio.ar", rol: "HEAD_COACH", veFinanzas: false, tambienEntrena: false, alumnos: 1 };

const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });
/** Vacía la cola de microtareas: las lecturas mockeadas ya resueltas llegan al estado (sin esperas arbitrarias). */
const tick = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function vista(yoId: string): EquipoVistaProps {
  return {
    estado: "listo",
    datos: { miembros: [HEAD_A, HEAD_B], totalAlumnos: 3, invitaciones: [], pedidos: [], avisos: [] },
    permisos: permisosStudio({ esSuperadmin: false, rol: "HEAD_COACH", veFinanzas: false }),
    orgNombre: "GOZS",
    yoId,
    sinConexion: false,
    ahora: 0,
    catalogoHabilitado: true,
    onReintentar: vi.fn(),
    onInvitar: vi.fn(),
    onInvitado: vi.fn(),
    onDescartarAviso: vi.fn(),
    onFijarCatalogo: vi.fn(),
    acciones: {} as EquipoVistaProps["acciones"],
  };
}

describe("GOZS-1879 · dos head coach en la misma org", () => {
  it("GIVEN una org con 2 head coach y 3 alumnos activos WHEN cualquiera abre Equipo THEN ambos ven la tarjeta", () => {
    for (const yo of ["hc-a", "hc-b"]) {
      const r = render(<EquipoVista {...vista(yo)} />);
      expect(r.getByTestId("primer-cobro-monto").textContent).toBe("$3.000 ARS");
    }
  });
});

describe("GOZS-1879 · head coach con dos orgs (contenedor)", () => {
  const TOTAL: Record<string, number> = { "org-a": 3, "org-b": 1 };
  let pendienteB: ((v: { ok: true; data: EquipoLeido }) => void) | null = null;

  beforeEach(() => {
    useOrganizacion.setState(useOrganizacion.getInitialState(), true);
    vi.spyOn(servicio, "leerEquipo").mockImplementation((orgId: string) => {
      const r = { ok: true as const, data: { miembros: [HEAD_A], totalAlumnos: TOTAL[orgId] ?? null } };
      // La lectura de B queda en vuelo hasta que el test la suelte: así se ve el estado de carga en B.
      return orgId === "org-b" ? new Promise((res) => (pendienteB = res as typeof pendienteB)) : Promise.resolve(r);
    });
    vi.spyOn(servicio, "listarInvitaciones").mockImplementation(() => ok([]));
    vi.spyOn(servicio, "listarPedidosBaja").mockImplementation(() => ok([]));
    vi.spyOn(servicio, "listarAvisosAlta").mockImplementation(() => ok([]));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    pendienteB = null;
  });

  const enOrg = (id: string, nombre: string) =>
    useOrganizacion.setState({
      estado: "listo",
      userId: "hc-a",
      contexto: { ...CONTEXTO_SIN_ORG, organizacionId: id, organizacionNombre: nombre, rol: "HEAD_COACH" },
    });

  it("GIVEN head coach de A (3 alumnos) y B (1) WHEN abre Equipo en A y luego en B THEN la ve en A y no en B", async () => {
    enOrg("org-a", "A");
    const r = render(<EquipoStudio />);
    await tick();
    r.rerender(<EquipoStudio />);
    expect(r.getByTestId("primer-cobro-monto").textContent).toBe("$3.000 ARS");

    enOrg("org-b", "B");
    r.rerender(<EquipoStudio />);
    await tick();
    r.rerender(<EquipoStudio />);
    // Mientras B carga, no arrastra el total de A: ni tarjeta ni esqueleto.
    expect(r.queryByTestId("primer-cobro")).toBeNull();

    pendienteB?.({ ok: true, data: { miembros: [HEAD_A], totalAlumnos: 1 } });
    await tick();
    r.rerender(<EquipoStudio />);
    expect(r.getByTestId("studio-equipo").textContent).toContain("1 alumno");
    expect(r.queryByTestId("primer-cobro")).toBeNull();
  });
});
