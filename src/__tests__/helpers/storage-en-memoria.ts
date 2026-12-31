/**
 * `Storage` en memoria para specs de jsdom. Node 22+ trae un `localStorage` global propio que tapa el de jsdom
 * (en Node 26 sin `--localstorage-file` queda `undefined`). Mismo patrón que `isla-puesta-a-punto.spec.tsx`.
 * Las claves guardadas son propiedades enumerables, como en un `Storage` real (`Object.keys(localStorage)`).
 */
export function storageEnMemoria(): Storage {
  const datos: Record<string, string> = {};
  const metodos = {
    length: { get: () => Object.keys(datos).length },
    clear: { configurable: true, writable: true, value: () => { for (const k of Object.keys(datos)) delete datos[k]; } },
    getItem: { configurable: true, writable: true, value: (k: string) => (Object.prototype.hasOwnProperty.call(datos, k) ? datos[k]! : null) },
    key: { configurable: true, writable: true, value: (i: number) => Object.keys(datos)[i] ?? null },
    removeItem: { configurable: true, writable: true, value: (k: string) => { delete datos[k]; } },
    setItem: { configurable: true, writable: true, value: (k: string, v: string) => { datos[k] = String(v); } },
  };
  Object.defineProperties(datos, metodos);
  return datos as unknown as Storage;
}
