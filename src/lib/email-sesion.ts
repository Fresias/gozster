/**
 * Email del usuario para rótulos de la interfaz (menú de cuenta de Studio).
 *
 * Sale de la sesión local (`getSession()`, sin red mientras el token no venció), así que no hace
 * falta un `GET /auth/v1/user` solo para mostrar un texto. Si no hay sesión local a mano, o el
 * cliente no la expone, se pregunta a Auth como antes. No sirve para decidir permisos: para eso
 * están el servidor y RLS.
 */
type Respuesta<T> = { data?: T | null } | null | undefined;

export interface AuthParaEmail {
  getSession?: () => Promise<Respuesta<{ session?: { user?: { email?: string | null } | null } | null }>>;
  getUser: () => Promise<Respuesta<{ user?: { email?: string | null } | null }>>;
}

export async function emailDeLaSesion(auth: AuthParaEmail): Promise<string | null> {
  if (typeof auth.getSession === "function") {
    try {
      const email = (await auth.getSession())?.data?.session?.user?.email;
      if (email) return email;
    } catch {
      // Sin sesión local legible: se pregunta a Auth.
    }
  }
  return (await auth.getUser())?.data?.user?.email ?? null;
}
