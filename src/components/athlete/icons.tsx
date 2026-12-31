/**
 * Íconos inline estilo Lucide (ISC/MIT), dibujados a mano como SVG.
 *
 * Regla Ponytail: el proyecto NO instala `lucide-react` (prohibido por
 * `bimodal-theme-toggle.spec.ts`). Reutilizamos la iconografía Lucide copiando
 * sólo los `path` necesarios, sin sumar dependencias al manifiesto.
 *
 * Todos heredan `currentColor` y el grosor de trazo de Lucide (viewBox 24x24).
 */
import * as React from "react";

type IconProps = React.SVGProps<SVGSVGElement>;

function Icon({ children, className, ...props }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.15"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
      {...props}
    >
      {children}
    </svg>
  );
}

export function TriangleAlert(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </Icon>
  );
}

export function Timer(props: IconProps) {
  return (
    <Icon {...props}>
      <line x1="10" x2="14" y1="2" y2="2" />
      <line x1="12" x2="15" y1="14" y2="11" />
      <circle cx="12" cy="14" r="8" />
    </Icon>
  );
}

export function Lightbulb(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" />
      <path d="M9 18h6" />
      <path d="M10 22h4" />
    </Icon>
  );
}

export function Flame(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
    </Icon>
  );
}

export function Clapperboard(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z" />
      <path d="m6.2 5.3 3.1 3.9" />
      <path d="m12.4 3.4 3.1 4" />
      <path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    </Icon>
  );
}

export function Video(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" />
      <rect x="2" y="6" width="14" height="12" rx="2" />
    </Icon>
  );
}

export function Dumbbell(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M14.4 14.4 9.6 9.6" />
      <path d="M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l-1.768 1.767a2 2 0 1 1 2.828 2.829z" />
      <path d="m21.5 21.5-1.4-1.4" />
      <path d="M3.9 3.9 2.5 2.5" />
      <path d="M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.828-2.829l2.828-2.828a2 2 0 1 1 2.829 2.828l1.767-1.768a2 2 0 1 1 2.829 2.829z" />
    </Icon>
  );
}

export function ClipboardList(props: IconProps) {
  return (
    <Icon {...props}>
      <rect width="8" height="4" x="8" y="2" rx="1" ry="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="M12 11h4" />
      <path d="M12 16h4" />
      <path d="M8 11h.01" />
      <path d="M8 16h.01" />
    </Icon>
  );
}

export function OctagonAlert(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 16h.01" />
      <path d="M12 8v4" />
      <path d="M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z" />
    </Icon>
  );
}

export function X(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Icon>
  );
}

export function Minus(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 12h14" />
    </Icon>
  );
}

export function Plus(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </Icon>
  );
}

export function Check(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M20 6 9 17l-5-5" />
    </Icon>
  );
}

export function CloudOff(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m2 2 20 20" />
      <path d="M5.782 5.782A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.307-.193" />
      <path d="M21.532 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7.008 7.008 0 0 0 10 5.07" />
    </Icon>
  );
}

export function Pencil(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
    </Icon>
  );
}

export function ArrowLeft(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m12 19-7-7 7-7" />
      <path d="M19 12H5" />
    </Icon>
  );
}

export function Play(props: IconProps) {
  return (
    <Icon {...props}>
      <polygon points="6 3 20 12 6 21 6 3" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function Pause(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </Icon>
  );
}

export function ArrowRightLeft(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m16 3 4 4-4 4" />
      <path d="M20 7H4" />
      <path d="m8 21-4-4 4-4" />
      <path d="M4 17h16" />
    </Icon>
  );
}

export function ChevronRight(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m9 18 6-6-6-6" />
    </Icon>
  );
}

export function ChevronLeft(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m15 18-6-6 6-6" />
    </Icon>
  );
}

export function RotateCcw(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </Icon>
  );
}

export function History(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l4 2" />
    </Icon>
  );
}

export function TrendingUp(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M16 7h6v6" />
      <path d="m22 7-8.5 8.5-5-5L2 17" />
    </Icon>
  );
}

export function Equal(props: IconProps) {
  return (
    <Icon {...props}>
      <line x1="5" x2="19" y1="9" y2="9" />
      <line x1="5" x2="19" y1="15" y2="15" />
    </Icon>
  );
}

export function Trophy(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
      <path d="M4 22h16" />
      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
      <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" fill="currentColor" fillOpacity={0.2} />
    </Icon>
  );
}

export function Settings(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </Icon>
  );
}

export function Trash2(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
      <line x1="10" x2="10" y1="11" y2="17" />
      <line x1="14" x2="14" y1="11" y2="17" />
    </Icon>
  );
}

export function ChevronDown(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m6 9 6 6 6-6" />
    </Icon>
  );
}

export function ChevronUp(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m18 15-6-6-6 6" />
    </Icon>
  );
}

export function Calendar(props: IconProps) {
  return (
    <Icon {...props}>
      <rect width="18" height="18" x="3" y="4" rx="2" ry="2" fill="currentColor" fillOpacity={0.2} />
      <line x1="16" x2="16" y1="2" y2="6" />
      <line x1="8" x2="8" y1="2" y2="6" />
      <line x1="3" x2="21" y1="10" y2="10" />
    </Icon>
  );
}

export function Lock(props: IconProps) {
  return (
    <Icon {...props}>
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" fill="currentColor" fillOpacity={0.2} />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </Icon>
  );
}

export function HelpCircle(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </Icon>
  );
}

export function Sun(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="4" fill="currentColor" fillOpacity={0.2} />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </Icon>
  );
}

export function Moon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" fill="currentColor" fillOpacity={0.2} />
    </Icon>
  );
}

export function LogOut(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
    </Icon>
  );
}

export function MessageSquare(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" fill="currentColor" fillOpacity={0.2} />
    </Icon>
  );
}

export function Download(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </Icon>
  );
}

export function Info(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </Icon>
  );
}

export function ArrowRight(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 12h14" />
      <path d="m13 5 7 7-7 7" />
    </Icon>
  );
}

export function Hourglass(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 2h12" />
      <path d="M6 22h12" />
      <path d="M7 2v4l5 6-5 6v4" />
      <path d="M17 2v4l-5 6 5 6v4" />
    </Icon>
  );
}

export function Copy(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
    </Icon>
  );
}

export function Smartphone(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="7" y="2" width="10" height="20" rx="2" />
      <path d="M11 18h2" />
    </Icon>
  );
}

export function Image(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="M21 15l-5-5L5 21" />
    </Icon>
  );
}

export function Link(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
      <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
    </Icon>
  );
}

export function ArrowUp(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 19V5" />
      <path d="M5 12l7-7 7 7" />
    </Icon>
  );
}

/** Avión horizontal sólido estilo iOS / SF Symbols para indicador offline. */
export function PlaneIos({ className, ...props }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
      {...props}
    >
      <path d="M22.2 12c0 .85-.85 1.45-2.1 1.45h-4.7l-4.2 7.55c-.2.35-.55.5-.95.5h-1.2c-.45 0-.75-.4-.6-.85L10.9 13.45H6.2l-2.1 2.75c-.15.2-.4.3-.65.3H2.4c-.35 0-.6-.35-.45-.7l1.35-3.8-1.35-3.8c-.15-.35.1-.7.45-.7h1.05c.25 0 .5.1.65.3l2.1 2.75h4.7L8.45 3.35c-.15-.45.15-.85.6-.85h1.2c.4 0 .75.15.95.5l4.2 7.55h4.7c1.25 0 2.1.6 2.1 1.45z" />
    </svg>
  );
}

/** Avión vertical sólido estilo Material airplanemode_active para Android. */
export function PlaneAndroid({ className, ...props }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
      {...props}
    >
      <path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" />
    </svg>
  );
}

import {
  DIAMOND_KEYFRAMES,
  DIAMOND_SPARK_PRESETS,
  SVG_PATHS_FLAMA,
  especificacionRacha,
  type CategoriaRacha,
  type NivelRachaFlama,
} from "@/lib/racha-flama";

export { especificacionRacha };
export type { CategoriaRacha, NivelRachaFlama };

/** Nivel visual de categoría (1=Hierro, 2=Bronce, 3=Oro, 4=Diamante) según semana de ciclo. */
export function nivelRachaFlama(semanas: number): NivelRachaFlama {
  return especificacionRacha(semanas).nivel;
}

export interface RachaFlamaProps extends IconProps {
  semanas: number;
  diamantes?: number;
  /** Cuando es true, renderiza el emblema Diamante fijo en máximo (52 sem · 12 chispas). */
  permanente?: boolean;
  /** Permite forzar el modo sin movimiento en SSR/tests. */
  reducedMotion?: boolean;
}

function usePrefersReducedMotion(override?: boolean): boolean {
  const [prefersReduced, setPrefersReduced] = React.useState(false);

  React.useEffect(() => {
    if (override !== undefined || typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPrefersReduced(mq.matches);
    update();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }
    return undefined;
  }, [override]);

  return override ?? prefersReduced;
}

function BarritasRacha({
  activas,
  animada,
  amplitud,
  duracionSeg,
  reduced,
}: {
  activas: number;
  animada: boolean;
  amplitud: number;
  duracionSeg: number | null;
  reduced: boolean;
}) {
  return (
    <>
      {[0, 1, 2, 3].map((i) => {
        const on = i < activas;
        const x0 = 2 + i * 5.25;
        const y0 = 20.4;
        const w0 = 4.25;
        const h0 = 2.4;
        const shouldBeat = !reduced && animada && on && i === activas - 1 && amplitud > 0 && duracionSeg !== null;

        if (!shouldBeat) {
          return (
            <rect
              key={i}
              x={x0}
              y={y0}
              width={w0}
              height={h0}
              rx={1.2}
              fill="currentColor"
              opacity={on ? undefined : 0.25}
            />
          );
        }

        const effDur = `${duracionSeg!.toFixed(2)}s`;
        const hPeak = Number((h0 + 1.3 * amplitud).toFixed(2));
        const wPeak = Number((w0 + 0.55 * amplitud).toFixed(2));
        const xPeak = Number((x0 - (wPeak - w0) / 2).toFixed(2));
        const yPeak = Number((21.6 - hPeak / 2).toFixed(2));
        const splineProps = {
          calcMode: "spline" as const,
          keyTimes: "0;0.5;1",
          keySplines: "0.4 0 0.2 1;0.4 0 0.2 1",
          dur: effDur,
          repeatCount: "indefinite" as const,
        };

        return (
          <rect key={i} x={x0} y={y0} width={w0} height={h0} rx={1.2} fill="currentColor">
            <animate attributeName="x" values={`${x0};${xPeak};${x0}`} {...splineProps} />
            <animate attributeName="y" values={`${y0};${yPeak};${y0}`} {...splineProps} />
            <animate attributeName="width" values={`${w0};${wPeak};${w0}`} {...splineProps} />
            <animate attributeName="height" values={`${h0};${hPeak};${h0}`} {...splineProps} />
            <animate attributeName="opacity" values="0.65;1;0.65" {...splineProps} />
          </rect>
        );
      })}
    </>
  );
}

function DiamanteCuerpo({
  uid,
  pct,
  fillY,
  reduced,
}: {
  uid: string;
  pct: number;
  fillY: number;
  reduced: boolean;
}) {
  const { OUTER, CORE, D2_TONGUE_L, D2_TONGUE_R, WAVE } = SVG_PATHS_FLAMA;

  if (reduced) {
    if (pct >= 100) {
      return (
        <>
          <path data-flame-part="left" d={D2_TONGUE_L} fill="var(--a-racha-tongue, #0284C7)" />
          <path data-flame-part="right" d={D2_TONGUE_R} fill="var(--a-racha-tongue, #0284C7)" />
          <path data-flame-part="main" d={OUTER} fill="currentColor" />
          <path data-flame-part="core" d={CORE} fill="var(--a-racha-core, #FFFFFF)" opacity={0.92} />
        </>
      );
    }
    return (
      <>
        <defs>
          <clipPath id={`${uid}-tl`}>
            <path d={D2_TONGUE_L} />
          </clipPath>
          <clipPath id={`${uid}-tr`}>
            <path d={D2_TONGUE_R} />
          </clipPath>
          <clipPath id={`${uid}-b`}>
            <path d={OUTER} />
          </clipPath>
        </defs>
        <path
          data-flame-part="left"
          d={D2_TONGUE_L}
          stroke="var(--a-racha-tongue, #0284C7)"
          strokeWidth={1.3}
          strokeLinejoin="round"
        />
        <path
          data-flame-part="right"
          d={D2_TONGUE_R}
          stroke="var(--a-racha-tongue, #0284C7)"
          strokeWidth={1.3}
          strokeLinejoin="round"
        />
        {pct > 0 && (
          <>
            <g clipPath={`url(#${uid}-tl)`}>
              <g className="a-racha-rise" style={{ "--h": `${fillY}px` } as React.CSSProperties}>
                <rect x={-2} y={0} width={28} height={28} fill="var(--a-racha-tongue, #0284C7)" />
              </g>
            </g>
            <g clipPath={`url(#${uid}-tr)`}>
              <g className="a-racha-rise" style={{ "--h": `${fillY}px` } as React.CSSProperties}>
                <rect x={-2} y={0} width={28} height={28} fill="var(--a-racha-tongue, #0284C7)" />
              </g>
            </g>
          </>
        )}
        <path
          data-flame-part="main"
          d={OUTER}
          fill="var(--a-racha-bg, #FFFFFF)"
          stroke="currentColor"
          strokeWidth={1.65}
          strokeLinejoin="round"
        />
        {pct > 0 && (
          <g clipPath={`url(#${uid}-b)`}>
            <g className="a-racha-rise" style={{ "--h": `${fillY}px` } as React.CSSProperties}>
              <rect x={-2} y={0} width={28} height={28} fill="currentColor" />
            </g>
            <path data-flame-part="core" d={CORE} fill="var(--a-racha-core, #FFFFFF)" opacity={0.58} />
          </g>
        )}
      </>
    );
  }

  if (pct >= 100) {
    return (
      <>
        <path data-flame-part="left" d={D2_TONGUE_L} fill="var(--a-racha-tongue, #0284C7)">
          <animate
            attributeName="d"
            dur={DIAMOND_KEYFRAMES.durLeft}
            repeatCount="indefinite"
            values={DIAMOND_KEYFRAMES.tongueL}
          />
        </path>
        <path data-flame-part="right" d={D2_TONGUE_R} fill="var(--a-racha-tongue, #0284C7)">
          <animate
            attributeName="d"
            dur={DIAMOND_KEYFRAMES.durRight}
            repeatCount="indefinite"
            values={DIAMOND_KEYFRAMES.tongueR}
          />
        </path>
        <path data-flame-part="main" d={OUTER} fill="currentColor">
          <animate
            attributeName="d"
            dur={DIAMOND_KEYFRAMES.durMain}
            repeatCount="indefinite"
            values={DIAMOND_KEYFRAMES.outer}
          />
        </path>
        <path data-flame-part="core" d={CORE} fill="var(--a-racha-core, #FFFFFF)" opacity={0.92}>
          <animate
            attributeName="d"
            dur={DIAMOND_KEYFRAMES.durMain}
            repeatCount="indefinite"
            values={DIAMOND_KEYFRAMES.core}
          />
        </path>
      </>
    );
  }

  return (
    <>
      <defs>
        <clipPath id={`${uid}-tl`}>
          <path d={D2_TONGUE_L}>
            <animate
              attributeName="d"
              dur={DIAMOND_KEYFRAMES.durLeft}
              repeatCount="indefinite"
              values={DIAMOND_KEYFRAMES.tongueL}
            />
          </path>
        </clipPath>
        <clipPath id={`${uid}-tr`}>
          <path d={D2_TONGUE_R}>
            <animate
              attributeName="d"
              dur={DIAMOND_KEYFRAMES.durRight}
              repeatCount="indefinite"
              values={DIAMOND_KEYFRAMES.tongueR}
            />
          </path>
        </clipPath>
        <clipPath id={`${uid}-b`}>
          <path d={OUTER}>
            <animate
              attributeName="d"
              dur={DIAMOND_KEYFRAMES.durMain}
              repeatCount="indefinite"
              values={DIAMOND_KEYFRAMES.outer}
            />
          </path>
        </clipPath>
      </defs>
      <path
        data-flame-part="left"
        d={D2_TONGUE_L}
        stroke="var(--a-racha-tongue, #0284C7)"
        strokeWidth={1.3}
        strokeLinejoin="round"
      >
        <animate
          attributeName="d"
          dur={DIAMOND_KEYFRAMES.durLeft}
          repeatCount="indefinite"
          values={DIAMOND_KEYFRAMES.tongueL}
        />
      </path>
      <path
        data-flame-part="right"
        d={D2_TONGUE_R}
        stroke="var(--a-racha-tongue, #0284C7)"
        strokeWidth={1.3}
        strokeLinejoin="round"
      >
        <animate
          attributeName="d"
          dur={DIAMOND_KEYFRAMES.durRight}
          repeatCount="indefinite"
          values={DIAMOND_KEYFRAMES.tongueR}
        />
      </path>
      {pct > 0 && (
        <>
          <g clipPath={`url(#${uid}-tl)`}>
            <g className="a-racha-rise" style={{ "--h": `${fillY}px` } as React.CSSProperties}>
              <path
                className="a-racha-wave"
                style={{ "--wd": "1.4s" } as React.CSSProperties}
                d={WAVE}
                fill="var(--a-racha-tongue, #0284C7)"
              />
            </g>
          </g>
          <g clipPath={`url(#${uid}-tr)`}>
            <g className="a-racha-rise" style={{ "--h": `${fillY}px` } as React.CSSProperties}>
              <path
                className="a-racha-wave"
                style={{ "--wd": "1.4s" } as React.CSSProperties}
                d={WAVE}
                fill="var(--a-racha-tongue, #0284C7)"
              />
            </g>
          </g>
        </>
      )}
      <path
        data-flame-part="main"
        d={OUTER}
        fill="var(--a-racha-bg, #FFFFFF)"
        stroke="currentColor"
        strokeWidth={1.65}
        strokeLinejoin="round"
      >
        <animate
          attributeName="d"
          dur={DIAMOND_KEYFRAMES.durMain}
          repeatCount="indefinite"
          values={DIAMOND_KEYFRAMES.outer}
        />
      </path>
      {pct > 0 && (
        <g clipPath={`url(#${uid}-b)`}>
          <g className="a-racha-rise" style={{ "--h": `${fillY}px` } as React.CSSProperties}>
            <path
              className="a-racha-wave"
              style={{ "--wd": "1.4s" } as React.CSSProperties}
              d={WAVE}
              fill="currentColor"
            />
          </g>
          <path data-flame-part="core" d={CORE} fill="var(--a-racha-core, #FFFFFF)" opacity={0.58}>
            <animate
              attributeName="d"
              dur={DIAMOND_KEYFRAMES.durMain}
              repeatCount="indefinite"
              values={DIAMOND_KEYFRAMES.core}
            />
          </path>
        </g>
      )}
    </>
  );
}

function ChispasDiamante({
  cantidad,
  intensidad,
  frecuencia,
  reduced,
}: {
  cantidad: number;
  intensidad: number;
  frecuencia: number;
  reduced: boolean;
}) {
  if (reduced) {
    return (
      <g className="a-racha-sparks" data-sparks={cantidad} data-static="1">
        <circle cx={11.8} cy={1.8} r={1.1} fill="currentColor" opacity={0.75} />
        <circle cx={8.2} cy={5.5} r={0.85} fill="var(--a-racha-tongue, #0284C7)" opacity={0.7} />
        <circle cx={15.7} cy={5.2} r={0.9} fill="currentColor" opacity={0.7} />
      </g>
    );
  }

  const freqScale = Math.max(0.4, Math.min(2.0, frecuencia));
  const ampScale = 0.5 + 0.35 * intensidad;

  return (
    <g className="a-racha-sparks" data-sparks={cantidad} data-static="0">
      {DIAMOND_SPARK_PRESETS.slice(0, cantidad).map((sp, idx) => {
        const dur = Number((sp.baseDur / (0.65 + 0.35 * freqScale)).toFixed(2));
        const delay = Number((-sp.delayFactor * dur).toFixed(2));
        return (
          <circle
            key={idx}
            cx={sp.cx}
            cy={sp.cy}
            r={sp.r}
            fill={sp.bright ? "var(--a-racha-core, #FFFFFF)" : "currentColor"}
            className="a-racha-spark"
            style={
              {
                "--sd": `${dur}s`,
                "--sdelay": `${delay}s`,
                "--sx": `${(sp.dx * ampScale).toFixed(2)}px`,
                "--sy": `${(sp.dy * ampScale).toFixed(2)}px`,
                "--skx": `${(sp.kinkX * ampScale).toFixed(2)}px`,
                "--sky": `${(sp.kinkY * ampScale).toFixed(2)}px`,
              } as React.CSSProperties
            }
          />
        );
      })}
    </g>
  );
}

/**
 * Flama de racha por categorías (Hierro → Bronce → Oro → Diamante) según `racha-config-final-v3.json`.
 * Usa `React.useId()` para evitar colisiones de `<clipPath>` en DOM/SSR y respeta `prefers-reduced-motion`.
 */
export function RachaFlama({
  semanas,
  diamantes = 0,
  permanente = false,
  reducedMotion,
  className,
  ...props
}: RachaFlamaProps) {
  const rawId = React.useId();
  const uid = `racha-flama-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const reduced = usePrefersReducedMotion(reducedMotion);
  const spec = especificacionRacha(permanente ? 52 : semanas, diamantes);
  const { OUTER, WAVE } = SVG_PATHS_FLAMA;

  const isDiamond = permanente || spec.categoria === "diamante";
  const pct = permanente ? 100 : spec.porcentajeLlenado;
  const fillY = permanente ? -2.0 : spec.fillY;
  const chispas = permanente
    ? { cantidad: 12, intensidad: 2.5, frecuencia: 2.0 }
    : spec.chispas;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      overflow="visible"
      aria-hidden="true"
      focusable="false"
      data-category={isDiamond ? "diamante" : spec.categoria}
      data-level={isDiamond ? 4 : spec.nivel}
      data-fill-pct={pct}
      data-bars={isDiamond ? 0 : spec.barras.activas}
      data-bar-animated={isDiamond ? "false" : String(!reduced && spec.barras.animada)}
      data-cycle-week={permanente ? 52 : spec.semanaCiclo}
      data-gold-step={spec.escalonOro ? spec.escalonOro.escalon : undefined}
      data-sparks={chispas ? chispas.cantidad : undefined}
      className={className ? `a-racha-flama ${className}` : "a-racha-flama"}
      {...props}
    >
      {isDiamond ? (
        <>
          <DiamanteCuerpo uid={uid} pct={pct} fillY={fillY} reduced={reduced} />
          {chispas && (
            <ChispasDiamante
              cantidad={chispas.cantidad}
              intensidad={chispas.intensidad}
              frecuencia={chispas.frecuencia}
              reduced={reduced}
            />
          )}
        </>
      ) : (
        <>
          <g transform="translate(12 2) scale(.84) translate(-12 -2)">
            <g
              className={
                spec.flick && !reduced
                  ? "a-racha-base a-racha-flick"
                  : spec.flick
                    ? "a-racha-base"
                    : undefined
              }
              style={
                spec.flick
                  ? ({
                      "--d": `${spec.flick.duracionSeg}s`,
                      "--a": String(spec.flick.amplitud),
                    } as React.CSSProperties)
                  : undefined
              }
            >
              {pct <= 0 ? (
                <path
                  d={OUTER}
                  stroke="currentColor"
                  strokeWidth={1.65}
                  strokeLinejoin="round"
                />
              ) : (
                <>
                  <defs>
                    <clipPath id={`${uid}-clip`}>
                      <path d={OUTER} />
                    </clipPath>
                  </defs>
                  <path
                    d={OUTER}
                    stroke="currentColor"
                    strokeWidth={1.65}
                    strokeLinejoin="round"
                  />
                  <g clipPath={`url(#${uid}-clip)`}>
                    <g
                      className="a-racha-rise"
                      style={{ "--h": `${fillY}px` } as React.CSSProperties}
                    >
                      <path
                        className={reduced ? undefined : "a-racha-wave"}
                        style={{ "--wd": `${spec.waveDurSeg}s` } as React.CSSProperties}
                        d={WAVE}
                        fill="currentColor"
                      />
                    </g>
                  </g>
                </>
              )}
            </g>
          </g>
          <BarritasRacha
            activas={spec.barras.activas}
            animada={spec.barras.animada}
            amplitud={spec.barras.amplitud}
            duracionSeg={spec.barras.duracionSeg}
            reduced={reduced}
          />
        </>
      )}
    </svg>
  );
}

export const StreakFlame = RachaFlama;
