---
paths:
  - "public/sw.js"
  - "public/manifest.json"
  - "src/components/pwa/**"
  - "src/lib/push-notifications.ts"
  - "src/app/layout.tsx"
---

# PWA y Service Worker

- El Service Worker se registra solo en producción; en dev serviría bundles viejos desde la caché.
- `sw.js` no intercepta `/api/`, `/auth/`, `/rest/`, Supabase ni otros orígenes: cachearlos podría servir la sesión o los datos de otro usuario.
- iOS: `apple-mobile-web-app-capable` va en `other` de los metadata de Next, porque Next no lo emite solo.
