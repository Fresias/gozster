import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// OPT-11 (e4) (GOZS-1646): el cambio rápido y «Asignar rutina» no releen tablas fijas en cada
// apertura. Sustitutos y avisos: una vez por usuario en la vida de la pestaña. Plantillas genéricas:
// 5 minutos. Abrir cada modal 5 veces hace 2 lecturas y 1 RPC, no 10 y 5.

const sb = vi.hoisted(() => ({
  lecturas: [] as string[],
  rpcs: [] as string[],
  falla: false,
}));

vi.mock("@/lib/supabase/client", () => {
  const consulta = (tabla: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "order", "in", "limit"]) q[m] = () => q;
    q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
      Promise.resolve(
        sb.falla
          ? { data: null, error: { message: "sin señal" } }
          : {
              data:
                tabla === "ejercicios_sustitutos_molestia"
                  ? [{ bloque_num: 1, bloque: "Bisagra", zona_molestia: "Lumbar", opciones_codigos: ["B1"] }]
                  : [{ bloque_num: 1, bloque: "Bisagra", aviso: "Cuidar la espalda" }],
              error: null,
            },
      ).then(ok, ko);
    return q;
  };
  return {
    supabase: {
      from: (tabla: string) => {
        sb.lecturas.push(tabla);
        return consulta(tabla);
      },
      rpc: async (nombre: string) => {
        sb.rpcs.push(nombre);
        return { data: ["plantilla-adaptacion"], error: null };
      },
      auth: { getUser: async () => ({ data: { user: null } }) },
    },
  };
});
vi.mock("@/lib/supabase/browser", () => ({
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANON_KEY: "anon",
  createClient: () => ({}),
}));
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/studio-hidratacion", async (orig) => ({
  ...(await orig<typeof import("@/lib/studio-hidratacion")>()),
  useCatalogoBajoDemanda: () => {},
}));

import { render } from "@/test-utils/no-demo-literals";
import { QuickSwapModal } from "@/components/coach/quick-swap-modal";
import { AssignRoutinePreviewModal } from "@/components/coach/assign-routine-preview-modal";
import { setStorageUser } from "@/lib/user-storage";
import type { Perfil } from "@/types/database.types";

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

const cambioRapido = (isOpen: boolean) => (
  <QuickSwapModal
    isOpen={isOpen}
    onClose={vi.fn()}
    alumnoNombre="Alumna Real"
    alumnoId="00000000-0000-4000-8000-000000001646"
    ejercicioActual="Peso muerto"
    zona="Lumbar"
    catalogoEjercicios={[]}
    onSwapSuccess={vi.fn()}
  />
);

const ALUMNA = { id: "00000000-0000-4000-8000-000000001646", nombre_completo: "Alumna Real", rol: "ALUMNO" } as Perfil;
const asignar = (isOpen: boolean) => (
  <AssignRoutinePreviewModal isOpen={isOpen} onClose={vi.fn()} alumno={ALUMNA} onConfirmAssign={vi.fn()} rutinas={[]} />
);

async function abrirCincoVeces(ui: (abierto: boolean) => React.ReactElement) {
  const v = render(ui(false));
  for (let i = 0; i < 5; i++) {
    v.rerender(ui(true));
    await flush();
    v.rerender(ui(false));
    await flush();
  }
}

let usuario = 0;
beforeEach(() => {
  sb.lecturas = [];
  sb.rpcs = [];
  sb.falla = false;
  // Un usuario nuevo por caso: la caché es por usuario y vive en el módulo.
  setStorageUser(`00000000-0000-4000-8000-0000000016${String(++usuario).padStart(2, "0")}`);
});

afterEach(() => setStorageUser(null));

describe("OPT-11 (e4) · modales que releen tablas fijas", () => {
  it("abrir el cambio rápido 5 veces lee sustitutos y avisos una sola vez (2 lecturas)", async () => {
    await abrirCincoVeces(cambioRapido);
    expect(sb.lecturas.filter((t) => t === "ejercicios_sustitutos_molestia")).toHaveLength(1);
    expect(sb.lecturas.filter((t) => t === "ejercicios_avisos_bloque")).toHaveLength(1);
  });

  it("si la lectura falla no se guarda: la próxima apertura vuelve a pedir", async () => {
    sb.falla = true;
    await abrirCincoVeces(cambioRapido);
    expect(sb.lecturas.filter((t) => t === "ejercicios_sustitutos_molestia")).toHaveLength(5);
  });

  it("abrir «Asignar rutina» 5 veces pide las plantillas genéricas una sola vez", async () => {
    await abrirCincoVeces(asignar);
    expect(sb.rpcs.filter((n) => n === "plantillas_genericas_disponibles")).toHaveLength(1);
  });

  it("otro usuario no reutiliza la lectura guardada", async () => {
    await abrirCincoVeces(asignar);
    setStorageUser("00000000-0000-4000-8000-0000000016ff");
    await abrirCincoVeces(asignar);
    expect(sb.rpcs.filter((n) => n === "plantillas_genericas_disponibles")).toHaveLength(2);
  });
});
