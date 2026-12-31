import fs from "node:fs";
import path from "node:path";

const DIR = path.resolve(__dirname, "../../components/coach");

/**
 * Archivos en que se partió la ficha del alumno (etapa 6). Solo los que salieron de `student-detail.tsx`: las
 * islas y los paneles que ya existían no van, para que una aserción de texto no se cumpla gracias a ellos.
 */
export const ARCHIVOS_FICHA: readonly string[] = [
  "student-detail.tsx",
  "student-detail/actividad-ficha.ts",
  "student-detail/cabecera-ficha.tsx",
  "student-detail/carga-ficha-contexto.ts",
  "student-detail/cascada-ficha.ts",
  "student-detail/chat-responsable-card.tsx",
  "student-detail/configurar-islas-dialog.tsx",
  "student-detail/contratacion-panel.tsx",
  "student-detail/cuestionario-card.tsx",
  "student-detail/dialogos-cobro-ficha.tsx",
  "student-detail/historial-pagos-card.tsx",
  "student-detail/insignias-ficha.tsx",
  "student-detail/nivel-vista-card.tsx",
  "student-detail/rutina-pestanas.tsx",
  "student-detail/suscripcion-card.tsx",
  "student-detail/use-bloques-ficha.ts",
  "student-detail/use-canvas-ficha.ts",
  "student-detail/use-carga-ficha.ts",
  "student-detail/use-chat-ficha.ts",
  "student-detail/use-dolor-ficha.ts",
  "student-detail/use-equipo-ficha.ts",
  "student-detail/use-ficha-finanzas.ts",
  "student-detail/use-nivel-vista-ficha.ts",
];

/** Rutas absolutas de `ARCHIVOS_FICHA`. */
export const rutasFicha = (): string[] => ARCHIVOS_FICHA.map((archivo) => path.join(DIR, archivo));

/** Fuente completa de la ficha (sin las islas), para specs que inspeccionan el código como texto. */
export const fuenteFicha = (): string => rutasFicha().map((ruta) => fs.readFileSync(ruta, "utf-8")).join("\n");
