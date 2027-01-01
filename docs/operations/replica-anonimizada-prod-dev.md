# Réplica anonimizada prod → dev

Script: `scripts/replica-anonimizada-prod-dev.mjs` (GOZS-1761). Copia los datos de producción
(`ccchaswmjffcrgorqlpv`) a gozster-dev (`twxlqjjyyuftcpmipitp`) con los datos personales
reemplazados, para probar en dev con volúmenes, relaciones y roles reales antes de tocar prod.

## Requisitos

- `SUPABASE_ACCESS_TOKEN`: token personal de la Management API con acceso a **los dos** proyectos.
  No lo guardes en el repo ni lo pegues en issues.
- Opcional `REPLICA_DEV_PASSWORD`: contraseña común que se asigna a todas las cuentas replicadas
  en dev, para poder entrar con cualquier rol. Sin ella, las cuentas quedan sin contraseña (solo
  sirve el enlace mágico o un reset desde el dashboard de dev).
- Las migraciones de `develop` ya aplicadas en dev (el script aborta si falta una tabla).

## Uso

```bash
# 1. Plan: solo lee prod y dev; muestra conteos por tabla. No escribe nada.
node scripts/replica-anonimizada-prod-dev.mjs

# 2. Réplica: vacía dev, copia prod anonimizado y verifica.
REPLICA_DEV_PASSWORD='...' node scripts/replica-anonimizada-prod-dev.mjs --execute

# 3. Solo verificación (por ejemplo, días después).
node scripts/replica-anonimizada-prod-dev.mjs --verify
```

La salida solo muestra nombres de tabla, conteos y una huella; nunca valores de filas. El código
de salida es 1 si la verificación falla.

## Qué hace

1. Lee el esquema de los dos proyectos. Toda columna de texto, json o array de las tablas a copiar
   tiene que estar clasificada en `ANONIMIZAR` o `CONSERVAR`: una columna nueva sin clasificar
   aborta antes de escribir. Al agregar una columna con datos personales, clasificala ahí.
2. Vacía en dev las tablas de `TABLAS` (la lista de `scripts/backup-restore-gozs.mjs`), las cachés
   de `private` que las referencian y `auth.users`. **Las cuentas dogfood y QA de dev se pierden**:
   dev queda espejo de prod.
3. Copia `auth.users` (sin contraseñas, tokens ni identidades de prod) y cada tabla en orden,
   anonimizando en memoria. Los inserts corren con `session_replication_role = replica`: no se
   disparan triggers (no se encolan pushes ni se generan alertas o auditoría falsas).
4. Recalcula las proyecciones derivadas (directorio de alumnos, marcas, versión del catálogo) con
   sus reconciliadores.
5. Verifica: conteos por tabla iguales a prod, cero FK huérfanas en `public` y `private`, y ningún
   valor anonimizado de dev igual a un valor de prod en la misma columna.

## Anonimización

| Dato | Reemplazo |
|---|---|
| Email (perfil y Auth) | `usuario-<hash>@anon.gozster.invalid`, el mismo en `perfiles` y `auth.users` |
| Nombre completo / preferido | `Persona <hash>` / `P-<hash>` |
| Teléfono | `+54900` + 8 dígitos derivados |
| Notas, mensajes, motivos, conceptos de cobro, cuestionario libre, errores | `Texto anonimizado <hash>` |
| Nombre de plan | `Plan <hash>` |
| JSON libre (auditoría, respuestas extra, payload de errores) | `{"anonimizado": true}` |
| Push (endpoint, claves), clave de idempotencia de pagos | hash o URL falsa |
| Ruta del comprobante de un pago informado | `<id del alumno>/anon-<hash>.<ext>`: se conserva la carpeta (un id) y cambia el nombre del archivo |
| Contraseñas y metadatos de usuario de Auth | vacíos |

Los valores falsos se derivan del id de la fila, no del valor real: no se pueden revertir, dos
personas con el mismo nombre no quedan vinculadas, y otra corrida produce exactamente lo mismo.
La única excepción es la ruta del comprobante, que conserva la carpeta (el id del alumno, que la
base exige) y la extensión. Las fotos no se copian: en dev esa ruta no abre ningún archivo.
`null` y `""` se conservan. Roles, categorías, montos, fechas, catálogo de ejercicios y métricas
de entrenamiento se copian tal cual.

## Idempotencia

Cada corrida vacía y vuelve a cargar dev con valores deterministas, así que dos corridas sobre el
mismo prod dejan la misma huella (impresa al final). La contraseña de dev se excluye de la huella
porque bcrypt usa sal aleatoria.

## Garantías sobre prod

- A prod solo viaja un `SELECT` de una sentencia (`soloLectura`), y además con `read_only: true`
  en la Management API.
- Las escrituras van únicamente a `twxlqjjyyuftcpmipitp`; cualquier otro ref aborta.
- Los mensajes de error se recortan a la primera línea y sin el contenido entre paréntesis, para
  no arrastrar filas a la consola.

## Límites

- No es atómico entre llamadas: si se corta a mitad, dev queda incompleto. Volver a correr
  `--execute` lo deja bien (empieza vaciando).
- Storage (fotos, videos) no se copia.
- Columnas que existen en prod y ya no en dev se informan y no se copian.
