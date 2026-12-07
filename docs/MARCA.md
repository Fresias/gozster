# Manual de Marca y Dirección de Arte: GOZSter Performance
## Sistema de Identidad Visual No Genérica, Biomecánica y de Alto Rendimiento

> **Gobierno de Marca:** GOZSter Open Source Athletic Platform  
> **Dirección:** `@UI/UX & Art Director`  
> **Estado:** Aprobado / Vigente. Actualizado el 2026-12-07: un solo lenguaje visual para Athlete App (v7.2) y Coach Studio (v3)  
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
   - *Resolución:* Prohibición absoluta de emojis en el layout. Uso exclusivo de iconos SVG vectoriales de trazo único (2 px), del juego propio del proyecto (`src/components/ui/icons.tsx`); no hay librería de iconos como dependencia.

3. **Bordes múltiples anidados ("Border Fatigue"):**
   - *Hallazgo:* Tarjetas con `border border-border/80` que contenían sub-bloques con `border border-border/60`, generando una sensación de "cajas dentro de cajas".
   - *Resolución:* Jerarquía por proximidad y superficies tonales (*Surface Elevation*). El espaciado negativo y los cambios de luminancia tonal separan los grupos, reduciendo las líneas de borde a las estrictamente necesarias para el contraste.

4. **Falta de contraste deportivo real bajo luz adversa:**
   - *Hallazgo:* Textos secundarios con clases `text-muted-foreground` con contraste de apenas 3.8:1 sobre fondos oscuros, ilegibles bajo tubos fluorescentes de gimnasio o con sudor en los ojos.
   - *Resolución:* Escala de contraste recalibrada con ratios mínimos de **7:1 (WCAG AAA)** para valores métricos clave (peso, repeticiones, timer).

---

## 4. Dirección de Arte: un sistema, dos productos

> **Decisión (Gabriel, 2026-12-06 y 2026-12-07):** la Athlete App es la referencia visual. Coach Studio adopta su lenguaje. Dejan de ser dos identidades («Studio zinc» y «athlete azul») y pasan a ser **una sola, con diferencias declaradas** donde el uso lo pide (§4.4).

La marca en producto es **tinta, plata y tres colores de estado**. El color no decora: informa. La acción principal y lo seleccionado van en tinta; el verde, el oro y el rojo aparecen solo cuando hay un estado que comunicar, y siempre con un ícono o un texto al lado.

**Estado de la implementación**

| Producto | Versión | Estado |
| :--- | :--- | :--- |
| Athlete App (`/athlete`) | v7.2 | En `develop` |
| Coach Studio (`/studio`) | v3 | Por fases: primero la base (ámbito, tokens, fuentes), después los componentes compartidos y por último las pantallas, por lotes. Mientras una pantalla no migró, conserva clases del sistema anterior |
| Landing, ingreso e invitación | — | Fuera de esta unificación. Siguen sobre los tokens globales de `globals.css` (zinc neutro), que no contradicen la paleta |

### 4.1 Dónde vive cada cosa

| Producto | Ámbito CSS | Tokens | Clases | Hojas |
| :--- | :--- | :--- | :--- | :--- |
| Athlete App | `.theme-athlete[data-v7]` | `--a-*` | `a-*` | `src/app/(athlete)/athlete/v7/` |
| Coach Studio | `.theme-studio[data-v3]` | `--s-*` | `s-*` | `src/app/(coach)/studio/v3/` |
| Resto | `:root` / `.dark` | Los de shadcn | Utilidades | `src/app/globals.css` |

- Cada ámbito redefine adentro los tokens de shadcn (`--background`, `--primary`…), así que las utilidades que ya los usan toman el sistema sin tocar componentes. Fuera del ámbito no hay ninguna regla.
- **Un token de Studio que tiene par en athlete vale lo mismo.** No es una intención: lo comprueba `src/__tests__/studio-v3-base.spec.ts`, que compara los dos juegos de día y de noche. Las diferencias son las de §4.4 y ninguna más.
- **El Azul Atlántico (`#2563EB`) y el cian de noche dejan de ser color de marca.** El bloque `.theme-athlete` de `globals.css` que los define sigue en el código, tapado por `[data-v7]`; retirarlo es una tarea aparte.
- **Isotipo:** cuadrado de tinta con la «G» (`32×32 px`), «GOZSter» en `14/600` y el nombre del producto en `12 px` secundario. Sin azul.

### 4.2 Paleta compartida

Valores idénticos en los dos productos.

| Rol | Athlete | Studio | Día | Noche |
| :--- | :--- | :--- | :--- | :--- |
| Lienzo | `--a-bg` | `--s-bg` | `#FAFAFA` | `#09090B` |
| Superficie (tarjeta, tabla, campo) | `--a-surface` | `--s-surface` | `#FFFFFF` | `#18181B` |
| Hundida (pista, relleno) | `--a-surface-2` | `--s-surface-2` | `#F4F4F5` | `#27272A` |
| Texto | `--a-fg` | `--s-fg` | `#09090B` | `#FAFAFA` |
| Texto secundario | `--a-fg-2` | `--s-fg-2` | `#3F3F46` | `#D4D4D8` |
| Acción principal y seleccionado (tinta) | `--a-primary` | `--s-primary` | `#09090B` sobre `#FAFAFA` | `#FAFAFA` sobre `#09090B` |
| Plata (borde, decoración) | `--a-silver` | `--s-plata` | `#D4D4D8` | `#52525B` |
| Bien (verde) | `--a-ok-ic` | `--s-ok` | `#009E73` | `#009E73` |
| Bien, suave | `--a-ok-bg` / `--a-ok-fg` | `--s-ok-bg` / `--s-ok-fg` | `#E3F4EE` / `#00664A` | `#062E25` / `#5FD3B0` |
| Atención (oro) | `--a-rec-ic` | `--s-aviso` | `#A87B0B` | `#D4A72C` |
| Atención, suave | `--a-rec-bg` / `--a-rec-fg` | `--s-aviso-bg` / `--s-aviso-fg` | `#FFF6DA` / `#5C4300` | `#2A2208` / `#F5D77A` |
| Problema (rojo) | `--a-bad` | `--s-error` | `#DC2626` | `#DC2626` |
| Problema, suave | `--a-bad-soft` / `--a-bad-fg` | `--s-error-bg` / `--s-error-fg` | `#FEF2F2` / `#B91C1C` | `#2A1215` / `#F87171` |

### 4.3 Para qué se usa cada color

- **Tinta y neutros:** todo lo que no es estado. Botón principal, pestaña activa, fila elegida, ítem de navegación activo.
- **Verde:** serie lograda, cuota al día, guardado correcto.
- **Oro:** aviso sin urgencia. Cuota por vencer, 1RM provisorio, récord, medalla de oro.
- **Rojo:** dolor, deuda vencida, error, acción destructiva.
- **Sin azul.** La información neutra se da con superficie hundida y tinta.
- **Un estado nunca se comunica solo con color.**

### 4.4 Diferencias declaradas entre Studio y Athlete

Comparten el lenguaje, no las medidas. Athlete se usa con el pulgar a mitad de un entrenamiento; Studio se usa sentado, con muchos datos a la vista.

| Tema | Athlete | Studio | Por qué |
| :--- | :--- | :--- | :--- |
| Texto terciario, de día | `#71717A` | `#6B6B74` | En Studio cae seguido sobre superficie hundida, donde `#71717A` da 4,39:1. Un paso más oscuro pasa 4,5:1 en todas las superficies |
| Texto terciario, de noche | `#D4D4D8` (igual al secundario) | `#A1A1AA` | Studio es más denso y necesita tres niveles de texto |
| Texto sobre verde y oro sólidos | Blanco | Tinta oscura | Blanco da 3,4:1 y 3,8:1: no alcanza para texto de 12 a 14 px. Con tinta, 5,8:1 y 5,2:1 |
| Medallas | Plata de la paleta | Plata propia (`#8B8B94`) y bronce (`#B0733C` / `#C98A52`), con el número en tinta | Studio tiene ranking; con la plata de la paleta el número no se leía de noche |
| Colores de datos | No tiene | Cuatro (`#257DE0`, `#E8672A`, `#6A4CE2`, `#D94F93` de día), solo en gráficos y en la marca de una actividad | Studio tiene gráficos con varias series. No se usan en la interfaz |
| Borde de control | No tiene uno aparte | Uno propio, más oscuro (`#71717A` / `#8B8B94`) | Formularios densos: el borde de un campo tiene que dar 3:1 |
| Alto de un control | 52 a 56 px | 32, 36 o 40 px con mouse; 48 px con el dedo | Pulgar contra puntero |
| Texto mínimo | 10 a 11 px en algunos rótulos | 12 px | Lectura prolongada de tablas |
| Archivo (display) | Cifras y momentos héroe | Solo el título de página y la cifra de un indicador | En una pantalla con veinte cifras, el display deja de jerarquizar |
| Radio del botón al presionar | 12 px | 8 px | Conserva la proporción con un botón más bajo |
| Recorrido al cambiar de pantalla | `min(96px, 25vw)` | 24 px | En athlete se mueve la columna entera; en Studio, un panel ancho junto a una barra fija |
| Navegación | Barra inferior | Barra lateral y riel; barra inferior por debajo de 768 px | Escritorio contra celular |
| Racha (la flama) | Tiene | No tiene | Es de athlete y no se toca |

Una diferencia nueva se agrega a esta tabla antes de llegar al código.

---

## 5. Sistema Tipográfico

Tres familias, las mismas en los dos productos. Son archivos locales (`src/app/(athlete)/athlete/fonts/`) que cada producto carga con `next/font/local`; no dependen de que el usuario las tenga instaladas ni de un servicio externo.

| Familia | Uso |
| :--- | :--- |
| **Geist** | Todo el texto de interfaz |
| **Geist Mono** | Cifras en tabla y rótulos en mayúsculas |
| **Archivo** | Display: cifras grandes y títulos (con el alcance de §4.4) |

- **Cifras:** siempre tabulares (`font-mono tabular-nums`), alineadas a la derecha en tablas. El `1` y el `8` ocupan el mismo ancho y el número no salta mientras se edita ni mientras corre un cronómetro.
- **Pesos:** 400 para cuerpo, 500 a 600 para rótulos y énfasis, 700 para títulos, 800 para el display (título de página y cifras destacadas). En Studio no se usa 900 ni cursiva.
- Outfit, Barlow Condensed, Inter y JetBrains Mono, que figuraban en la versión anterior de este manual, no están en el producto.

---

## 6. Forma, Elevación y Movimiento

1. **Fondo liso.** Sin texturas, grillas de fondo ni degradados decorativos en ninguno de los dos productos.
2. **Forma.** Píldora para botones, fichas e ítems de navegación; 10 px para campos y filas; 16 px para tarjetas y menús; 24 px para diálogos y paneles. No hay radios arbitrarios.
3. **Elevación.** Tres niveles con los mismos valores en los dos productos: 1 para tarjetas, 2 para menús y barras flotantes, 3 para diálogos, paneles y avisos. De noche la jerarquía la dan también las superficies, que suben un paso por nivel.
4. **Movimiento.** Expresivo y con la escala de Material 3 Expressive para web:
   - **Espacial** (posición, tamaño, forma): 350, 500 y 650 ms, con un resorte leve.
   - **Efecto** (color, opacidad): 150, 200 y 300 ms, sin rebote.
   - Entrar tarda más que salir. Solo se animan `transform` y `opacity`.
   - Al presionar, un botón cede: escala a 0,97 y su radio se cierra, en 120 ms. Al soltar vuelve con resorte.
5. **Reducir movimiento.** Con esa preferencia del sistema no hay ninguna animación ni transición: no «más cortas», ninguna. Tampoco cambia la forma ni el tamaño de un control al presionarlo.
6. **Velocidad.** Un solo mecanismo para los dos productos: el atributo `data-motion` en el ámbito. `fast` es la velocidad de referencia (los tiempos del punto 4), `base` la multiplica por 1,3, y con «reducir movimiento» la escala es 0. Los dos productos corren en `base`. No escalan la respuesta inmediata (color al pasar el mouse, capa de estado, presionado) ni los indicadores de carga. Los tiempos son tokens en una sola hoja por producto, y el código no escribe milisegundos: lee el token.
