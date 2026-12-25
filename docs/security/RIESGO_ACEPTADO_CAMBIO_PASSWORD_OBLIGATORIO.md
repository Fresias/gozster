## Cambio de contraseña obligatorio: alcance del control (GOZS-1716)

Estado: **riesgo aceptado** (2026-12-23). Revisión pendiente en el seguimiento de abajo.

### Qué hace hoy
- Las Edge Functions `alta-alumno-directa` y `resetear-password-alumno` marcan `app_metadata.must_change_password = true` (solo `service_role` escribe `app_metadata`).
- `src/proxy.ts` lee el claim (y lo confirma en vivo con `getUser()`) y redirige a `/login?forceChange=1` cualquier pedido a `/studio` o `/athlete` mientras siga en `true`.
- Al cambiar la clave, los triggers de `auth.users` limpian `perfiles.debe_cambiar_password` y el claim (GOZS-1641).

### Qué no cubre
El control vive solo en el borde de la app web. Una sesión válida con la contraseña temporal puede llamar directo a la API de datos (PostgREST/RPC) sin pasar por `proxy.ts`. RLS y los triggers siguen aplicando los permisos normales del usuario: el riesgo es que alguien que conoce la clave temporal use la cuenta antes de cambiarla, no que obtenga más permisos que los de la cuenta.

### Por qué se acepta
- En el flujo normal, el primer ingreso por la app obliga a cambiar la clave temporal y la ventana de uso es corta.
- La cuenta no tiene más acceso que el de su propio rol mientras la bandera esté activa.
- Bloquear también en la base exige revisar cada policy y RPC que usa el alumno, un cambio grande que no entra en este hardening.

### Seguimiento (defensa en profundidad)
- Evaluar un helper `private.sin_cambio_password_pendiente()` (lee el claim del JWT) y sumarlo a las policies de escritura y a las RPC de mutación del alumno y del coach.
- Alternativa: hook de Auth que emita un JWT de alcance mínimo mientras `must_change_password` siga en `true`.
- Al implementarlo, este documento pasa a "mitigado" con el issue que lo cierre.
