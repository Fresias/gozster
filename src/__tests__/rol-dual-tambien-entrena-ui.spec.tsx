import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1530: rol dual formal. Predicado TS «es alumno», ficha «También entrena» (interruptor + titular),
// «Mi entrenamiento» en Studio e «Ir a Studio» en la Athlete App.

const sesion = { user: { id: "coach-1", email: "coach@t", app_metadata: { rol: "ENTRENADOR" } } };

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({}),
      getSession: vi.fn(async () => ({ data: { session: sesion } })),
      getUser: vi.fn(async () => ({ data: { user: sesion.user } })),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

let tambienEntrenaPropio = true;
vi.mock("@/components/coach/use-tambien-entrena-propio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/components/coach/use-tambien-entrena-propio")>();
  return {
    ...mod,
    useTambienEntrenaPropio: () => ({
      sesionStaff: { id: "coach-1", esAdmin: false },
      tambienEntrena: tambienEntrenaPropio,
      setTambienEntrena: () => {},
    }),
  };
});

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState()),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});

vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState()),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

import { esAlumno } from "@/lib/es-alumno";
import { TambienEntrenaDialog } from "@/components/coach/tambien-entrena-dialog";
import { StudioShell } from "@/components/coach/studio-shell";
import { HojaMasStudio } from "@/components/coach/studio-shell-mas";
import { AthleteShell } from "@/components/athlete/athlete-shell";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useVistaAlumnos } from "@/store/use-vista-alumnos";
import { claveKpisMesEnCurso, faltaParaVencerKpis, useKpisNegocioCache } from "@/store/use-kpis-negocio-cache";
import { leerTambienEntrenaPropio } from "@/components/coach/use-tambien-entrena-propio";
import { fetchAlumnosParaAgenda } from "@/services/alumnos-service";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

const STAFF = [
  { id: "coach-1", nombre_completo: "Coach Uno" },
  { id: "coach-2", nombre_completo: "Coach Dos" },
  { id: "coach-3", nombre_completo: "Coach Tres" },
];

describe("GOZS-1530 · predicado esAlumno", () => {
  it("es alumno quien tiene rol ALUMNO o un staff con «También entrena»", () => {
    expect(esAlumno({ rol: "ALUMNO" })).toBe(true);
    expect(esAlumno({ rol: "ENTRENADOR", tambien_entrena: true })).toBe(true);
    expect(esAlumno({ rol: "ADMIN", tambien_entrena: true })).toBe(true);
  });

  it("un entrenador sin la bandera no es alumno aunque tenga titular (atajo viejo)", () => {
    const auxiliar = { rol: "ENTRENADOR", tambien_entrena: false, profesor_asignado_id: "admin-1" };
    expect(esAlumno(auxiliar)).toBe(false);
    expect(esAlumno({ rol: "ADMIN" })).toBe(false);
    expect(esAlumno(null)).toBe(false);
  });

  it("queryAlumnosPerfiles (rama ENTRENADOR) filtra con esAlumno y excluye entrenadores sin la bandera", async () => {
    const rows = [
      { id: "al-1", nombre_completo: "Ana", rol: "ALUMNO", tambien_entrena: false, profesor_asignado_id: "coach-1" },
      { id: "coach-dual", nombre_completo: "Beto", rol: "ENTRENADOR", tambien_entrena: true, profesor_asignado_id: "coach-1" },
      { id: "coach-sin", nombre_completo: "Carlos", rol: "ENTRENADOR", tambien_entrena: false, profesor_asignado_id: "coach-1" },
    ];
    const client = {
      from: () => ({
        select: () => ({
          or: () => ({
            order: async () => ({ data: rows, error: null }),
          }),
        }),
      }),
    } as any;
    const res = await fetchAlumnosParaAgenda(client, { userId: "coach-1", userRol: "ENTRENADOR" });
    expect(res.datasetError).toBeNull();
    expect(res.alumnos.map((a) => a.id)).toEqual(["al-1", "coach-dual"]);
  });
});

/** Espera a que la ficha termine de leer el estado (el interruptor se habilita). */
async function listo(getByTestId: (id: string) => HTMLElement) {
  await vi.waitFor(() => expect(getByTestId("toggle-tambien-entrena").hasAttribute("disabled")).toBe(false));
}

describe("GOZS-1530 · ficha «También entrena»", () => {
  function props(over: Partial<React.ComponentProps<typeof TambienEntrenaDialog>> = {}) {
    return {
      open: true,
      onOpenChange: vi.fn(),
      currentUserId: "coach-1",
      esAdmin: false,
      onGuardadoPropio: vi.fn(),
      onGuardado: vi.fn(),
      cargarStaff: vi.fn(async () => STAFF),
      leerEstado: vi.fn(async () => ({ tambienEntrena: false, titularId: null })),
      guardar: vi.fn(async () => ({ ok: true })),
      ...over,
    };
  }

  it("el propio entrenador lo activa con otro entrenador de titular y se guarda por la RPC", async () => {
    const p = props();
    const { getByTestId, queryByTestId, container } = render(<TambienEntrenaDialog {...p} />);
    await vi.waitFor(() => expect(p.leerEstado).toHaveBeenCalledWith("coach-1"));
    await listo(getByTestId);
    expect(queryByTestId("select-perfil-tambien-entrena")).toBeNull(); // no es admin: solo él
    expect(queryByTestId("select-titular-tambien-entrena")).toBeNull(); // apagado: sin titular
    expect(getByTestId("toggle-tambien-entrena").getAttribute("aria-checked")).toBe("false");

    fireEvent.click(getByTestId("toggle-tambien-entrena"));
    expect(getByTestId("toggle-tambien-entrena").getAttribute("aria-checked")).toBe("true");
    await vi.waitFor(() => expect(container.textContent).toContain("Coach Dos"));
    expect(container.textContent).toContain("Yo mismo");
    fireEvent.change(getByTestId("select-titular-tambien-entrena"), { target: { value: "coach-2" } });
    fireEvent.click(getByTestId("btn-guardar-tambien-entrena"));

    await vi.waitFor(() =>
      expect(p.guardar).toHaveBeenCalledWith({ perfilId: "coach-1", activo: true, titularId: "coach-2" }),
    );
    await vi.waitFor(() => expect(getByTestId("aviso-tambien-entrena").textContent).toContain("también entrena"));
    expect(p.onGuardadoPropio).toHaveBeenCalledWith(true);
  });

  it("«Yo mismo» como titular manda el propio id", async () => {
    const p = props();
    const { getByTestId } = render(<TambienEntrenaDialog {...p} />);
    await vi.waitFor(() => expect(p.leerEstado).toHaveBeenCalled());
    await listo(getByTestId);
    fireEvent.click(getByTestId("toggle-tambien-entrena"));
    fireEvent.click(getByTestId("btn-guardar-tambien-entrena"));
    await vi.waitFor(() =>
      expect(p.guardar).toHaveBeenCalledWith({ perfilId: "coach-1", activo: true, titularId: "coach-1" }),
    );
  });

  it("un admin elige a otro entrenador: se lee y se guarda ese perfil, sin tocar «Mi entrenamiento» propio", async () => {
    const leerEstado = vi.fn(async (id: string) =>
      id === "coach-3" ? { tambienEntrena: true, titularId: "coach-2" } : { tambienEntrena: false, titularId: null },
    );
    const p = props({ esAdmin: true, leerEstado });
    const { getByTestId } = render(<TambienEntrenaDialog {...p} />);
    await vi.waitFor(() => expect(getByTestId("select-perfil-tambien-entrena").textContent).toContain("Coach Tres"));
    fireEvent.change(getByTestId("select-perfil-tambien-entrena"), { target: { value: "coach-3" } });
    await vi.waitFor(() => expect(leerEstado).toHaveBeenCalledWith("coach-3"));
    await vi.waitFor(() => expect(getByTestId("toggle-tambien-entrena").getAttribute("aria-checked")).toBe("true"));
    await listo(getByTestId);

    fireEvent.click(getByTestId("toggle-tambien-entrena")); // desactivar
    fireEvent.click(getByTestId("btn-guardar-tambien-entrena"));
    await vi.waitFor(() =>
      expect(p.guardar).toHaveBeenCalledWith({ perfilId: "coach-3", activo: false, titularId: "coach-2" }),
    );
    expect(p.onGuardadoPropio).not.toHaveBeenCalled();
  });

  it("si la base rechaza (no es admin ni el propio), muestra el error y no confirma", async () => {
    const p = props({
      guardar: vi.fn(async () => ({ ok: false, error: "Solo un administrador o el propio entrenador puede cambiar «También entrena»" })),
    });
    const { getByTestId, queryByTestId } = render(<TambienEntrenaDialog {...p} />);
    await vi.waitFor(() => expect(p.leerEstado).toHaveBeenCalled());
    await listo(getByTestId);
    fireEvent.click(getByTestId("toggle-tambien-entrena"));
    fireEvent.click(getByTestId("btn-guardar-tambien-entrena"));
    await vi.waitFor(() => expect(getByTestId("error-tambien-entrena").textContent).toContain("Solo un administrador"));
    expect(queryByTestId("aviso-tambien-entrena")).toBeNull();
    expect(p.onGuardadoPropio).not.toHaveBeenCalled();
    expect(p.onGuardado).not.toHaveBeenCalled();
  });

  it("al guardar (propio o desde ADMIN) invalida useVistaAlumnos, useKpisNegocioCache y recarga alumnos del store", async () => {
    const recargar = vi.fn(async () => {});
    const origLoad = useCoachStudioStore.getState().sincronizarStudio;
    useCoachStudioStore.setState({ sincronizarStudio: recargar });
    try {
      const clave = claveKpisMesEnCurso("coach-1", "ADMIN");
      useKpisNegocioCache.getState().guardar(clave, { activosFin: 1 } as any);
      expect(faltaParaVencerKpis(clave)).toBeGreaterThan(0);
      const versionInicial = useVistaAlumnos.getState().version;

      // Sin sobreescribir onGuardado: corre el refresco real por defecto (ADMIN editando a otro).
      const leerEstado = vi.fn(async () => ({ tambienEntrena: false, titularId: null }));
      const p = props({ esAdmin: true, leerEstado, onGuardado: undefined });
      const { getByTestId } = render(<TambienEntrenaDialog {...p} />);
      await vi.waitFor(() => expect(getByTestId("select-perfil-tambien-entrena").textContent).toContain("Coach Tres"));
      fireEvent.change(getByTestId("select-perfil-tambien-entrena"), { target: { value: "coach-3" } });
      await vi.waitFor(() => expect(leerEstado).toHaveBeenCalledWith("coach-3"));
      await listo(getByTestId);

      fireEvent.click(getByTestId("toggle-tambien-entrena"));
      fireEvent.click(getByTestId("btn-guardar-tambien-entrena"));

      await vi.waitFor(() => expect(recargar).toHaveBeenCalledTimes(1));
      expect(useVistaAlumnos.getState().version).toBeGreaterThan(versionInicial);
      expect(faltaParaVencerKpis(clave)).toBe(0);
    } finally {
      useCoachStudioStore.setState({ sincronizarStudio: origLoad });
    }
  });
});

describe("GOZS-1530 · navegación entre Studio y la Athlete App", () => {
  beforeEach(() => {
    tambienEntrenaPropio = true;
  });

  it("lee rol y bandera del propio perfil en una lectura, normaliza mayúsculas y cae a perfiles.rol", async () => {
    const selectSpy = vi.fn();
    const cliente = (
      tambien: boolean | null,
      appRol?: unknown,
      perfilRol?: unknown,
    ) => ({
      auth: { getSession: async () => ({ data: { session: { user: { id: "coach-1", app_metadata: { rol: appRol } } } } }) },
      from: () => ({
        select: (cols: "rol, tambien_entrena") => {
          selectSpy(cols);
          return {
            eq: (_c: "id", id: string) => ({
              maybeSingle: async () => ({
                data: id === "coach-1" && tambien !== null ? { rol: perfilRol, tambien_entrena: tambien } : null,
              }),
            }),
          };
        },
      }),
    });
    await expect(leerTambienEntrenaPropio(cliente(true, "ENTRENADOR"))).resolves.toEqual({
      sesion: { id: "coach-1", esAdmin: false },
      tambienEntrena: true,
    });
    expect(selectSpy).toHaveBeenCalledWith("rol, tambien_entrena");
    await expect(leerTambienEntrenaPropio(cliente(false, " admin "))).resolves.toEqual({
      sesion: { id: "coach-1", esAdmin: true },
      tambienEntrena: false,
    });
    await expect(leerTambienEntrenaPropio(cliente(true, undefined, " admin "))).resolves.toEqual({
      sesion: { id: "coach-1", esAdmin: true },
      tambienEntrena: true,
    });
    await expect(leerTambienEntrenaPropio(cliente(true, "", "entrenador"))).resolves.toEqual({
      sesion: { id: "coach-1", esAdmin: false },
      tambienEntrena: true,
    });
    await expect(leerTambienEntrenaPropio(cliente(null, "ENTRENADOR"))).resolves.toMatchObject({ tambienEntrena: false });
    const sinSesion = { ...cliente(true, "ENTRENADOR"), auth: { getSession: async () => ({ data: { session: null } }) } };
    await expect(leerTambienEntrenaPropio(sinSesion)).resolves.toEqual({ sesion: null, tambienEntrena: false });
  });

  it("en móvil, HojaMasStudio expone «También entreno…» en Cuenta y cierra la hoja al abrir el diálogo", () => {
    const onOpenChange = vi.fn();
    const onTambienEntrena = vi.fn();
    const { getByTestId, unmount } = render(
      <HojaMasStudio
        open={true}
        onOpenChange={onOpenChange}
        pathname="/studio"
        onAltaAlumno={vi.fn()}
        tambienEntrena={false}
        onTambienEntrena={onTambienEntrena}
      />,
    );
    const btn = getByTestId("mas-tambien-entrena");
    expect(btn.textContent).toContain("También entreno…");
    fireEvent.click(btn);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onTambienEntrena).toHaveBeenCalledTimes(1);
    unmount();

    const { queryByTestId } = render(
      <HojaMasStudio open={true} onOpenChange={vi.fn()} pathname="/studio" onAltaAlumno={vi.fn()} />,
    );
    expect(queryByTestId("mas-tambien-entrena")).toBeNull();
  });

  it("GIVEN usuario con «También entrena» THEN Studio muestra «Mi entrenamiento» hacia /athlete", () => {
    const html = renderToStaticMarkup(
      <StudioShell>
        <div>Inicio</div>
      </StudioShell>,
    );
    const link = html.match(/<a[^>]*data-testid="studio-mi-entrenamiento"[^>]*>/)?.[0] ?? "";
    expect(link).toContain('aria-label="Mi entrenamiento"');
    expect(link).toContain('href="/athlete"');
    expect(html).not.toContain('aria-label="Vista del alumno"');
  });

  it("GIVEN usuario sin «También entrena» THEN sigue «Vista del alumno» y no hay «Mi entrenamiento»", () => {
    tambienEntrenaPropio = false;
    const html = renderToStaticMarkup(
      <StudioShell>
        <div>Inicio</div>
      </StudioShell>,
    );
    expect(html).toContain('aria-label="Vista del alumno"');
    expect(html).not.toContain("Mi entrenamiento");
  });

  function conPerfilEnAthlete(perfil: Record<string, unknown> | null) {
    useAthleteStore.setState({
      planAlumno: perfil
        ? ({ alumnos: [perfil], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] } as any)
        : null,
    });
    return renderToStaticMarkup(
      <AthleteShell>
        <div>Mi rutina</div>
      </AthleteShell>,
    );
  }

  it("GIVEN entrenador con «También entrena» en la Athlete App THEN ve «Ir a Studio» hacia /studio", () => {
    const html = conPerfilEnAthlete({ id: "coach-1", rol: "ENTRENADOR", tambien_entrena: true });
    expect(html).toContain('data-testid="athlete-ir-a-studio"');
    expect(html).toMatch(/<a[^>]*aria-label="Ir a Studio"[^>]*data-testid="athlete-ir-a-studio"[^>]*href="\/studio"/);
  });

  it("un alumno común (o staff sin la bandera) no ve «Ir a Studio»", () => {
    expect(conPerfilEnAthlete({ id: "al-1", rol: "ALUMNO", tambien_entrena: false })).not.toContain("Ir a Studio");
    expect(conPerfilEnAthlete({ id: "c-9", rol: "ENTRENADOR", tambien_entrena: false })).not.toContain("Ir a Studio");
    expect(conPerfilEnAthlete(null)).not.toContain("Ir a Studio");
  });
});

describe("GOZS-1592 · «También entreno» cierra al guardar y no reaparece", () => {
  function props(over: Partial<React.ComponentProps<typeof TambienEntrenaDialog>> = {}) {
    return {
      open: true,
      onOpenChange: vi.fn(),
      currentUserId: "coach-1",
      esAdmin: false,
      onGuardadoPropio: vi.fn(),
      onGuardado: vi.fn(),
      cargarStaff: vi.fn(async () => STAFF),
      leerEstado: vi.fn(async () => ({ tambienEntrena: false, titularId: null })),
      guardar: vi.fn(async () => ({ ok: true })),
      ...over,
    };
  }

  it("GIVEN un entrenador que lo activa WHEN toca Guardar THEN se guarda y la ficha se cierra", async () => {
    const p = props();
    const { getByTestId } = render(<TambienEntrenaDialog {...p} />);
    await listo(getByTestId);
    fireEvent.click(getByTestId("toggle-tambien-entrena"));
    expect(p.onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(getByTestId("btn-guardar-tambien-entrena"));
    await vi.waitFor(() => expect(p.onOpenChange).toHaveBeenCalledWith(false));
    expect(p.guardar).toHaveBeenCalledWith({ perfilId: "coach-1", activo: true, titularId: "coach-1" });
    expect(p.onGuardadoPropio).toHaveBeenCalledWith(true);
  });

  it("si la base rechaza, la ficha queda abierta con el error", async () => {
    const p = props({ guardar: vi.fn(async () => ({ ok: false, error: "No autorizado" })) });
    const { getByTestId } = render(<TambienEntrenaDialog {...p} />);
    await listo(getByTestId);
    fireEvent.click(getByTestId("toggle-tambien-entrena"));
    fireEvent.click(getByTestId("btn-guardar-tambien-entrena"));
    await vi.waitFor(() => expect(getByTestId("error-tambien-entrena").textContent).toContain("No autorizado"));
    expect(p.onOpenChange).not.toHaveBeenCalled();
  });
});
