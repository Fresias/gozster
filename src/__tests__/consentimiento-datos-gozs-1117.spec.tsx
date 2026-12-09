import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1117: consentimiento de datos (Ley 25.326). Store offline-first + pantalla bloqueante +
// molestias sin datos de salud + ruta pública /legal/privacidad.

type Fila = Record<string, unknown>;
const servidor = vi.hoisted(() => ({
  filas: [] as Record<string, unknown>[],
  sinRed: false,
  inserts: 0,
}));

vi.mock("@/lib/supabase/client", () => {
  const from = (tabla: string) => {
    const filtros: Array<[string, unknown]> = [];
    const builder = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filtros.push([col, val]);
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      then: (resolve: (r: unknown) => void, reject: (e: unknown) => void) => {
        if (servidor.sinRed) return reject(new TypeError("Failed to fetch"));
        const data = servidor.filas
          .filter((f) => tabla === "consentimientos_datos" && filtros.every(([c, v]) => f[c] === v))
          .sort((a, b) => String(b.aceptado_at).localeCompare(String(a.aceptado_at)));
        return resolve({ data, error: null });
      },
      insert: async (fila: Fila) => {
        if (servidor.sinRed) throw new TypeError("Failed to fetch");
        servidor.inserts += 1;
        if (servidor.filas.some((f) => f.id === fila.id)) {
          return { error: { code: "23505", message: "duplicate key" } };
        }
        servidor.filas.push({ revocado_at: null, ...fila });
        return { error: null };
      },
    };
    return builder;
  };
  return { supabase: { from } };
});

// SSR (React 19): los hooks de Zustand leen getState() para reflejar setState en el render.
vi.mock("@/store/use-consentimiento-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-consentimiento-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useConsentimientoStore.getState()) : mod.useConsentimientoStore.getState(),
    mod.useConsentimientoStore,
  );
  return { ...mod, useConsentimientoStore: hook };
});

import {
  CONSENT_VERSION,
  TEXTO_CONSENTIMIENTO_MD,
  parsearBloquesLegales,
  parsearTramosLegales,
  registroVigenteDeFilas,
  type FilaConsentimiento,
} from "@/lib/legal/consentimiento";
import { setStorageUser } from "@/lib/user-storage";
import { useConsentimientoStore } from "@/store/use-consentimiento-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { ConsentimientoDatos } from "@/components/athlete/consentimiento-datos";
import { PainReportModal } from "@/components/athlete/pain-report-modal";
import PrivacidadPage from "@/app/legal/privacidad/page";
import { config as middlewareConfig } from "@/middleware";

const ALUMNO = "00000000-0000-4000-8000-00000000000a";
const ROOT = path.resolve(__dirname, "../..");

function fila(parcial: Partial<FilaConsentimiento>): FilaConsentimiento {
  return {
    id: "f1",
    version: CONSENT_VERSION,
    acepta_tratamiento: true,
    acepta_datos_salud: false,
    aceptado_at: "2026-12-01T10:00:00.000Z",
    user_agent: null,
    revocado_at: null,
    ...parcial,
  };
}

function render(el: React.ReactElement) {
  return renderToStaticMarkup(el);
}

beforeEach(() => {
  servidor.filas = [];
  servidor.sinRed = false;
  servidor.inserts = 0;
  setStorageUser(ALUMNO);
  useOfflineQueueStore.setState({ isOnline: true });
  useConsentimientoStore.setState(useConsentimientoStore.getInitialState(), true);
});

describe("GOZS-1117 · texto legal", () => {
  it("docs/legal/consentimiento-datos.md y TEXTO_CONSENTIMIENTO_MD son idénticos y citan la versión vigente", () => {
    const md = fs.readFileSync(path.join(ROOT, "docs/legal/consentimiento-datos.md"), "utf-8");
    expect(TEXTO_CONSENTIMIENTO_MD).toBe(md.replace(/\r\n/g, "\n"));
    expect(md).toContain(`Versión ${CONSENT_VERSION}`);
    expect(CONSENT_VERSION).toBe("2026-12-v1");
    // Leyenda obligatoria de la Disposición AAIP 10/2008 y transferencia internacional (art. 12).
    expect(md).toContain("artículo 14, inciso 3 de la Ley N° 25.326");
    expect(md).toContain("consentís esa transferencia internacional");
  });

  it("parsea título, párrafos, **negrita** y *cursiva* sin librería de markdown", () => {
    const bloques = parsearBloquesLegales(TEXTO_CONSENTIMIENTO_MD);
    expect(bloques[0]).toEqual({
      tipo: "titulo",
      texto: "Consentimiento para el tratamiento de datos personales — GOZSter",
    });
    expect(bloques.filter((b) => b.tipo === "parrafo").length).toBeGreaterThan(8);
    expect(parsearTramosLegales("**Ojo:** a *b* c")).toEqual([
      { estilo: "negrita", texto: "Ojo:" },
      { estilo: "normal", texto: " a " },
      { estilo: "cursiva", texto: "b" },
      { estilo: "normal", texto: " c" },
    ]);
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf-8"));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter((d) => /markdown|remark|marked|mdx/.test(d))).toEqual([]);
  });

  it("GIVEN un visitante sin sesión WHEN abre /legal/privacidad THEN ve el texto y la ruta no pasa por el middleware de auth", () => {
    const html = render(<PrivacidadPage />);
    expect(html).toContain("Consentimiento para el tratamiento de datos personales");
    expect(html).toContain("<strong>Tus derechos:</strong>");
    expect(html).toContain("AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA");
    const matcher = middlewareConfig.matcher as string[];
    const cubre = matcher.some((m) => new RegExp(`^${m.replace(":path*", ".*")}$`).test("/legal/privacidad"));
    expect(cubre).toBe(false);
  });
});

describe("GOZS-1117 · vigencia", () => {
  it("vigente = última fila de la versión, sin revocación y con tratamiento aceptado", () => {
    expect(registroVigenteDeFilas([])).toBeNull();
    expect(registroVigenteDeFilas([fila({ version: "2025-01-v0" })])).toBeNull();
    expect(
      registroVigenteDeFilas([
        fila({ id: "vieja", aceptado_at: "2026-12-01T10:00:00Z" }),
        fila({ id: "revoca", aceptado_at: "2026-12-02T10:00:00Z", revocado_at: "2026-12-02T10:00:00Z" }),
      ]),
    ).toBeNull();
    expect(registroVigenteDeFilas([fila({ id: "ok", acepta_datos_salud: true })])?.aceptaDatosSalud).toBe(true);
  });
});

describe("GOZS-1117 · pantalla de consentimiento (Athlete App)", () => {
  it("GIVEN un alumno existente sin consentimiento WHEN entra a /athlete THEN ve la pantalla bloqueante con 2 checkboxes sin marcar y no puede continuar sin tratamiento", async () => {
    expect(render(<ConsentimientoDatos />)).toBe(""); // antes de verificar no bloquea a ciegas

    await useConsentimientoStore.getState().verificar({ online: true });
    const html = render(<ConsentimientoDatos />);

    expect(html).toContain('data-testid="consentimiento-pantalla"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('href="/legal/privacidad"');
    const checks = html.match(/<input type="checkbox"[^>]*>/g) ?? [];
    expect(checks).toHaveLength(2);
    for (const c of checks) expect(c).not.toContain("checked");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="consentimiento-aceptar"/);
  });

  it("GIVEN un alumno que ya aceptó en otro dispositivo WHEN entra THEN no ve la pantalla", async () => {
    servidor.filas = [{ ...fila({ id: "srv" }), user_id: ALUMNO }];
    await useConsentimientoStore.getState().verificar({ online: true });
    expect(useConsentimientoStore.getState().registro?.id).toBe("srv");
    expect(render(<ConsentimientoDatos />)).toBe("");
  });

  it("GIVEN la pantalla WHEN acepta solo tratamiento THEN inserta acepta_datos_salud=false y 'Tengo una molestia' queda deshabilitado con explicación", async () => {
    await useConsentimientoStore.getState().verificar({ online: true });
    await useConsentimientoStore.getState().aceptar({ aceptaDatosSalud: false });

    expect(servidor.filas).toHaveLength(1);
    expect(servidor.filas[0]).toMatchObject({
      user_id: ALUMNO,
      version: CONSENT_VERSION,
      acepta_tratamiento: true,
      acepta_datos_salud: false,
    });
    expect(useConsentimientoStore.getState().pendiente).toBe(false);
    expect(render(<ConsentimientoDatos />)).toBe("");

    const onSave = vi.fn();
    const modal = render(<PainReportModal isOpen onClose={() => {}} onSavePainReport={onSave} />);
    expect(modal).toContain('data-testid="pain-report-sin-consentimiento"');
    expect(modal).toContain("necesitamos tu consentimiento para tratar datos");
    expect(modal).toContain('data-testid="pain-habilitar-datos-salud"');
    expect(modal).not.toContain('data-testid="pain-notes-input"');
    expect(onSave).not.toHaveBeenCalled();

    // "Habilitar datos de salud" reabre la pantalla; aceptar con salud agrega una fila nueva.
    useConsentimientoStore.getState().reabrir();
    expect(render(<ConsentimientoDatos />)).toContain('data-testid="consentimiento-volver"');
    await useConsentimientoStore.getState().aceptar({ aceptaDatosSalud: true });
    expect(servidor.filas).toHaveLength(2);
    expect(render(<PainReportModal isOpen onClose={() => {}} onSavePainReport={onSave} />)).toContain(
      'data-testid="pain-notes-input"',
    );
  });

  it("GIVEN un alumno sin señal WHEN acepta THEN entra a la app y la fila se sincroniza al reconectar con el aceptado_at original", async () => {
    vi.useFakeTimers();
    try {
      useOfflineQueueStore.setState({ isOnline: false });
      servidor.sinRed = true;
      await useConsentimientoStore.getState().verificar({ online: false });
      expect(render(<ConsentimientoDatos />)).toContain("consentimiento-pantalla");

      vi.setSystemTime(new Date("2026-12-09T08:00:00.000Z"));
      const res = await useConsentimientoStore.getState().aceptar({ aceptaDatosSalud: true });
      expect(res.offline).toBe(true);
      expect(render(<ConsentimientoDatos />)).toBe(""); // entra a la app
      expect(useConsentimientoStore.getState().pendiente).toBe(true);
      expect(servidor.filas).toHaveLength(0);

      vi.setSystemTime(new Date("2026-12-09T09:30:00.000Z"));
      servidor.sinRed = false;
      useOfflineQueueStore.setState({ isOnline: true });
      await expect(useConsentimientoStore.getState().sincronizarPendiente()).resolves.toBe(true);

      expect(servidor.filas).toHaveLength(1);
      expect(servidor.filas[0]!.aceptado_at).toBe("2026-12-09T08:00:00.000Z");
      expect(useConsentimientoStore.getState().pendiente).toBe(false);

      // Reintento tras respuesta perdida: el duplicado (23505) cuenta como sincronizado.
      useConsentimientoStore.setState({ pendiente: true });
      await expect(useConsentimientoStore.getState().sincronizarPendiente()).resolves.toBe(true);
      expect(servidor.filas).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("GIVEN CONSENT_VERSION cambia WHEN el alumno vuelve a entrar THEN se le pide aceptar de nuevo", async () => {
    useConsentimientoStore.setState({
      registro: {
        id: "vieja",
        version: "2026-01-v0",
        aceptaTratamiento: true,
        aceptaDatosSalud: true,
        aceptadoAt: "2026-01-01T00:00:00.000Z",
        userAgent: null,
      },
    });
    servidor.filas = [{ ...fila({ id: "vieja", version: "2026-01-v0" }), user_id: ALUMNO }];
    await useConsentimientoStore.getState().verificar({ online: true });
    expect(render(<ConsentimientoDatos />)).toContain("consentimiento-pantalla");
    expect(
      render(<PainReportModal isOpen onClose={() => {}} onSavePainReport={() => {}} />),
    ).toContain("pain-report-sin-consentimiento");
  });

  it("la pantalla se monta en el layout del alumno junto al onboarding y el shell verifica tras rehidratar", () => {
    const layout = fs.readFileSync(path.join(ROOT, "src/app/(athlete)/athlete/layout.tsx"), "utf-8");
    expect(layout).toContain("<ConsentimientoDatos />");
    const shell = fs.readFileSync(path.join(ROOT, "src/components/athlete/athlete-shell.tsx"), "utf-8");
    expect(shell.indexOf("await activarUsuarioStorage(userId)")).toBeLessThan(
      shell.indexOf("useConsentimientoStore.getState().verificar"),
    );
    expect(shell).toContain("useConsentimientoStore.getState().sincronizarPendiente()");
  });
});
