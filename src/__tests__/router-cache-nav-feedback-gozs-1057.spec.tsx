import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";

type CapturedLink = {
  href: string;
  prefetch: boolean | "auto" | null | undefined;
};

const capturedLinks: CapturedLink[] = [];
let mockPathname = "/studio";
let mockPendingHref: string | null = null;

const MockLinkHrefContext = React.createContext<string | null>(null);

vi.mock("next/link", () => ({
  default: function MockLink({
    href,
    prefetch,
    children,
    ...rest
  }: {
    href: string | { pathname?: string };
    prefetch?: boolean | "auto" | null;
    children?: React.ReactNode;
    [key: string]: unknown;
  }) {
    const resolvedHref = typeof href === "string" ? href : (href?.pathname ?? "");
    capturedLinks.push({ href: resolvedHref, prefetch });
    return React.createElement(
      MockLinkHrefContext.Provider,
      { value: resolvedHref },
      React.createElement("a", { href: resolvedHref, ...rest }, children),
    );
  },
  useLinkStatus: () => {
    const href = React.useContext(MockLinkHrefContext);
    return {
      pending: mockPendingHref !== null && (mockPendingHref === "*" || mockPendingHref === href),
    };
  },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(globalThis.location?.search ?? ""),
  usePathname: () => mockPathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({}),
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: "coach-test-id", email: "coach@gozster.test" } },
      }),
      onAuthStateChange: vi
        .fn()
        .mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

import { StudioShell } from "@/components/coach/studio-shell";
import { AthleteBottomNav } from "@/components/athlete/athlete-bottom-nav";
import { useCoachStudioStore } from "@/store/use-coach-studio";

const DYNAMIC_STUDIO_ROUTES = [
  "/studio",
  "/studio/alumnos", // GOZS-1502: «Alumnos» es la Gestión de alumnos
  "/studio/rutinas",
  "/studio/agenda",
  "/studio/ranking-funcional",
  "/studio/cobros",
  "/studio/dashboard",
  "/studio/auditoria",
] as const;

const STATIC_PREFETCH_ROUTES = ["/studio/documentacion", "/athlete"] as const;

describe("GOZS-1057 (Refs #795): Fase 1 — staleTimes.static, prefetch={false} sidebar Studio y useLinkStatus", () => {
  beforeEach(() => {
    capturedLinks.length = 0;
    mockPathname = "/studio";
    mockPendingHref = null;
    useCoachStudioStore.setState({
      alumnos: [],
    });
  });

  describe("1. next.config.ts — Router Cache staleTimes", () => {
    it("define experimental.staleTimes exactamente con { static: 1800, dynamic: 0 }", () => {
      expect(nextConfig.experimental?.staleTimes).toEqual({
        static: 1800,
        dynamic: 0,
      });
      // Invariante crítica: dynamic nunca debe ser > 0 para evitar datos obsoletos en Coach Studio.
      expect(nextConfig.experimental?.staleTimes?.dynamic).toBe(0);
    });
  });

  describe("2. StudioShell — prefetch={false} en rutas dinámicas y prefetch habilitado en rutas estáticas", () => {
    it("pasa prefetch={false} en todos los <Link> dinámicos renderizados y mantiene prefetch en /studio/documentacion y /athlete", () => {
      renderToStaticMarkup(
        <StudioShell>
          <div>Contenido</div>
        </StudioShell>,
      );

      for (const route of DYNAMIC_STUDIO_ROUTES) {
        const matching = capturedLinks.filter((l) => l.href === route);
        expect(matching.length, `Se esperaba al menos un Link para ${route}`).toBeGreaterThan(0);
        for (const link of matching) {
          expect(link.prefetch, `Link dinámico ${route} debe pasar prefetch={false}`).toBe(false);
        }
      }

      for (const route of STATIC_PREFETCH_ROUTES) {
        const matching = capturedLinks.filter((l) => l.href === route);
        expect(matching.length, `Se esperaba al menos un Link para ${route}`).toBeGreaterThan(0);
        for (const link of matching) {
          expect(
            link.prefetch,
            `Link estático ${route} debe mantener prefetch habilitado`,
          ).not.toBe(false);
        }
      }
    });

    it("también aplica prefetch={false} en los <Link> dinámicos del menú móvil (Sheet) y conserva prefetch en rutas estáticas", () => {
      const shellSource = fs.readFileSync(
        path.resolve(__dirname, "../components/coach/studio-shell.tsx"),
        "utf-8",
      );
      const linkTags = Array.from(shellSource.matchAll(/<Link\b[\s\S]*?>/g), (m) => m[0]);

      for (const route of DYNAMIC_STUDIO_ROUTES) {
        const matchingTags = linkTags.filter((tag) => tag.includes(`href="${route}"`));
        expect(matchingTags.length, `Se esperaban tags <Link> para ${route}`).toBeGreaterThan(0);
        for (const tag of matchingTags) {
          expect(tag, `Todos los <Link href="${route}"> deben incluir prefetch={false}`).toContain(
            "prefetch={false}",
          );
        }
      }

      for (const route of STATIC_PREFETCH_ROUTES) {
        const matchingTags = linkTags.filter((tag) => tag.includes(`href="${route}"`));
        expect(matchingTags.length, `Se esperaban tags <Link> para ${route}`).toBeGreaterThan(0);
        for (const tag of matchingTags) {
          expect(
            tag,
            `Los <Link href="${route}"> no deben desactivar prefetch`,
          ).not.toContain("prefetch={false}");
        }
      }
    });
  });

  describe("3. Feedback visual inmediato con useLinkStatus", () => {
    it("AthleteBottomNav muestra estado inactivo cuando pending=false y feedback instantáneo cuando pending=true", () => {
      mockPathname = "/athlete";
      mockPendingHref = null;
      const idleHtml = renderToStaticMarkup(<AthleteBottomNav />);

      expect(idleHtml).toContain('data-testid="nav-inferior"');
      expect(idleHtml).toContain('class="a-bnav"');
      expect(idleHtml).toContain('class="a-ni"');
      expect(idleHtml).toContain('aria-current="page"');
      expect(idleHtml).not.toContain('data-pending="true"');
      expect(idleHtml).not.toContain('aria-busy="true"');
      expect(idleHtml).not.toContain('data-testid="athlete-nav-pending-spinner"');

      // Al tocar "Historial", ese ítem marca pending inmediatamente a 0 ms
      mockPendingHref = "/athlete/historial";
      const pendingHtml = renderToStaticMarkup(<AthleteBottomNav />);

      expect(pendingHtml).toContain('data-testid="nav-inferior"');
      expect(pendingHtml).toContain('aria-current="page"');
      expect(pendingHtml).toContain('data-pending="true"');
      expect(pendingHtml).toContain('aria-busy="true"');
      expect(pendingHtml).toContain('data-testid="athlete-nav-pending-spinner"');
      expect((pendingHtml.match(/data-pending="true"/g) ?? []).length).toBe(1);
    });

    it("StudioShell muestra estado inactivo cuando pending=false y feedback instantáneo cuando pending=true", () => {
      mockPathname = "/studio";
      mockPendingHref = null;
      const idleHtml = renderToStaticMarkup(
        <StudioShell>
          <div>Contenido</div>
        </StudioShell>,
      );

      expect(idleHtml).toContain('data-testid="sidebar-routine-builder-btn"');
      expect(idleHtml).toContain('data-testid="sidebar-documentacion-link"');
      expect(idleHtml).toContain('data-testid="studio-mobile-bottom-nav"');
      expect(idleHtml).not.toContain('data-pending="true"');
      expect(idleHtml).not.toContain('aria-busy="true"');
      expect(idleHtml).not.toContain('data-testid="studio-nav-pending-spinner"');

      mockPendingHref = "/studio/rutinas";
      const pendingHtml = renderToStaticMarkup(
        <StudioShell>
          <div>Contenido</div>
        </StudioShell>,
      );

      expect(pendingHtml).toContain('data-testid="sidebar-routine-builder-btn"');
      expect(pendingHtml).toContain('data-pending="true"');
      expect(pendingHtml).toContain('aria-busy="true"');
      expect(pendingHtml).toContain('data-testid="studio-nav-pending-spinner"');
      expect((pendingHtml.match(/data-pending="true"/g) ?? []).length).toBe(1);
    });
  });
});
