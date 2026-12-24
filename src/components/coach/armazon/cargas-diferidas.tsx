"use client";

// Lo que el armazón pide después de hidratar o al usarlo.
import { elegirConversacionChat } from "@/store/chat-store-registro";

// GOZS-1449 (T-25): la hoja «Más» no viaja en el JS inicial; se pide al señalar o tocar «Más». Se carga a
// mano y no con next/dynamic: `React.lazy` guarda el rechazo del chunk y, sin red, el error subía hasta
// la raíz y la hoja no volvía a abrir sin recargar. Así el armazón muestra un aviso y reintentar vuelve a
// pedir el chunk.
export const cargarHojaMas = () => import("@/components/coach/studio-shell-mas");

export type HojaMasComponente = Awaited<ReturnType<typeof cargarHojaMas>>["HojaMasStudio"];

// Buscador del celular: mismo trato que la hoja «Más» (fuera del JS inicial, carga a mano y reintento).
export const cargarHojaBuscar = () => import("@/components/coach/studio-shell-buscar");

export type HojaBuscarComponente = Awaited<ReturnType<typeof cargarHojaBuscar>>["HojaBuscarStudio"];

// ADR-007 T07 (GOZS-1545): badge, sync y Realtime del chat (con su store) bajan después de hidratar.
// Carga a mano (como la hoja «Más»): un chunk que no baja sin señal no rompe el armazón.
export const cargarChatSincronizacion = () => import("@/components/coach/chat-sincronizacion");

export type ModuloChatSincronizacion = Awaited<ReturnType<typeof cargarChatSincronizacion>>;

// GOZS-1699: el ícono de novedades (con su pop-up y el changelog) baja después de hidratar, fuera del
// presupuesto de JS inicial (ADR-007 T03). Hasta entonces el encabezado guarda su lugar con un hueco.
export const cargarNovedades = () => import("@/components/coach/novedades-studio");

export type NovedadesComponente = Awaited<ReturnType<typeof cargarNovedades>>["NovedadesStudio"];

export const huecoNovedades = <span className="s-cab__hueco" aria-hidden="true" />;

/** Olvida la conversación elegida al abrir el chat general. */
export const olvidarConversacionChat = () => elegirConversacionChat(null);
