-- ============================================================================
-- Cobros · pagos informados por el alumno («Por confirmar»).
--
-- El alumno informa un pago por transferencia con la foto del comprobante; el head coach lo ve en
-- Cobros y lo confirma o lo rechaza con un motivo que ve el alumno.
--
-- Decisiones (dueño del producto, 29 dic 2026): solo transferencia y con foto obligatoria; monto
-- menor al arancel = descuento con nota (no hay pago parcial con saldo); un pago confirmado no se
-- anula. Por defecto: motivo de rechazo obligatorio, texto plano, hasta 120 caracteres; el COACH con
-- ve_finanzas no ve los pedidos; comprobantes JPG, PNG o WebP de hasta 5 MB que no se borran solos.
--
--  1) El pedido es la misma fila de public.pagos (ADR-001): nace PENDIENTE y pasa a CONFIRMADO o
--     RECHAZADO. Columnas nuevas: comprobante, quién y cuándo informó, quién y cuándo resolvió y motivo
--     de rechazo. La nota usa pagos.nota, que ya existe. Un solo PENDIENTE informado por cuota (índice
--     parcial); un rechazo no traba otro intento. El pedido no se edita (trigger).
--  2) RESTRICTIVE nueva en pagos: un pago informado sin confirmar lo leen solo el alumno y el head
--     coach. El COACH con ve_finanzas sigue viendo los pagos confirmados de sus asignados.
--  3) Bucket privado comprobantes-pago, ruta <alumno_id>/<archivo>.<jpg|jpeg|png|webp>. Sube y lee el
--     alumno en su carpeta; el head coach lee solo el comprobante de un pedido de SU organización
--     (el pedido queda en la organización donde se generó, ADR-008 §7.2); nadie más. Sin UPDATE ni
--     DELETE: un comprobante no se reemplaza ni se borra desde la app.
--  4) RPC informar_pago (alumno), confirmar_pago_informado y rechazar_pago_informado (head coach de la
--     organización del pedido). DEFINER de org_definer, sin BYPASSRLS: la RESTRICTIVE por org sigue
--     valiendo adentro, y además comparan la organización del pedido con la de quien llama (esa
--     RESTRICTIVE también deja pasar «alumno_id = yo»). Bloquean la cuota (FOR UPDATE), usan el monto
--     guardado, son idempotentes y dejan registro en auditoria_cambios.
--  5) Si la cuota se paga por otro camino (registrar_pago a mano, renovación), el pedido pendiente se
--     cierra solo y no queda colgado (trigger en cobros).
--  6) Aviso al alumno al resolver: push PAGO_RESUELTO por la cola de siempre. El motivo no viaja.
--  7) pagos ahora guarda filas que no son plata cobrada (pedidos pendientes y rechazados). Todo lo que
--     lee pagos para decidir «ya pagó» tiene que mirar CONFIRMADO: listar_avisos_alta_alumno
--     (20261231250000) ocultaba el aviso de alta con cualquier fila; se redefine acá.
--  8) Inicio · «Actividad» (20261231266000, GOZS-1853): vuelve el aviso de pago informado. Columna
--     actividad_descartes.pago_id y tipo PAGO_INFORMADO; private.studio_bloque_actividad() suma los pagos
--     informados por confirmar que la RLS de pagos deja leer (el head coach) y public.descartar_actividad
--     acepta 'PAGO_INFORMADO'. sync_studio no cambia: ya llama al bloque.
--
-- GOZS-1871: es la migración 20261231265000 de los parches 09 y 14 («Cobros por confirmar»), que no entró
-- en develop, renumerada para ir después de la última de develop, más la rama de pagos del parche 22.
--
-- registrar_pago no se toca. Los ingresos siguen contando solo CONFIRMADO (kpi_ingresos_mensuales,
-- obtener_kpis_negocio, v_descuentos_otorgados): un pedido pendiente no suma. vista_pagos devuelve las
-- filas tal cual (RLS de quien llama): quien la consume filtra por estado.
--
-- Idempotente: ADD COLUMN IF NOT EXISTS, DROP ... IF EXISTS, CREATE OR REPLACE.
-- Rollback: borrar las tres RPC, los dos triggers, la RESTRICTIVE y las políticas del bucket, y volver
-- listar_avisos_alta_alumno al cuerpo de 20261231250000. Las columnas y el índice pueden quedar: nadie
-- más los lee.
-- Rollback de 8): volver studio_bloque_actividad() y descartar_actividad() al cuerpo de 20261231266000,
-- borrar los descartes PAGO_INFORMADO y la columna pago_id, y restaurar los CHECK de 266000.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Columnas, reglas e índice del pedido
-- ---------------------------------------------------------------------------
-- informado_por y resuelto_por guardan el id del perfil sin FK: el mapa de FKs del respaldo
-- (scripts/backup-restore-gozs.mjs) se integra aparte. informado_por es siempre alumno_id, que sí la tiene.
ALTER TABLE public.pagos
  ADD COLUMN IF NOT EXISTS comprobante_path TEXT,
  ADD COLUMN IF NOT EXISTS informado_por UUID,
  ADD COLUMN IF NOT EXISTS informado_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resuelto_por UUID,
  ADD COLUMN IF NOT EXISTS resuelto_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS motivo_rechazo TEXT;

COMMENT ON COLUMN public.pagos.comprobante_path IS
  'Pago informado por el alumno: ruta de la foto en el bucket privado comprobantes-pago (<alumno_id>/<archivo>).';
COMMENT ON COLUMN public.pagos.informado_at IS
  'Cuándo lo informó el alumno. Con valor, la fila es un pedido: nace PENDIENTE y lo resuelve el head coach.';
COMMENT ON COLUMN public.pagos.motivo_rechazo IS
  'Por qué se rechazó el pago informado. Texto plano de hasta 120 caracteres; lo ve el alumno.';

-- Un pago informado es de una cuota, por transferencia y con comprobante en la carpeta del alumno.
ALTER TABLE public.pagos DROP CONSTRAINT IF EXISTS chk_pagos_informado_completo;
ALTER TABLE public.pagos ADD CONSTRAINT chk_pagos_informado_completo CHECK (
  informado_at IS NULL
  OR (cobro_id IS NOT NULL AND comprobante_path IS NOT NULL AND informado_por IS NOT NULL AND medio_pago = 'TRANSFERENCIA')
);

ALTER TABLE public.pagos DROP CONSTRAINT IF EXISTS chk_pagos_comprobante_path;
ALTER TABLE public.pagos ADD CONSTRAINT chk_pagos_comprobante_path CHECK (
  comprobante_path IS NULL
  OR (
    split_part(comprobante_path, '/', 1) = alumno_id::text
    AND comprobante_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9][A-Za-z0-9_-]{0,79}\.(jpg|jpeg|png|webp)$'
  )
);

-- El motivo va solo en un rechazo, en una línea y con tope de largo.
ALTER TABLE public.pagos DROP CONSTRAINT IF EXISTS chk_pagos_motivo_rechazo;
ALTER TABLE public.pagos ADD CONSTRAINT chk_pagos_motivo_rechazo CHECK (
  motivo_rechazo IS NULL
  OR (
    estado = 'RECHAZADO'
    AND char_length(motivo_rechazo) BETWEEN 1 AND 120
    AND motivo_rechazo = btrim(motivo_rechazo)
    AND motivo_rechazo !~ '[[:cntrl:]]'
  )
);

-- Un pago informado no queda rechazado sin motivo, ni resuelto sin fecha, ni pendiente con resolución.
ALTER TABLE public.pagos DROP CONSTRAINT IF EXISTS chk_pagos_informado_resuelto;
ALTER TABLE public.pagos ADD CONSTRAINT chk_pagos_informado_resuelto CHECK (
  informado_at IS NULL
  OR (estado = 'PENDIENTE' AND resuelto_at IS NULL AND resuelto_por IS NULL)
  OR (estado = 'CONFIRMADO' AND resuelto_at IS NOT NULL)
  OR (estado = 'RECHAZADO' AND resuelto_at IS NOT NULL AND motivo_rechazo IS NOT NULL)
);

-- Un solo pedido pendiente por cuota. Un rechazo libera la cuota para otro intento.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pagos_un_pendiente_por_cuota
  ON public.pagos (cobro_id)
  WHERE estado = 'PENDIENTE' AND informado_at IS NOT NULL;

-- La política de lectura del bucket busca el pedido por la ruta de su comprobante.
CREATE INDEX IF NOT EXISTS idx_pagos_comprobante_path
  ON public.pagos (comprobante_path)
  WHERE comprobante_path IS NOT NULL;

-- El pedido no se edita: se rechaza o se informa otro. Tampoco vuelve atrás una vez resuelto
-- (un pago confirmado no se anula en esta entrega).
CREATE OR REPLACE FUNCTION private.pago_informado_inmutable()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.monto IS DISTINCT FROM OLD.monto
     OR NEW.cobro_id IS DISTINCT FROM OLD.cobro_id
     OR NEW.contratacion_id IS DISTINCT FROM OLD.contratacion_id
     OR NEW.alumno_id IS DISTINCT FROM OLD.alumno_id
     OR NEW.medio_pago IS DISTINCT FROM OLD.medio_pago
     OR NEW.comprobante_path IS DISTINCT FROM OLD.comprobante_path
     OR NEW.informado_por IS DISTINCT FROM OLD.informado_por
     OR NEW.informado_at IS DISTINCT FROM OLD.informado_at
  THEN
    RAISE EXCEPTION 'Un pago informado no se edita: se rechaza o se informa otro' USING ERRCODE = '42501';
  END IF;
  IF OLD.estado <> 'PENDIENTE' AND NEW.estado IS DISTINCT FROM OLD.estado THEN
    RAISE EXCEPTION 'Un pago informado ya resuelto no cambia de estado' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.pago_informado_inmutable() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_pagos_informado_inmutable ON public.pagos;
CREATE TRIGGER trg_pagos_informado_inmutable
  BEFORE UPDATE ON public.pagos
  FOR EACH ROW
  WHEN (OLD.informado_at IS NOT NULL)
  EXECUTE FUNCTION private.pago_informado_inmutable();

-- ---------------------------------------------------------------------------
-- 2) Quién lee un pedido sin confirmar: el alumno y el head coach
-- ---------------------------------------------------------------------------
-- La permisiva pagos_select_alumno_o_entrenador no cambia. Esta RESTRICTIVE le saca al COACH con
-- ve_finanzas los pagos informados que todavía no se confirmaron (y los rechazados): son del head coach.
DROP POLICY IF EXISTS pagos_informado_alumno_o_head_coach ON public.pagos;
CREATE POLICY pagos_informado_alumno_o_head_coach ON public.pagos
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    informado_at IS NULL
    OR estado = 'CONFIRMADO'
    OR alumno_id = (SELECT auth.uid())
    OR (SELECT private.es_admin())
  );

-- ---------------------------------------------------------------------------
-- 3) Bucket privado de comprobantes (patrón de videos-series)
-- ---------------------------------------------------------------------------
-- Guardado con to_regclass: PGlite no trae el esquema storage; en Supabase existe siempre.
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL
     AND to_regclass('storage.objects') IS NOT NULL THEN

    -- 5 MB y solo imágenes: sin SVG, HTML ni PDF (no se pueden mostrar dentro de la app).
    EXECUTE $bucket$
      INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      VALUES (
        'comprobantes-pago',
        'comprobantes-pago',
        false,
        5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp']
      )
      ON CONFLICT (id) DO UPDATE
        SET public = false,
            file_size_limit = EXCLUDED.file_size_limit,
            allowed_mime_types = EXCLUDED.allowed_mime_types
    $bucket$;

    -- Ruta obligatoria: <alumno_id>/<archivo>.<jpg|jpeg|png|webp>, sin subcarpetas.
    EXECUTE 'DROP POLICY IF EXISTS comprobantes_pago_insert_propio ON storage.objects';
    EXECUTE $policy$
      CREATE POLICY comprobantes_pago_insert_propio
        ON storage.objects FOR INSERT TO authenticated
        WITH CHECK (
          bucket_id = 'comprobantes-pago'
          AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
          AND name ~ '^[0-9a-f-]{36}/[A-Za-z0-9][A-Za-z0-9_-]{0,79}\.(jpg|jpeg|png|webp)$'
        )
    $policy$;

    -- Lee el alumno en su carpeta. El head coach lee solo el comprobante de un pedido de su organización:
    -- el pedido queda en la organización donde se generó (ADR-008 §7.2), así que si el alumno pasa a otra
    -- organización (mover_persona_org) la nueva no lee sus comprobantes viejos y la de origen los conserva.
    -- Tampoco lee un archivo que el alumno subió y nunca informó. La subconsulta corre con la RLS de quien
    -- llama: pagos_aislamiento_org ya la acota a su organización; la comparación explícita lo deja a la
    -- vista. El COACH (con o sin ve_finanzas) y cualquier otra organización no leen nada.
    EXECUTE 'DROP POLICY IF EXISTS comprobantes_pago_select_alumno_o_head_coach ON storage.objects';
    EXECUTE $policy$
      CREATE POLICY comprobantes_pago_select_alumno_o_head_coach
        ON storage.objects FOR SELECT TO authenticated
        USING (
          bucket_id = 'comprobantes-pago'
          AND (
            (storage.foldername(name))[1] = (SELECT auth.uid())::text
            OR (
              (SELECT private.es_head_coach())
              AND EXISTS (
                SELECT 1
                FROM public.pagos p
                WHERE p.comprobante_path = objects.name
                  AND p.informado_at IS NOT NULL
                  AND p.organizacion_id = (SELECT private.mi_organizacion())
              )
            )
          )
        )
    $policy$;
  END IF;
END $$;

-- La foto es obligatoria: informar_pago comprueba que el archivo esté subido. org_definer no tiene
-- permisos sobre el esquema storage, así que lo mira este helper (dueño: quien migra). Solo lo
-- ejecuta org_definer y solo responde sí o no. Sin esquema storage no hay foto: responde que no.
CREATE OR REPLACE FUNCTION private.comprobante_pago_subido(p_path text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_existe boolean := false;
BEGIN
  IF p_path IS NULL OR to_regclass('storage.objects') IS NULL THEN
    RETURN false;
  END IF;
  EXECUTE 'SELECT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = $1 AND o.name = $2)'
    INTO v_existe USING 'comprobantes-pago', p_path;
  RETURN COALESCE(v_existe, false);
END;
$$;
REVOKE ALL ON FUNCTION private.comprobante_pago_subido(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.comprobante_pago_subido(text) TO org_definer;

-- ---------------------------------------------------------------------------
-- 4) Aviso al alumno: push PAGO_RESUELTO (sin referencia y sin el motivo)
-- ---------------------------------------------------------------------------
-- Se suma el tipo a los que ya tenga la restricción, sin pisar los que haya agregado otra migración.
DO $$
DECLARE
  v_def text;
  v_tipos text[];
  v_sin_referencia text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO v_def
  FROM pg_constraint c
  WHERE c.conrelid = 'public.push_cola'::regclass AND c.conname = 'push_cola_tipo_check';

  -- Los tipos salen de la definición vigente, escrita como lista ('A', 'B') o como arreglo ('{A,B}').
  SELECT COALESCE(array_agg(DISTINCT s.t ORDER BY s.t), ARRAY[]::text[]) INTO v_tipos
  FROM (
    SELECT m[1] AS t FROM regexp_matches(COALESCE(v_def, ''), '''([A-Z][A-Z0-9_]*)''', 'g') AS m
    UNION
    SELECT btrim(x, '" ') AS t
    FROM regexp_matches(COALESCE(v_def, ''), '''\{([^}]*)\}''', 'g') AS m2,
         unnest(string_to_array(m2[1], ',')) AS x
  ) s
  WHERE s.t <> '';

  IF 'PAGO_RESUELTO' = ANY (v_tipos) THEN
    RETURN; -- ya aplicado
  END IF;
  IF NOT ('MENSAJE_CHAT' = ANY (v_tipos) AND 'SESION_COMPLETADA' = ANY (v_tipos)) THEN
    RAISE EXCEPTION 'Pagos informados: push_cola_tipo_check no tiene la forma esperada';
  END IF;

  v_tipos := v_tipos || 'PAGO_RESUELTO'::text;
  SELECT array_agg(t ORDER BY t) INTO v_sin_referencia
  FROM unnest(v_tipos) AS t
  WHERE t NOT IN ('MENSAJE_CHAT', 'SESION_COMPLETADA');

  ALTER TABLE public.push_cola DROP CONSTRAINT IF EXISTS push_cola_tipo_check;
  EXECUTE format(
    'ALTER TABLE public.push_cola ADD CONSTRAINT push_cola_tipo_check CHECK (tipo IN (%s))',
    (SELECT string_agg(quote_literal(t), ', ' ORDER BY t) FROM unnest(v_tipos) AS t)
  );
  ALTER TABLE public.push_cola DROP CONSTRAINT IF EXISTS chk_push_cola_referencia_valida;
  EXECUTE format(
    'ALTER TABLE public.push_cola ADD CONSTRAINT chk_push_cola_referencia_valida CHECK ('
    || '(tipo = ''MENSAJE_CHAT'' AND mensaje_id IS NOT NULL) '
    || 'OR (tipo = ''SESION_COMPLETADA'' AND sesion_id IS NOT NULL) '
    || 'OR tipo IN (%s))',
    (SELECT string_agg(quote_literal(t), ', ' ORDER BY t) FROM unnest(v_sin_referencia) AS t)
  );
END;
$$;

-- El aviso es accesorio: si la cola no lo acepta, la resolución del pago no se frena.
CREATE OR REPLACE FUNCTION private.avisar_pago_resuelto(p_alumno_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.push_cola (destinatario_id, tipo) VALUES (p_alumno_id, 'PAGO_RESUELTO');
EXCEPTION
  WHEN check_violation OR foreign_key_violation OR insufficient_privilege THEN
    NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5) RPC del alumno: informar un pago
-- ---------------------------------------------------------------------------
-- El alumno manda la cuota, el monto que transfirió, la ruta de la foto ya subida y una clave de
-- idempotencia por intento. Todo lo demás (alumno, contratación, organización, medio, estado, arancel)
-- lo resuelve la base.
CREATE OR REPLACE FUNCTION public.informar_pago(
  p_cobro_id UUID,
  p_monto NUMERIC,
  p_comprobante_path TEXT,
  p_idempotency_key TEXT
)
RETURNS public.pagos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_yo uuid := private.uid_actual();
  v_cobro public.cobros%ROWTYPE;
  v_pago public.pagos%ROWTYPE;
  v_clave text;
BEGIN
  IF v_yo IS NULL THEN
    RAISE EXCEPTION 'Tenés que iniciar sesión para informar un pago' USING ERRCODE = '42501';
  END IF;
  IF p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9_-]{8,64}$' THEN
    RAISE EXCEPTION 'Falta la clave del intento' USING ERRCODE = '22023';
  END IF;
  IF p_cobro_id IS NULL THEN
    RAISE EXCEPTION 'Elegí la cuota que pagaste' USING ERRCODE = '22023';
  END IF;
  -- La clave se guarda con el alumno adelante: no puede chocar con la de otro ni con «cobro:<id>».
  v_clave := 'informe:' || v_yo::text || ':' || p_idempotency_key;

  -- Solo una cuota propia. Una ajena responde igual que una que no existe.
  SELECT * INTO v_cobro FROM public.cobros WHERE id = p_cobro_id AND alumno_id = v_yo FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No encontramos esa cuota' USING ERRCODE = 'P0002';
  END IF;

  -- Reintento del mismo envío: devuelve lo que ya quedó guardado, sin escribir de nuevo.
  SELECT * INTO v_pago FROM public.pagos WHERE idempotency_key = v_clave;
  IF FOUND THEN
    IF v_pago.cobro_id IS DISTINCT FROM v_cobro.id OR v_pago.alumno_id IS DISTINCT FROM v_yo THEN
      RAISE EXCEPTION 'Esa clave ya se usó para otra cuota' USING ERRCODE = '22023';
    END IF;
    RETURN v_pago;
  END IF;

  -- El pedido nace con la organización de hoy del alumno (trigger de pagos) y lo resuelve el head coach de
  -- esa organización. Una cuota que quedó en la organización anterior (mover_persona_org, ADR-008 §7.2) no
  -- se informa por acá: el pedido y su cuota quedarían en organizaciones distintas y nadie podría
  -- resolverlo. Responde igual que una cuota que no existe.
  IF v_cobro.organizacion_id IS DISTINCT FROM private.org_de_perfil(v_yo) THEN
    RAISE EXCEPTION 'No encontramos esa cuota' USING ERRCODE = 'P0002';
  END IF;

  IF v_cobro.estado = 'PAGADO' THEN
    RAISE EXCEPTION 'El cobro ya está pagado' USING ERRCODE = 'GZ020';
  END IF;

  IF p_monto IS NULL OR p_monto <= 0 THEN
    RAISE EXCEPTION 'El monto debe ser mayor a 0' USING ERRCODE = '22023';
  END IF;
  IF p_monto <> round(p_monto, 2) OR p_monto >= 1000000000 THEN
    RAISE EXCEPTION 'Revisá el monto: admite hasta dos decimales' USING ERRCODE = '22023';
  END IF;

  IF p_comprobante_path IS NULL
     OR split_part(p_comprobante_path, '/', 1) <> v_yo::text
     OR p_comprobante_path !~ '^[0-9a-f-]{36}/[A-Za-z0-9][A-Za-z0-9_-]{0,79}\.(jpg|jpeg|png|webp)$'
  THEN
    RAISE EXCEPTION 'Falta la foto del comprobante' USING ERRCODE = '22023';
  END IF;
  IF NOT private.comprobante_pago_subido(p_comprobante_path) THEN
    RAISE EXCEPTION 'No encontramos la foto del comprobante. Subila de nuevo.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.pagos p
    WHERE p.cobro_id = v_cobro.id AND p.estado = 'PENDIENTE' AND p.informado_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Ya informaste un pago de esta cuota y está por confirmar' USING ERRCODE = 'GZ022';
  END IF;

  BEGIN
    INSERT INTO public.pagos (
      contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado,
      idempotency_key, comprobante_path, informado_por, informado_at
    ) VALUES (
      v_cobro.contratacion_id, v_yo, v_cobro.id, p_monto, 'TRANSFERENCIA', 'PENDIENTE',
      v_clave, p_comprobante_path, v_yo, now()
    )
    RETURNING * INTO v_pago;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Ya informaste un pago de esta cuota y está por confirmar' USING ERRCODE = 'GZ022';
  END;

  RETURN v_pago;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6) RPC del head coach: confirmar
-- ---------------------------------------------------------------------------
-- No recibe el monto: cobra el que quedó guardado en el pedido. p_arancel_visto es lo que la pantalla
-- mostraba como arancel de la cuota; solo se compara. Si la cuota cambió desde entonces, falla (GZ021)
-- y no escribe nada. Con monto distinto al arancel exige la nota y el pago queda con descuento, igual
-- que registrar_pago. La fecha de vencimiento de la cuota no se corre (ADR-001).
CREATE OR REPLACE FUNCTION public.confirmar_pago_informado(
  p_pago_id UUID,
  p_arancel_visto NUMERIC,
  p_nota TEXT DEFAULT NULL
)
RETURNS public.cobros
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_yo uuid := private.uid_actual();
  v_pago public.pagos%ROWTYPE;
  v_cobro public.cobros%ROWTYPE;
  v_nota text := NULLIF(btrim(p_nota), '');
  v_meses_plan int := 1;
BEGIN
  -- No alcanza con ocultar el botón: solo el head coach de la organización del pedido.
  IF v_yo IS NULL OR NOT COALESCE(private.es_head_coach(), false) THEN
    RAISE EXCEPTION 'Solo el head coach confirma pagos informados' USING ERRCODE = '42501';
  END IF;

  -- La RESTRICTIVE por org (clon de org_definer) oculta los pagos de otra organización, pero también deja
  -- pasar «alumno_id = yo»: sin comparar la organización, quien fue alumno en una organización y hoy es
  -- head coach de otra confirmaba su propio pedido de la primera. El pedido es de la organización donde se
  -- generó (ADR-008 §7.2) y lo resuelve el head coach de ESA organización, esté donde esté hoy el alumno.
  -- Uno de otra organización responde igual que uno que no existe.
  SELECT * INTO v_pago FROM public.pagos WHERE id = p_pago_id;
  IF NOT FOUND OR v_pago.informado_at IS NULL OR v_pago.cobro_id IS NULL
     OR v_pago.organizacion_id IS DISTINCT FROM private.mi_organizacion() THEN
    RAISE EXCEPTION 'No encontramos ese pago informado' USING ERRCODE = 'P0002';
  END IF;

  -- Primero la cuota y después el pedido: el mismo orden que informar_pago y registrar_pago.
  SELECT * INTO v_cobro FROM public.cobros WHERE id = v_pago.cobro_id FOR UPDATE;
  IF NOT FOUND OR v_cobro.organizacion_id IS DISTINCT FROM v_pago.organizacion_id THEN
    RAISE EXCEPTION 'No encontramos ese pago informado' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_pago FROM public.pagos WHERE id = p_pago_id FOR UPDATE;

  -- Idempotente: ya confirmado, devuelve la cuota como quedó y no escribe de nuevo.
  IF v_pago.estado = 'CONFIRMADO' THEN
    RETURN v_cobro;
  END IF;
  IF v_cobro.estado = 'PAGADO' THEN
    RAISE EXCEPTION 'El cobro ya está pagado' USING ERRCODE = 'GZ020';
  END IF;
  IF v_pago.estado <> 'PENDIENTE' THEN
    RAISE EXCEPTION 'Ese pago informado ya se rechazó' USING ERRCODE = 'GZ021';
  END IF;
  IF p_arancel_visto IS NULL OR p_arancel_visto IS DISTINCT FROM v_cobro.monto THEN
    RAISE EXCEPTION 'La cuota cambió desde que viste este pago'
      USING ERRCODE = 'GZ021';
  END IF;
  IF v_pago.monto IS DISTINCT FROM v_cobro.monto AND v_nota IS NULL THEN
    RAISE EXCEPTION 'El monto informado no coincide con la cuota: sumá una nota para confirmarlo'
      USING ERRCODE = '22023';
  END IF;
  IF char_length(v_nota) > 200 THEN
    RAISE EXCEPTION 'La nota puede tener hasta 200 caracteres' USING ERRCODE = '22023';
  END IF;

  UPDATE public.pagos
  SET estado = 'CONFIRMADO',
      monto_lista = v_cobro.monto,
      nota = v_nota,
      confirmado_por = v_yo,
      confirmado_at = now(),
      resuelto_por = v_yo,
      resuelto_at = now()
  WHERE id = v_pago.id
  RETURNING * INTO v_pago;

  UPDATE public.cobros
  SET estado = 'PAGADO',
      monto = v_pago.monto,
      notas = COALESCE(v_nota, notas)
  WHERE id = v_cobro.id
  RETURNING * INTO v_cobro;

  -- Vigencia de la contratación: mismo criterio que registrar_pago (GOZS-1485, GOZS-1493). La cuota del
  -- ciclo vigente la corre desde la fecha que vencía, anclada al día de vencimiento.
  SELECT COALESCE(pm.duracion_meses, 1) INTO v_meses_plan
  FROM public.contrataciones c
  LEFT JOIN public.planes_membresia pm ON pm.id = c.plan_membresia_id
  WHERE c.id = v_cobro.contratacion_id;
  v_meses_plan := COALESCE(v_meses_plan, 1);

  UPDATE public.contrataciones ct
  SET
    fecha_fin = (date_trunc('month', v_cobro.fecha_vencimiento::timestamp) + make_interval(months => v_meses_plan))::date + (
      LEAST(
        ct.dia_vencimiento,
        EXTRACT(DAY FROM (date_trunc('month', v_cobro.fecha_vencimiento::timestamp) + make_interval(months => v_meses_plan + 1) - INTERVAL '1 day'))::INT
      ) - 1
    ),
    estado = public.fn_estado_contratacion_por_fecha(
      (date_trunc('month', v_cobro.fecha_vencimiento::timestamp) + make_interval(months => v_meses_plan))::date + (
        LEAST(
          ct.dia_vencimiento,
          EXTRACT(DAY FROM (date_trunc('month', v_cobro.fecha_vencimiento::timestamp) + make_interval(months => v_meses_plan + 1) - INTERVAL '1 day'))::INT
        ) - 1
      ),
      ct.dias_aviso_previo
    )
  WHERE ct.id = v_cobro.contratacion_id
    AND ct.estado <> 'EN_PAUSA'
    AND ct.fecha_fin IS NOT NULL
    AND v_cobro.fecha_vencimiento >= ct.fecha_fin;

  INSERT INTO public.auditoria_cambios (
    entidad, entidad_id, accion, motivo, autorizado_por, usuario_id, organizacion_id,
    valores_anteriores, valores_nuevos
  ) VALUES (
    'pagos', v_pago.id, 'PAGO_INFORMADO_CONFIRMADO', v_nota, v_yo, v_yo, v_pago.organizacion_id,
    jsonb_build_object('estado', 'PENDIENTE'),
    jsonb_build_object(
      'estado', 'CONFIRMADO', 'alumno_id', v_pago.alumno_id, 'cobro_id', v_pago.cobro_id,
      'monto', v_pago.monto, 'monto_lista', v_pago.monto_lista
    )
  );

  PERFORM private.avisar_pago_resuelto(v_pago.alumno_id);

  RETURN v_cobro;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7) RPC del head coach: rechazar con motivo
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rechazar_pago_informado(
  p_pago_id UUID,
  p_motivo TEXT
)
RETURNS public.pagos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_yo uuid := private.uid_actual();
  v_pago public.pagos%ROWTYPE;
  v_cobro public.cobros%ROWTYPE;
  -- Texto plano en una línea: saltos y tabulaciones pasan a un espacio.
  v_motivo text := NULLIF(btrim(regexp_replace(COALESCE(p_motivo, ''), '\s+', ' ', 'g')), '');
BEGIN
  IF v_yo IS NULL OR NOT COALESCE(private.es_head_coach(), false) THEN
    RAISE EXCEPTION 'Solo el head coach rechaza pagos informados' USING ERRCODE = '42501';
  END IF;

  -- Igual que al confirmar: el pedido es de la organización donde se generó y lo resuelve su head coach.
  SELECT * INTO v_pago FROM public.pagos WHERE id = p_pago_id;
  IF NOT FOUND OR v_pago.informado_at IS NULL OR v_pago.cobro_id IS NULL
     OR v_pago.organizacion_id IS DISTINCT FROM private.mi_organizacion() THEN
    RAISE EXCEPTION 'No encontramos ese pago informado' USING ERRCODE = 'P0002';
  END IF;

  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'Escribí el motivo del rechazo: lo ve el alumno' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_motivo) > 120 THEN
    RAISE EXCEPTION 'El motivo puede tener hasta 120 caracteres' USING ERRCODE = '22023';
  END IF;
  IF v_motivo ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'El motivo admite solo texto' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_cobro FROM public.cobros WHERE id = v_pago.cobro_id FOR UPDATE;
  IF NOT FOUND OR v_cobro.organizacion_id IS DISTINCT FROM v_pago.organizacion_id THEN
    RAISE EXCEPTION 'No encontramos ese pago informado' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_pago FROM public.pagos WHERE id = p_pago_id FOR UPDATE;

  -- Idempotente: ya rechazado, devuelve el pedido como quedó (con el motivo guardado).
  IF v_pago.estado = 'RECHAZADO' THEN
    RETURN v_pago;
  END IF;
  IF v_pago.estado <> 'PENDIENTE' THEN
    RAISE EXCEPTION 'Ese pago informado ya se confirmó' USING ERRCODE = 'GZ021';
  END IF;

  UPDATE public.pagos
  SET estado = 'RECHAZADO',
      motivo_rechazo = v_motivo,
      resuelto_por = v_yo,
      resuelto_at = now()
  WHERE id = v_pago.id
  RETURNING * INTO v_pago;

  INSERT INTO public.auditoria_cambios (
    entidad, entidad_id, accion, motivo, autorizado_por, usuario_id, organizacion_id,
    valores_anteriores, valores_nuevos
  ) VALUES (
    'pagos', v_pago.id, 'PAGO_INFORMADO_RECHAZADO', v_motivo, v_yo, v_yo, v_pago.organizacion_id,
    jsonb_build_object('estado', 'PENDIENTE'),
    jsonb_build_object(
      'estado', 'RECHAZADO', 'alumno_id', v_pago.alumno_id, 'cobro_id', v_pago.cobro_id, 'monto', v_pago.monto
    )
  );

  PERFORM private.avisar_pago_resuelto(v_pago.alumno_id);

  RETURN v_pago;
END;
$$;

-- ---------------------------------------------------------------------------
-- 8) La cuota se pagó por otro camino: el pedido pendiente se cierra solo
-- ---------------------------------------------------------------------------
-- registrar_pago (a mano) o una renovación dejan la cuota PAGADA con su propio pago. El pedido del
-- alumno no puede quedar PENDIENTE para siempre: se cierra como rechazado, con un motivo fijo y con
-- registro en el historial. No manda push (la cuota quedó paga).
CREATE OR REPLACE FUNCTION private.cerrar_pagos_informados_de_cuota_paga()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_yo uuid := private.uid_actual();
BEGIN
  WITH cerrados AS (
    UPDATE public.pagos p
    SET estado = 'RECHAZADO',
        motivo_rechazo = 'La cuota se registró como pagada por otro medio.',
        resuelto_por = v_yo,
        resuelto_at = now()
    WHERE p.cobro_id = NEW.id AND p.estado = 'PENDIENTE' AND p.informado_at IS NOT NULL
    RETURNING p.id, p.organizacion_id, p.alumno_id, p.cobro_id, p.monto
  )
  INSERT INTO public.auditoria_cambios (
    entidad, entidad_id, accion, motivo, autorizado_por, usuario_id, organizacion_id,
    valores_anteriores, valores_nuevos
  )
  SELECT 'pagos', c.id, 'PAGO_INFORMADO_CERRADO', 'La cuota se registró como pagada por otro medio.',
         v_yo, v_yo, c.organizacion_id,
         jsonb_build_object('estado', 'PENDIENTE'),
         jsonb_build_object('estado', 'RECHAZADO', 'alumno_id', c.alumno_id, 'cobro_id', c.cobro_id, 'monto', c.monto)
  FROM cerrados c;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_cobros_cierra_pagos_informados ON public.cobros;
CREATE TRIGGER trg_cobros_cierra_pagos_informados
  AFTER UPDATE OF estado ON public.cobros
  FOR EACH ROW
  WHEN (NEW.estado = 'PAGADO' AND OLD.estado IS DISTINCT FROM 'PAGADO')
  EXECUTE FUNCTION private.cerrar_pagos_informados_de_cuota_paga();

-- ---------------------------------------------------------------------------
-- 9) El aviso de alta se oculta cuando el alumno PAGÓ, no cuando avisa que pagó
-- ---------------------------------------------------------------------------
-- listar_avisos_alta_alumno (20261231250000) ocultaba el aviso con cualquier fila de pagos posterior al
-- aviso. Hasta acá toda fila de pagos era un cobro; ahora un pedido pendiente o rechazado también lo es,
-- y con solo informar un pago (aunque después se rechace) el alumno hacía desaparecer el aviso de alta
-- del Inicio del head coach, con su deuda sin cobrar. Mismo cuerpo vigente (INVOKER, mismo OID y mismos
-- permisos); el único cambio es mirar solo los pagos CONFIRMADO. El cuerpo vigente es el de 250000 tal como
-- lo dejó 20261231258000 (GOZS-1826): el destinatario se lee con private.uid_actual() y no con el helper
-- del esquema de identidad, que org_definer no puede usar en Supabase (guardián org-definer-sin-auth).
CREATE OR REPLACE FUNCTION public.listar_avisos_alta_alumno()
RETURNS TABLE (
  id uuid, coach_id uuid, coach_nombre text, alumno_id uuid, alumno_nombre text,
  monto_pendiente numeric, created_at timestamptz
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT a.id, a.coach_id,
         coalesce(nullif(btrim(c.nombre_completo), ''), c.email, 'Un coach'),
         a.alumno_id,
         coalesce(nullif(btrim(al.nombre_completo), ''), al.email, 'Alumno nuevo'),
         (SELECT nullif(sum(co.monto), 0) FROM public.cobros co
           WHERE co.alumno_id = a.alumno_id AND co.estado IN ('PENDIENTE', 'VENCIDO')),
         a.created_at
  FROM public.avisos_alta_alumno a
  LEFT JOIN public.perfiles c ON c.id = a.coach_id
  LEFT JOIN public.perfiles al ON al.id = a.alumno_id
  WHERE a.destinatario_id = (SELECT private.uid_actual()) AND a.descartado_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.pagos pg
      WHERE pg.alumno_id = a.alumno_id AND pg.created_at >= a.created_at AND pg.estado = 'CONFIRMADO'
    )
  ORDER BY a.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.listar_avisos_alta_alumno() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_avisos_alta_alumno() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10) Dueño y permisos (como 250000 a 260000)
-- ---------------------------------------------------------------------------
GRANT CREATE ON SCHEMA public, private TO org_definer;
ALTER FUNCTION public.informar_pago(UUID, NUMERIC, TEXT, TEXT) OWNER TO org_definer;
ALTER FUNCTION public.confirmar_pago_informado(UUID, NUMERIC, TEXT) OWNER TO org_definer;
ALTER FUNCTION public.rechazar_pago_informado(UUID, TEXT) OWNER TO org_definer;
ALTER FUNCTION private.avisar_pago_resuelto(UUID) OWNER TO org_definer;
ALTER FUNCTION private.cerrar_pagos_informados_de_cuota_paga() OWNER TO org_definer;
REVOKE CREATE ON SCHEMA public, private FROM org_definer;

REVOKE ALL ON FUNCTION public.informar_pago(UUID, NUMERIC, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.confirmar_pago_informado(UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rechazar_pago_informado(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.informar_pago(UUID, NUMERIC, TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirmar_pago_informado(UUID, NUMERIC, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rechazar_pago_informado(UUID, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION private.avisar_pago_resuelto(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.cerrar_pagos_informados_de_cuota_paga() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.informar_pago(UUID, NUMERIC, TEXT, TEXT) IS
  'El alumno informa un pago por transferencia de una cuota suya e impaga, con la foto ya subida a comprobantes-pago. Nace PENDIENTE.';
COMMENT ON FUNCTION public.confirmar_pago_informado(UUID, NUMERIC, TEXT) IS
  'El head coach de la organización del pedido confirma un pago informado: cobra el monto guardado, deja la cuota PAGADA y registra el cambio. No recibe el monto.';
COMMENT ON FUNCTION public.rechazar_pago_informado(UUID, TEXT) IS
  'El head coach de la organización del pedido rechaza un pago informado con un motivo (texto plano, hasta 120 caracteres) que ve el alumno.';

-- ---------------------------------------------------------------------------
-- 11) Inicio · «Actividad»: aviso de pago informado por confirmar y su descarte
-- ---------------------------------------------------------------------------
-- La tabla nació en 20261231266000 solo con SESION_TERMINADA. Las filas que ya hay cumplen los CHECK nuevos.
ALTER TABLE public.actividad_descartes
  ADD COLUMN IF NOT EXISTS pago_id uuid REFERENCES public.pagos (id) ON DELETE CASCADE;

ALTER TABLE public.actividad_descartes DROP CONSTRAINT IF EXISTS actividad_descartes_tipo;
ALTER TABLE public.actividad_descartes ADD CONSTRAINT actividad_descartes_tipo
  CHECK (tipo IN ('SESION_TERMINADA', 'PAGO_INFORMADO'));
ALTER TABLE public.actividad_descartes DROP CONSTRAINT IF EXISTS actividad_descartes_referencia;
ALTER TABLE public.actividad_descartes ADD CONSTRAINT actividad_descartes_referencia CHECK (
  (tipo = 'SESION_TERMINADA' AND sesion_id IS NOT NULL AND pago_id IS NULL)
  OR (tipo = 'PAGO_INFORMADO' AND pago_id IS NOT NULL AND sesion_id IS NULL)
);
COMMENT ON TABLE public.actividad_descartes IS
  'Inicio · Actividad: avisos que cada persona descartó. Fila propia; no borra la sesión ni el pago.';

CREATE UNIQUE INDEX IF NOT EXISTS actividad_descartes_una_por_pago
  ON public.actividad_descartes (usuario_id, pago_id) WHERE pago_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_actividad_descartes_pago_id
  ON public.actividad_descartes (pago_id) WHERE pago_id IS NOT NULL;

-- Fila propia. Al insertar, además: solo el equipo, y solo sobre una sesión o un pago que quien inserta
-- puede leer (las subconsultas corren con su RLS) y que es de la misma organización que la fila.
DROP POLICY IF EXISTS actividad_descartes_insert ON public.actividad_descartes;
CREATE POLICY actividad_descartes_insert ON public.actividad_descartes FOR INSERT TO authenticated
  WITH CHECK (
    usuario_id = (SELECT auth.uid())
    AND (SELECT private.es_entrenador_o_admin())
    AND (
      (actividad_descartes.sesion_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.registro_sesiones s
        WHERE s.id = actividad_descartes.sesion_id AND s.organizacion_id = actividad_descartes.organizacion_id
      ))
      OR (actividad_descartes.pago_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.pagos p
        WHERE p.id = actividad_descartes.pago_id AND p.organizacion_id = actividad_descartes.organizacion_id
      ))
    )
  );

-- Pagos informados por confirmar (los que la RLS de pagos deja leer: el head coach, por la RESTRICTIVE
-- del punto 2) y sesiones terminadas en las últimas 24 horas, sin los que quien llama descartó. Primero
-- lo que espera respuesta. Sin acceso financiero el aviso de pago no viaja.
CREATE OR REPLACE FUNCTION private.studio_bloque_actividad()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  c_ventana CONSTANT interval := interval '24 hours';
  c_tope_sesiones CONSTANT integer := 30;
  c_tope_pagos CONSTANT integer := 20;
  v_uid uuid := (SELECT private.uid_actual());
  v_org uuid := (SELECT private.mi_organizacion());
  v_head boolean := COALESCE((SELECT private.es_admin()), false);
  v_fin boolean;
  v_out jsonb;
BEGIN
  IF v_uid IS NULL OR v_org IS NULL OR NOT COALESCE((SELECT private.es_entrenador_o_admin()), false) THEN
    RETURN jsonb_build_object('avisos', '[]'::jsonb);
  END IF;
  v_fin := v_head OR COALESCE((SELECT public.tiene_acceso_financiero()), false);

  WITH pagos AS MATERIALIZED (
    SELECT pg.id, pg.alumno_id, pg.informado_at AS cuando, pg.monto
    FROM public.pagos pg
    WHERE v_fin
      AND pg.estado = 'PENDIENTE'
      AND pg.informado_at IS NOT NULL
      AND pg.organizacion_id = v_org
      AND pg.alumno_id <> v_uid
      AND NOT EXISTS (
        SELECT 1 FROM public.actividad_descartes x WHERE x.usuario_id = v_uid AND x.pago_id = pg.id
      )
    ORDER BY pg.informado_at DESC, pg.id
    LIMIT c_tope_pagos
  ),
  terminadas AS MATERIALIZED (
    SELECT s.id, s.alumno_id, s.dia_id, COALESCE(s.finalizada_at, s.updated_at) AS cuando,
           s.duracion_minutos, s.cierre_automatico
    FROM public.registro_sesiones s
    WHERE s.estado = 'COMPLETADA'
      AND s.clase_id IS NULL
      AND s.organizacion_id = v_org
      AND s.alumno_id <> v_uid
      AND s.updated_at > now() - c_ventana
      AND COALESCE(s.finalizada_at, s.updated_at) > now() - c_ventana
      AND (
        (v_head AND s.alumno_id IN (
          SELECT m.perfil_id FROM public.organizacion_miembros m
          WHERE m.organizacion_id = v_org AND m.estado = 'ACTIVO'
        ))
        OR (NOT v_head AND s.alumno_id IN (SELECT private.mis_alumnos()))
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.actividad_descartes x WHERE x.usuario_id = v_uid AND x.sesion_id = s.id
      )
    ORDER BY COALESCE(s.finalizada_at, s.updated_at) DESC, s.id
    LIMIT c_tope_sesiones
  ),
  avisos AS (
    SELECT 0 AS grupo, pg.cuando, pg.id,
           jsonb_build_object(
             'id', 'pago:' || pg.id::text,
             'tipo', 'pago_informado',
             'ref_id', pg.id,
             'alumno_id', pg.alumno_id,
             'alumno_nombre', COALESCE(NULLIF(btrim(p.nombre_completo), ''), 'Alumno'),
             'cuando', pg.cuando,
             'monto', CASE WHEN v_fin THEN pg.monto ELSE NULL END
           ) AS aviso
    FROM pagos pg
    LEFT JOIN public.perfiles p ON p.id = pg.alumno_id
    UNION ALL
    SELECT 1 AS grupo, t.cuando, t.id,
           jsonb_build_object(
             'id', 'sesion:' || t.id::text,
             'tipo', 'sesion_terminada',
             'ref_id', t.id,
             'alumno_id', t.alumno_id,
             'alumno_nombre', COALESCE(NULLIF(btrim(p.nombre_completo), ''), 'Alumno'),
             'cuando', t.cuando,
             'dia_nombre', dr.nombre,
             'duracion_min', t.duracion_minutos,
             'cierre_automatico', t.cierre_automatico
           ) AS aviso
    FROM terminadas t
    LEFT JOIN public.perfiles p ON p.id = t.alumno_id
    LEFT JOIN public.dias_rutina dr ON dr.id = t.dia_id
  )
  SELECT jsonb_build_object(
    'avisos', COALESCE(jsonb_agg(a.aviso ORDER BY a.grupo, a.cuando DESC, a.id), '[]'::jsonb)
  )
    INTO v_out
  FROM avisos a;

  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION private.studio_bloque_actividad() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.studio_bloque_actividad() TO authenticated, service_role;

-- Recibe el tipo (lista cerrada) y el id de la sesión o del pago; la persona, la organización y la
-- fecha las pone la base. Solo sobre algo que quien llama puede leer. Repetirlo no hace nada.
CREATE OR REPLACE FUNCTION public.descartar_actividad(p_tipo text, p_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT private.uid_actual());
  v_org uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  v_org := (SELECT private.mi_organizacion());
  IF v_org IS NULL OR NOT COALESCE((SELECT private.es_entrenador_o_admin()), false) THEN
    RAISE EXCEPTION 'Sin acceso a la actividad de Inicio' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_tipo IS NULL OR p_tipo NOT IN ('SESION_TERMINADA', 'PAGO_INFORMADO') THEN
    RAISE EXCEPTION 'Aviso inválido' USING ERRCODE = '22023';
  END IF;

  IF p_tipo = 'SESION_TERMINADA' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.registro_sesiones s
      WHERE s.id = p_id AND s.organizacion_id = v_org AND s.estado = 'COMPLETADA' AND s.alumno_id <> v_uid
    ) THEN
      RAISE EXCEPTION 'Aviso inexistente' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.actividad_descartes (organizacion_id, usuario_id, tipo, sesion_id)
    VALUES (v_org, v_uid, p_tipo, p_id)
    ON CONFLICT (usuario_id, sesion_id) WHERE sesion_id IS NOT NULL DO NOTHING;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.pagos pg
      WHERE pg.id = p_id AND pg.organizacion_id = v_org AND pg.informado_at IS NOT NULL AND pg.alumno_id <> v_uid
    ) THEN
      RAISE EXCEPTION 'Aviso inexistente' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.actividad_descartes (organizacion_id, usuario_id, tipo, pago_id)
    VALUES (v_org, v_uid, p_tipo, p_id)
    ON CONFLICT (usuario_id, pago_id) WHERE pago_id IS NOT NULL DO NOTHING;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.descartar_actividad(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.descartar_actividad(text, uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.descartar_actividad(text, uuid) IS
  'Inicio · Actividad: oculta un aviso solo para quien llama. No toca la sesión ni el pago. INVOKER, idempotente.';

COMMIT;
