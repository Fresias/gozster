import type * as React from "react";
import {
  BarChart3,
  BookOpen,
  Calendar,
  CreditCard,
  Dumbbell,
  FileText,
  History,
  Home,
  Trophy,
  Users,
} from "@/components/ui/icons-iniciales";
import { seccionOcultaPorPermisos, type PermisosStudio } from "@/lib/permisos-org";

/** GOZS-1841: ruta del panel del superadmin. Vive acá (y no en `lib/plataforma`) para no sumar ese módulo al JS inicial. */
export const RUTA_PLATAFORMA = "/studio/plataforma";

/**
 * Registro único de las secciones de `/studio`: ruta, rótulo, grupo, ícono y título. De acá salen la barra
 * lateral, el riel de vidrio, la barra inferior y la hoja «Más» del celular, el nombre de la barra superior y
 * el de la pestaña del navegador (las páginas lo usan en su `metadata`). Una sección nueva se agrega solo acá.
 */
export const GRUPOS_STUDIO = ["Alumnos", "Operación", "Negocio"] as const;
export type GrupoStudio = (typeof GRUPOS_STUDIO)[number];

export type IdSeccionStudio =
  | "inicio"
  | "alumnos"
  | "rutinas"
  | "ejercicios"
  | "agenda"
  | "ranking"
  | "cobros"
  | "metricas"
  | "documentacion"
  | "auditoria"
  | "equipo";

export interface SeccionStudio {
  id: IdSeccionStudio;
  ruta: string;
  /** Nombre en la navegación, en la barra superior y en la pestaña del navegador. */
  rotulo: string;
  grupo: GrupoStudio;
  icono: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  /** `data-testid` en la barra lateral y en el riel. */
  testId?: string;
  /** Va en la barra inferior del celular; el resto, en la hoja «Más». */
  enBarraInferior?: boolean;
  /** Otras rutas de la misma sección: la marcan como activa. */
  otrasRutas?: readonly string[];
}

export const SECCIONES_STUDIO: readonly SeccionStudio[] = [
  { id: "inicio", ruta: "/studio", rotulo: "Inicio", grupo: "Alumnos", icono: Home, enBarraInferior: true },
  { id: "alumnos", ruta: "/studio/alumnos", rotulo: "Alumnos", grupo: "Alumnos", icono: Users, enBarraInferior: true },
  { id: "rutinas", ruta: "/studio/rutinas", rotulo: "Rutinas", grupo: "Alumnos", icono: Dumbbell, testId: "sidebar-routine-builder-btn" },
  { id: "ejercicios", ruta: "/studio/ejercicios", rotulo: "Ejercicios", grupo: "Alumnos", icono: BookOpen, testId: "sidebar-ejercicios-link" },
  { id: "agenda", ruta: "/studio/agenda", rotulo: "Agenda", grupo: "Operación", icono: Calendar, enBarraInferior: true },
  { id: "ranking", ruta: "/studio/ranking-funcional", rotulo: "Ranking", grupo: "Operación", icono: Trophy, testId: "sidebar-ranking-link" },
  // GOZS-1769: solo superadmin y head coach (`seccionesVisibles`); el COACH no la ve.
  { id: "equipo", ruta: "/studio/equipo", rotulo: "Equipo", grupo: "Operación", icono: Users, testId: "sidebar-equipo-link" },
  {
    id: "cobros",
    ruta: "/studio/cobros",
    rotulo: "Cobros",
    grupo: "Negocio",
    icono: CreditCard,
    testId: "sidebar-cobros-link",
    // La vista Ingresos de Cobros tiene su propia dirección.
    otrasRutas: ["/studio/ingresos"],
  },
  { id: "metricas", ruta: "/studio/dashboard", rotulo: "Métricas", grupo: "Negocio", icono: BarChart3, testId: "sidebar-metricas-link" },
  { id: "documentacion", ruta: "/studio/documentacion", rotulo: "Documentación", grupo: "Negocio", icono: FileText, testId: "sidebar-documentacion-link" },
  { id: "auditoria", ruta: "/studio/auditoria", rotulo: "Historial de cambios", grupo: "Negocio", icono: History, testId: "sidebar-auditoria-link" },
];

/** GOZS-1769: secciones que el rol ve (spec GOZS-1762 §1: lo que no puede, no se renderiza). */
export const seccionesVisibles = (p: PermisosStudio): readonly SeccionStudio[] => {
  const visibles = SECCIONES_STUDIO.filter((s) => !seccionOcultaPorPermisos(s.id, p));
  return visibles.length === SECCIONES_STUDIO.length ? SECCIONES_STUDIO : visibles;
};

export const SUFIJO_PESTANA_STUDIO = "Coach Studio GOZSter";

/** Sección a la que pertenece una ruta, o undefined si no es de ninguna. */
export const seccionDeRuta = (ruta: string | null | undefined): SeccionStudio | undefined =>
  ruta ? SECCIONES_STUDIO.find((s) => s.ruta === ruta || s.otrasRutas?.includes(ruta)) : undefined;

export const tituloSeccionStudio = (ruta: string | null | undefined): string =>
  // GOZS-1841: Plataforma no es una sección de la nav (bloque aparte, solo superadmin) pero tiene título propio.
  seccionDeRuta(ruta)?.rotulo ?? (ruta?.startsWith(RUTA_PLATAFORMA) ? "Plataforma" : "Studio");

/** Título completo de la pestaña: «Cobros | Coach Studio GOZSter». */
export const tituloPestanaStudio = (ruta: string | null | undefined): string =>
  `${tituloSeccionStudio(ruta)} | ${SUFIJO_PESTANA_STUDIO}`;
