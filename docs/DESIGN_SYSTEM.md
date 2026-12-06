# Master Spec Técnico de Estética y Componentes: GOZSter
## Tokens Tailwind CSS, Variables HSL y Sistema de Componentes Shadcn/UI

> **Destinatario Técnico:** `@frontend-eng`  
> **Aprobado por:** `@UI/UX & Art Director`  
> **Filosofía de Entrega:** Metodología Karpathy (quirúrgica, archivo por archivo) y Regla Ponytail (cero dependencias externas adicionales)  
> **Stack Base:** Next.js 15 (App Router), Tailwind CSS v3.4+, Shadcn UI / Radix Primitives, TypeScript

---

## 1. Arquitectura de Tokens en Tres Capas

Siguiendo el estándar de sistemas de diseño escalables, los tokens se estructuran en 3 capas desacopladas:

```
┌────────────────────────────────────────────────────────┐
│ 1. LAYER PRIMITIVO (Valores HSL Crudos)                │
│    Valores absolutos de tono, saturación y luminancia  │
└──────────────────────────┬─────────────────────────────┘
                           │ Referencia
┌──────────────────────────▼─────────────────────────────┐
│ 2. LAYER SEMÁNTICO (Propósito Funcional / Tokens Base) │
│    --background, --surface, --primary, --destructive   │
└──────────────────────────┬─────────────────────────────┘
                           │ Especialización
┌──────────────────────────▼─────────────────────────────┐
│ 3. LAYER COMPONENTES (Shadcn / Tailwind Utilities)    │
│    Variantes de botones, celdas de tablas, cronómetro  │
└────────────────────────────────────────────────────────┘
```

---

## 2. Variables CSS de `src/app/globals.css` (fuente de verdad)

> **Fuente de verdad:** `src/app/globals.css`. Esta sección resume los valores vigentes (verificados contra `develop`, 2026-12-05); si difieren, manda el código. La paleta es **Zinc de shadcn/ui** (GOZS-368, `docs/MARCA.md` §4.0). **No hay Slate** en ningún modo.
>
> **Prioridad gráfica:** `.theme-athlete` (Athlete App) es la referencia visual vigente. Los valores de `:root` / `.dark` para Coach Studio describen el estado actual y son transitorios hasta que se le aplique esa dirección visual (`docs/MARCA.md` §4).

Arquitectura bimodal por scope:

| Scope | Se aplica a | Qué define |
| :--- | :--- | :--- |
| `:root` | Coach Studio, modo día | Neutros Zinc, primario negro zinc |
| `.dark` | Coach Studio, modo noche | Neutros Zinc oscuros, primario blanco |
| `.theme-athlete` | Athlete App y landing (raíz envuelta en el scope) | Solo primario/ring azul + fondo `#FAFAFA` + tokens del timer de descanso |
| `.dark .theme-athlete` | Athlete App y landing, noche | Primario/ring cian, tarjetas un nivel sobre el fondo |

### 2.1 `:root` (Coach Studio, día)

| Token | HSL | Hex | Rol |
| :--- | :--- | :--- | :--- |
| `--background` / `--card` / `--popover` / `--surface` | `0 0% 100%` | `#FFFFFF` | Página y tarjetas, mismo blanco |
| `--foreground` / `--card-foreground` / `--popover-foreground` | `240 10% 3.9%` | `#09090B` | Texto principal |
| `--surface-container-low` | `240 4.8% 95.9%` | `#F4F4F5` | Fondos de tabla |
| `--surface-container` | `240 5.9% 90%` | `#E4E4E7` | Bloques internos |
| `--surface-container-high` | `240 5% 84%` | — | Elevación |
| `--surface-container-highest` | `240 4.9% 78%` | — | Elevación máxima |
| `--primary` / `--ring` | `240 5.9% 10%` | `#18181B` | Botón primario, chip activo, foco |
| `--primary-foreground` | `0 0% 98%` | `#FAFAFA` | Texto sobre primario |
| `--secondary` / `--muted` / `--accent` | `240 4.8% 95.9%` | `#F4F4F5` | Fondos suaves |
| `--secondary-foreground` / `--accent-foreground` | `240 5.9% 10%` | `#18181B` | Texto sobre fondos suaves |
| `--muted-foreground` | `240 5.2% 33.9%` | `#52525B` | Texto secundario |
| `--subtle-foreground` | `240 3.8% 46.1%` | `#71717A` | Metadatos 12 px, solo sobre blanco |
| `--border` / `--input` | `240 5.9% 90%` | `#E4E4E7` | Bordes y campos |
| `--border-subtle` | `240 4.8% 95.9%` | `#F4F4F5` | Separadores entre filas |
| `--sidebar` | `0 0% 98%` | `#FAFAFA` | Lienzo del Studio |
| `--radius` | `0.5rem` | — | Radio base (8 px) |
| `--success` | `142 76% 36%` | `#16A34A` | Series logradas |
| `--warning` | `32 95% 44%` | `#D97706` | Alertas |
| `--destructive` | `0 72% 51%` | `#DC2626` | Dolor, fallo, sin plan |
| `--success-foreground` / `--warning-foreground` / `--destructive-foreground` | `0 0% 100%` | `#FFFFFF` | Texto sobre sólidos de estado |

Estados suaves (badges y alertas): `--success-soft` `138 76% 97%` / fg `143 64% 24%` / border `141 79% 85%`; `--warning-soft` `48 100% 96%` / fg `26 90% 37%` / border `48 97% 77%` / strong `48 96% 89%`; `--danger-soft` `0 86% 97%` / fg `0 74% 42%` / border `0 93% 89%`; `--neutral-soft` `240 4.8% 95.9%` / fg `240 5.3% 26.1%` / border `240 5.9% 90%`. Actividades (`--act-funcional-*`, `--act-boxeo-*`), escala de controles (`--target-*`, `--size-*`) y `--landing-*` viven solo en el código.

### 2.2 `.dark` (Coach Studio, noche)

| Token | HSL | Hex | Rol |
| :--- | :--- | :--- | :--- |
| `--background` / `--card` / `--popover` / `--surface` | `240 10% 3.9%` | `#09090B` | Lienzo y tarjetas |
| `--foreground` / `--card-foreground` | `0 0% 98%` | `#FAFAFA` | Texto principal |
| `--surface-container-low` | `240 5.9% 7%` | `#111113` | Contenedor bajo |
| `--surface-container` | `240 3.7% 15.9%` | `#27272A` | Bloques internos |
| `--surface-container-high` / `-highest` | `240 4% 20%` / `240 5% 26%` | — | Elevación |
| `--primary` | `0 0% 98%` | `#FAFAFA` | Primario blanco |
| `--primary-foreground` | `240 5.9% 10%` | `#18181B` | Texto sobre primario |
| `--secondary` / `--muted` / `--accent` | `240 3.7% 15.9%` | `#27272A` | Fondos suaves |
| `--muted-foreground` / `--subtle-foreground` | `240 5% 64.9%` | `#A1A1AA` | Texto secundario |
| `--border` / `--input` | `240 3.7% 15.9%` | `#27272A` | Bordes |
| `--border-subtle` | `240 3.7% 12%` | — | Separadores |
| `--ring` | `240 4.9% 83.9%` | `#D4D4D8` | Foco |
| `--sidebar` | `240 5.9% 7%` | `#111113` | Lienzo del Studio |
| `--success` | `158 64% 52%` | `#34D399` | Series logradas |
| `--warning` | `45 93% 47%` | `#E7B008` | Alertas |
| `--destructive` | `0 72% 51%` | `#DC2626` | Fallo (mismo valor que día) |
| `--success-foreground` / `--warning-foreground` | `240 10% 3.9%` | `#09090B` | Texto sobre sólidos success/warning (en `:root` es `#FFFFFF`) |
| `--destructive-foreground` | `0 0% 100%` | `#FFFFFF` | Texto sobre destructive |
| `--popover` / `--popover-foreground` | `240 10% 3.9%` / `0 0% 98%` | `#09090B` / `#FAFAFA` | Popovers |
| `--secondary-foreground` / `--accent-foreground` | `0 0% 98%` | `#FAFAFA` | Texto sobre secondary / accent |

Los estados suaves y de actividad tienen valores propios en `.dark`; ver el código.

### 2.3 `.theme-athlete` (Athlete App y landing)

```css
.theme-athlete { --primary: 221 83% 53%; --primary-foreground: 210 40% 98%; --ring: 221 83% 53%; }   /* #2563EB sobre texto #F8FAFC */
.dark .theme-athlete { --primary: 199 89% 48%; --primary-foreground: 240 5.9% 10%; --ring: 199 89% 48%; } /* #0DA2E7 sobre texto #18181B */
.theme-athlete { --background: 0 0% 98%; }                                                              /* #FAFAFA */
.dark .theme-athlete { --background: 240 10% 3.9%; --card: 240 5.9% 7%; --popover: 240 5.9% 7%; }      /* #09090B, tarjetas #111113 */
```

El resto de los tokens se hereda de `:root` / `.dark`. Además define los tokens del timer de descanso (`--rest-timer-*`) y reglas de pulido táctil (cifras tabulares, foco visible, `scale: 0.98` al presionar, inputs `min-height: 44px`).

> Nota: el cian de noche es `hsl(199 89% 48%)` = `#0DA2E7` calculado (≈ Sky 500), no `#38BDF8` (Sky 400) como figuraba antes.

---


## 3. Configuración de `tailwind.config.ts`

La fuente de verdad es el archivo real: [`tailwind.config.ts`](../tailwind.config.ts). No se duplica el bloque acá para evitar que se desactualice. Resumen de lo vigente:

- `darkMode: ["class"]`; `content`: `src/app/**` y `src/components/**`.
- **Colores** (todos `hsl(var(--token))`): `border`, `border-subtle`, `input`, `ring`, `background`, `foreground`, `subtle-foreground`, `sidebar`, `popover`, `primary`, `secondary`, `destructive`, `muted`, `accent`, `card`, `surface` (+ `container`, `container-low/high/highest`), `success`, `warning`, `success-soft`, `warning-soft` (+ `strong`), `danger-soft` / `destructive-soft`, `neutral-soft`, `act-funcional`, `act-boxeo`, `rest-timer`.
- **No existe** el color `info` (se usaba en versiones anteriores de este doc).
- **Fuentes:** `sans` Geist → Inter; `mono` Geist Mono → JetBrains Mono. No hay `font-display`.
- **Radios:** `sm`…`3xl` derivados de `--radius` (0.5 rem).
- **Sombras:** `m3-1`, `m3-2`, `m3-3` (no `elevation-1/2`).
- **Spacing semántico:** `target-sm`, `target`, `target-lg`, `target-quick`, `landing-header`, `landing-chapter`.

> Las secciones 4 y 5 siguen siendo spec de componentes de una etapa anterior (usan `info`, `elevation-*`, `font-display`); no se verificaron en este cambio.

---


## 4. Variantes de Componentes Shadcn/UI (`src/components/ui/`)

### 4.1. Componente `Button` (`src/components/ui/button.tsx`)
Nuevas variantes especializadas para móvil táctil y tablas densas:

```typescript
export type ButtonVariant =
  | "default"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive"
  | "success"
  | "touch-action"   /* Para Mobile: Botón de completar serie / timer */
  | "compact-table";  /* Para Coach Studio: Acciones en fila de tabla */

export type ButtonSize = "default" | "sm" | "lg" | "touch" | "compact" | "icon";

const variantClasses: Record<ButtonVariant, string> = {
  default:
    "bg-primary text-primary-foreground font-bold shadow-elevation-1 hover:brightness-105 active:scale-[0.98]",
  secondary:
    "bg-secondary text-secondary-foreground border border-border/80 hover:bg-secondary/80 active:scale-[0.98] font-semibold",
  outline:
    "border border-border bg-transparent text-foreground hover:bg-surface-container active:scale-[0.98] font-medium",
  ghost:
    "bg-transparent text-muted-foreground hover:text-foreground hover:bg-surface-container active:scale-[0.98] font-medium",
  destructive:
    "bg-destructive text-destructive-foreground shadow-elevation-1 hover:brightness-110 active:scale-[0.98] font-semibold",
  success:
    "bg-success text-success-foreground shadow-elevation-1 hover:brightness-105 active:scale-[0.98] font-bold",
  "touch-action":
    "bg-primary text-primary-foreground font-extrabold text-base tracking-wide shadow-elevation-2 active:scale-[0.96] transition-transform",
  "compact-table":
    "h-7 px-2.5 text-[11px] font-semibold bg-surface-container hover:bg-surface-container-high text-foreground border border-border/60",
};

const sizeClasses: Record<ButtonSize, string> = {
  default: "min-h-10 px-4 py-2 text-sm",
  sm: "min-h-8 px-3 py-1.5 text-xs",
  lg: "min-h-12 px-6 py-3 text-base",
  touch: "min-h-14 min-w-[54px] px-6 py-3.5 text-base rounded-2xl", /* 56px de ergonomía móvil */
  compact: "h-7 px-2 text-[11px] rounded-md",                      /* Para tablas INDEC */
  icon: "h-10 w-10 p-2",
};
```

---

### 4.2. Componente `Badge` (`src/components/ui/badge.tsx`)
Badges técnicos para estados de cuota, tipos de series y métricas:

```typescript
export type BadgeVariant =
  | "default"
  | "secondary"
  | "outline"
  | "success"
  | "warning"
  | "destructive"
  | "info"
  | "series-warmup"   /* Serie W: Calentamiento */
  | "series-normal"   /* Serie N: Efectiva */
  | "series-drop"     /* Serie D: Drop set */
  | "series-fail";    /* Serie F: Al fallo */

const variantClasses: Record<BadgeVariant, string> = {
  default: "border-transparent bg-primary text-primary-foreground font-bold shadow-xs",
  secondary: "border-border/60 bg-surface-container text-foreground font-semibold",
  outline: "border-border/80 bg-transparent text-muted-foreground font-semibold",
  success: "border-success/40 bg-success/15 text-success font-bold",
  warning: "border-amber-500/40 bg-amber-500/15 text-amber-400 font-bold",
  destructive: "border-destructive/40 bg-destructive/15 text-destructive font-bold",
  info: "border-info/40 bg-info/15 text-info font-bold",
  "series-warmup": "border-cyan-500/40 bg-cyan-500/10 text-cyan-300 font-mono text-[10px] font-black",
  "series-normal": "border-border bg-surface-container-high text-foreground font-mono text-[10px] font-black",
  "series-drop": "border-amber-500/50 bg-amber-500/15 text-amber-300 font-mono text-[10px] font-black",
  "series-fail": "border-destructive/50 bg-destructive/20 text-destructive font-mono text-[10px] font-black",
};
```

---

### 4.3. Componente `Table` Estilo INDEC (`src/components/ui/table.tsx`)
Especificación de tabla para datos densos del Coach Studio:

```tsx
import * as React from "react";
import { cn } from "@/lib/utils";

export const Table = React.forwardRef<HTMLTableElement, React.HTMLAttributes<HTMLTableElement>>(
  ({ className, ...props }, ref) => (
    <div className="relative w-full overflow-auto rounded-lg border border-border/70 bg-surface">
      <table ref={ref} className={cn("w-full caption-bottom text-xs text-left", className)} {...props} />
    </div>
  )
);

export const TableHeader = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => (
    <thead ref={ref} className={cn("sticky top-0 z-10 border-b border-border bg-surface-container-low text-[11px] font-bold tracking-wider text-muted-foreground uppercase", className)} {...props} />
  )
);

export const TableRow = React.forwardRef<HTMLTableRowElement, React.HTMLAttributes<HTMLTableRowElement>>(
  ({ className, ...props }, ref) => (
    <tr ref={ref} className={cn("border-b border-border/40 transition-colors hover:bg-white/[0.03] data-[state=selected]:bg-surface-container", className)} {...props} />
  )
);

export const TableHead = React.forwardRef<HTMLTableCellElement, React.ThHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => (
    <th ref={ref} className={cn("h-9 px-3 text-left font-semibold align-middle text-muted-foreground [&:has([role=checkbox])]:pr-0", className)} {...props} />
  )
);

export const TableCell = React.forwardRef<HTMLTableCellElement, React.TdHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => (
    <td ref={ref} className={cn("py-2 px-3 align-middle font-normal text-foreground [&:has([role=checkbox])]:pr-0", className)} {...props} />
  )
);
```

---

## 5. Checklist de Implementación Quirúrgica para `@frontend-eng`

Bajo la **Metodología Karpathy**, la implementación debe ejecutarse en pasos acotados y verificables sin romper pruebas existentes:

1. **Paso 1: Tokens Base en CSS (`src/app/globals.css`)**
   - Actualizar las variables de `:root` y `.dark` con los valores de la Sección 2.
   - Ejecutar `npm run test:run` para validar que los tests unitarios pasen sin alteración.
2. **Paso 2: Extensión de Tailwind (`tailwind.config.ts`)**
   - Incorporar `success`, `info`, `fontFamily` (display, mono) y sombras `elevation-1`, `elevation-2`.
3. **Paso 3: Componentes UI Atómicos (`src/components/ui/`)**
   - Actualizar `button.tsx` con las variantes `touch-action` y `compact-table`.
   - Actualizar `badge.tsx` con las variantes de series `series-warmup`, `series-drop`, etc.
   - Crear `src/components/ui/table.tsx` con el estándar de cabezal fijo y bordes sutiles.
4. **Paso 4: Vistas Principales**
   - `src/app/page.tsx`: Retirar el fondo con polígono difuso y reemplazar los emojis por iconos SVG de Lucide.
   - `src/components/coach/coach-dashboard-view.tsx` y `student-card.tsx`: Aplicar la alineación numérica decimal (`tabular-nums font-mono text-right`) y unidades entre corchetes `[kg]`, `[%]`.
   - `src/components/athlete/live-workout.tsx`: Asegurar que el botón de completar serie tenga clase `min-h-14` y los inputs `inputmode="decimal"`.

---

## 6. Auditoría de Accesibilidad y Ratios de Contraste (WCAG 2.1 AA / AAA)

Ratios recalculados el 2026-12-05 con los valores reales de `globals.css` (fórmula WCAG 2.1 de luminancia relativa).

| Elemento / Rol | Modo Día | Ratio | Modo Noche | Ratio | Nivel WCAG |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Texto principal** | `#09090B` sobre `#FFFFFF` | **19.9:1** | `#FAFAFA` sobre `#09090B` | **19.1:1** | AAA |
| **Texto secundario** (`muted-foreground`) | `#52525B` sobre `#FFFFFF` / `#F4F4F5` | **7.7:1** / **7.0:1** | `#A1A1AA` sobre `#09090B` / `#111113` | **7.8:1** / **7.4:1** | AAA |
| **Metadatos** (`subtle-foreground`, solo 12 px sobre blanco) | `#71717A` sobre `#FFFFFF` | **4.8:1** | `#A1A1AA` sobre `#09090B` | **7.8:1** | AA día, AAA noche |
| **Primario Coach Studio** | `#FAFAFA` sobre `#18181B` | **17.0:1** | `#18181B` sobre `#FAFAFA` | **17.0:1** | AAA |
| **Primario Athlete** (botón) | `#F8FAFC` sobre `#2563EB` | **4.9:1** | `#18181B` sobre `#0DA2E7` | **6.2:1** | AA (ambos; no AAA) |
| **Primario Athlete como texto/cifra de acento** | `#2563EB` sobre `#FFFFFF` / `#FAFAFA` | **5.2:1** / **5.0:1** | `#0DA2E7` sobre `#09090B` / `#111113` | **6.95:1** / **6.6:1** | AA día y noche (6.95:1 no alcanza AAA 7:1) |
| **Cifras métricas** (peso/reps/timer, `foreground`) | `#09090B` sobre `#FFFFFF` | **19.9:1** | `#FAFAFA` sobre `#111113` | **18.1:1** | AAA |
| **Success suave** (`success-soft-foreground`) | `#166534` sobre `#F0FDF4` | **6.9:1** | `#96E8CA` sobre `#0A291E` | **10.9:1** | AA día, AAA noche |
| **Warning suave** | `#B35309` sobre `#FFFBEB` | **4.9:1** | no verificado | — | AA día |
| **Danger suave** | `#BA1C1C` sobre `#FEF2F2` | **5.8:1** | `#F7A1A1` sobre `#2F0E0E` | **8.9:1** | AA día, AAA noche |
| **Sólido success** (día: texto blanco; noche: texto `#09090B`) | `#FFFFFF` sobre `#16A34A` | **3.3:1** | `#09090B` sobre `#34D399` | **10.4:1** | ⚠ Día **no pasa AA** para texto normal (solo ≥ 24 px / 18.66 px bold o iconos); noche AAA |
| **Sólido warning** (día: texto blanco; noche: texto `#09090B`) | `#FFFFFF` sobre `#D97706` | **3.2:1** | `#09090B` sobre `#E7B008` | **10.1:1** | ⚠ Día **no pasa AA** para texto normal; noche AAA |
| **Sólido destructive** | `#FFFFFF` sobre `#DC2626` | **4.8:1** | `#DC2626` como texto sobre `#09090B` | **4.2:1** | AA con texto blanco; `#DC2626` como texto/icono sobre `#09090B` **no pasa AA** (4.2:1) |

**Filas sin verificar:** estados suaves de warning en noche, tokens `--act-*` y `--neutral-soft` en noche. Los hex son el HSL real convertido; pueden diferir en 1 unidad de los comentarios del CSS por redondeo.

**Hallazgos para seguimiento (no se corrigen acá, el PR es solo de docs):** fondos sólidos `success` / `warning` en modo día con texto blanco no alcanzan AA para texto normal (3.3:1 y 3.2:1); `--destructive` en `.dark` es `#DC2626` (el comentario del CSS dice `#EF4444`) y queda en 4.2:1 sobre `#09090B`.
