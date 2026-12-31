import type * as React from "react";
import type { BotonEstadoProps } from "@/components/ui/boton-estado";
import type { ButtonProps } from "@/components/ui/button";
import type { IconButtonProps } from "@/components/ui/icon-button";
import type { KpiCardProps } from "@/components/ui/kpi-card";
import type { SegmentedProps } from "@/components/ui/segmented";

/**
 * Control que se repite (una fila, una tarjeta, un ejercicio): va siempre sin vidrio. Cada lente cuesta un
 * cuadro de GPU y una lista tiene decenas; el vidrio queda para lo que hay una vez por pantalla.
 */
interface Repetido {
  plano?: boolean;
}

/** Mismas propiedades que `Button`, más `plano`. */
export type StudioButtonProps = ButtonProps & Repetido;

/** Mismas propiedades que `BotonEstado` (el botón lo pone el envoltorio), más `plano`. */
export type StudioBotonEstadoProps = Omit<BotonEstadoProps, "boton"> & Repetido;

/** Estado de `StudioBotonEstado`: las pantallas lo toman de acá, no de `ui/`. */
export type { EstadoBoton } from "@/components/ui/boton-estado";

/** Mismas propiedades que `Segmented`, más `plano`. */
export type StudioTabsProps<T extends string = string> = SegmentedProps<T> & Repetido;

export interface StudioTabsSeccionOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  /** Cantidad al lado del rótulo: «Borradores 3». */
  cuenta?: number;
  /** Nombre accesible cuando la cantidad no tiene que leerse. */
  "aria-label"?: string;
  testId?: string;
}

export interface StudioTabsSeccionProps<T extends string = string> extends Repetido {
  value: T;
  onChange: (value: T) => void;
  options: readonly StudioTabsSeccionOption<T>[];
  /** Con el vidrio apagado: subrayado de tinta para secciones, segmentado para vistas de lo mismo. */
  variante?: "subrayado" | "segmentado";
  size?: StudioTabsProps["size"];
  /** Acomodo de la tira: que pase de renglón, su línea de abajo. */
  className?: string;
  "aria-label": string;
  "data-testid"?: string;
}

export interface StudioKpiProps extends KpiCardProps {
  /** El indicador destacado de la fila: fondo de tinta (`--s-primary`). Uno solo por fila. */
  destacado?: boolean;
}

export interface StudioMenuProps extends Repetido {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}

export interface StudioMenuTriggerProps {
  children: React.ReactNode;
  /** `icono`: botón cuadrado de solo ícono; necesita `aria-label`. */
  forma?: "boton" | "icono";
  /** Clases del botón con el vidrio apagado, cuando ya tenía las suyas. Reemplazan a las de `forma`. */
  claseClasica?: string;
  "aria-label"?: string;
  disabled?: boolean;
  className?: string;
  "data-testid"?: string;
}

export interface StudioMenuContentProps {
  children: React.ReactNode;
  align?: "start" | "center" | "end";
  className?: string;
  "data-testid"?: string;
}

export interface StudioMenuItemProps {
  children: React.ReactNode;
  onSelect?: () => void;
  /** `destructive` para la acción que borra o da de baja. */
  variant?: "default" | "destructive";
  disabled?: boolean;
  className?: string;
  title?: string;
  "aria-label"?: string;
  "data-testid"?: string;
}

export interface StudioMenuCheckboxItemProps {
  children: React.ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  "data-testid"?: string;
}

export interface StudioMenuParteProps {
  children?: React.ReactNode;
  className?: string;
}

export interface StudioSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  /** Solo llega al DOM con el vidrio apagado: la lista de vidrio no lleva ids en sus opciones. */
  "data-testid"?: string;
}

export interface StudioSelectProps {
  value: string | null;
  onValueChange: (value: string) => void;
  options: ReadonlyArray<StudioSelectOption | string>;
  /** Nombre accesible del control (no se dibuja). */
  "aria-label": string;
  /** Primera opción, con valor vacío: «Todos los niveles». */
  placeholder?: string;
  /** Alto del control: 32, 36 o 40 px (por defecto). */
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  name?: string;
  /** Ancho y posición del control. */
  className?: string;
  "data-testid"?: string;
}

export interface StudioSearchItem {
  value: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  keywords?: string[];
  disabled?: boolean;
}

export interface StudioSearchLayer {
  value: string;
  label: string;
  icon: React.ReactNode;
  /** Resultados conocidos de antemano. */
  items?: StudioSearchItem[];
  /** Resultados que tardan: se cancela con `signal` si cambia lo escrito. */
  search?: (query: string, signal: AbortSignal) => Promise<StudioSearchItem[]>;
}

export interface StudioSearchProps {
  /** Nombre accesible del campo. */
  label: string;
  placeholder?: string;
  layers: StudioSearchLayer[];
  onAction: (item: StudioSearchItem, layer: StudioSearchLayer) => unknown;
  /** `clear` (por defecto) solo donde el contenido pasa por detrás, como la barra superior fija. */
  material?: "clear" | "tinted";
  /** Texto cuando nada coincide. */
  empty?: React.ReactNode;
  className?: string;
  /** El buscador de siempre: es lo que se dibuja con el vidrio apagado. */
  children: React.ReactNode;
}

export interface StudioInputProps {
  value: string;
  onValueChange: (value: string) => void;
  /** Nombre accesible del campo. */
  "aria-label": string;
  placeholder?: string;
  /** Campo de búsqueda: lupa al inicio y botón para borrar. */
  busqueda?: boolean;
  clearLabel?: string;
  /** Alto del control. Clásico: 32, 36 o 40 px. Vidrio: 32, 40 o 48 px. */
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  name?: string;
  type?: React.HTMLInputTypeAttribute;
  /** Ancho y posición del control. */
  className?: string;
  "data-testid"?: string;
  /** Referencia al `<input>`, con y sin vidrio. */
  inputRef?: React.Ref<HTMLInputElement>;
}

export interface StudioRowAction {
  id: string;
  /** Nombre de la acción: es el `aria-label` y la palabra que aparece al señalarla. */
  etiqueta: string;
  icono: React.ReactNode;
  /** Recibe el clic: la pantalla puede guardar el botón para devolverle el foco. */
  onSelect: (e?: React.MouseEvent<HTMLElement>) => void;
  deshabilitada?: boolean;
  /** La acción que resuelve la fila: con `nombres`, en reposo va de tinta y no de contorno. */
  principal?: boolean;
  /** Nombre accesible cuando tiene que decir más que la etiqueta. */
  "aria-label"?: string;
  "data-accion"?: string;
  "data-testid"?: string;
}

export interface StudioRowMenuItem {
  id: string;
  etiqueta: string;
  icono?: React.ReactNode;
  destructiva?: boolean;
  deshabilitada?: boolean;
  onSelect: (e?: React.MouseEvent<HTMLElement>) => void;
  "aria-label"?: string;
  "data-testid"?: string;
}

export interface StudioRowActionsProps {
  /** Nombre del grupo, por ejemplo «Acciones para Martina Ruiz». */
  "aria-label": string;
  acciones: readonly StudioRowAction[];
  /** Acciones secundarias, detrás de los tres puntos. */
  menu?: readonly StudioRowMenuItem[];
  etiquetaMenu?: string;
  /** `data-testid` del botón de los tres puntos y menú abierto al montar (las acciones en reposo). */
  menuTestId?: string;
  menuAbierto?: boolean;
  /** Monta el grupo de vidrio aunque la fila no esté señalada (la primera fila de una lista). */
  siempre?: boolean;
  /** Las acciones muestran su palabra siempre, no solo al señalarlas. */
  nombres?: boolean;
  /**
   * Las acciones en reposo, armadas por la pantalla con envoltorios planos. Solo la usa Alumnos, que en reposo
   * pone todas en el menú «⋯»: las demás pantallas describen sus acciones en `acciones` y `menu`.
   */
  children?: React.ReactNode;
  className?: string;
  "data-testid"?: string;
}

export interface StudioToasterProps {
  /** Título de la lista de avisos cuando se abre. */
  titulo?: string;
  "data-testid"?: string;
}

/** Mismas propiedades que `IconButton`. */
export type StudioIconButtonProps = IconButtonProps;

export interface StudioThemeToggleProps {
  className?: string;
}

export interface StudioRailDestino {
  id: string;
  /** Nombre del destino: es su `aria-label` y la palabra que aparece al señalarlo. */
  etiqueta: string;
  icono: React.ReactNode;
  /** El destino de la sección abierta (`aria-current="page"`). */
  activo?: boolean;
  /** Número chico sobre el ícono (alumnos, cuotas vencidas); «50+» si hay más de los leídos. */
  cuenta?: number | string;
  /** La cuenta es un aviso: va en rojo. */
  alerta?: boolean;
  /** Nombre accesible cuando hay que decir algo más que la etiqueta («Cobros, 3 cuotas vencidas»). */
  "aria-label"?: string;
  /** Dirección del destino: con ella es un enlace de verdad (se abre en otra pestaña, se copia). */
  href?: string;
  /** Clic simple. Con `href`, no corre si el armazón ya resolvió el clic ni si el navegador abre otra pestaña. */
  onSelect: () => void;
  /** El entrenador señala, enfoca o presiona el destino: momento de adelantar lo que va a necesitar. */
  onIntencion?: (e?: React.SyntheticEvent) => void;
  /** El puntero salió del destino antes de consolidar la intención (cancela el micro-delay). */
  onCancelarIntencion?: () => void;
  "data-testid"?: string;
}

export interface StudioRailGrupo {
  /** Nombre del grupo: es el `aria-label` de su navegación. */
  rotulo: string;
  destinos: readonly StudioRailDestino[];
}

export interface StudioRailCuenta {
  iniciales: string;
  nombre: string;
  /** Segunda línea del menú: el correo. */
  detalle?: string;
  /** Estado de conexión, ya redactado («Sincronizado»). */
  estado: string;
  onCerrarSesion: () => void;
  /** GOZS-1530: abre «También entreno» (ficha de entrenador). */
  onTambienEntrena?: () => void;
}

export interface StudioRailProps {
  /** Grupos de destinos, de arriba hacia abajo. */
  grupos: readonly StudioRailGrupo[];
  /** Destinos del pie (por ejemplo «Vista del alumno»). */
  pie?: readonly StudioRailDestino[];
  cuenta: StudioRailCuenta;
  /** Nombres fijos: el riel se ensancha y cada destino muestra su palabra. */
  fijo: boolean;
  onFijoChange: (fijo: boolean) => void;
  /** Si hay lugar para fijar los nombres (desde 1 024 px). */
  puedeFijar: boolean;
  /** La barra lateral de siempre: es lo que se dibuja con el vidrio apagado. */
  children: React.ReactNode;
}

/** Un ítem de `StudioAccordion`: el encabezado y lo que abre. */
export interface StudioAccordionItem {
  value: string;
  /** Encabezado (la pastilla con el vidrio prendido). */
  trigger: React.ReactNode;
  /** Contenido: va sobre superficie sólida, nunca cifras sobre vidrio. */
  content: React.ReactNode;
  "data-testid"?: string;
}

export interface StudioAccordionProps {
  items: readonly StudioAccordionItem[];
  /** Ítems abiertos al montar. */
  defaultValue?: readonly string[];
  className?: string;
  "aria-label"?: string;
}
