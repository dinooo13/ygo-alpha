export interface AuthSession {
  session: unknown
  user: {
    email: string
    name: string
  }
}

/** The session, `null` when signed out, `undefined` when the server couldn't say (rate limit, error, offline). */
export async function getAuthSession(headers?: HeadersInit): Promise<AuthSession | null | undefined> {
  try {
    return await $fetch<AuthSession | null>('/api/auth/get-session', {
      credentials: 'include',
      headers,
    }) ?? null
  }
  catch {
    return undefined
  }
}

export async function waitForAuthSession() {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const session = await getAuthSession()

    if (session) {
      return true
    }

    await new Promise(resolve => setTimeout(resolve, 50))
  }

  return false
}
