import { randomUUID } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'
import type { PrismaClient } from '../generated/client.js'

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly details?: Record<string, number>) { super(code) }
}

export type Identity = { id: string, email: string, isEvaluation: boolean, sessionRevision: number }
export const owner = (identity: Identity) => ({ userId: identity.id })
export const publicUser = ({ id, email, isEvaluation }: Identity) => ({
  id, email: isEvaluation ? null : email, isEvaluation,
})

const issuer = 'twiggy-genie'
const audience = 'twiggy-api'
const algorithm = 'HS256'

export function signingKey(env: NodeJS.ProcessEnv) {
  const value = env.JWT_SECRET
  if (!value || value.trim().length < 64) throw new Error('JWT configuration missing or invalid')
  return new TextEncoder().encode(value)
}

export function sessions(db: PrismaClient, key: Uint8Array) {
  async function issue(user: Identity) {
    return new SignJWT({ rev: user.sessionRevision, kind: user.isEvaluation ? 'eval' : 'user' })
      .setProtectedHeader({ alg: algorithm, typ: 'JWT' }).setSubject(user.id)
      .setIssuer(issuer).setAudience(audience).setJti(randomUUID())
      .setIssuedAt().setExpirationTime('1h').sign(key)
  }

  // Both HTTP handlers and the future MCP adapter must resolve the live revision.
  async function resolve(header: string | undefined): Promise<Identity> {
    const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(header ?? '')?.[1]
    const unauthorized = new ApiError(401, 'unauthorized')
    if (!token || token.length > 2048) throw unauthorized
    const verified = await jwtVerify(token, key, {
      issuer, audience, algorithms: [algorithm], typ: 'JWT', maxTokenAge: '1h',
      requiredClaims: ['exp','iat','sub','rev','kind','jti'],
    }).catch(() => null)
    if (!verified?.payload.sub || typeof verified.payload.sub !== 'string') throw unauthorized
    const user = await db.user.findUnique({
      where: { id: verified.payload.sub },
      select: { id: true, email: true, isEvaluation: true, sessionRevision: true },
    })
    if (!user || user.sessionRevision !== verified.payload.rev
      || verified.payload.kind !== (user.isEvaluation ? 'eval' : 'user')) throw unauthorized
    return user
  }
  return { issue, resolve }
}
