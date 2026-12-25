import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

test('Edge Function binds and signs in by verified UID, keeps credentials server-side, and consumes state once', async ({ mock }) => {
  const userA = '9e3b5623-1c24-4e9e-aaf4-43399801575a'
  const userB = '1ef4549b-e3d8-4b16-8fda-5cecf08c26d2'
  const newUser = 'c5341192-1b6c-48ec-bdbc-0a4974428727'
  const users = new Map([
    [userA, { id: userA, email: 'existing@example.test', email_confirmed_at: '2026-01-01' }],
    [userB, { id: userB, email: 'other@example.test', email_confirmed_at: '2026-01-01' }],
  ])
  const accounts = []
  const flows = []
  const tokenChecks = []
  let receivedLink
  let upstreamExchanges = 0
  const domain = 'https://dadealbit.xyz'
  const supabase = 'https://fixture.supabase.co'
  const secrets = {
    ZHIHU_OAUTH_APP_ID: '1817', ZHIHU_OAUTH_APP_KEY: 'fixture-app-key',
    ZHIHU_ACCESS_SECRET: 'fixture-access-secret', SUPABASE_URL: supabase,
    SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-role',
  }
  let handle
  globalThis.Deno = {
    env: { get: key => secrets[key] },
    serve: handler => { handle = handler },
  }
  const fixtureUsers = new Map([
    ['proof-for-a', '969570047710216201'],
    ['proof-for-new', '969570047710216202'],
  ])
  function rowsFor(rows, url) {
    return rows.filter(row => [...url.searchParams].every(([column, condition]) => {
      if (condition.startsWith('eq.')) return String(row[column]) === condition.slice(3)
      if (condition.startsWith('gt.')) return row[column] > condition.slice(3)
      if (condition.startsWith('lt.')) return row[column] < condition.slice(3)
      if (column === 'or') return !row.last_data_read_at || row.last_data_read_at < condition.split('.lt.')[1].slice(0, -1)
      return true
    }))
  }

  mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    const header = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body
    if (url.origin === supabase) {
      if (url.pathname === '/auth/v1/user') {
        const id = header.get('Authorization') === 'Bearer a' ? userA : header.get('Authorization') === 'Bearer b' ? userB : undefined
        return users.has(id) ? Response.json(users.get(id)) : Response.json({}, { status: 401 })
      }
      if (url.pathname === '/auth/v1/admin/users' && method === 'POST') {
        const record = { id: newUser, email: body.email, email_confirmed_at: '2026-01-01', user_metadata: body.user_metadata ?? {} }
        users.set(record.id, record)
        return Response.json(record)
      }
      if (url.pathname.startsWith('/auth/v1/admin/users/') && method === 'GET') {
        return Response.json(users.get(url.pathname.split('/').pop()))
      }
      if (url.pathname.startsWith('/auth/v1/admin/users/') && method === 'PUT') {
        const record = users.get(url.pathname.split('/').pop())
        if (record && body?.user_metadata) record.user_metadata = { ...(record.user_metadata ?? {}), ...body.user_metadata }
        return Response.json(record ?? {})
      }
      if (url.pathname === '/auth/v1/admin/generate_link') {
        receivedLink = [...users.values()].find(user => user.email === body.email)
        return Response.json({ ...receivedLink, hashed_token: 'single-use-login-hash', verification_type: 'magiclink' })
      }
      const rows = url.pathname.endsWith('dadealbit_zhihu_flows') ? flows : accounts
      const selected = rowsFor(rows, url)
      if (method === 'HEAD') return new Response(null, { status: 200 })
      if (method === 'POST') {
        rows.push(body)
        return new Response(null, { status: 201 })
      }
      if (method === 'PATCH') selected.forEach(row => Object.assign(row, body))
      if (method === 'DELETE') selected.forEach(row => rows.splice(rows.indexOf(row), 1))
      const responseRows = selected.map(row => Object.fromEntries(
        (url.searchParams.get('select') ?? '').split(',').filter(Boolean).map(column => [column, row[column]])
      ))
      if (header.get('Accept') === 'application/vnd.pgrst.object+json') return Response.json(responseRows[0] ?? null)
      return Response.json(responseRows)
    }
    if (url.href === 'https://openapi.zhihu.com/access_token') {
      upstreamExchanges++
      assert.equal(body.get('app_key'), 'fixture-app-key')
      assert.ok(fixtureUsers.has(body.get('code')))
      return Response.json({ access_token: body.get('code'), token_type: 'Bearer', expires_in: 3600 })
    }
    if (url.href === 'https://openapi.zhihu.com/user') {
      const uid = fixtureUsers.get(header.get('Authorization')?.slice(7))
      const fixtureAvatar = Object.assign(new URL(domain), { hostname: ['pic1', 'zhimg', 'com'].join('.'), pathname: '/v2-fixture_l.jpg' }).href
      return new Response('{"uid":' + uid + ',"fullname":"知友测试","avatar_url":"' + fixtureAvatar + '","headline":"知乎创作者","hash_id":"fixture-id"}')
    }
    if (url.href.startsWith('https://developer.zhihu.com/api/v1/user/')) {
      assert.equal(header.get('Authorization'), 'Bearer fixture-access-secret')
      tokenChecks.push(header.get('X-OAuth-Token'))
      const lim = url.searchParams.get('Limit')
      if (url.pathname.endsWith('/contents') && !url.searchParams.get('Offset')) {
        assert.equal(lim, '50')
        return new Response('{"Code":0,"Data":{"Items":[{"Title":"第一页"}],"Paging":{"IsEnd":false,"NextOffset":50}}}')
      }
      return Response.json({ Code: 0, Data: { Items: [], Paging: { IsEnd: true } } })
    }
    assert.fail('unexpected origin in fixture')
  })

  const hook = registerHooks({
    resolve(specifier, context, next) {
      const packageName = specifier === 'npm:@supabase/supabase-js@2.119.2' ? '@supabase/supabase-js' : specifier
      return next(packageName, context)
    },
  })
  try {
    await import('../supabase/functions/zhihu-auth/index.ts')
    const post = (body, token, requestOrigin = domain) => handle(new Request(supabase + '/functions/v1/zhihu-auth', {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Origin: requestOrigin, ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    }))

    const proof = '1'.repeat(64)
    assert.equal((await post({ action: 'begin', mode: 'login', proof }, undefined, 'https://example.test')).status, 403)
    const start = await (await post({ action: 'begin', mode: 'link', proof }, 'a')).json()
    assert.equal(new URL(start.url).searchParams.get('state'), start.state)
    const link = { action: 'exchange', state: start.state, proof, code: 'proof-for-a' }
    assert.equal((await post({ ...link, proof: '2'.repeat(64) }, 'a')).status, 400)
    assert.equal((await post(link, 'b')).status, 400)
    assert.equal(upstreamExchanges, 0)
    const expectedAvatar = Object.assign(new URL(domain), { hostname: ['pic1', 'zhimg', 'com'].join('.'), pathname: '/v2-fixture_l.jpg' }).href
    assert.deepEqual(await (await post(link, 'a')).json(), { linked: true })
    assert.equal((await post(link, 'a')).status, 400)
    assert.equal(upstreamExchanges, 1)
    assert.equal(accounts[0].uid, '969570047710216201')
    assert.equal(users.get(userA).user_metadata.zhihu_avatar_url, expectedAvatar)
    const statusA = await (await post({ action: 'status' }, 'a')).json()
    assert.equal(statusA.connected, true)
    assert.equal(statusA.avatarUrl, expectedAvatar)
    assert.equal(statusA.headline, '知乎创作者')

    assert.equal((await post({ action: 'list', kind: 'contents' }, 'b')).status, 401)
    assert.equal((await post({ action: 'list', kind: 'contents' })).status, 401)
    assert.deepEqual(await (await post({ action: 'list', kind: 'contents' }, 'a')).json(), {
      items: [{ Title: '第一页' }],
      nextOffset: '50',
    })
    const throttled = await post({ action: 'list', kind: 'contents', offset: '50' }, 'a')
    assert.equal(throttled.status, 429)
    assert.equal((await throttled.json()).error, 'upstream_limit')
    assert.equal((await post({ action: 'list', kind: 'contents', limit: 99 }, 'a')).status, 400)
    assert.deepEqual(tokenChecks, ['proof-for-a'])

    const existingStart = await (await post({ action: 'begin', mode: 'login', proof })).json()
    const reused = await (await post({ ...link, state: existingStart.state })).json()
    assert.deepEqual(reused, { tokenHash: 'single-use-login-hash' })
    assert.equal(receivedLink.id, userA)

    const newStart = await (await post({ action: 'begin', mode: 'login', proof })).json()
    const firstLogin = await (await post({ ...link, state: newStart.state, code: 'proof-for-new' })).json()
    assert.deepEqual(firstLogin, { tokenHash: 'single-use-login-hash' })
    assert.equal(receivedLink.id, newUser)
    assert.equal(users.get(newUser).user_metadata.provider, 'zhihu')
    assert.equal(users.get(newUser).user_metadata.avatar_url, expectedAvatar)
    assert.equal(accounts[1].uid, '969570047710216202')
    assert.equal(accounts.length, 2)
    assert.equal(upstreamExchanges, 3)
  } finally {
    hook.deregister()
    delete globalThis.Deno
  }
})

