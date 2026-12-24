import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { IslaActivityFeed, type ActivityFeedItem } from "@/components/coach/student-detail/islas";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

/** La ficha trae solo las últimas sesiones: «Ver toda la actividad» tiene que poder llegar al resto. */
const items: ActivityFeedItem[] = Array.from({ length: 6 }, (_, i) => ({
  id: `s${i}`, tipo: "sesion", titulo: "Sesión registrada", detalle: `${i} series`, fechaGrupo: "ANTERIORES", horaOFecha: "1 ago",
}));
const base = { isCollapsed: false, onToggleCollapse: () => {}, isRailCollapsed: false, onToggleRail: () => {}, items };

describe("Ficha · páginas de la actividad", () => {
  it("al ver todo, si quedan sesiones sin traer, «Ver más actividad» las pide", () => {
    const pedir = vi.fn();
    const r = render(<IslaActivityFeed {...base} hayMas onCargarMas={pedir} />);
    expect(r.queryByTestId("activity-feed-cargar-mas")).toBeNull();
    fireEvent.click(r.getByTestId("activity-feed-ver-todo"));
    fireEvent.click(r.getByTestId("activity-feed-cargar-mas"));
    expect(pedir).toHaveBeenCalledTimes(1);
  });

  it("sin páginas pendientes no ofrece más; si falla, avisa y deja reintentar", () => {
    const completo = render(<IslaActivityFeed {...base} />);
    fireEvent.click(completo.getByTestId("activity-feed-ver-todo"));
    expect(completo.queryByTestId("activity-feed-cargar-mas")).toBeNull();
    completo.unmount();

    const conError = render(<IslaActivityFeed {...base} hayMas errorMas onCargarMas={() => {}} />);
    fireEvent.click(conError.getByTestId("activity-feed-ver-todo"));
    expect(conError.getByTestId("activity-feed-error-mas").textContent).toContain("No pudimos traer más actividad.");
  });
});
