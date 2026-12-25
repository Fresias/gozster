import * as React from "react";

/**
 * `true` dentro de la ventana de un `DialogContent` (no en su disparador). GOZS-1689.
 * Vive aparte de `dialog.tsx` para que leerlo (StudioButton) no sume el diálogo al JS inicial de /studio.
 */
export const EnDialogoContext = React.createContext(false);

export function useEnDialogo(): boolean {
  return React.useContext(EnDialogoContext);
}
