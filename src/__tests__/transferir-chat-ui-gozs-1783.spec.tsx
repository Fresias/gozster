import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Specs SSR (React 19): los hooks de Zustand leen `getState()` (AGENTS.md).
vi.mock("@/store/use-organizacion", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-organizacion")>();
  return { ...mod, usePermisosStudio: () => mod.permisosDe(mod.useOrganizacion.getState()) };
});

import { CONTEXTO_SIN_ORG, type RolOrganizacion } from "@/lib/permisos-org";
import { useOrganizacion } from "@/store/use-organizacion";
import { ChatResponsableCard } from "@/components/coach/student-detail/chat-responsable-card";
import type { ChatFicha } from "@/components/coach/student-detail/use-chat-ficha";
import type { Perfil } from "@/types/database.types";

// GOZS-1783: en la transferencia del chat, al COACH no se le ofrece reasignar al alumno; al head coach sí.

const alumno = { id: "al-1", nombre_completo: "Lucía Paz", profesor_apoyo_id: null } as unknown as Perfil;

const chat = {
  isLiveDatabase: true,
  isLiveStudent: true,
  chatConv: { responsable_nombre: "Nico G.", estado: "ABIERTA", unreadCount: 0 },
  availableTransferCoaches: [{ id: "co-2", nombre: "Marcos R.", rol: "ENTRENADOR" }],
  transferTargetCoachId: "co-2",
  setTransferTargetCoachId: () => {},
  transferMotivo: "",
  setTransferMotivo: () => {},
  isTransferring: false,
  transferSuccess: null,
  transferError: null,
  handleTransferirConversacion: async () => {},
} as unknown as ChatFicha;

function renderComo(rol: RolOrganizacion | null, esSuperadmin = false) {
  useOrganizacion.setState({
    estado: "listo",
    contexto: { ...CONTEXTO_SIN_ORG, rol, esSuperadmin, organizacionId: "org-gozs", organizacionNombre: "GOZS" },
  });
  const html = renderToStaticMarkup(
    <ChatResponsableCard alumno={alumno} alumnoConApoyo={alumno} chat={chat} chatActivePainAlert={undefined} />,
  );
  const nota = /data-testid="transfer-alcance-nota"[^>]*>([^<]*)</.exec(html)?.[1] ?? "";
  return { html, nota };
}

beforeEach(() => {
  useOrganizacion.setState(useOrganizacion.getInitialState(), true);
});

describe("GOZS-1783 · transferencia del chat por rol", () => {
  it("COACH: ve la transferencia del chat pero no la reasignación del alumno", () => {
    const { html, nota } = renderComo("COACH");
    expect(html).toContain('data-testid="student-transfer-confirm-btn"');
    expect(nota).toContain("el alumno conserva su profesor asignado");
    expect(nota).not.toMatch(/pasa a ser el profesor asignado/);
  });

  it("HEAD_COACH: ve que transferir a un coach también reasigna al alumno", () => {
    const { nota } = renderComo("HEAD_COACH");
    expect(nota).toContain("también pasa a ser el profesor asignado del alumno");
    expect(nota).not.toMatch(/conserva su profesor asignado/);
  });

  it("superadmin: igual que el head coach", () => {
    const { nota } = renderComo(null, true);
    expect(nota).toContain("también pasa a ser el profesor asignado del alumno");
  });
});
