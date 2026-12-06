import * as fs from "node:fs";
import * as path from "node:path";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// SSR (React 19): leer el estado vigente del store en vez del snapshot inicial.
vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const real = actual.useCobrosStore;
  const hook = Object.assign(
    (selector?: (s: ReturnType<typeof real.getState>) => unknown) =>
      selector ? selector(real.getState()) : real.getState(),
    real,
  );
  return { ...actual, useCobrosStore: hook };
});

import {
  AltaExitosaResumen,
  CHIPS_ARANCEL_RAPIDO,
  InviteStudentModal,
  enfocarElementoFormulario,
  esMontoSuscripcionValido,
  obtenerCamposFaltantesAlta,
  type AltaExitosa,
} from "@/components/coach/invite-student-modal";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { useCobrosStore } from "@/store/use-cobros-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useChatStore } from "@/store/use-chat-store";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import type { Perfil } from "@/types/database.types";

const EMOJI_RE = /\p{Extended_Pictographic}/u;

const ALTA_COMPLETA: AltaExitosa = {
  alumno_id: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b",
  email: "atleta@gozster.test",
  password_temporal: "Temp-1106",
  email_enviado: false,
  mensaje: "Alumno creado. Ingresá en https://gozster.vercel.app/login.",
  actividades: [
    { actividad: "FUNCIONAL", veces_por_semana: 3, pase_libre: false },
    { actividad: "BOXEO", veces_por_semana: 2, pase_libre: false },
    { actividad: "RUTINAS", veces_por_semana: null, pase_libre: true },
  ],
  cobro_inicial: {
    monto: 50000,
    pagado: false,
    medio_pago: "TRANSFERENCIA",
  },
};

function extractElementTag(html: string, testId: string): string {
  const re = new RegExp(`<[a-z]+[^>]*data-testid="${testId}"[^>]*>`, "i");
  const match = html.match(re);
  expect(match, `debe renderizar elemento con data-testid="${testId}"`).not.toBeNull();
  return match![0];
}

describe("GOZS-1106: Coach Studio mobile-native — modal Alta de alumno", () => {
  beforeEach(() => {
    useCobrosStore.setState({ planes: [], isLiveMode: true });
  });

  it("GIVEN arancel vacío WHEN consulto campos faltantes THEN reporta Arancel mensual ($) y enfocarElementoFormulario enfoca el input", () => {
    const soloArancel = obtenerCamposFaltantesAlta(true, false);
    expect(soloArancel).toEqual([
      { id: "alta-monto-suscripcion", label: "Arancel mensual ($)" },
    ]);

    expect(obtenerCamposFaltantesAlta(false, false)).toEqual([
      { id: "alta-email", label: "Email" },
      { id: "alta-monto-suscripcion", label: "Arancel mensual ($)" },
    ]);
    expect(obtenerCamposFaltantesAlta(true, true)).toEqual([]);

    const focusSpy = vi.fn();
    const scrollSpy = vi.fn();
    expect(enfocarElementoFormulario({ focus: focusSpy, scrollIntoView: scrollSpy })).toBe(true);
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(enfocarElementoFormulario(null)).toBe(false);
  });

  it("GIVEN modal abierto sin arancel THEN muestra los 2 chips rápidos ($50.000 · Estándar y $0 · Beca o prueba) sin relajar validación", () => {
    const html = renderToStaticMarkup(
      <InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />,
    );

    expect(CHIPS_ARANCEL_RAPIDO.map((c) => [c.valor, c.etiqueta])).toEqual([
      ["50000", "$50.000 · Estándar"],
      ["0", "$0 · Beca o prueba"],
    ]);

    expect(html).toContain('data-testid="alta-monto-chip-estandar"');
    expect(html).toContain("$50.000 · Estándar");
    expect(html).toContain('data-testid="alta-monto-chip-beca"');
    expect(html).toContain("$0 · Beca o prueba");

    // Validación de negocio intacta: vacío o negativo sigue inválido, 50000 y 0 son válidos
    expect(esMontoSuscripcionValido("")).toBe(false);
    expect(esMontoSuscripcionValido("-1")).toBe(false);
    expect(esMontoSuscripcionValido("50000")).toBe(true);
    expect(esMontoSuscripcionValido("0")).toBe(true);

    // Footer sticky muestra aviso accionable con Arancel mensual ($)
    const footerHtml = html.slice(html.indexOf('data-testid="alta-modal-footer"'));
    expect(footerHtml).toContain('data-testid="alta-footer-faltantes-btn"');
    expect(footerHtml).toContain("Falta completar:");
    expect(footerHtml).toContain("Arancel mensual ($)");
  });

  it("GIVEN modal en móvil (390 px) THEN usa bottom sheet <= 92dvh con handle, overscroll-contain, footer sticky con safe-area, inputs 16px (text-base sm:text-sm) y toggles min-h-12", () => {
    const html = renderToStaticMarkup(
      <InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />,
    );

    const dialogTag = extractElementTag(html, "alta-alumno-dialog");
    expect(dialogTag).toContain("items-end");
    expect(dialogTag).toContain("sm:items-center");

    const sheetTag = extractElementTag(html, "alta-alumno-sheet");
    expect(sheetTag).toContain("max-h-[92dvh]");
    expect(sheetTag).toContain("rounded-t-3xl");
    expect(sheetTag).toContain("sm:rounded-xl");

    const handleTag = extractElementTag(html, "alta-sheet-handle");
    expect(handleTag).toContain("sm:hidden");

    const bodyTag = extractElementTag(html, "alta-modal-body");
    expect(bodyTag).toContain("overscroll-contain");
    expect(bodyTag).toContain("overflow-y-auto");

    // Footer sticky fuera del cuerpo scrolleable y con env(safe-area-inset-bottom)
    const footerTag = extractElementTag(html, "alta-modal-footer");
    expect(footerTag).toContain("shrink-0");
    expect(footerTag).toContain("env(safe-area-inset-bottom");

    // Inputs y selects del modal en text-base sm:text-sm (16px móvil anti-zoom iOS / 14px desktop)
    for (const testId of [
      "alta-email",
      "alta-nombre",
      "alta-telefono",
      "alta-sexo",
      "alta-peso",
      "alta-monto-suscripcion",
      "alta-medio-pago",
      "alta-nota-pago",
    ]) {
      const tag = extractElementTag(html, testId);
      expect(tag, `${testId} debe tener text-base`).toContain("text-base");
      expect(tag, `${testId} debe conservar sm:text-sm`).toContain("sm:text-sm");
    }

    // Toggles Pendiente / Pagó con min-h-12 en móvil
    const pendienteTag = extractElementTag(html, "alta-pago-pendiente");
    const pagadoTag = extractElementTag(html, "alta-pago-realizado");
    expect(pendienteTag).toContain("min-h-12");
    expect(pagadoTag).toContain("min-h-12");
  });

  it("GIVEN modal de alta y resumen exitoso THEN no contienen emojis Unicode en títulos, etiquetas ni botones", () => {
    const formHtml = renderToStaticMarkup(
      <InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />,
    );
    const successHtml = renderToStaticMarkup(<AltaExitosaResumen alta={ALTA_COMPLETA} />);
    const source = fs.readFileSync(
      path.resolve(__dirname, "../components/coach/invite-student-modal.tsx"),
      "utf8",
    );

    expect(EMOJI_RE.test(formHtml), "El formulario no debe renderizar emojis Unicode").toBe(false);
    expect(EMOJI_RE.test(successHtml), "AltaExitosaResumen no debe renderizar emojis Unicode").toBe(false);
    expect(EMOJI_RE.test(source), "invite-student-modal.tsx no debe contener emojis Unicode").toBe(false);

    // Verifica que usa iconos SVG inline (Lucide sin dependencia externa)
    expect(formHtml).toContain("<svg");
    expect(successHtml).toContain("<svg");
  });
});

describe("GOZS-1106: Ficha del alumno (student-detail.tsx) — inputs 16px y botones 48px solo en móvil", () => {
  const alumnoMock: Perfil = {
    ...MOCK_ALUMNOS[0]!,
    id: "alumno-test-1106",
    nombre_completo: "Sofía Morales",
    email: "sofia.morales@gozster.test",
    estado_membresia: "ACTIVA",
    created_at: "2026-07-01T10:00:00Z",
    updated_at: "2026-07-01T10:00:00Z",
    profesor_asignado_id: "coach-1",
    rol: "ALUMNO",
    fecha_baja: null,
  };

  const defaultProps: StudentDetailProps = {
    alumno: alumnoMock,
    activeTab: "rutina_actual",
    onTabChange: vi.fn(),
    onBack: vi.fn(),
    rutinaActiva: null,
    historialPlanes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejerciciosCatalogo: [],
    onOpenHistoricalLoads: vi.fn(),
    onClonarUltimaRutina: vi.fn().mockResolvedValue(null),
    isOffline: false,
    onOpenChat: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useChatStore.getState().resetToDefaults();
    useCoachStudioStore.setState({
      selectedAlumnoId: alumnoMock.id,
      chatAlumnoId: null,
      isChatOpen: false,
    });
  });

  it("GIVEN la ficha del alumno THEN inputs de membresía/cuotas usan text-base sm:text-xs (o sm:text-sm) y botones usan min-h-12 en móvil manteniendo densidad desktop", () => {
    const html = renderToStaticMarkup(<StudentDetail {...defaultProps} />);

    // Inputs y selects de membresía/cuotas y transferencia: 16px móvil / 12px desktop
    for (const testId of [
      "renovacion-medio",
      "renovacion-monto",
      "extension-fecha",
      "extension-motivo",
      "input-nota-pago",
      "student-transfer-target-select",
      "student-transfer-motivo-input",
    ]) {
      const tag = extractElementTag(html, testId);
      expect(tag, `${testId} debe tener text-base en móvil`).toContain("text-base");
      expect(tag, `${testId} debe preservar sm:text-xs en desktop`).toContain("sm:text-xs");
    }

    // Input monto en diálogo de pago: 16px móvil / 14px desktop
    const montoPagoTag = extractElementTag(html, "input-monto-pago");
    expect(montoPagoTag).toContain("text-base");
    expect(montoPagoTag).toContain("sm:text-sm");
    expect(montoPagoTag).toContain("min-h-12");

    // Botones táctiles >= 48px (min-h-12) en móvil con densidad desktop preservada
    for (const [testId, desktopClass] of [
      ["btn-registrar-pago", "sm:min-h-11"],
      ["btn-asignar-nuevo-plan", "sm:h-8"],
      ["renovacion-confirmar", "sm:min-h-11"],
      ["extension-confirmar", "sm:min-h-11"],
      ["btn-cancelar-pago", "sm:min-h-11"],
      ["btn-confirmar-pago", "sm:min-h-11"],
      ["open-student-chat-btn", "sm:min-h-9"],
      ["student-transfer-confirm-btn", "sm:min-h-11"],
    ] as const) {
      const tag = extractElementTag(html, testId);
      expect(tag, `${testId} debe tener min-h-12 en móvil`).toContain("min-h-12");
      expect(tag, `${testId} debe preservar ${desktopClass} en desktop`).toContain(desktopClass);
    }
  });
});
