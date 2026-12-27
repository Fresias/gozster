# Réplica anonimizada de prod a dev

Script: `scripts/replica-anonimizada-prod-dev.mjs` (GOZS-1753). Copia los datos de producción
(`ccchaswmjffcrgorqlpv`) a `gozster-dev` (`twxlqjjyyuftcpmipitp`) sin datos personales. Mantiene
las tablas, los ids, las relaciones, las fechas y los volúmenes, así una migración se puede probar en
dev con datos con la misma forma que prod.

## Quién lo corre y cuándo

- Lo corre fullstack-eng (o Gabriel) **solo con el OK escrito de Gabriel en el issue**.
- Prod se lee y nunca se escribe: el cliente de prod acepta un solo `SELECT` y lo manda con
  `read_only: true` a la Management API.
- `--execute` **reemplaza todos los datos de dev** que también existen en prod, incluido
  `auth.users`. Las cuentas dogfood y de QA de dev desaparecen. Después de la réplica, para
  recrearlas: `scripts/reset-dogfood-dev.mjs` y el seed que corresponda.

## Requisitos

| Variable | Para qué | Cuándo |
|---|---|---|
| `SUPABASE_ACCESS_TOKEN` | Management API (leer prod, escribir dev) | siempre |
| `SUPABASE_SERVICE_ROLE_KEY` | Admin API de Auth de **dev** (fija contraseñas) | `--execute` |
| `REPLICA_PASSWORD_PRUEBA` | contraseña de las 3 cuentas de prueba (12+ caracteres) | `--execute` |

Los secretos se cargan en la terminal y no se pegan en el issue, el PR ni los logs. El script
no imprime mails, nombres ni secretos, solo tablas, conteos y uuids. Si la service key es un JWT
de otro proyecto, el script aborta.

Dev tiene que tener aplicadas todas las migraciones de prod. Si a dev le falta una tabla o una
columna de prod, el script aborta antes de escribir.

## Procedimiento

1. Dry-run (no escribe nada):

   ```bash
   node scripts/replica-anonimizada-prod-dev.mjs
   ```

   Muestra los conteos por tabla, `fugas de datos reales: 0` y las cuentas de prueba elegidas.
   Si en prod hay más de un `ADMIN`, pide `--admin <uuid>` con la lista de candidatos (uuid y
   fecha de alta): se indica cuál es la cuenta de Gonzalo.

2. Pegar en el issue la salida del dry-run (no tiene datos personales) y pedir el OK de Gabriel.

3. Con el OK:

   ```bash
   node scripts/replica-anonimizada-prod-dev.mjs --execute --admin <uuid-gonzalo> [--coach <uuid>] [--alumno <uuid>]
   ```

   Vacía en dev las tablas de prod (`TRUNCATE … CASCADE`) y `auth.users`. Carga los usuarios de
   Auth con mail ficticio y las filas anonimizadas con los mismos ids. Fija la contraseña de las
   cuentas de prueba y compara los conteos de dev con los de prod. Si un conteo no coincide o queda un
   mail fuera de `@replica.gozster.test`, termina con error.

4. Verificar el login en dev con las tres cuentas de prueba.

Si se corta a mitad de camino, dev queda con una carga parcial. Hay que volver a correr el paso 3:
como vacía y vuelve a cargar, el resultado es el mismo. No hay vuelta atrás a los datos anteriores
de dev.

## Cuentas de prueba

| Cuenta | Elección por defecto | Mail en dev |
|---|---|---|
| admin (Gonzalo) | el único `ADMIN`; con más de uno, `--admin` obligatorio | `admin@replica.gozster.test` |
| coach | el `ENTRENADOR` con más alumnos asignados | `coach@replica.gozster.test` |
| alumno | el `ALUMNO` con más sesiones registradas | `alumno@replica.gozster.test` |

Las tres conservan su rol, sus alumnos, sus planes y su historial de prod. La contraseña es
`REPLICA_PASSWORD_PRUEBA`. Las demás cuentas quedan sin contraseña: no pueden iniciar sesión.

## Qué se anonimiza

Cada columna de texto, json o arreglo de `public` tiene una regla en `REGLAS`. Si aparece una columna
nueva sin regla, el script aborta: hay que clasificarla a mano, nunca se copia por defecto. El test
`src/__tests__/replica-anonimizada-prod-dev.spec.ts` contrasta `REGLAS` con el esquema migrado.

| Dato | Tratamiento |
|---|---|
| mail, nombre, nombre preferido, teléfono (`perfiles`, `auth.users`) | alias estable por rol y fecha de alta: `Alumno 0007`, `alumno.0007@replica.gozster.test`, `+5400000000007` |
| peso corporal | ±10 % determinista por persona |
| texto libre (mensajes, notas, comentarios, molestias, cuestionario, motivos) | `Texto anonimizado` |
| textos que pueden nombrar a alguien (nombre de plan y de día, concepto de cobro, título de alerta) | se cambia cada mail, nombre o teléfono real por el alias de esa persona |
| jsonb de auditoría | igual, clave por clave; las notas pasan a `Texto anonimizado` |
| videos del alumno (`registro_series.video_url`) | `NULL` |
| suscripciones push | endpoint `https://push.invalid/…` y claves aleatorias: dev no puede mandar push a teléfonos reales |
| user agent, payload de errores | `Texto anonimizado` / `{}` |

Antes de escribir en dev, el script busca en cada valor, incluido el contenido de los jsonb, cualquier
mail, nombre completo, palabra de un nombre o teléfono real de prod. Si encuentra uno, aborta sin tocar
dev.

**Se conservan**: ids, FKs, fechas, estados, catálogo de ejercicios, planes de membresía, montos de
cobros y pagos, y pesos levantados en las series. Sin nombres no identifican a nadie, y hacen falta
para probar KPIs, finanzas y 1RM con valores reales.

**No se copian**: archivos de Storage, sesiones y tokens de Auth, ni identidades OAuth (todas las cuentas
quedan con proveedor email). Las tablas que existen solo en dev, porque su migración todavía no llegó
a prod, no se tocan, salvo las filas que el `TRUNCATE … CASCADE` alcanza por FK.
