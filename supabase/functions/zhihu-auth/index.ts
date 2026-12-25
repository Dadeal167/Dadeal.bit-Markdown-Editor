import { createClient } from 'npm:@supabase/supabase-js@2.119.2'
import {
  exchangeZhihuAuthorization, readZhihuIdentity, readZhihuPublicPage,
  ZHIHU_REDIRECT_URI, ZhihuOAuthError, zhihuAuthorizationUrl,
  type ContentSortField, type ContentSortOrder, type ContentTypeFilter,
  type ListKind, type UserGrant, type ZhihuIdentity,
} from '../_shared/zhihu-oauth.ts'

const origin = new URL(ZHIHU_REDIRECT_URI).origin
const flows = 'dadealbit_zhihu_flows'
const accounts = 'dadealbit_zhihu_accounts'
const opaque = /^[a-f0-9]{64}$/
const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
const cors = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Vary': 'Origin',
}
const errors: Partial<Record<string, number>> = {
  invalid_request: 400, invalid_callback: 400, invalid_state: 400, invalid_pagination: 400,
  authorization_denied: 400, authorization_required: 401, account_conflict: 409,
  verified_email_required: 409,
  upstream_limit: 429, configuration_required: 503, upstream_error: 502, invalid_response: 502,
}
class RequestError extends Error {}

function configuration() {
  const appId = Deno.env.get('ZHIHU_OAUTH_APP_ID')?.trim()
  const appKey = Deno.env.get('ZHIHU_OAUTH_APP_KEY')?.trim()
  const url = Deno.env.get('SUPABASE_URL')
  const adminKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!appId || !appKey || !url || !adminKey) throw new RequestError('configuration_required')
  return { credentials: { appId, appKey }, admin: createClient(url, adminKey, { auth: authOptions }) }
}
type Admin = ReturnType<typeof configuration>['admin']

async function signedInUser(admin: Admin, request: Request) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1]
  if (!token) throw new RequestError('authorization_required')
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) throw new RequestError('authorization_required')
  return data.user
}

function randomHex() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
}
async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}
function nonce(value: unknown) {
  if (typeof value !== 'string' || !opaque.test(value)) throw new RequestError('invalid_state')
  return value
}
function checked<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw new RequestError('upstream_error')
  return result.data
}
function reply(data: Record<string, unknown>, status = 200) {
  return Response.json(data, { status, headers: cors })
}
async function parseBody(request: Request) {
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError('invalid_request')
  }
  const text = await request.text()
  if (text.length > 8192) throw new RequestError('invalid_request')
  let body: unknown
  try { body = JSON.parse(text) }
  catch { throw new RequestError('invalid_request') }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError('invalid_request')
  return body as Record<string, unknown>
}

async function findAccount(admin: Admin, uid: string) {
  const row = checked(await admin.from(accounts).select('user_id').eq('uid', uid).maybeSingle())
  return row?.user_id as string | undefined
}

function buildZhihuMetadata(
  profile: ZhihuIdentity,
  existing?: Record<string, unknown>,
  isZhihuPrimary = false,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(existing ?? {}), zhihu_uid: profile.uid }
  if (profile.name) next.zhihu_name = profile.name
  if (profile.avatarUrl) next.zhihu_avatar_url = profile.avatarUrl
  if (profile.headline) next.zhihu_headline = profile.headline
  if (profile.profileUrl) next.zhihu_url = profile.profileUrl
  if (isZhihuPrimary) {
    next.provider = 'zhihu'
    if (profile.name) {
      next.full_name = profile.name
      next.name = profile.name
    }
    if (profile.avatarUrl) next.avatar_url = profile.avatarUrl
  } else {
    if (!next.avatar_url && profile.avatarUrl) next.avatar_url = profile.avatarUrl
    if (!next.full_name && profile.name) next.full_name = profile.name
  }
  return next
}

async function syncZhihuUserMetadata(admin: Admin, userId: string, profile: ZhihuIdentity) {
  const { data, error } = await admin.auth.admin.getUserById(userId)
  if (error || !data.user) return
  const isPrimary = Boolean(data.user.email?.endsWith('@login.dadealbit.invalid'))
  const nextMetadata = buildZhihuMetadata(profile, data.user.user_metadata, isPrimary)
  await admin.auth.admin.updateUserById(userId, { user_metadata: nextMetadata })
}

async function saveAccount(
  admin: Admin, profile: ZhihuIdentity, grant: UserGrant, linkUserId: string | null,
) {
  const fields = {
    display_name: profile.name,
    access_token: grant.accessToken,
    expires_at: new Date(grant.expiresAt).toISOString(),
  }
  let userId = await findAccount(admin, profile.uid)
  if (userId && linkUserId && userId !== linkUserId) throw new RequestError('account_conflict')
  if (!userId) {
    let createdUserId: string | undefined
    if (linkUserId) {
      const current = checked(await admin.from(accounts).select('uid').eq('user_id', linkUserId).maybeSingle())
      if (current) throw new RequestError('account_conflict')
      userId = linkUserId
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email: 'zhihu-' + crypto.randomUUID() + '@login.dadealbit.invalid',
        email_confirm: true,
        user_metadata: buildZhihuMetadata(profile, undefined, true),
      })
      if (error || !data.user) throw new RequestError('upstream_error')
      userId = createdUserId = data.user.id
    }
    const insert = await admin.from(accounts).insert({ uid: profile.uid, user_id: userId, ...fields })
    if (!insert.error) {
      if (linkUserId) await syncZhihuUserMetadata(admin, userId, profile)
      return userId
    }
    if (insert.error.code !== '23505') throw new RequestError('upstream_error')
    const winner = await findAccount(admin, profile.uid)
    if (createdUserId && winner && winner !== createdUserId) {
      // This user was just created here and has received no session.
      await admin.auth.admin.deleteUser(createdUserId)
    }
    if (!winner || (linkUserId && winner !== linkUserId)) throw new RequestError('account_conflict')
    userId = winner
  }
  const updated = checked(await admin.from(accounts).update(fields)
    .eq('uid', profile.uid).eq('user_id', userId).select('user_id').maybeSingle())
  if (!updated) throw new RequestError('account_conflict')
  await syncZhihuUserMetadata(admin, userId, profile)
  return userId
}

async function exchange(admin: Admin, credentials: { appId: string; appKey: string }, request: Request, data: Record<string, unknown>) {
  const state = nonce(data.state)
  const proofHash = await digest(nonce(data.proof))
  if (typeof data.code !== 'string' || !data.code.trim()) throw new RequestError('invalid_callback')
  const now = new Date().toISOString()
  const matchingFlow = admin.from(flows).select('user_id').eq('state', state).eq('proof_hash', proofHash).gt('expires_at', now)
  const pending = checked(await matchingFlow.maybeSingle())
  if (!pending) throw new RequestError('invalid_state')
  if (pending.user_id && (await signedInUser(admin, request)).id !== pending.user_id) {
    throw new RequestError('invalid_state')
  }
  // Consume exactly one pending row before exchanging an upstream authorization code.
  const flow = checked(await admin.from(flows).delete()
    .eq('state', state).eq('proof_hash', proofHash).gt('expires_at', new Date().toISOString())
    .select('user_id').maybeSingle())
  if (!flow) throw new RequestError('invalid_state')
  const callback = new URL(ZHIHU_REDIRECT_URI)
  callback.search = new URLSearchParams({ state, authorization_code: data.code }).toString()
  const grant = await exchangeZhihuAuthorization(credentials, callback, state)
  const profile = await readZhihuIdentity(grant)
  const userId = await saveAccount(admin, profile, grant, flow.user_id)
  if (flow.user_id) return reply({ linked: true })
  const { data: user, error: userError } = await admin.auth.admin.getUserById(userId)
  if (userError || !user.user) throw new RequestError('upstream_error')
  if (!user.user.email || !user.user.email_confirmed_at) throw new RequestError('verified_email_required')
  // Supabase mints its normal session from a single-use token. No Zhihu token reaches the browser.
  const { data: generated, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: user.user.email })
  if (error || generated.user?.id !== userId || !generated.properties?.hashed_token) {
    throw new RequestError('upstream_error')
  }
  return reply({ tokenHash: generated.properties.hashed_token })
}

const lists = new Set<ListKind>(['contents', 'followees', 'favlists', 'favlist_contents', 'collections'])
const contentTypes = new Set<ContentTypeFilter>(['all', 'answer', 'article', 'pin', 'question', 'zvideo'])
const sortFields = new Set<ContentSortField>(['ts', 'like_count'])
const sortOrders = new Set<ContentSortOrder>(['desc', 'asc'])
async function accountData(admin: Admin, request: Request, data: Record<string, unknown>) {
  const user = await signedInUser(admin, request)
  const account = checked(await admin.from(accounts).select('display_name,expires_at')
    .eq('user_id', user.id).maybeSingle())
  if (data.action === 'status') {
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>
    return reply({
      connected: Boolean(account),
      displayName: account?.display_name || (typeof meta.zhihu_name === 'string' ? meta.zhihu_name : ''),
      avatarUrl: typeof meta.zhihu_avatar_url === 'string' ? meta.zhihu_avatar_url : '',
      headline: typeof meta.zhihu_headline === 'string' ? meta.zhihu_headline : '',
      profileUrl: typeof meta.zhihu_url === 'string' ? meta.zhihu_url : '',
      expired: Boolean(account && Date.parse(account.expires_at) <= Date.now()),
      dataAvailable: Boolean(Deno.env.get('ZHIHU_ACCESS_SECRET')?.trim()),
    })
  }
  if (!account || Date.parse(account.expires_at) <= Date.now()) throw new RequestError('authorization_required')
  const kind = data.kind as ListKind
  if (!lists.has(kind) || (data.offset !== undefined && typeof data.offset !== 'string')) {
    throw new RequestError('invalid_request')
  }
  if (data.contentType !== undefined && (typeof data.contentType !== 'string' || !contentTypes.has(data.contentType as ContentTypeFilter))) {
    throw new RequestError('invalid_request')
  }
  if (data.sortField !== undefined && (typeof data.sortField !== 'string' || !sortFields.has(data.sortField as ContentSortField))) {
    throw new RequestError('invalid_request')
  }
  if (data.sortOrder !== undefined && (typeof data.sortOrder !== 'string' || !sortOrders.has(data.sortOrder as ContentSortOrder))) {
    throw new RequestError('invalid_request')
  }
  const favlistUrlToken = data.favlistUrlToken === undefined ? undefined : String(data.favlistUrlToken)
  if (kind === 'favlist_contents' && (!favlistUrlToken || !/^\d{1,19}$/.test(favlistUrlToken))) {
    throw new RequestError('invalid_request')
  }
  let limit = 50
  if (data.limit !== undefined) {
    if (typeof data.limit !== 'number' || !Number.isInteger(data.limit) || data.limit < 1 || data.limit > 50) {
      throw new RequestError('invalid_request')
    }
    limit = data.limit
  }
  const secret = Deno.env.get('ZHIHU_ACCESS_SECRET')?.trim()
  if (!secret) throw new RequestError('configuration_required')
  const cooldownMs = 450
  const now = Date.now()
  const cutoff = new Date(now - cooldownMs).toISOString()
  const row = checked(await admin.from(accounts).update({ last_data_read_at: new Date(now).toISOString() })
    .eq('user_id', user.id).gt('expires_at', new Date(now).toISOString())
    .or('last_data_read_at.is.null,last_data_read_at.lt.' + cutoff)
    .select('access_token,expires_at').maybeSingle())
  if (!row) return reply({ error: 'upstream_limit', retryAfterMs: cooldownMs + 150 }, 429)
  return reply(await readZhihuPublicPage(kind, {
    accessToken: row.access_token, expiresAt: Date.parse(row.expires_at),
  }, secret, {
    limit,
    offset: data.offset,
    contentType: data.contentType as ContentTypeFilter | undefined,
    sortField: data.sortField as ContentSortField | undefined,
    sortOrder: data.sortOrder as ContentSortOrder | undefined,
    favlistUrlToken,
  }))
}

Deno.serve(async request => {
  if (request.headers.get('Origin') !== origin) return new Response(null, { status: 403 })
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  try {
    if (request.method !== 'GET' && request.method !== 'POST') return reply({ error: 'invalid_request' }, 405)
    const { credentials, admin } = configuration()
    if (request.method === 'GET') {
      checked(await admin.from(flows).select('state', { head: true }).limit(1))
      checked(await admin.from(accounts).select('uid', { head: true }).limit(1))
      return reply({ available: true })
    }
    const data = await parseBody(request)
    if (data.action === 'begin') {
      if (data.mode !== 'link' && data.mode !== 'login') throw new RequestError('invalid_request')
      const proofHash = await digest(nonce(data.proof))
      const userId = data.mode === 'link' ? (await signedInUser(admin, request)).id : null
      const state = randomHex()
      checked(await admin.from(flows).delete().lt('expires_at', new Date().toISOString()))
      checked(await admin.from(flows).insert({
        state, proof_hash: proofHash, user_id: userId,
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      }))
      return reply({ state, url: zhihuAuthorizationUrl(credentials.appId, state).href })
    }
    if (data.action === 'exchange') return await exchange(admin, credentials, request, data)
    if (data.action === 'status' || data.action === 'list') return await accountData(admin, request, data)
    throw new RequestError('invalid_request')
  } catch (error) {
    const code = error instanceof RequestError ? error.message :
      error instanceof ZhihuOAuthError ? error.code : 'upstream_error'
    return reply({ error: code }, errors[code] ?? 500)
  }
})

