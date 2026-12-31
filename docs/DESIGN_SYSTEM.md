# Sistema de diseño

Qué usar para armar una pantalla de **Coach Studio** y dónde está cada cosa en el código. El porqué de la marca (paleta, diferencias con Athlete) está en [`MARCA.md`](MARCA.md); las palabras y los formatos, en [`GLOSSARY.md`](GLOSSARY.md) §6.

Este documento nombra, no copia: los valores viven en el código. `src/__tests__/design-system-doc.spec.ts` falla si acá se nombra un archivo, un token, una clase o un componente que ya no existe.

Para ver las piezas con sus estados: `npm run dev` y `/dev/galeria` (los dos temas), `/dev/galeria?vidrio=on&tema=noche` (con vidrio) y `/dev/vidrio` (solo los envoltorios). Ninguna de las dos rutas existe en producción.

## 1. Ámbitos

Next.js 16 (App Router), React 19 y Tailwind CSS 3.4. Cada producto define sus tokens dentro de su propio ámbito: fuera de él, sus reglas no aplican.

| Ámbito | Dónde | Hojas | Prefijo |
| :--- | :--- | :--- | :--- |
| `.theme-studio[data-v3]` | `/studio` | `src/app/(coach)/studio/studio-v3.css`, que importa `v3/01` a `v3/16` en orden de cascada | `--s-*`, `.s-*` |
| `.theme-athlete[data-v7]` | `/athlete` | `src/app/(athlete)/athlete/athlete-v7.css` | `--a-*`, `.a-*` |
| `:root` y `.dark` | Landing, ingreso, invitación y legales | `src/app/globals.css` | Tokens de shadcn |

- El tema oscuro es la clase `dark` de `<html>`. Los tokens cambian solos: una pantalla no escribe variantes `dark:` de color.
- Las utilidades de Tailwind (`bg-card`, `text-muted-foreground`, `border-border`) leen los tokens de shadcn, que cada ámbito vuelve a definir. Están en `tailwind.config.ts`.
- Lo que sigue es de Studio.

## 2. Color

Monocromático: **tinta y grises**. El color aparece solo en áreas chicas y solo para decir un estado, siempre con un ícono o un texto al lado.

| Rol | Tokens | Utilidades |
| :--- | :--- | :--- |
| Lienzo, superficie, hundida | `--s-bg`, `--s-surface`, `--s-surface-2` | `bg-background`, `bg-card`, `bg-muted` |
| Texto principal, secundario, terciario | `--s-fg`, `--s-fg-2`, `--s-fg-3` | `text-foreground`, `text-muted-foreground`, `text-subtle-foreground` |
| Acción principal y selección (tinta) | `--s-primary`, `--s-on-primary`, `--s-sel-soft` | `bg-primary`, `text-primary-foreground` |
| Líneas: separador, tarjeta, control | `--s-line-soft`, `--s-line`, `--s-line-control` | `border-border`, — (la pone la hoja), `border-input` |
| Bien, atención, problema | `--s-ok`, `--s-aviso`, `--s-error`, con sus `-bg`, `-fg` y `-on` | `success`, `warning`, `destructive` |
| Informativo (neutro, sin azul) | `--s-info-bg`, `--s-info-fg`, `--s-info-line` | — |
| Datos | `--s-graf-tinta`, `--s-graf-1` a `--s-graf-4`, `--s-graf-otros` | — |

Los colores de datos van solo en gráficos y en la marca de una actividad (Agenda). En una fila de indicadores hay a lo sumo uno de tinta: lo cobrado.

El contraste de los pares se calcula en `src/__tests__/studio-v3-base.spec.ts`: 4,5:1 para texto y 3:1 para el borde de un control, de día y de noche.

## 3. Tipografía

**Geist** para la interfaz, **Geist Mono** para cifras de tabla y rótulos, **Archivo** para el título de página y la cifra de un indicador. Son archivos locales que carga `src/app/(coach)/studio/layout.tsx`.

| Clase | Uso | px / peso |
| :--- | :--- | :--- |
| `s-t-d` | Título de página, uno por pantalla (lo pone `PageHeader`) | 28 (24 en el celular) / 800 |
| `s-t-metric-lg`, `s-t-metric`, `s-t-metric-sm` | Cifra de un indicador | 40, 28 (24 en el celular), 20 / 800 |
| `s-t-title` | Título de ventana, hoja o sección | 20 / 700 |
| `s-t-bs` | Título de tarjeta | 16 / 600 |
| `s-t-body`, `s-t-strong` | Texto base y énfasis | 14 / 400, 600 |
| `s-t-sec` | Ayuda y metadatos | 12 / 500 |
| `s-t-label` | Rótulo en mayúsculas | 12 / 600, mono |
| `s-t-num`, `s-t-num-lg`, `s-t-code` | Cifra en tabla y código | 14, 16, 12, mono |

El mínimo es 12 px. No hay cursiva, peso 900 ni tamaños arbitrarios (`text-[11px]`). Las cifras van tabulares y, en una tabla, a la derecha (`s-num`).

## 4. Forma, elevación, medidas y movimiento

### Radios de Studio

Cada forma tiene un solo valor, se escriba como token o como utilidad.

| Uso | px | Token | Utilidad |
| :--- | :--- | :--- | :--- |
| Ítem de menú, etiqueta, marca chica | 6 | `--s-r-xs` | — |
| Campo, celda, aviso, bloque dentro de una tarjeta | 10 | `--s-r-sm` | `rounded-md` |
| Tarjeta, indicador, panel, clase de la Agenda | 16 | `--s-r-md` | `rounded-xl` |
| Ventana, hoja inferior, menú de vidrio | 24 | `--s-r-lg` | — |
| Botón, chip, pestaña, avatar | total | `--s-r-full` | `rounded-full` |

`rounded`, `rounded-sm`, `rounded-lg`, `rounded-2xl`, `rounded-3xl` y los arbitrarios están fuera de la escala: quedan algunos, contados por archivo, y no se suman nuevos.

### El resto

- **Elevación:** `--s-elev-1` (tarjeta), `--s-elev-2` (menú, barra flotante), `--s-elev-3` (ventana, aviso).
- **Alto de un control:** `--s-h-sm`, `--s-h-md` y `--s-h-lg` (32, 36 y 40 px con mouse; 48 con el dedo). Con el dedo, nada que se toque mide menos de 44 px.
- **Capas:** `--s-z-fondo` a `--s-z-avisos`, en `v3/01-tokens-base.css`. Una pantalla usa `z-[var(--s-z-cab)]`, nunca el número.
- **Espaciado:** la escala de Tailwind (`gap-2`, `p-4`). No hay tokens propios.
- **Movimiento:** solo `transform` y `opacity`, con los tiempos de `v3/01-tokens-base.css` (`--s-mo-*`, `--s-d-*`). `data-motion` fija la velocidad. Con «reducir movimiento» no se anima nada: `v3/09-movimiento-reducido.css`, siempre la última hoja.

## 5. Vidrio

El vidrio (Liquid Glass) está **apagado por defecto**. Se prende al compilar con `NEXT_PUBLIC_STUDIO_GLASS=on` (`src/components/coach/glass/interruptor.ts`); apagado, no se descarga nada de la librería.

- **Lleva vidrio:** los controles (botones, pestañas, selectores y buscadores de una barra, menús, riel, acciones de la fila señalada, avisos flotantes) y los indicadores.
- **No lleva:** paneles, tarjetas, tablas, ventanas ni formularios. Dentro de una ventana, solo sus botones.
- **Lo que se repite** por fila o por tarjeta usa el mismo envoltorio con `plano`.

Las pantallas no se enteran: importan de `@/components/coach/glass` y el envoltorio dibuja un modo o el otro. No importan `ui/button`, `ui/boton-estado`, `ui/tabs` ni `ui/dropdown-menu`; las excepciones están en `CONTROL_DIRECTO_PERMITIDO`.

La librería (`src/components/liquid-glass`) no se edita. Lo que Studio le cambia va en `PARCHES` de `scripts/glass-vendor.mjs` o en las perillas que ella exporta (`src/components/coach/glass/vidrio/luz.ts`).

La hoja del vidrio se genera: si cambia una clase que una pantalla le pasa a un envoltorio, corré `npm run glass:css`.

## 6. Piezas

Antes de armar algo, buscalo acá y en la galería.

### Página

| Pieza | Archivo | Qué resuelve |
| :--- | :--- | :--- |
| `PageHeader` | `src/components/ui/page-header.tsx` | El único `h1`, con descripción, migas y acciones |
| `Toolbar`, `FilterBar`, `BulkActionsBar` | `src/components/ui/toolbar.tsx` | Buscador y filtros; fichas de filtro a partir de datos; acciones sobre lo elegido |
| `DataTable` | `src/components/ui/data-table.tsx` | Tabla con orden y páginas; en el celular, cada fila es una tarjeta (`mobile` en la columna) |
| `ErrorSeccion` | `src/components/coach/error-seccion.tsx` | Error de carga con «Reintentar»: `bloque` si falta todo, `aviso` si algo cargó |
| `CargarMas` | `src/components/coach/cargar-mas.tsx` | Final de una lista por páginas |
| `EmptyState`, `Skeleton` | `src/components/ui/empty-state.tsx`, `src/components/ui/skeleton.tsx` | Vacío y carga fuera de una tabla |
| `Stepper` | `src/components/ui/stepper.tsx` | Proceso por pasos. Horizontal en un asistente o como índice de un formulario largo; con `orientation="vertical"`, una lista con el dato de cada paso y lo que se abre en el actual (el resultado del alta, `v3/20-alta-proximos-pasos.css`) |
| `PanelAsa`, `PanelAncho`, `PanelQuitar` | `src/components/ui/panel-controles.tsx` | Encabezado de un panel que el usuario reordena, ensancha y quita (la ficha en Personalizar): asa que se arrastra y recibe las flechas, conmutador entre su columna y todo el ancho, y quitar. Botones de ícono dentro del encabezado, de 48 px con el dedo |

Los estados de `DataTable` son propiedades, no ramas de la pantalla: `cargando` (esqueleto), `error` (recibe un `ErrorSeccion`), `emptyTitle`, `emptyDescription` y `emptyAction`. Un filtro sin resultados ofrece «Quitar filtros».

### Personas, cuotas e indicadores

| Pieza | Archivo | Qué resuelve |
| :--- | :--- | :--- |
| `PersonaFila`, `PersonaAvatar` | `src/components/coach/persona-fila.tsx` | Iniciales, nombre y segundo renglón |
| `CuotaBadge` | `src/components/coach/cuota-badge.tsx` | Estado de la cuota; el rótulo y el tono salen de `src/lib/estado-cuota.ts` |
| `StudioKpi` | `src/components/coach/glass/studio-kpi.tsx` | Indicador; `destacado` es el de tinta |
| `Badge`, `StatusBadge` | `src/components/ui/badge.tsx`, `src/components/ui/status-badge.tsx` | Etiqueta y estado |

### Controles (`src/components/coach/glass/index.ts`)

| Pieza | Uso |
| :--- | :--- |
| `StudioButton`, `StudioIconButton` | Acciones. Una principal por zona; `destructive` solo para lo que no se deshace |
| `StudioBotonEstado` | Acción de un clic que cuenta lo que pasó en el mismo botón: reposo, en curso, hecho o error (un clic reintenta). No reemplaza una hoja ni una confirmación (se importa de `src/components/coach/glass/studio-boton-estado.tsx`; el primitivo es `BotonEstado`) |
| `StudioTabs`, `StudioTabsSeccion` | Elegir una vista; la segunda, pestañas con paneles (se importa de `src/components/coach/glass/studio-tabs-seccion.tsx` para no sumar JS inicial) |
| `StudioSelect`, `StudioInput` | Filtro y buscador de una barra. En un formulario van `Select` e `Input` dentro de `Field` |
| `StudioMenu` | Acciones secundarias |
| `StudioRowActions` | Acciones de una fila |
| `StudioAccordion` | Secciones que se abren (se importa de `src/components/coach/glass/studio-accordion`) |

### Ventanas y avisos

| Pieza | Archivo | Cuándo |
| :--- | :--- | :--- |
| `Dialog` | `src/components/ui/dialog.tsx` | Tarea corta o formulario. `layout="sections"` deja fijos el título y los botones |
| `Sheet` | `src/components/ui/sheet.tsx` | Detalle que se mira junto a la página; en el celular sube desde abajo |
| `ConfirmacionStudio` | `src/components/coach/confirmaciones.tsx` | Antes de algo que no se deshace. Es `ConfirmDialog` con los botones de Studio |
| `ConfirmarDescarte` | `src/components/coach/confirmaciones.tsx` | Salir con cambios sin guardar |
| `toast` | `src/components/ui/toast.tsx` | Aviso pasajero. Lo dibuja solo `AvisosStudio`, en el armazón |
| `Alert` | `src/components/ui/alert.tsx` | Lo que tiene que quedar a la vista en la página |

Mientras guarda, el botón muestra el verbo en curso («Guardando…») y no se puede volver a enviar. Un error deja la ventana abierta y se lee adentro. Si lo que falló se arregla repitiendo el envío, el botón puede pasar a error (`error` en `StudioButton`, o el estado `error` de `StudioBotonEstado`): toma el color del error, siempre con ícono y «Reintentar», y el motivo se sigue leyendo adentro. En ese estado el nombre accesible de `StudioBotonEstado` empieza por lo que se lee («Reintentar: Enviar invitación»); en los demás es la acción.

## 7. Secciones y formatos

- Una sección nueva se agrega en `src/lib/secciones-studio.ts`. De ahí salen la barra lateral, el riel, la barra inferior, la hoja «Más» y el título de la pestaña.
- Dinero, porcentajes e iniciales: `src/lib/formato.ts`. Fechas: `src/lib/fechas-ar.ts`. Horas: `src/lib/hora-gimnasio.ts`. Qué función va con cada dato está en `GLOSSARY.md` §6; en una pantalla no se usa `Intl` ni `toLocaleString`.

## 8. Qué traban las pruebas

| Regla | Prueba (`src/__tests__/`) |
| :--- | :--- |
| Sin paleta fija, blanco, negro ni hexadecimales, `dark:` de color, texto arbitrario, peso 900, cursiva, emojis, controles ni ventanas a mano | `studio-v3-deuda-visual.spec.ts` |
| Toda clase `s-*` usada tiene regla, toda regla se usa y las clases se escriben enteras | `studio-v3-deuda-visual.spec.ts` |
| Controles desde los envoltorios | `studio-v3-deuda-visual.spec.ts` |
| Radios de la escala | `studio-v3-radios.spec.ts` |
| Capas (`z-index`) con token | `studio-v3-capas.spec.ts` |
| Vocabulario, voz y formatos | `studio-v3-texto.spec.tsx` |
| Reglas dentro del ámbito, paridad con Athlete y contraste | `studio-v3-base.spec.ts` |
| Tiempos con tokens y movimiento reducido | `studio-v3-movimiento.spec.ts` |
| Vidrio apagado por defecto, sin peso y con su hoja al día | `studio-glass-base.spec.ts` |
| Una sola forma de ventana, confirmación y aviso | `studio-ux-etapa-4.spec.tsx` |
| Cada ruta con su título, sin ventanas nativas del navegador | `studio-ux-etapa-1.spec.tsx` |
| Sin desborde, 44 px con el dedo, un solo `h1` y nada animado con movimiento reducido, por ruta | `tests/e2e/studio-v3-contrato.e2e.ts` |

La deuda que queda está anotada por archivo en `src/__tests__/fixtures/studio-v3-deuda-base.json` y `src/__tests__/fixtures/studio-v3-radios-base.json`: solo puede bajar. Un archivo nuevo empieza en cero y se anota en `LOTE_DE` (`src/__tests__/helpers/studio-v3-deuda.ts`).
