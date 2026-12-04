/**
 * Contrato legal y helpers puros de consentimiento de datos personales y de salud
 * (Ley N° 25.326 · Disposición AAIP 10/2008).
 *
 * Fuente canónica de texto sincronizada con `docs/legal/consentimiento-datos.md`
 * sin dependencias de markdown ni lectura en disco en cliente (compatible PWA offline).
 */

export const CONSENT_VERSION = "2026-12-v1";

export interface FragmentoTextoLegal {
  texto: string;
  enfasis?: boolean;
}

export interface SeccionConsentimientoLegal {
  id: string;
  titulo: string;
  fragmentos: readonly FragmentoTextoLegal[];
}

export const CONSENTIMIENTO_TITULO =
  "Consentimiento para el tratamiento de datos personales — GOZSter";

export const CONSENTIMIENTO_SECCIONES: readonly SeccionConsentimientoLegal[] = [
  {
    id: "responsable",
    titulo: "Responsable",
    fragmentos: [
      {
        texto:
          "{{RESPONSABLE_NOMBRE}} (CUIT {{CUIT}}), con domicilio en {{DOMICILIO}}. Contacto: {{EMAIL_PRIVACIDAD}}.",
      },
    ],
  },
  {
    id: "datos",
    titulo: "Qué datos tratamos",
    fragmentos: [
      {
        texto:
          "(a) datos de cuenta: nombre, email y teléfono; (b) datos de entrenamiento: rutinas, series, cargas, repeticiones, RPE, asistencia y duración de sesiones; (c) ",
      },
      { texto: "datos de salud (sensibles)", enfasis: true },
      {
        texto:
          ": molestias o dolores informados, peso corporal, sexo y respuestas del cuestionario inicial; (d) datos de membresía y cobros.",
      },
    ],
  },
  {
    id: "finalidad",
    titulo: "Para qué",
    fragmentos: [
      {
        texto:
          "prescribir y ajustar tu entrenamiento, que tu entrenador vea tu progreso y tus molestias para adaptar la carga, calcular métricas (1RM estimado, volumen) y gestionar tu membresía. ",
      },
      { texto: "No", enfasis: true },
      { texto: " vendemos tus datos ni los usamos para publicidad de terceros." },
    ],
  },
  {
    id: "acceso",
    titulo: "Quién accede",
    fragmentos: [
      {
        texto:
          "tu entrenador asignado y el responsable de la plataforma. Los datos se alojan en proveedores de infraestructura (Supabase y Vercel) con servidores fuera de Argentina. Al aceptar, consentís esa transferencia internacional.",
      },
    ],
  },
  {
    id: "caracter",
    titulo: "Carácter de los datos",
    fragmentos: [
      {
        texto:
          "los datos de cuenta y de entrenamiento son necesarios para prestar el servicio. Los datos de salud son ",
      },
      { texto: "voluntarios", enfasis: true },
      {
        texto:
          ": nadie está obligado a proporcionarlos. Si no los aceptás, tu entrenador no podrá ver molestias ni ajustar la carga en base a ellas.",
      },
    ],
  },
  {
    id: "conservacion",
    titulo: "Conservación",
    fragmentos: [
      {
        texto:
          "mientras tu cuenta esté activa y hasta {{PLAZO}} después de la baja, salvo obligación legal.",
      },
    ],
  },
  {
    id: "derechos",
    titulo: "Tus derechos",
    fragmentos: [
      {
        texto:
          "podés pedir acceso, rectificación, actualización o supresión de tus datos, y revocar este consentimiento, escribiendo a {{EMAIL_PRIVACIDAD}}. El acceso se responde en 10 días corridos y la rectificación o supresión en 5 días hábiles.",
      },
    ],
  },
  {
    id: "actividad-fisica",
    titulo: "Actividad física",
    fragmentos: [
      {
        texto:
          "GOZSter es una herramienta de registro y no reemplaza la evaluación médica. Antes de entrenar debés contar con tu apto físico vigente.",
      },
    ],
  },
] as const;

export const CONSENTIMIENTO_LEYENDA_AAIP =
  "El titular de los datos personales tiene la facultad de ejercer el derecho de acceso a los mismos en forma gratuita a intervalos no inferiores a seis meses, salvo que se acredite un interés legítimo al efecto conforme lo establecido en el artículo 14, inciso 3 de la Ley N° 25.326. La AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA, en su carácter de Órgano de Control de la Ley N° 25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de datos personales.";

export interface ConsentimientoDatosVigente {
  version: string;
  acepta_tratamiento: boolean;
  acepta_datos_salud: boolean;
  aceptado_at: string;
  revocado_at?: string | null;
}

export interface ConsentimientoDatosPendiente {
  version: string;
  acepta_tratamiento: boolean;
  acepta_datos_salud: boolean;
  aceptado_at: string;
  user_agent: string | null;
}

export function esConsentimientoVigente(
  consentimiento: ConsentimientoDatosVigente | null | undefined,
  versionEsperada: string = CONSENT_VERSION,
): boolean {
  return Boolean(
    consentimiento &&
      consentimiento.version === versionEsperada &&
      consentimiento.acepta_tratamiento === true &&
      !consentimiento.revocado_at,
  );
}

export function tieneConsentimientoDatosSalud(
  consentimiento: ConsentimientoDatosVigente | null | undefined,
  versionEsperada: string = CONSENT_VERSION,
): boolean {
  return (
    esConsentimientoVigente(consentimiento, versionEsperada) &&
    consentimiento?.acepta_datos_salud === true
  );
}

/**
 * Determina si una acción de escritura de datos de salud (como `molestias_sesion`)
 * debe bloquearse por falta de consentimiento expreso.
 *
 * - Si existe registro de consentimiento en estado (acepta_datos_salud = false,
 *   versión vencida o revocado): bloquea.
 * - Si ya se verificó consentimiento (`consentimientoDatosCargado === true`) y es `null`: bloquea.
 */
export function esEscrituraDatosSaludBloqueada(
  state: {
    consentimientoDatos: ConsentimientoDatosVigente | null;
    consentimientoDatosCargado: boolean;
  },
  versionEsperada: string = CONSENT_VERSION,
): boolean {
  if (state.consentimientoDatos) {
    return !tieneConsentimientoDatosSalud(state.consentimientoDatos, versionEsperada);
  }
  return state.consentimientoDatosCargado;
}
