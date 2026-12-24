// Envoltorios de Studio para el vidrio (Liquid Glass). Las pantallas importan de acá y nunca de
// `@/components/liquid-glass`: con el interruptor apagado cada envoltorio dibuja el componente de siempre.
export { precargarVidrio, ProveedorVidrio, useVidrio, VidrioAlAbrir } from "./contexto";
export { AMBITO_VIDRIO, VIDRIO_POR_ENTORNO } from "./interruptor";
export { StudioButton } from "./studio-button";
export { StudioIconButton } from "./studio-icon-button";
export { StudioInput } from "./studio-input";
export { StudioKpi } from "./studio-kpi";
export {
  StudioMenu,
  StudioMenuCheckboxItem,
  StudioMenuContent,
  StudioMenuGroup,
  StudioMenuItem,
  StudioMenuLabel,
  StudioMenuSeparator,
  StudioMenuTrigger,
} from "./studio-menu";
export { StudioRail } from "./studio-rail";
export { StudioRowActions } from "./studio-row-actions";
export { StudioSearch } from "./studio-search";
export { StudioSelect } from "./studio-select";
export { StudioTabs } from "./studio-tabs";
// Las pestañas con paneles (`StudioTabsSeccion`) se importan de "@/components/coach/glass/studio-tabs-seccion" y el
// acordeón (`StudioAccordion`) de "@/components/coach/glass/studio-accordion": este índice viaja en el JS inicial de
// Studio y solo los usan Rutinas y la ficha.
export { StudioThemeToggle } from "./studio-theme-toggle";
export { StudioToaster } from "./studio-toaster";
export type {
  StudioAccordionItem,
  StudioAccordionProps,
  StudioButtonProps,
  StudioIconButtonProps,
  StudioInputProps,
  StudioKpiProps,
  StudioMenuCheckboxItemProps,
  StudioMenuContentProps,
  StudioMenuItemProps,
  StudioMenuProps,
  StudioMenuTriggerProps,
  StudioRailCuenta,
  StudioRailDestino,
  StudioRailGrupo,
  StudioRailProps,
  StudioRowAction,
  StudioRowActionsProps,
  StudioRowMenuItem,
  StudioSearchItem,
  StudioSearchLayer,
  StudioSearchProps,
  StudioSelectOption,
  StudioSelectProps,
  StudioTabsProps,
  StudioTabsSeccionOption,
  StudioTabsSeccionProps,
  StudioThemeToggleProps,
  StudioToasterProps,
} from "./tipos";
