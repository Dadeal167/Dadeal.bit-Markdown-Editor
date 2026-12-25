// Server-side only. Keep the app key, Access Secret and user access token out of browser responses.
export const ZHIHU_REDIRECT_URI = 'https://dadealbit.xyz/auth/zhihu/'

type AppCredentials = { appId: string; appKey: string }
export type UserGrant = { accessToken: string; expiresAt: number }
export type ListKind = 'contents' | 'followees' | 'favlists' | 'favlist_contents' | 'collections'
export type ContentTypeFilter = 'all' | 'answer' | 'article' | 'pin' | 'question' | 'zvideo'
export type ContentSortField = 'ts' | 'like_count'
export type ContentSortOrder = 'desc' | 'asc'
export type PublicPageOptions = {
  limit?: number
  offset?: string
  contentType?: ContentTypeFilter
  sortField?: ContentSortField
  sortOrder?: ContentSortOrder
  favlistUrlToken?: string
}
type PublicPage = { items: Record<string, unknown>[]; nextOffset: string | null }
type Failure =
  | 'invalid_state'
  | 'invalid_callback'
  | 'authorization_denied'
  | 'configuration_required'
  | 'authorization_required'
  | 'invalid_pagination'
  | 'upstream_error'
  | 'upstream_limit'
  | 'invalid_response'

export class ZhihuOAuthError extends Error {
  readonly code: Failure

  constructor(code: Failure) {
    super(code)
    this.code = code
    this.name = 'ZhihuOAuthError'
  }
}

export function zhihuAuthorizationUrl(appId: string, state: string): URL {
  if (!/^\d+$/.test(appId)) throw new ZhihuOAuthError('configuration_required')
  if (state.length < 32) throw new ZhihuOAuthError('invalid_state')
  const url = new URL('https://openapi.zhihu.com/authorize')
  url.search = new URLSearchParams({
    app_id: appId,
    redirect_uri: ZHIHU_REDIRECT_URI,
    response_type: 'code',
    state,
  }).toString()
  return url
}

function readCode(callback: URL, expectedState: string): string {
  if (callback.origin + callback.pathname !== ZHIHU_REDIRECT_URI) {
    throw new ZhihuOAuthError('invalid_callback')
  }
  const states = callback.searchParams.getAll('state')
  if (expectedState.length < 32 || states.length !== 1 || states[0] !== expectedState) {
    throw new ZhihuOAuthError('invalid_state')
  }
  if (callback.searchParams.has('error')) throw new ZhihuOAuthError('authorization_denied')
  const codes = callback.searchParams.getAll('authorization_code')
  if (codes.length !== 1 || !codes[0].trim()) throw new ZhihuOAuthError('invalid_callback')
  return codes[0]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function requestZhihu(url: URL, options: RequestInit): Promise<Record<string, unknown>> {
  let response: Response
  try {
    response = await fetch(url, {
      ...options,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(12_000),
    })
  } catch {
    throw new ZhihuOAuthError('upstream_error')
  }
  if (response.status === 401 || response.status === 403) {
    throw new ZhihuOAuthError('authorization_required')
  }
  if (response.status === 429) throw new ZhihuOAuthError('upstream_limit')
  if (!response.ok) throw new ZhihuOAuthError('upstream_error')
  const data: unknown = await response.text().then(text => JSON.parse(text,
    (key, value, context?: { source?: string }) => {
      if ((key === 'uid' || key === 'UrlToken' || key === 'NextOffset') && typeof value === 'number' && context?.source && /^\d+$/.test(context.source)) {
        return context.source
      }
      return value
    },
  )).catch(() => undefined)
  if (!isRecord(data)) throw new ZhihuOAuthError('invalid_response')
  return data
}

/**
 * The caller must first find and atomically consume the unexpired state for
 * this initiating browser session, then pass that server-side value here.
 */
export async function exchangeZhihuAuthorization(
  credentials: AppCredentials, callback: URL, expectedState: string,
): Promise<UserGrant> {
  const code = readCode(callback, expectedState)
  if (!/^\d+$/.test(credentials.appId) || !credentials.appKey.trim()) {
    throw new ZhihuOAuthError('configuration_required')
  }
  const data = await requestZhihu(new URL('https://openapi.zhihu.com/access_token'), {
    method: 'POST',
    body: new URLSearchParams({
      app_id: credentials.appId,
      app_key: credentials.appKey,
      grant_type: 'authorization_code',
      redirect_uri: ZHIHU_REDIRECT_URI,
      code,
    }),
  })
  const { access_token, expires_in, token_type } = data
  const expiresAt = typeof expires_in === 'number' ? Date.now() + expires_in * 1000 : NaN
  if (typeof access_token !== 'string' || !access_token.trim() ||
      typeof expires_in !== 'number' || !Number.isInteger(expires_in) || expires_in <= 0 || !Number.isSafeInteger(expiresAt) ||
      typeof token_type !== 'string' || token_type.toLowerCase() !== 'bearer') {
    throw new ZhihuOAuthError('invalid_response')
  }
  return { accessToken: access_token, expiresAt }
}

const listUrls: Record<ListKind, string> = {
  contents: 'https://developer.zhihu.com/api/v1/user/contents',
  followees: 'https://developer.zhihu.com/api/v1/user/followees',
  favlists: 'https://developer.zhihu.com/api/v1/user/favlists',
  favlist_contents: 'https://developer.zhihu.com/api/v1/user/favlist_contents',
  collections: 'https://developer.zhihu.com/api/v1/user/collections',
}
const allowedContentTypes = new Set<ContentTypeFilter>(['all', 'answer', 'article', 'pin', 'question', 'zvideo'])
const allowedSortFields = new Set<ContentSortField>(['ts', 'like_count'])
const allowedSortOrders = new Set<ContentSortOrder>(['desc', 'asc'])
const validOffset = (offset: unknown): offset is string =>
  typeof offset === 'string' && /^\d{1,19}$/.test(offset) && BigInt(offset) <= 9223372036854775807n
const normalizeNextOffset = (offset: unknown): string | null => {
  if (typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0) return String(offset)
  if (typeof offset === 'string') {
    const trimmed = offset.trim()
    if (validOffset(trimmed)) return trimmed
  }
  return null
}
const validPositiveInt64 = (value: unknown): value is string =>
  validOffset(value) && BigInt(value) > 0n

export type ZhihuIdentity = {
  uid: string
  name: string
  avatarUrl: string
  headline: string
  profileUrl: string
}

function normalizeZhihuAvatar(profile: Record<string, unknown>): string {
  const candidates = [profile.avatar_url, profile.avatar_path, profile.avatar]
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue
    const value = raw.trim()
    if (!value || !/^https?:\/\//i.test(value)) continue
    try {
      const parsed = new URL(value)
      const host = parsed.hostname.toLowerCase()
      if (host === 'zhimg.com' || host.endsWith('.zhimg.com')) {
        parsed.protocol = 'https:'
        return parsed.href
      }
    } catch {
      continue
    }
  }
  return ''
}

function normalizeZhihuProfileUrl(profile: Record<string, unknown>): string {
  for (const raw of [profile.profile_url, profile.url]) {
    if (typeof raw !== 'string') continue
    try {
      const parsed = new URL(raw.trim())
      const host = parsed.hostname.toLowerCase()
      if (parsed.protocol === 'https:' && (host === 'zhihu.com' || host.endsWith('.zhihu.com'))) {
        return parsed.href
      }
    } catch {
      continue
    }
  }
  return ''
}

export async function readZhihuIdentity(grant: UserGrant): Promise<ZhihuIdentity> {
  const profile = await requestZhihu(new URL('https://openapi.zhihu.com/user'), {
    headers: { Authorization: 'Bearer ' + grant.accessToken },
  })
  if ((profile.code !== undefined && profile.code !== 20000) ||
      !validOffset(profile.uid) || BigInt(profile.uid) === 0n) throw new ZhihuOAuthError('invalid_response')
  const rawName = typeof profile.fullname === 'string' && profile.fullname.trim()
    ? profile.fullname
    : typeof profile.name === 'string' ? profile.name : ''
  return {
    uid: BigInt(profile.uid).toString(),
    name: rawName.trim().slice(0, 150),
    avatarUrl: normalizeZhihuAvatar(profile),
    headline: typeof profile.headline === 'string' ? profile.headline.trim().slice(0, 200) : '',
    profileUrl: normalizeZhihuProfileUrl(profile),
  }
}

/** Read only the current, explicitly authorized user's public data. */
export async function readZhihuPublicPage(
  kind: ListKind,
  grant: UserGrant,
  accessSecret: string,
  { limit = 20, offset, contentType = 'all', sortField, sortOrder, favlistUrlToken }: PublicPageOptions = {},
): Promise<PublicPage> {
  if (!grant.accessToken.trim() || !Number.isFinite(grant.expiresAt) || grant.expiresAt <= Date.now()) {
    throw new ZhihuOAuthError('authorization_required')
  }
  if (!accessSecret.trim()) throw new ZhihuOAuthError('configuration_required')
  const unpaged = kind === 'favlists' || kind === 'collections'
  if (!Number.isInteger(limit) || limit < 1 || limit > 50 ||
      (offset !== undefined && (unpaged || !validOffset(offset)))) {
    throw new ZhihuOAuthError('invalid_pagination')
  }
  if (kind === 'favlist_contents' && !validPositiveInt64(favlistUrlToken)) {
    throw new ZhihuOAuthError('invalid_pagination')
  }
  if (kind === 'contents') {
    if (!allowedContentTypes.has(contentType)) throw new ZhihuOAuthError('invalid_pagination')
    if (sortField !== undefined && !allowedSortFields.has(sortField)) throw new ZhihuOAuthError('invalid_pagination')
    if (sortOrder !== undefined && !allowedSortOrders.has(sortOrder)) throw new ZhihuOAuthError('invalid_pagination')
  }
  const url = new URL(listUrls[kind])
  url.searchParams.set('Limit', String(limit))
  if (offset !== undefined) url.searchParams.set('Offset', offset)
  if (kind === 'contents') {
    url.searchParams.set('ContentType', contentType)
    if (sortField) url.searchParams.set('SortField', sortField)
    if (sortOrder) url.searchParams.set('SortOrder', sortOrder)
  }
  if (kind === 'favlist_contents' && favlistUrlToken) {
    url.searchParams.set('FavlistUrlToken', favlistUrlToken)
  }
  const result = await requestZhihu(url, {
    headers: {
      Authorization: 'Bearer ' + accessSecret,
      'X-OAuth-Token': grant.accessToken,
      'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
      'Content-Type': 'application/json',
    },
  })
  if (result.Code === 20001) throw new ZhihuOAuthError('authorization_required')
  if (result.Code === 30001 || result.Code === 30002) throw new ZhihuOAuthError('upstream_limit')
  if (result.Code !== 0) throw new ZhihuOAuthError('upstream_error')
  const data = result.Data
  if (!isRecord(data) || !Array.isArray(data.Items) || !data.Items.every(isRecord)) {
    throw new ZhihuOAuthError('invalid_response')
  }
  if (kind === 'favlists') {
    return { items: data.Items.filter(item => item.IsPublic === true), nextOffset: null }
  }
  if (kind === 'collections') {
    return { items: data.Items, nextOffset: null }
  }
  const paging = data.Paging
  if (!isRecord(paging)) {
    if (data.Items.length === 0) return { items: [], nextOffset: null }
    throw new ZhihuOAuthError('invalid_response')
  }
  if (typeof paging.IsEnd !== 'boolean') {
    throw new ZhihuOAuthError('invalid_response')
  }
  if (paging.IsEnd) return { items: data.Items, nextOffset: null }
  const next = normalizeNextOffset(paging.NextOffset)
  const current = offset ?? '0'
  // Guard against Zhihu returning IsEnd:false on an empty/final page or repeating the same offset.
  if (!next || next === '0' || next === current || data.Items.length === 0) {
    return { items: data.Items, nextOffset: null }
  }
  return { items: data.Items, nextOffset: next }
}
