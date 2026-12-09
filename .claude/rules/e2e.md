---
paths:
  - "tests/e2e/**"
  - "playwright*"
---

# E2E con Playwright

- Si Windows bloquea el puerto 54321, levantá el stub de Supabase en otro con `E2E_STUB_URL` (por ejemplo `http://localhost:54399`); `playwright.config.ts` lo pasa al stub y a la app.
- En pantallas high-DPI usá `page.screenshot({ scale: "css" })`; si no, la captura sale al doble de tamaño y no se compara bien.
