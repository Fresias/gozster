/**
 * GOZS-1769 (spec GOZS-1762 §1, ADR-008): matriz de permisos de Studio por rol de organización.
 *
 * Lo que el rol no puede hacer **no se renderiza** (no se muestra gris). La base manda (RLS); la UI solo
 * refleja. Sin membresía de organización (antes del backfill GOZS-1764) Studio queda como hoy: modo
 * «sin organización», sin Equipo ni selector y con las acciones de siempre.
 */
export type RolOrganizacion = "HEAD_COACH" | "COACH" | "ALUMNO";

export interface ContextoOrg {
  esSuperadmin: boolean;
  /** Rol en su organización; `null` = sin membresía activa. */
  rol: RolOrganizacion | null;
  /** Solo COACH: el head coach le habilitó finanzas (solo lectura, solo sus alumnos). */
  veFinanzas: boolean;
}

export type AccesoFinanzas = "completo" | "lectura" | "ninguno";

export interface PermisosStudio {
  /** Modo multi-org activo (superadmin o miembro de una org). */
  multiOrg: boolean;
  verSelectorOrg: boolean;
  verEquipo: boolean;
  /** Invitar, cambiar rol, dar de baja, reasignar, switch Finanzas. */
  gestionarEquipo: boolean;
  /** Baja y edición de alumnos. */
  gestionarAlumnos: boolean;
  altaAlumno: boolean;
  finanzas: AccesoFinanzas;
  verAvisosAlta: boolean;
  /** Saltear la votación de baja de un head coach. */
  bajaDirectaHeadCoach: boolean;
  /** Interruptor «Catálogo de ejercicios» en Ajustes de la organización. */
  ajustesOrg: boolean;
  /** GOZS-1841: botón y panel «Plataforma» (solo superadmin). */
  verPlataforma: boolean;
}

export const CONTEXTO_SIN_ORG: ContextoOrg = { esSuperadmin: false, rol: null, veFinanzas: false };

export function permisosStudio(ctx: ContextoOrg): PermisosStudio {
  if (ctx.esSuperadmin) {
    return {
      multiOrg: true,
      verSelectorOrg: true,
      verEquipo: true,
      gestionarEquipo: true,
      gestionarAlumnos: true,
      altaAlumno: true,
      finanzas: "completo",
      verAvisosAlta: false,
      bajaDirectaHeadCoach: true,
      ajustesOrg: true,
      verPlataforma: true,
    };
  }
  if (ctx.rol === "HEAD_COACH") {
    return {
      multiOrg: true,
      verSelectorOrg: false,
      verEquipo: true,
      gestionarEquipo: true,
      gestionarAlumnos: true,
      altaAlumno: true,
      finanzas: "completo",
      verAvisosAlta: true,
      bajaDirectaHeadCoach: false,
      ajustesOrg: false,
      verPlataforma: false,
    };
  }
  if (ctx.rol === "COACH") {
    return {
      multiOrg: true,
      verSelectorOrg: false,
      verEquipo: false,
      gestionarEquipo: false,
      gestionarAlumnos: false,
      altaAlumno: true,
      finanzas: ctx.veFinanzas ? "lectura" : "ninguno",
      verAvisosAlta: false,
      bajaDirectaHeadCoach: false,
      ajustesOrg: false,
      verPlataforma: false,
    };
  }
  // Sin membresía (o ALUMNO, que no entra a Studio): Studio como antes de multi-org.
  return {
    multiOrg: false,
    verSelectorOrg: false,
    verEquipo: false,
    gestionarEquipo: false,
    gestionarAlumnos: true,
    altaAlumno: true,
    finanzas: "completo",
    verAvisosAlta: false,
    bajaDirectaHeadCoach: false,
    ajustesOrg: false,
    verPlataforma: false,
  };
}

/** Secciones de Studio que el rol no ve (spec §1: Equipo para COACH; Cobros sin finanzas). */
export function seccionOcultaPorPermisos(id: string, p: PermisosStudio): boolean {
  if (id === "equipo") return !p.verEquipo;
  if (id === "plataforma") return !p.verPlataforma;
  if (id === "cobros") return p.finanzas === "ninguno";
  return false;
}

/** La baja de un head coach solo se ofrece si la org no queda sin head coach. */
export function puedeDarDeBajaHeadCoach(headCoachesActivos: number): boolean {
  return headCoachesActivos > 1;
}
