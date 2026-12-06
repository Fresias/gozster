# Manual de Marca y Dirección de Arte: GOZSter Performance
## Sistema de Identidad Visual No Genérica, Biomecánica y de Alto Rendimiento

> **Gobierno de Marca:** GOZSter Open Source Athletic Platform  
> **Dirección:** `@UI/UX & Art Director`  
> **Estado:** Aprobado / Vigente  
> **Filosofías Rectoras:** Metodología Karpathy (precisión quirúrgica) y Regla Ponytail (cero bloatware visual)

---

## 1. Declaración de Intención y Tesis Visual

El entrenamiento de fuerza de élite no es una simulación gamer ni una aplicación bancaria con fondo oscuro. Es **física aplicada, biología humana y precisión milimétrica**: barras de acero estriado, placas de hierro calibradas, tensión mecánica sobre el tejido muscular y progresión aritmética rigurosa.

GOZSter rompe con los dos grandes vicios del diseño actual de software deportivo:
1. **El cliché gamer / neón:** Colores púrpuras chillones, gradientes descontrolados, bordes luminosos y tipografías ilegibles que transmiten inmadurez.
2. **El "AI design slop":** Plantillas genéricas de Shadcn copiadas y pegadas sin adaptación, bordes decorativos excesivos, emojis como iconos (`📊`, `🏋️‍♂️`, `🔥`) y fondos con polígonos difusos (`polygon clip-path`) que no aportan valor operativo.

### La Tesis Visual: *Precision Mechanical Strength*
Una estética inspirada en el instrumental de laboratorio biomecánico, las máquinas de mecanizado CNC de alta precisión y el equipamiento olímpico de halterofilia (Eleiko, Rogue, Ivanko). Sobria, industrial, utilitaria y con un contraste óptico implacable pensado para el entorno físico real.

---

## 2. Benchmark de Referencias Top de la Industria

| Plataforma | Fortaleza Detectada | Qué Adoptamos en GOZSter | Qué Descartamos Radicalmente |
| :--- | :--- | :--- | :--- |
| **Hevy** | Registro de series a máxima velocidad y micro-interacciones de confirmación. Exclusión estricta de series de calentamiento en el volumen total. | Ergonomía táctil de series, feedback inmediato al tildar y distinción entre volumen bruto y volumen efectivo. | Interfaz con sobrecarga de badges sociales que distraen durante el descanso. |
| **Everfit** | Matriz web densa para seguimiento de decenas de atletas en simultáneo. | Arquitectura de tabla centralizada con filtros rápidos y asignación de planes en un solo clic. | Formularios modales anidados profundos que provocan pérdida de contexto al programar. |
| **Strong App & RP Hypertrophy** | Foco científico en RIR/RPE y tipografía monoespaciada/tabular para cifras de tonelaje. | Alineación estricta a la derecha con fuentes tabulares (`tabular-nums font-mono`) y selector visual de RPE de 1 a 10. | Aspecto visual excesivamente crudo y desprovisto de ritmo jerárquico. |
| **Whoop & Gentler Streak** (Apple Design Awards) | Sensibilidad en el contraste oscuro, jerarquía de fatiga y feedback sensorial auditivo/háptico. | Modo oscuro deportivo con ratios de contraste WCAG AAA y beeps/vibración táctil para el cronómetro de descanso. | Curvas decorativas abstractas que consumen CPU y degradan el rendimiento offline en celulares económicos. |
| **Linear.app & TradingView** | Densidad de información limpia, cabezales fijos, navegación horizontal sin fricción y atajos de teclado. | Grilla de 12/16 columnas para Coach Studio, atajos de tabulación en constructor de rutinas y paleta neutra de capas. | Complejidad de menús contextuales multinivel no necesarios para un entrenador deportivo. |

---

## 3. Auditoría Anti-Slop del Código Actual de GOZSter

La auditoría del frontend previo (`src/app/page.tsx`, `src/app/globals.css`, `src/components/ui/`) reveló los siguientes elementos genéricos a eliminar:

1. **Gradientes difusos con polígonos decorativos:**
   - *Hallazgo:* En `src/app/page.tsx:15-26`, existía un contenedor absoluto con `blur-3xl`, `bg-gradient-to-tr from-primary/30 to-emerald-500/10` y un polígono SVG de 16 vértices.
   - *Diagnóstico de Slop:* Es el patrón más reconocible de plantillas generadas por IA de 2023-2024. No comunica estado, fatiga ni contexto deportivo.
   - *Resolución:* Eliminación total. Los fondos deben ser superficies sólidas o mallas de textura técnica ultra sutil con contraste controlado.

2. **Emojis utilizados como iconos:**
   - *Hallazgo:* Presencia de emojis Unicode (`📊`, `👥`, `📈`, `⚡`, `🏋️`) en encabezados de tarjetas y secciones clave.
   - *Diagnóstico de Slop:* Los emojis cambian de aspecto y tamaño según el sistema operativo (iOS, Android, Windows, macOS), rompen la seriedad atlética y degradan la accesibilidad con lectores de pantalla.
   - *Resolución:* Prohibición absoluta de emojis en el layout. Uso exclusivo de iconos SVG vectoriales con trazo consistente (1.5px / 2px) de la librería Lucide.

3. **Bordes múltiples anidados ("Border Fatigue"):**
   - *Hallazgo:* Tarjetas con `border border-border/80` que contenían sub-bloques con `border border-border/60`, generando una sensación de "cajas dentro de cajas".
   - *Resolución:* Jerarquía por proximidad y superficies tonales (*Surface Elevation*). El espaciado negativo y los cambios de luminancia tonal separan los grupos, reduciendo las líneas de borde a las estrictamente necesarias para el contraste.

4. **Falta de contraste deportivo real bajo luz adversa:**
   - *Hallazgo:* Textos secundarios con clases `text-muted-foreground` con contraste de apenas 3.8:1 sobre fondos oscuros, ilegibles bajo tubos fluorescentes de gimnasio o con sudor en los ojos.
   - *Resolución:* Escala de contraste recalibrada con ratios mínimos de **7:1 (WCAG AAA)** para valores métricos clave (peso, repeticiones, timer).

---

## 4. Nueva Dirección de Arte: Arquitectura Cromática Bimodal (Coach Studio Zinc + `.theme-athlete`)

Tras el review UX/UI (GOZS-368, `08-fidelidad-visual.md §2` y `09-respuesta-pm.md P01`), la dirección de arte adopta como base global la **paleta de neutros zinc de shadcn/ui** para **Coach Studio**, mientras que el **Azul Atlántico (`#2563EB`)** queda reservado para la **Athlete App** (`/athlete`) y la **landing pública** mediante el scope `.theme-athlete`.

> **Prioridad gráfica (Gabriel, 2026-12-06):** la Athlete App (`/athlete`) es la referencia visual vigente; la dirección de arte se aplicó primero ahí. El Zinc neutro de Coach Studio documentado abajo refleja el estado actual del código y es **transitorio**: todavía no se le aplicó la dirección visual de la Athlete App.

### 4.0 Identidad de Coach Studio vs. Athlete App / Landing (`P01`)

- **Coach Studio (Base Global `:root` / `.dark`):**
  - **Paleta:** Neutros zinc con fondo y tarjetas en el mismo blanco (`#FFFFFF` / `--background: 0 0% 100%`), bordes `#E4E4E7` (`--border: 240 5.9% 90%`), sidebar `#FAFAFA` (`--sidebar: 0 0% 98%`) y **primario negro zinc `#18181B`** (`--primary: 240 5.9% 10%`, texto `#FAFAFA`). En `.dark`, fondo `#09090B` (`240 10% 3.9%`) y primario `#FAFAFA` (`0 0% 98%`).
  - **Isotipo / Logo de Coach Studio:** Cuadrado negro `"G"` de `32×32 px` (`size-8 rounded-lg bg-primary text-primary-foreground`, `"G"` en `14/700`) acompañado de `"GOZSter"` (`14/600`) y `"Coach Studio"` (`12 px text-muted-foreground`), sin `"Studio"` en azul.
- **Athlete App y Landing Pública (`.theme-athlete`):**
  - Envuelven su contenedor raíz en `.theme-athlete`, que redefine `--primary: 221 83% 53%` (Azul Atlántico `#2563EB`), `--primary-foreground: 210 40% 98%` y `--ring: 221 83% 53%` en modo claro, y `--primary: 199 89% 48%` (Cian, ≈ `#0DA2E7`) en `.dark .theme-athlete`.

### 4.1 Principios del Sistema Bimodal

Fuente de verdad de los valores: `src/app/globals.css` (detalle en `docs/DESIGN_SYSTEM.md` §2). La base es **Zinc de shadcn/ui**; no se usa Slate en ningún modo.

1. **Modo Día (Light):**
   - **Propósito:** Coaches que pasan horas planificando en monitores de escritorio, y atletas en gimnasios con luz natural.
   - **Coach Studio:** fondo y tarjetas en el mismo blanco (`#FFFFFF`), lienzo/sidebar `#FAFAFA`, bordes `#E4E4E7`, texto `#09090B` y secundario `#52525B`. Primario negro zinc `#18181B`.
   - **Athlete App y landing (`.theme-athlete`):** mismo Zinc, fondo `#FAFAFA` y primario Azul Atlántico (`#2563EB`, texto `#F8FAFC`).

2. **Modo Noche (Dark):**
   - **Propósito:** Athlete App en sótanos y sesiones nocturnas, y coaches en salas de baja luminosidad.
   - **Coach Studio:** fondo y tarjetas `#09090B`, bordes y bloques `#27272A`, texto `#FAFAFA` y secundario `#A1A1AA`. Primario blanco `#FAFAFA`.
   - **Athlete App y landing (`.dark .theme-athlete`):** fondo `#09090B`, tarjetas un nivel arriba (`#111113`) y primario cian (`hsl(199 89% 48%)` ≈ `#0DA2E7`, texto `#18181B`).

```
┌──────────────────────┬──────────────────────┬──────────────────────┬───────────────────┐
│ Token Semántico      │ DÍA (Hex)            │ NOCHE (Hex)          │ Función y Rol     │
├──────────────────────┼──────────────────────┼──────────────────────┼───────────────────┤
│ --background / card  │ #FFFFFF              │ #09090B              │ Lienzo y tarjetas │
│ --sidebar            │ #FAFAFA              │ #111113              │ Lienzo del Studio │
│ --surface-container  │ #E4E4E7              │ #27272A              │ Bloques internos  │
│ --border             │ #E4E4E7              │ #27272A              │ Separadores       │
│ --foreground         │ #09090B              │ #FAFAFA              │ Lectura principal │
│ --muted-foreground   │ #52525B              │ #A1A1AA              │ Etiquetas y notas │
├──────────────────────┼──────────────────────┼──────────────────────┼───────────────────┤
│ --primary (Studio)   │ #18181B              │ #FAFAFA              │ CTA, chip activo  │
│ --primary (.athlete) │ #2563EB (Azul Atl.)  │ ≈#0DA2E7 (Cian)      │ Foco, CTA, Timer  │
│ --success (Series)   │ #16A34A              │ #34D399              │ Series OK / Cuota │
│ --warning (Alertas)  │ #D97706              │ #E7B008              │ Pagos pendientes  │
│ --destructive (Fallo)│ #DC2626              │ #DC2626              │ Dolor / Sin plan  │
└──────────────────────┴──────────────────────┴──────────────────────┴───────────────────┘
```

En `.theme-athlete` (día) el fondo es `#FAFAFA`; en `.dark .theme-athlete` las tarjetas suben a `#111113`. El resto de los tokens se hereda.

### 4.2 Justificación Funcional de los Colores

- **Azul Atlántico (`#2563EB`) y Cian (noche):** acento de la Athlete App y la landing: rigor analítico, presencia sin fatiga de día y nitidez sin estridencia de noche. Coach Studio no lo usa como primario.
- **Verde (`#16A34A` / `#34D399`):** validación instantánea de series logradas y atleta al día.
- **Ámbar (`#D97706` / `#E7B008`):** alerta sin pánico: cuotas por vencer, 1RM provisorio, advertencias de volumen.
- **Rojo (`#DC2626`):** dolor articular, fallos técnicos y alumnos sin plan.
- **Superficies Zinc (`#09090B`, `#18181B`, `#27272A`, `#E4E4E7`, `#FAFAFA`, `#FFFFFF`):** neutros sin tinte azulado, coherentes con shadcn/ui y con el primario negro del Studio.

---

## 5. Sistema Tipográfico Técnico

El sistema tipográfico de GOZSter combina una tipografía geométrica para títulos atléticos, una tipografía de ingeniería para la interfaz y una fuente monoespaciada obligatoria para los números tabulares.

### 1. Display & Títulos de Fuerza: `Outfit` / `Barlow Condensed`
- **Uso:** Nombre de rutinas, temporizador principal, encabezados del Coach Studio.
- **Tratamiento:** Pesos `700` y `800`, `tracking-tight` (-0.025em), mayúsculas técnicas en indicadores clave.
- **Personalidad:** Impone presencia física, sensación de bloque macizo.

### 2. Interfaz y Lectura General: `Inter`
- **Uso:** Roster de alumnos, nombres de ejercicios, notas del entrenador, navegación.
- **Tratamiento:** Pesos `400` (cuerpo), `500` (etiquetas), `600` (subtítulos).
- **Personalidad:** Máxima legibilidad neutra en tamaños reducidos (11px - 14px).

### 3. Cifras Métricas y Tabulares: `JetBrains Mono` / `Geist Mono`
- **Uso Obligatorio en:** Peso en kg, repeticiones, RPE, 1RM Brzycki/Epley, cronómetro `MM:SS`, tonelaje acumulado y cuadros del INDEC.
- **Clase Tailwind:** `font-mono tabular-nums`.
- **Justificación:** Los números tabulares garantizan que dígitos como el `1` y el `8` ocupen exactamente el mismo ancho horizontal, evitando saltos visuales durante la edición o el paso del tiempo en el timer.

---

## 6. Texturas, Ritmo Visual y Grilla

1. **Textura Técnica (Micro-Grid Sutil):**
   - En el Coach Studio (Desktop), se permite un patrón de grilla de ingeniería de 24x24 px al 2% de opacidad sobre el fondo, emulando un plano técnico o papel milimetrado de biomecánica.
2. **Elevaciones Físicas y Sombras:**
   - Quedan prohibidas las sombras difusas con desenfoques sucios mayores a 20px.
   - Se utilizan dos niveles de elevación nítidos:
     - `elevation-1`: Borde sutil `border-white/10` + sombra de contacto `0 2px 4px rgba(0,0,0,0.6)`.
     - `elevation-2` (Modales / Drawers): Borde `border-white/15` + sombra `0 12px 32px rgba(0,0,0,0.8)`.
3. **Microinteracciones Funcionales:**
   - La pulsación de botones táctiles en mobile cuenta con una reducción de escala física instantánea (`active:scale-[0.97]` en 100ms) para confirmación táctil inmediata antes de que la pantalla responda por red.
