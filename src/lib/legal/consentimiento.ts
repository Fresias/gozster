/**
 * GOZS-1117: consentimiento de datos (Ley 25.326 arts. 6, 7 y 12 + Disposición AAIP 10/2008).
 *
 * `TEXTO_CONSENTIMIENTO_MD` es copia literal de `docs/legal/consentimiento-datos.md`
 * (un test de paridad lo garantiza). Si cambia el texto de forma sustancial, subí
 * `CONSENT_VERSION`: los alumnos vuelven a ver la pantalla de consentimiento.
 */
export const CONSENT_VERSION = "2026-12-v1";

export const TEXTO_CONSENTIMIENTO_MD = `# Consentimiento para el tratamiento de datos personales — GOZSter

Versión 2026-12-v1

**Responsable:** {{RESPONSABLE_NOMBRE}} (CUIT {{CUIT}}), con domicilio en {{DOMICILIO}}. Contacto: {{EMAIL_PRIVACIDAD}}.

**Qué datos tratamos:** (a) datos de cuenta: nombre, email y teléfono; (b) datos de entrenamiento: rutinas, series, cargas, repeticiones, RPE, asistencia y duración de sesiones; (c) **datos de salud (sensibles)**: molestias o dolores informados, peso corporal, sexo y respuestas del cuestionario inicial; (d) datos de membresía y cobros.

**Para qué:** prescribir y ajustar tu entrenamiento, que tu entrenador vea tu progreso y tus molestias para adaptar la carga, calcular métricas (1RM estimado, volumen) y gestionar tu membresía. **No** vendemos tus datos ni los usamos para publicidad de terceros.

**Quién accede:** tu entrenador asignado y el responsable de la plataforma. Los datos se alojan en proveedores de infraestructura (Supabase y Vercel) con servidores fuera de Argentina. Al aceptar, consentís esa transferencia internacional.

**Carácter de los datos:** los datos de cuenta y de entrenamiento son necesarios para prestar el servicio. Los datos de salud son **voluntarios**: nadie está obligado a proporcionarlos. Si no los aceptás, tu entrenador no podrá ver molestias ni ajustar la carga en base a ellas.

**Conservación:** mientras tu cuenta esté activa y hasta {{PLAZO}} después de la baja, salvo obligación legal.

**Tus derechos:** podés pedir acceso, rectificación, actualización o supresión de tus datos, y revocar este consentimiento, escribiendo a {{EMAIL_PRIVACIDAD}}. El acceso se responde en 10 días corridos y la rectificación o supresión en 5 días hábiles.

**Actividad física:** GOZSter es una herramienta de registro y no reemplaza la evaluación médica. Antes de entrenar debés contar con tu apto físico vigente.

*El titular de los datos personales tiene la facultad de ejercer el derecho de acceso a los mismos en forma gratuita a intervalos no inferiores a seis meses, salvo que se acredite un interés legítimo al efecto conforme lo establecido en el artículo 14, inciso 3 de la Ley N° 25.326. La AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA, en su carácter de Órgano de Control de la Ley N° 25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de datos personales.*
`;

/** Bloque del subconjunto de markdown que usa el texto legal (sin librería: Ponytail). */
export type BloqueLegal =
  | { tipo: "titulo"; texto: string }
  | { tipo: "parrafo"; texto: string };

/** Tramo inline: texto plano, **negrita** o *cursiva*. */
export type TramoLegal = { estilo: "normal" | "negrita" | "cursiva"; texto: string };

/** Separa el markdown en bloques: `# ` es título, el resto son párrafos separados por línea en blanco. */
export function parsearBloquesLegales(md: string): BloqueLegal[] {
  return md
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) =>
      b.startsWith("# ")
        ? { tipo: "titulo" as const, texto: b.slice(2).trim() }
        : { tipo: "parrafo" as const, texto: b.replace(/\n/g, " ") },
    );
}

/** Parte un párrafo en tramos `**negrita**` / `*cursiva*` / texto plano. */
export function parsearTramosLegales(texto: string): TramoLegal[] {
  const tramos: TramoLegal[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let ultimo = 0;
  for (const m of texto.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > ultimo) tramos.push({ estilo: "normal", texto: texto.slice(ultimo, idx) });
    tramos.push(m[1] !== undefined ? { estilo: "negrita", texto: m[1] } : { estilo: "cursiva", texto: m[2]! });
    ultimo = idx + m[0].length;
  }
  if (ultimo < texto.length) tramos.push({ estilo: "normal", texto: texto.slice(ultimo) });
  return tramos;
}

/** Registro local del consentimiento (espejo de una fila de `consentimientos_datos`). */
export interface RegistroConsentimiento {
  id: string;
  version: string;
  aceptaTratamiento: boolean;
  aceptaDatosSalud: boolean;
  /** ISO del momento real de aceptación (se conserva aunque se sincronice más tarde). */
  aceptadoAt: string;
  userAgent: string | null;
}

/** Vigente = misma versión que la actual y tratamiento aceptado. */
export function esConsentimientoVigente(
  registro: RegistroConsentimiento | null | undefined,
  version: string = CONSENT_VERSION,
): boolean {
  return !!registro && registro.version === version && registro.aceptaTratamiento;
}

export interface FilaConsentimiento {
  id: string;
  version: string;
  acepta_tratamiento: boolean;
  acepta_datos_salud: boolean;
  aceptado_at: string;
  user_agent: string | null;
  revocado_at: string | null;
}

/**
 * Elige la fila vigente entre las del usuario: la más reciente de la versión pedida,
 * salvo que esa última sea una revocación (`revocado_at`) o no acepte el tratamiento.
 */
export function registroVigenteDeFilas(
  filas: readonly FilaConsentimiento[],
  version: string = CONSENT_VERSION,
): RegistroConsentimiento | null {
  const ultima = [...filas]
    .filter((f) => f.version === version)
    .sort((a, b) => Date.parse(b.aceptado_at) - Date.parse(a.aceptado_at))[0];
  if (!ultima || ultima.revocado_at || !ultima.acepta_tratamiento) return null;
  return {
    id: ultima.id,
    version: ultima.version,
    aceptaTratamiento: ultima.acepta_tratamiento,
    aceptaDatosSalud: ultima.acepta_datos_salud,
    aceptadoAt: ultima.aceptado_at,
    userAgent: ultima.user_agent,
  };
}
