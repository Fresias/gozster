# Master Spec Técnico de Estética y Componentes: GOZSter
## Tokens Tailwind CSS, Variables HSL y Sistema de Componentes Shadcn/UI

> **Destinatario Técnico:** `@frontend-eng`  
> **Aprobado por:** `@UI/UX & Art Director`  
> **Filosofía de Entrega:** Metodología Karpathy (quirúrgica, archivo por archivo) y Regla Ponytail (cero dependencias externas adicionales; única excepción aprobada: `@ui-sdk/core` y `@ui-sdk/react`, el motor del vidrio de Coach Studio, fijadas a una versión exacta)  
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

## 2. Variables CSS y Ámbitos (`globals.css`, `v7/` y `v3/`)

> **Fuentes de verdad:** `src/app/globals.css` (`:root` / `.dark`), `src/app/(athlete)/athlete/v7/` (`.theme-athlete[data-v7]`) y `src/app/(coach)/studio/v3/` (`.theme-studio[data-v3]`). Esta sección resume los valores vigentes verificados contra `develop` (2026-12-07); si difieren, manda el código.
>
> **Dirección de marca (`docs/MARCA.md` §4):** un solo lenguaje visual para Athlete App (v7.2, referencia) y Coach Studio (v3) — **tinta, plata y tres colores de estado** sobre neutros Zinc (`docs/MARCA.md` §4.1–§4.3), con 13 diferencias declaradas en `docs/MARCA.md` §4.4. **No hay Slate** en los neutros de producto.

Arquitectura por ámbito (`docs/MARCA.md` §4.1):

| Ámbito | Se aplica a | Hojas y prefijo | Qué define |
| :--- | :--- | :--- | :--- |
| `:root` / `.dark` | Landing (`/` y `/entrenadores`), `/login`, `/invitacion`, `/legal/privacidad` y fallback global | `src/app/globals.css` (HSL de shadcn, `--target-*`, `--landing-*`, `--act-*`) | Neutros Zinc de shadcn/ui, primario `#18181B` (día) / `#FAFAFA` (noche), escala de control y layout de landing |
| `.theme-athlete[data-v7]` / `.dark .theme-athlete[data-v7]` | Athlete App (`/athlete`) | `src/app/(athlete)/athlete/v7/` (`--a-*`, `--md-sys-*` + puente HSL shadcn) | Sistema unificado v7.2: primario en tinta (`#09090B` día / `#FAFAFA` noche), plata, estados verde/oro/rojo, tipografía `.a-t-*`, elevación `--a-elev-*` y movimiento M3 Expressive (`data-motion="base"`) |
| `.theme-studio[data-v3]` / `.dark .theme-studio[data-v3]` | Coach Studio (`/studio`) | `src/app/(coach)/studio/v3/` (`--s-*` + puente HSL shadcn) | Misma paleta, elevación y movimiento que Athlete v7.2 (paridad comprobada en `src/__tests__/studio-v3-base.spec.ts`), más las diferencias declaradas en `docs/MARCA.md` §4.4 (`--s-fg-3`, tinta sobre verde/oro sólidos, `--s-line-control`, medallas y `--s-graf-1..4`) |

### 2.1 `:root` (`src/app/globals.css` — global y landing, día)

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
| `--sidebar` | `0 0% 98%` | `#FAFAFA` | Lienzo lateral global (en `/studio` lo redefine `.theme-studio[data-v3]`) |
| `--radius` | `0.5rem` | — | Radio base (8 px) |
| `--success` | `142 76% 36%` | `#16A34A` | Series logradas |
| `--warning` | `32 95% 44%` | `#D97706` | Alertas |
| `--destructive` | `0 72% 51%` | `#DC2626` | Dolor, fallo, sin plan |
| `--success-foreground` / `--warning-foreground` / `--destructive-foreground` | `0 0% 100%` | `#FFFFFF` | Texto sobre sólidos de estado |

Estados suaves (badges y alertas): `--success-soft` `138 76% 97%` / fg `143 64% 24%` / border `141 79% 85%`; `--warning-soft` `48 100% 96%` / fg `26 90% 37%` / border `48 97% 77%` / strong `48 96% 89%`; `--danger-soft` `0 86% 97%` / fg `0 74% 42%` / border `0 93% 89%`; `--neutral-soft` `240 4.8% 95.9%` / fg `240 5.3% 26.1%` / border `240 5.9% 90%`. Actividades (`--act-funcional-*`, `--act-boxeo-*`), escala de controles (`--target-sm/target/target-lg/target-quick`: `32 / 36 / 40 / 56 px`, subiendo a `48 px` en `@media (pointer: coarse)`) y `--landing-*` (`--landing-header-h: 4rem`, `--landing-chapter-h`, `--landing-zoom-min: 0.88`) viven en `src/app/globals.css`.

### 2.2 `.dark` (`src/app/globals.css` — global y landing, noche)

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
| `--sidebar` | `240 5.9% 7%` | `#111113` | Lienzo lateral global (en `/studio` lo redefine `.theme-studio[data-v3]`) |
| `--success` | `158 64% 52%` | `#34D399` | Series logradas |
| `--warning` | `45 93% 47%` | `#E7B008` | Alertas |
| `--destructive` | `0 72% 51%` | `#DC2626` | Fallo (mismo valor que día) |
| `--success-foreground` / `--warning-foreground` | `240 10% 3.9%` | `#09090B` | Texto sobre sólidos success/warning (en `:root` es `#FFFFFF`) |
| `--destructive-foreground` | `0 0% 100%` | `#FFFFFF` | Texto sobre destructive |
| `--popover` / `--popover-foreground` | `240 10% 3.9%` / `0 0% 98%` | `#09090B` / `#FAFAFA` | Popovers |
| `--secondary-foreground` / `--accent-foreground` | `0 0% 98%` | `#FAFAFA` | Texto sobre secondary / accent |

Los estados suaves y de actividad tienen valores propios en `.dark`; ver el código.

### 2.3 `.theme-athlete[data-v7]` (Athlete App v7.2 — `src/app/(athlete)/athlete/v7/`)

`src/app/(athlete)/athlete/layout.tsx` envuelve `/athlete` en `<div className="theme-athlete ..." data-v7="" data-motion="base">` e importa `src/app/(athlete)/athlete/athlete-v7.css` (14 hojas en `./v7/`). Es la referencia visual del sistema unificado (`docs/MARCA.md` §4 y §4.1–§4.3): **tinta, plata y tres colores de estado**.

| Rol | Token `--a-*` | Puente HSL shadcn | Día | Noche |
| :--- | :--- | :--- | :--- | :--- |
| Lienzo | `--a-bg` | `--background` | `#FAFAFA` (`0 0% 98%`) | `#09090B` (`240 10% 3.9%`) |
| Superficie (tarjetas, campos) | `--a-surface` | `--card` | `#FFFFFF` (`0 0% 100%`) | `#18181B` (`240 5.9% 10%`) |
| Superficie elevada L2 / L3 | `--a-surface-l2` / `--a-surface-l3` | `--popover` | `#F9F9FB` / `#F7F7F8` (`0 0% 100%`) | `#1F1F23` / `#232327` (`240 5.4% 14.5%`) |
| Hundida (pistas, rellenos) | `--a-surface-2` | `--secondary` / `--muted` / `--accent` | `#F4F4F5` (`240 4.8% 95.9%`) | `#27272A` (`240 3.7% 15.9%`) |
| Texto principal | `--a-fg` | `--foreground` / `--card-foreground` | `#09090B` (`240 10% 3.9%`) | `#FAFAFA` (`0 0% 98%`) |
| Texto secundario | `--a-fg-2` | `--muted-foreground` | `#3F3F46` (`240 3.8% 26.1%`) | `#D4D4D8` (`--muted-foreground`: `240 5% 64.9%`) |
| Texto terciario | `--a-fg-3` | `--subtle-foreground` | `#71717A` (`240 3.8% 46.1%`) | `#D4D4D8` (`--subtle-foreground`: `240 5% 64.9%`) |
| Primario y selección (tinta) | `--a-primary` / `--a-on-primary` | `--primary` / `--primary-foreground` / `--ring` | `#09090B` / `#FAFAFA` (`240 10% 3.9%` / `0 0% 98%`) | `#FAFAFA` / `#09090B` (`0 0% 98%` / `240 10% 3.9%`) |
| Plata y líneas | `--a-silver` / `--a-silver-2` · `--a-line` / `--a-line-strong` | `--border` (`240 5.9% 90%` / `240 3.7% 15.9%`) · `--input` (`240 3.8% 46.1%`) | `#D4D4D8` / `#A1A1AA` · `#A1A1AA` / `#52525B` | `#52525B` / `#71717A` · `#52525B` / `#A1A1AA` |
| Bien (verde) sólido | `--a-ok-ic` / `--a-ok-on` | `--success` / `--success-foreground` | `#009E73` / `#FFFFFF` (`164 100% 31%`) | `#009E73` / `#FFFFFF` (`164 100% 31%`) |
| Bien (verde) suave | `--a-ok-bg` / `--a-ok-fg` | `--success-soft*` | `#E3F4EE` / `#00664A` | `#062E25` / `#5FD3B0` |
| Atención / récord (oro) sólido | `--a-rec-ic` / `--a-rec-on` | — (`--warning` usa tinta en `v7`) | `#A87B0B` / `#FFFFFF` | `#D4A72C` / `#09090B` |
| Atención / récord (oro) suave | `--a-rec-bg` / `--a-rec-fg` | — | `#FFF6DA` / `#5C4300` | `#2A2208` / `#F5D77A` |
| Problema (rojo) sólido | `--a-bad` / `--a-on-bad` | `--destructive` / `--destructive-foreground` | `#DC2626` / `#FFFFFF` (`0 72.2% 50.6%`) | `#DC2626` / `#FFFFFF` (`0 72.2% 50.6%`) |
| Problema (rojo) suave | `--a-bad-soft` / `--a-bad-fg` | `--danger-soft*` | `#FEF2F2` / `#B91C1C` | `#2A1215` / `#F87171` |
| Tarjeta héroe y chips de serie | `--a-hero` / `--a-on-hero` · `--a-chip-ss-*` | — | `#09090B` / `#FAFAFA` | `#FAFAFA` / `#09090B` |

- **Forma y elevación (`v7/01-tokens-base.css`, `v7/12-v72-controles-movimiento.css`, `docs/MARCA.md` §6):** radios `--md-sys-shape-corner-*` (`6 / 10 / 16 / 20 / 32 / 9999 px`), `--a-r-boton: 28px`, `--a-r-boton-press: 12px`; tres niveles de sombra `--a-elev-1`, `--a-elev-2` y `--a-elev-3`.
- **Movimiento y velocidad (`v7/12-v72-controles-movimiento.css`, `docs/MARCA.md` §6):** tokens M3 Expressive (`--md-sys-motion-spatial-*`: `350 / 500 / 650 ms` con resorte; `--md-sys-motion-effects-*`: `150 / 200 / 300 ms`) escalados con `--a-t: calc(1ms * var(--a-mo-escala))`. `data-motion="fast"` usa escala `1`, `data-motion="base"` (activo en el layout) usa `1.3`, y `@media (prefers-reduced-motion: reduce)` fija `0` y anula toda animación/transición (`v7/14-v72-ajustes-pwa-movimiento-reducido.css`). Recorrido `--a-mo-eje: min(96px, 25vw)`. La racha (`.a-racha-wrap`) conserva sus tiempos propios.
- **Bloque `.theme-athlete` en `src/app/globals.css`:** ya no define colores (se retiraron `--primary`, `--ring`, `--background`, `--card`, `--popover` y `--rest-timer-*`, GOZS-1238); quedan solo reglas táctiles `:where()`. Los colores viven en `.theme-athlete[data-v7]` (`docs/MARCA.md` §4.1).

### 2.4 `.theme-studio[data-v3]` (Coach Studio v3 — `src/app/(coach)/studio/v3/`)

`src/app/(coach)/studio/layout.tsx` envuelve `/studio` en `<div className="theme-studio ..." data-motion="base" data-v3="">` e importa `src/app/(coach)/studio/studio-v3.css` (`01-tokens-base.css`, `02-tipografia.css` y `09-movimiento-reducido.css`). Ninguna regla sale del ámbito ni altera `:root` / `.dark` (`src/__tests__/studio-v3-base.spec.ts`).

- **Paridad con Athlete (`docs/MARCA.md` §4.1–§4.2):** los tokens `--s-*` equivalentes a `--a-*` (`--s-bg`, `--s-surface`, `--s-surface-2`, `--s-fg`, `--s-fg-2`, `--s-primary`, `--s-on-primary`, `--s-plata`, `--s-ok*`, `--s-aviso*`, `--s-error*`, `--s-elev-1..3`, capas de estado y tiempos de movimiento) tienen valores idénticos a Athlete v7.2 en día y noche, verificados por `src/__tests__/studio-v3-base.spec.ts`.
- **Puente HSL de shadcn (`v3/01-tokens-base.css`):** redefine `--background`, `--foreground`, `--card`, `--popover`, `--sidebar`, `--primary`, `--primary-foreground`, `--secondary`, `--muted`, `--muted-foreground`, `--subtle-foreground`, `--accent`, `--border`, `--border-subtle`, `--input`, `--ring`, `--success*`, `--warning*`, `--destructive*`, `--danger-soft*`, `--neutral-soft*` y `--radius: 0.75rem` (12 px) dentro del ámbito para que las clases de Tailwind existentes adopten v3 de forma progresiva.
- **Diferencias declaradas de Studio (`v3/01-tokens-base.css`, `docs/MARCA.md` §4.4):**

| Rol específico de Studio | Token `--s-*` | Día | Noche |
| :--- | :--- | :--- | :--- |
| Texto terciario | `--s-fg-3` | `#6B6B74` | `#A1A1AA` |
| Texto sobre verde y oro sólidos | `--s-ok-on` / `--s-aviso-on` | `#09090B` | `#09090B` |
| Líneas (suave / tarjeta / control) | `--s-line-soft` / `--s-line` / `--s-line-control` | `#E4E4E7` / `#D4D4D8` / `#71717A` | `#27272A` / `#3F3F46` / `#8B8B94` |
| Informativo neutro | `--s-info-bg` / `--s-info-fg` / `--s-info-line` | `#F4F4F5` / `#3F3F46` / `#A1A1AA` | `#27272A` / `#D4D4D8` / `#52525B` |
| Medallas (plata / bronce / número) | `--s-medalla-plata` / `--s-bronce` / `--s-medalla-on` | `#8B8B94` / `#B0733C` / `#09090B` | `#8B8B94` / `#C98A52` / `#09090B` |
| Datos de gráficos y actividades (solo gráficos / marca de actividad) | `--s-graf-1..4` | `#257DE0`, `#E8672A`, `#6A4CE2`, `#D94F93` | `#338CED`, `#E76624`, `#9887EF`, `#E24D8B` |
| Altos de control (mouse / táctil) | `--s-h-sm` / `--s-h-md` / `--s-h-lg` | `32 / 36 / 40 px` (`48 px` con `pointer: coarse`) | ídem |
| Forma y recorrido | `--s-r-xs/sm/md/lg/full` · `--s-r-boton-press` · `--s-mo-eje` | `6/10/16/24/9999 px` · `8 px` · `24 px` | ídem |

- **Movimiento y velocidad:** mismo mecanismo `data-motion` que Athlete (`--s-mo-escala: 1` en `fast`, `1.3` en `base`, `0` en `prefers-reduced-motion: reduce` vía `v3/09-movimiento-reducido.css`).

### 2.5 Landing y rutas fuera de ámbito (`/`, `/entrenadores`, `/login`, `/invitacion`, `/legal/privacidad`)

- **Sin ámbito de producto (`docs/MARCA.md` §4 y §4.1):** ninguna de estas rutas usa `.theme-athlete` ni `.theme-studio[data-v3]`. Consumen directamente `:root` y `.dark` de `src/app/globals.css` (neutros Zinc, primario `#18181B` de día y `#FAFAFA` de noche).
- **Landing (`src/app/page.tsx` y `src/app/entrenadores/page.tsx`):** envuelven su raíz en `.landing-root` (`bg-background text-foreground`) y usan las variables `--landing-header-h`, `--landing-chapter-h` y `--landing-zoom-min` junto con las clases `.landing-*` y `.hero-grid` de `src/app/globals.css` (con apagado de animaciones en `prefers-reduced-motion: reduce`). `src/__tests__/landing-storytelling-evidencia.spec.tsx` verifica que la landing no utiliza `.theme-athlete`.
- **Ingreso, invitación y legales (`/login`, `/invitacion`, `/legal/privacidad`):** heredan directamente `:root` / `.dark` desde `src/app/layout.tsx` (`themeColor`: `#FAFAFA` claro / `#09090B` oscuro).

---


## 3. Configuración de `tailwind.config.ts` y Sistema Tipográfico

La fuente de verdad es el archivo real: [`tailwind.config.ts`](../tailwind.config.ts). No se duplica el bloque acá para evitar que se desactualice. Resumen de lo vigente:

- `darkMode: ["class"]`; `content`: `src/app/**/*.{ts,tsx}` y `src/components/**/*.{ts,tsx}`.
- **Colores** (todos `hsl(var(--token))`): `border`, `border-subtle`, `input`, `ring`, `background`, `foreground`, `subtle-foreground`, `sidebar`, `popover`, `primary`, `secondary`, `destructive`, `muted`, `accent`, `card`, `surface` (+ `container`, `container-low/high/highest`), `success`, `warning`, `success-soft`, `warning-soft` (+ `strong`), `danger-soft` / `destructive-soft`, `neutral-soft`, `act-funcional`, `act-boxeo`, `rest-timer`.
- **No existe** el color `info` (se usaba en versiones anteriores de este doc).
- **Radios:** `sm`…`3xl` derivados de `--radius` (`0.5rem` en `:root`; `0.75rem` en `.theme-studio[data-v3]`).
- **Radios de Studio (escala única):** cada forma tiene un solo valor, se escriba como token o como utilidad. `rounded-lg` valía 12 px en las pantallas y 8 px dentro del vidrio, y ninguno de los dos es un paso de la escala.

  | Uso | px | Token (hojas) | Utilidad (TSX) |
  |---|---|---|---|
  | Ítem de menú, etiqueta, marca chica | 6 | `--s-r-xs` | — |
  | Campo, celda, aviso, bloque dentro de una tarjeta | 10 | `--s-r-sm` | `rounded-md` |
  | Tarjeta, indicador, panel, clase de la Agenda | 16 | `--s-r-md` | `rounded-xl` |
  | Ventana, hoja inferior, menú de vidrio | 24 | `--s-r-lg` | — (la pone la hoja) |
  | Botón, chip, pestaña, avatar | total | `--s-r-full` | `rounded-full` |

  Fuera de la escala: `rounded` (4), `rounded-sm` (8), `rounded-lg` (12), `rounded-2xl` (20) y `rounded-3xl` (28). No se agregan usos nuevos: los cuenta por archivo `src/__tests__/studio-v3-radios.spec.ts`. Dentro del vidrio las utilidades de la librería ya apuntan a estos tokens (`vidrio.entrada.css`).
- **Controles de Studio (un solo origen):** botones, pestañas y menús salen de `@/components/coach/glass`, que dibuja el control con y sin vidrio; las pantallas no importan `ui/button`, `ui/tabs` ni `ui/dropdown-menu` (lo traba `src/__tests__/studio-v3-deuda-visual.spec.ts`, con las excepciones listadas en `helpers/studio-v3-deuda.ts`).
  - Lo que se repite por fila o tarjeta lleva `plano`: es el control de siempre, también con el vidrio prendido.
  - Los selectores y buscadores de una barra o de un filtro usan `StudioSelect` y `StudioInput`. Dentro de un formulario o una ventana, el campo es `Select` o `Input` en `Field`, sin vidrio: ahí solo el botón lo lleva.
  - Un diálogo siempre montado (`forceMount`) envuelve su contenido en `VidrioAlAbrir`, para no montar lentes que nadie ve.
- **Sombras:** `m3-1`, `m3-2`, `m3-3` en Tailwind (no `elevation-1/2`); dentro de los ámbitos de producto se usan `--a-elev-1..3` (`v7/`) y `--s-elev-1..3` (`v3/`).
- **Spacing semántico:** `target-sm`, `target`, `target-lg`, `target-quick`, `landing-header`, `landing-chapter`.

### 3.1 Fuentes locales (`docs/MARCA.md` §5)

Athlete App y Coach Studio cargan las mismas **tres fuentes locales** desde `src/app/(athlete)/athlete/fonts/` mediante `next/font/local` (en `src/app/(athlete)/athlete/layout.tsx` y `src/app/(coach)/studio/layout.tsx`), sin duplicar archivos ni depender de servicios externos:

| Familia | Archivo local | Variables CSS (Athlete / Studio) | Peso / ancho en layout | Uso |
| :--- | :--- | :--- | :--- | :--- |
| **Geist** | `geist-latin.woff2` | `--a-f-sans` / `--s-f-sans` | `100 900` | Todo el texto de interfaz; prioridad en `fontFamily.sans` (`tailwind.config.ts`) y `.font-sans` (`v3/02-tipografia.css`) |
| **Geist Mono** | `geist-mono-latin.woff2` | `--a-f-mono` / `--s-f-mono` | Athlete `600 700` · Studio `100 900` | Cifras tabulares (`tabular-nums`), rótulos en mayúsculas (`.a-t-label`, `.s-t-label`, `.s-t-num`, `.s-t-code`); prioridad en `fontFamily.mono` (`tailwind.config.ts`) |
| **Archivo** | `archivo-latin.woff2` | `--a-f-display` / `--s-f-display` | `100 900` · `font-stretch: 62% 125%` | Display: títulos y cifras grandes mediante `.a-t-dxl/d/h/ml/mi/mm` (`v7/01-tokens-base.css`) y `.s-t-d/metric/metric-lg/metric-sm` (`v3/02-tipografia.css`, con el alcance de `docs/MARCA.md` §4.4). No hay utilidad `font-display` en `tailwind.config.ts` |

- `src/app/layout.tsx` no carga fuentes web adicionales: la landing y las rutas públicas usan la pila `font-sans` / `font-mono` de `tailwind.config.ts` (priorizando `Geist` y `Geist Mono` con fallback de sistema).
- En `.theme-studio[data-v3]` (`v3/02-tipografia.css`), `em` e `i:not([class])` se muestran sin cursiva (`font-weight: 600`) y no se usa peso `900` (`docs/MARCA.md` §5).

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

Ratios recalculados con la fórmula WCAG 2.1 de luminancia relativa (`src/__tests__/helpers/studio-v3-css.ts`), verificados contra `develop` el 2026-12-07.

### 6.1 Sistema unificado (`.theme-athlete[data-v7]` y `.theme-studio[data-v3]`)

En Coach Studio v3, `src/__tests__/studio-v3-base.spec.ts` comprueba automáticamente 40 pares de contraste (`src/__tests__/helpers/studio-v3-pares-contraste.ts`) en modo día y noche (≥ 4.5:1 para texto; ≥ 3:1 para bordes de control, íconos y datos).

| Elemento / Rol | Modo Día | Ratio | Modo Noche | Ratio | Nivel WCAG |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Texto principal** (`fg` sobre superficie / lienzo) | `#09090B` sobre `#FFFFFF` / `#FAFAFA` | **19.9:1** / **19.1:1** | `#FAFAFA` sobre `#09090B` / `#18181B` | **19.1:1** / **17.0:1** | AAA |
| **Texto secundario** (`fg-2` sobre superficie / hundida) | `#3F3F46` sobre `#FFFFFF` / `#F4F4F5` | **10.4:1** / **9.5:1** | `#D4D4D8` sobre `#18181B` / `#27272A` | **12.0:1** / **10.1:1** | AAA |
| **Texto terciario Athlete** (`--a-fg-3`) | `#71717A` sobre `#FFFFFF` (sobre `#F4F4F5`: 4.4:1) | **4.8:1** | `#D4D4D8` sobre `#18181B` | **12.0:1** | AA día (sobre superficie), AAA noche |
| **Texto terciario Studio** (`--s-fg-3`, `docs/MARCA.md` §4.4) | `#6B6B74` sobre `#FFFFFF` / `#F4F4F5` | **5.3:1** / **4.8:1** | `#A1A1AA` sobre `#18181B` / `#27272A` | **6.9:1** / **5.8:1** | AA ambos modos en todas las superficies |
| **Primario unificado** (tinta, Athlete y Studio) | `#FAFAFA` sobre `#09090B` | **19.1:1** | `#09090B` sobre `#FAFAFA` | **19.1:1** | AAA |
| **Éxito suave** (`ok-fg` sobre `ok-bg`) | `#00664A` sobre `#E3F4EE` | **6.2:1** | `#5FD3B0` sobre `#062E25` | **8.0:1** | AA día, AAA noche |
| **Éxito sólido** (`on` sobre `#009E73`) | Studio `#09090B` · Athlete `#FFFFFF` | **5.8:1** / **3.4:1** | Studio `#09090B` · Athlete `#FFFFFF` | **5.8:1** / **3.4:1** | Studio AA (`docs/MARCA.md` §4.4); Athlete solo íconos/texto grande |
| **Atención suave** (`rec-fg`/`aviso-fg` sobre `rec-bg`/`aviso-bg`) | `#5C4300` sobre `#FFF6DA` | **8.6:1** | `#F5D77A` sobre `#2A2208` | **11.2:1** | AAA |
| **Atención sólida** (`on` sobre oro) | Studio `#09090B` · Athlete `#FFFFFF` sobre `#A87B0B` | **5.2:1** / **3.8:1** | `#09090B` sobre `#D4A72C` | **8.9:1** | Studio AA día, AAA noche (`docs/MARCA.md` §4.4) |
| **Peligro suave** (`bad-fg`/`error-fg` sobre `bad-soft`/`error-bg`) | `#B91C1C` sobre `#FEF2F2` | **5.9:1** | `#F87171` sobre `#2A1215` | **6.4:1** | AA ambos modos |
| **Peligro sólido** (`on-bad`/`error-on` sobre `#DC2626`) | `#FFFFFF` sobre `#DC2626` | **4.8:1** | `#FFFFFF` sobre `#DC2626` | **4.8:1** | AA ambos modos |
| **Borde de control Studio** (`--s-line-control`) | `#71717A` sobre `#FFFFFF` / `#F4F4F5` | **4.8:1** / **4.4:1** | `#8B8B94` sobre `#18181B` / `#27272A` | **5.3:1** / **4.4:1** | ≥ 3:1 (WCAG 1.4.11) |

### 6.2 Tokens globales (`:root` / `.dark` en `src/app/globals.css` — landing, acceso y fallback)

| Elemento / Rol | Modo Día | Ratio | Modo Noche | Ratio | Nivel WCAG |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Texto principal** | `#09090B` sobre `#FFFFFF` | **19.9:1** | `#FAFAFA` sobre `#09090B` | **19.1:1** | AAA |
| **Texto secundario** (`muted-foreground`) | `#52525B` sobre `#FFFFFF` / `#F4F4F5` | **7.7:1** / **7.0:1** | `#A1A1AA` sobre `#09090B` / `#111113` | **7.8:1** / **7.4:1** | AAA |
| **Metadatos** (`subtle-foreground`, solo 12 px sobre blanco) | `#71717A` sobre `#FFFFFF` | **4.8:1** | `#A1A1AA` sobre `#09090B` | **7.8:1** | AA día, AAA noche |
| **Primario global** (landing, `/login`, `/invitacion`) | `#FAFAFA` sobre `#18181B` | **17.0:1** | `#18181B` sobre `#FAFAFA` | **17.0:1** | AAA |
| **Success suave** (`success-soft-foreground`) | `#166534` sobre `#F0FDF4` | **6.9:1** | `#96E8CA` sobre `#0A291E` | **10.9:1** | AA día, AAA noche |
| **Warning suave** | `#B35309` sobre `#FFFBEB` | **4.9:1** | no verificado | — | AA día |
| **Danger suave** | `#BA1C1C` sobre `#FEF2F2` | **5.8:1** | `#F7A1A1` sobre `#2F0E0E` | **8.9:1** | AA día, AAA noche |
| **Sólido success** (día: texto blanco; noche: texto `#09090B`) | `#FFFFFF` sobre `#16A34A` | **3.3:1** | `#09090B` sobre `#34D399` | **10.4:1** | ⚠ Día **no pasa AA** para texto normal (solo ≥ 24 px / 18.66 px bold o iconos); noche AAA |
| **Sólido warning** (día: texto blanco; noche: texto `#09090B`) | `#FFFFFF` sobre `#D97706` | **3.2:1** | `#09090B` sobre `#E7B008` | **10.1:1** | ⚠ Día **no pasa AA** para texto normal; noche AAA |
| **Sólido destructive** | `#FFFFFF` sobre `#DC2626` | **4.8:1** | `#DC2626` como texto sobre `#09090B` | **4.2:1** | AA con texto blanco; `#DC2626` como texto/icono sobre `#09090B` **no pasa AA** (4.2:1) |

**Filas sin verificar en globales:** estados suaves de warning en noche, tokens `--act-*` y `--neutral-soft` en noche. Los hex son el HSL real convertido; pueden diferir en 1 unidad de los comentarios del CSS por redondeo.

**Hallazgos en globales para seguimiento (no se corrigen acá, el PR es solo de docs):** en `:root` / `.dark`, los fondos sólidos `success` / `warning` de día con texto blanco no alcanzan AA para texto normal (3.3:1 y 3.2:1) — en `.theme-studio[data-v3]` ya se resolvió usando tinta oscura (`#09090B`, `docs/MARCA.md` §4.4) — y `--destructive` en `.dark` es `#DC2626` (el comentario del CSS dice `#EF4444`), que queda en 4.2:1 sobre `#09090B`.
