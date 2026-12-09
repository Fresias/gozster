---
paths:
  - "src/components/athlete/**"
  - "src/components/**/*sheet*"
---

# Hojas (sheets)

- Las hojas usan `useAtraparFocoEnHoja`: `Shift+Tab` desde el primer elemento o el título vuelve al último, para que el foco no se escape de la hoja.
- Guardá el disparador solo si `!sheet.contains(activeElement)`: en StrictMode el efecto corre dos veces y, sin esa condición, el foco volvería a un elemento de la propia hoja al cerrarla.
