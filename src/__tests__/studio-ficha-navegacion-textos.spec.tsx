import { fuentePantalla } from "@/__tests__/helpers/fuente-pantallas";
import fs from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (importOriginal) => {
  const mod = await importOriginal<typeof import("react")>();
  return { ...mod, startTransition: (fn: () => void) => fn(), addTransitionType: () => {} };
});

import { DocumentacionPagina } from "@/components/coach/documentacion/documentacion-view";
import { IslaActivityFeed, type ActivityFeedItem } from "@/components/coach/student-detail/islas";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { resolverEstadoCuotaDirectorio } from "@/lib/estado-cuota-directorio";
import * as fichaUrl from "@/lib/ficha-en-url";
import { generateWhatsAppReactivationUrl } from "@/lib/strength-metrics";
import { nombreCampoLegible, resumirCambio } from "@/services/auditoria-service";

const raiz = path.resolve(__dirname, "..");
const fuente = (r: string) => fs.readFileSync(path.join(raiz, r), "utf8");
const nada = () => {};

function ventana(href: string, scrollY = 0) {
  const w = {
    location: new URL(href),
    scrollY,
    history: {
      pushState: (_s: unknown, _t: string, destino: string) => {
        w.location = new URL(destino, w.location.origin);
      },
    },
  };
  vi.stubGlobal("window", w);
  return w;
}

describe("Ficha · volver a Alumnos", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("la miga vuelve a Alumnos con sus filtros y, al tener filas, a su posición (una sola vez)", () => {
    const w = ventana("http://localhost/studio/alumnos?estado=inactivos", 480);
    fichaUrl.anotarOrigenFicha();
    w.location = new URL("http://localhost/studio?alumno=a1");
    w.scrollY = 0;
    const push = vi.fn((u: string, _o?: { scroll: boolean }) => void (w.location = new URL(u, w.location.origin)));
    fichaUrl.irAAlumnosDesdeFicha(push);
    expect(push).toHaveBeenCalledExactlyOnceWith("/studio/alumnos?estado=inactivos", { scroll: false });
    expect(fichaUrl.tomarScrollAlumnos()).toBe(480);
    expect(fichaUrl.tomarScrollAlumnos()).toBeNull();
  });

  it("abierta desde Inicio: la miga va a Alumnos y «Volver», a Inicio", () => {
    const w = ventana("http://localhost/studio");
    fichaUrl.abrirFichaEnUrl("a1");
    const push = vi.fn();
    fichaUrl.volverDeFicha(push);
    expect(push).not.toHaveBeenCalled();
    expect(w.location.pathname + w.location.search).toBe("/studio");

    fichaUrl.abrirFichaEnUrl("a1");
    fichaUrl.irAAlumnosDesdeFicha(push);
    expect(push.mock.calls[0]![0]).toMatch(/^\/studio\/alumnos/);
    w.location = new URL("http://localhost/studio/cobros");
    expect(fichaUrl.tomarScrollAlumnos()).toBeNull();
  });

  it("el armazón no usa «Breadcrumb» ni un correo de ejemplo", () => {
    const shell = fuentePantalla("studio-shell.tsx");
    expect(shell).toContain('aria-label="Ruta de navegación"');
    expect(shell).not.toContain("Breadcrumb");
    expect(shell).not.toMatch(/[\w.]+@gozster/);
  });
});

const alumno = {
  id: "a1",
  nombre_completo: "Abril Figueroa",
  email: "abril@example.test",
  telefono: "1100000000",
  rol: "ALUMNO",
  estado_membresia: "ACTIVA",
  estado_cuenta: "ACTIVO",
  created_at: "2026-07-01T10:00:00Z",
  updated_at: "2026-07-01T10:00:00Z",
} as unknown as StudentDetailProps["alumno"];

const props: StudentDetailProps = {
  alumno,
  activeTab: "rutina_actual",
  onTabChange: nada,
  onBack: nada,
  rutinaActiva: null,
  historialPlanes: [],
  dias: [],
  ejerciciosEnRutina: [],
  ejerciciosCatalogo: [],
  onOpenHistoricalLoads: nada,
  onClonarUltimaRutina: async () => null,
  isOffline: false,
  onOpenChat: nada,
};

describe("Ficha · WhatsApp", () => {
  const texto = (daysInactive?: number) =>
    decodeURIComponent(generateWhatsAppReactivationUrl({ phone: "11", studentName: "Abril", daysInactive }));

  it("sin dato, o si entrenó hoy o ayer, no menciona días", () => {
    for (const d of [undefined, 0, 1]) expect(texto(d)).not.toMatch(/\d+ días|pasaron/);
    expect(texto(9)).toContain("pasaron 9 días");
  });

  it("la cabecera usa la última sesión real y no un número fijo", () => {
    const cabecera = fuente("components/coach/student-detail/cabecera-ficha.tsx");
    expect(cabecera).not.toMatch(/daysInactive:.*\?\s*4\s*:\s*8/);
    expect(cabecera).toContain("alumno.ultimo_entreno_at");
  });
});

describe("Ficha · una función, un nombre", () => {
  it("el menú y la cabecera hablan de paneles, no de islas", () => {
    const html = renderToStaticMarkup(<StudentDetail {...props} headerMenuOpen onPreviewAthlete={nada} />);
    const visible = [html.replace(/<[^>]+>/g, " "), ...[...html.matchAll(/(?:aria-label|title)="([^"]*)"/g)].map((m) => m[1]!)].join(" ");
    expect(visible).not.toMatch(/\bislas?\b/i);
    expect(visible).toContain("Personalizar paneles");
    expect(visible).toContain("Ver como alumno");
    expect(fuentePantalla("coach-studio-view.tsx") + fuente("components/coach/athlete-preview-modal.tsx")).not.toContain("Vista previa de");
  });

  it("la configuración de paneles dice que cambia la ficha del coach", () => {
    expect(fuente("components/coach/student-detail/configurar-islas-dialog.tsx")).not.toContain("vista del alumno");
    expect(fuente("components/coach/student-detail.tsx")).not.toContain("en este dispositivo");
  });
});

describe("Ficha · «Ver toda la actividad»", () => {
  const items: ActivityFeedItem[] = Array.from({ length: 6 }, (_, i) => ({
    id: `s${i}`, tipo: "sesion", titulo: "Sesión registrada", detalle: "3 series", fechaGrupo: "ANTERIORES", horaOFecha: "1 ago",
  }));
  const base = { isCollapsed: true, onToggleCollapse: nada, isRailCollapsed: false, onToggleRail: nada, items };

  it("con páginas sin traer no dice que esos son todos los eventos", () => {
    const parcial = renderToStaticMarkup(<IslaActivityFeed {...base} hayMas onCargarMas={nada} />);
    expect(parcial).toContain("últimos 6 eventos");
    expect(renderToStaticMarkup(<IslaActivityFeed {...base} />)).toContain("6 eventos registrados");
  });
});

describe("Cuota · respaldo por la fecha del perfil", () => {
  it("«Por vencer» empieza 5 días antes, como dice el glosario", () => {
    const ahora = Date.parse("2026-12-10T00:00:00Z");
    const estado = (fecha: string) =>
      resolverEstadoCuotaDirectorio({ id: "a1", fecha_vencimiento_cuota: fecha, estado_membresia: "ACTIVA" }, null, null, ahora);
    expect([estado("2026-12-16"), estado("2026-12-15"), estado("2026-12-09")]).toEqual(["AL_DIA", "PENDIENTE", "VENCIDA"]);
  });
});

describe("Historial de cambios · nombres en lugar de ids", () => {
  const ANA = "11111111-1111-4111-8111-111111111111";
  const OTRO = "22222222-2222-4222-8222-222222222222";

  it("un `_id` se lee con su nombre; sin nombre, un texto claro; el id de la fila no se muestra", () => {
    const campos = resumirCambio({ id: "x", responsable_id: OTRO }, { id: "y", responsable_id: ANA }, new Map([[ANA, "Ana Paz"]]));
    expect(campos).toEqual([{ campo: "responsable_id", antes: "Nombre no disponible", despues: "Ana Paz" }]);
    expect(nombreCampoLegible(campos[0]!.campo)).toBe("Responsable");
    expect(resumirCambio(null, { responsable_id: null, alumno_id: ANA })).toEqual([
      { campo: "alumno_id", antes: "—", despues: "Nombre no disponible" },
    ]);
    expect(JSON.stringify(resumirCambio(null, { asignacion: { profesor: ANA } }, new Map([[ANA, "Ana Paz"]])))).toContain("Ana Paz");
  });

  it("un cambio de precio del plan muestra el arancel y no el id del precio", () => {
    expect(resumirCambio({ precio_pactado: 25000 }, { precio_pactado: 27500, precio_id: ANA })).toEqual([
      { campo: "precio_pactado", antes: "$25.000", despues: "$27.500" },
    ]);
  });
});

describe("Documentación · dice lo que hace la app", () => {
  const visible = () => renderToStaticMarkup(<DocumentacionPagina />).replace(/<[^>]+>/g, " ");

  it("usa los rótulos de la pantalla y no explica lo que no está", () => {
    const t = visible();
    expect(t).toContain("Al día");
    expect(t).not.toMatch(/\bvigente:/i);
    expect(t).not.toMatch(/puntaje de salud/i);
    expect(t).not.toMatch(/\d%/);
    expect(t).not.toMatch(/único que ve los montos|Solo lo ve el dueño/);
    expect(t).toMatch(/permiso para ver dinero/);
  });

  it("el cambio de precio cuenta la regla que aplica la base", () => {
    const sql = fs.readFileSync(path.resolve(raiz, "../supabase/migrations/20261231242000_aplicar_precios_vigentes.sql"), "utf8");
    expect(sql).toContain("round(p_arancel * p_nuevo / p_anterior, -2)");
    expect(sql).toContain("También cambia el arancel de quien está en pausa o de baja");
    const t = visible();
    expect(t).toContain("si vuelve, vuelve al precio de ese momento");
    expect(t).toMatch(/misma proporción, redondeado a \$100/);
    expect(t).toContain("$22.000"); // 20.000 × 27.500 / 25.000
    expect(t).not.toMatch(/no le cambia solo|editar el arancel/);
  });
});
