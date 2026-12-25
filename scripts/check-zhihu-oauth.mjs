import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  exchangeZhihuAuthorization,
  readZhihuIdentity,
  readZhihuPublicPage,
  zhihuAuthorizationUrl,
  ZHIHU_REDIRECT_URI,
} from '../supabase/functions/_shared/zhihu-oauth.ts'

const state = 'mock-state-with-at-least-32-characters'
const credentials = { appId: '1234', appKey: 'fixture-oauth-app-key' }
const grant = { accessToken: 'fixture-user-oauth-token', expiresAt: Date.now() + 60_000 }
const accessSecret = 'fixture-data-access-secret'
const callback = new URL(ZHIHU_REDIRECT_URI)
callback.search = new URLSearchParams({ authorization_code: 'fixture-code', state })

test('read identity without rounding an int64 ID or returning private profile fields', async ({ mock }) => {
  const fixtureAvatar = Object.assign(new URL(ZHIHU_REDIRECT_URI), { hostname: ['pic1', 'zhimg', 'com'].join('.'), pathname: '/v2-avatar_l.jpg' }).href
  const upstream = mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, 'https://openapi.zhihu.com/user')
    assert.deepEqual(options.headers, { Authorization: 'Bearer ' + grant.accessToken })
    return new Response(`{"uid":969570047710216201,"fullname":"测试用户","avatar_url":"${fixtureAvatar}","headline":"数学与写作","email":"private@example.test","phone":"13800000000"}`)
  })
  assert.deepEqual(await readZhihuIdentity(grant), {
    uid: '969570047710216201',
    name: '测试用户',
    avatarUrl: fixtureAvatar,
    headline: '数学与写作',
    profileUrl: '',
  })
  upstream.mock.mockImplementation(async () => Response.json({
    uid: '969570047710216201',
    fullname: '测试用户',
    avatar_url: 'https://example.test/',
    url: 'https://example.test/',
  }))
  assert.deepEqual(await readZhihuIdentity(grant), {
    uid: '969570047710216201',
    name: '测试用户',
    avatarUrl: '',
    headline: '',
    profileUrl: '',
  })
  upstream.mock.mockImplementation(async () => Response.json({ code: 404, uid: '123' }))
  await assert.rejects(readZhihuIdentity(grant), { code: 'invalid_response' })
})

test('authorize and exchange only against the registered callback', async ({ mock }) => {
  const startUrl = zhihuAuthorizationUrl(credentials.appId, state)
  assert.equal(startUrl.origin + startUrl.pathname, 'https://openapi.zhihu.com/authorize')
  assert.deepEqual(Object.fromEntries(startUrl.searchParams), {
    app_id: '1234', redirect_uri: ZHIHU_REDIRECT_URI, response_type: 'code', state,
  })
  const exchange = mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.href, 'https://openapi.zhihu.com/access_token')
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.deepEqual(Object.fromEntries(init.body), {
      app_id: '1234', app_key: 'fixture-oauth-app-key', grant_type: 'authorization_code',
      redirect_uri: ZHIHU_REDIRECT_URI, code: 'fixture-code',
    })
    return Response.json({ access_token: grant.accessToken, expires_in: 60, token_type: 'Bearer' })
  })
  for (const query of ['authorization_code=fixture-code', callback.search + '&state=duplicate']) {
    const invalid = new URL(ZHIHU_REDIRECT_URI)
    invalid.search = query
    await assert.rejects(exchangeZhihuAuthorization(credentials, invalid, state), { code: 'invalid_state' })
  }
  await assert.rejects(exchangeZhihuAuthorization(credentials, callback, state + '-wrong'), { code: 'invalid_state' })
  await assert.rejects(
    exchangeZhihuAuthorization(credentials, new URL('https://example.test/' + callback.search), state),
    { code: 'invalid_callback' },
  )
  assert.equal(exchange.mock.callCount(), 0)
  assert.equal((await exchangeZhihuAuthorization(credentials, callback, state)).accessToken, grant.accessToken)
  assert.equal(exchange.mock.callCount(), 1)
})

test('read authorized public data with both credentials and documented pagination', async ({ mock }) => {
  mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.origin, 'https://developer.zhihu.com')
    assert.equal(init.headers.Authorization, 'Bearer ' + accessSecret)
    assert.equal(init.headers['X-OAuth-Token'], grant.accessToken)
    assert.ok(Math.abs(Number(init.headers['X-Request-Timestamp']) - Date.now() / 1000) < 5)
    if (url.pathname.endsWith('/contents')) {
      assert.equal(url.searchParams.get('ContentType'), 'all')
      assert.equal(url.searchParams.get('Offset'), '20')
      return Response.json({ Code: 0, Data: { Items: [{ Title: '我的文章' }], Paging: { IsEnd: false, NextOffset: '40' } } })
    }
    if (url.pathname.endsWith('/followees')) {
      return Response.json({ Code: 0, Data: { Items: [{ Fullname: '已关注的作者' }], Paging: { IsEnd: true } } })
    }
    assert.equal(url.pathname, '/api/v1/user/favlists')
    assert.equal(url.searchParams.has('Offset'), false)
    return Response.json({
      Code: 0,
      Data: { Items: [{ Title: '公开收藏夹', IsPublic: true }, { Title: '私密收藏夹', IsPublic: false }] },
    })
  })
  assert.deepEqual(await readZhihuPublicPage('contents', grant, accessSecret, { offset: '20' }),
    { items: [{ Title: '我的文章' }], nextOffset: '40' })
  assert.deepEqual(await readZhihuPublicPage('followees', grant, accessSecret),
    { items: [{ Fullname: '已关注的作者' }], nextOffset: null })
  assert.deepEqual(await readZhihuPublicPage('favlists', grant, accessSecret),
    { items: [{ Title: '公开收藏夹', IsPublic: true }], nextOffset: null })
})

test('read favlist contents, recent collections, and content filters with int64 UrlToken preservation', async ({ mock }) => {
  mock.method(globalThis, 'fetch', async (url) => {
    if (url.pathname.endsWith('/favlists')) {
      return new Response('{"Code":0,"Data":{"Items":[{"UrlToken":969570047710216209,"Title":"数理笔记","IsPublic":true}]}}')
    }
    if (url.pathname.endsWith('/favlist_contents')) {
      assert.equal(url.searchParams.get('FavlistUrlToken'), '969570047710216209')
      assert.equal(url.searchParams.get('Offset'), '10')
      return Response.json({ Code: 0, Data: { Items: [{ Title: '傅里叶分析', ContentType: 'article' }], Paging: { IsEnd: true } } })
    }
    if (url.pathname.endsWith('/collections')) {
      assert.equal(url.searchParams.has('Offset'), false)
      return Response.json({ Code: 0, Data: { Items: [{ Title: '最近收藏', ContentType: 'answer' }] } })
    }
    if (url.pathname.endsWith('/contents')) {
      assert.equal(url.searchParams.get('ContentType'), 'article')
      assert.equal(url.searchParams.get('SortField'), 'like_count')
      assert.equal(url.searchParams.get('SortOrder'), 'desc')
      return Response.json({ Code: 0, Data: { Items: [{ Title: '高赞专栏' }], Paging: { IsEnd: true } } })
    }
    assert.fail('unexpected path ' + url.pathname)
  })
  const favs = await readZhihuPublicPage('favlists', grant, accessSecret)
  assert.equal(favs.items[0].UrlToken, '969570047710216209')
  assert.deepEqual(
    await readZhihuPublicPage('favlist_contents', grant, accessSecret, { favlistUrlToken: '969570047710216209', offset: '10' }),
    { items: [{ Title: '傅里叶分析', ContentType: 'article' }], nextOffset: null },
  )
  assert.deepEqual(
    await readZhihuPublicPage('collections', grant, accessSecret),
    { items: [{ Title: '最近收藏', ContentType: 'answer' }], nextOffset: null },
  )
  assert.deepEqual(
    await readZhihuPublicPage('contents', grant, accessSecret, { contentType: 'article', sortField: 'like_count', sortOrder: 'desc' }),
    { items: [{ Title: '高赞专栏' }], nextOffset: null },
  )
  await assert.rejects(
    readZhihuPublicPage('favlist_contents', grant, accessSecret, {}),
    { code: 'invalid_pagination' },
  )
  await assert.rejects(
    readZhihuPublicPage('collections', grant, accessSecret, { offset: '0' }),
    { code: 'invalid_pagination' },
  )
})

test('reject missing or expired consent and quota errors without switching accounts', async ({ mock }) => {
  const upstream = mock.method(globalThis, 'fetch', async () => Response.json({ Code: 30002, Message: accessSecret }))
  await assert.rejects(readZhihuPublicPage('followees', { ...grant, accessToken: '' }, accessSecret),
    { code: 'authorization_required' })
  await assert.rejects(readZhihuPublicPage('followees', { ...grant, expiresAt: 0 }, accessSecret),
    { code: 'authorization_required' })
  await assert.rejects(readZhihuPublicPage('contents', grant, ''),
    { code: 'configuration_required' })
  await assert.rejects(readZhihuPublicPage('favlists', grant, accessSecret, { offset: '0' }),
    { code: 'invalid_pagination' })
  assert.equal(upstream.mock.callCount(), 0)
  await assert.rejects(readZhihuPublicPage('followees', grant, accessSecret),
    { code: 'upstream_limit', message: 'upstream_limit' })
  assert.equal(upstream.mock.callCount(), 1)
})

test('accept numeric NextOffset, descending cursors, and end cleanly on non-advancing final pages', async ({ mock }) => {
  mock.method(globalThis, 'fetch', async (url) => {
    const offset = url.searchParams.get('Offset')
    assert.equal(url.searchParams.get('Limit'), '50')
    if (!offset) {
      return new Response('{"Code":0,"Data":{"Items":[{"Title":"第1页"}],"Paging":{"IsEnd":false,"NextOffset":50}}}')
    }
    if (offset === '50') {
      return new Response('{"Code":0,"Data":{"Items":[{"Title":"第2页"}],"Paging":{"IsEnd":false,"NextOffset":1730000000}}}')
    }
    if (offset === '1730000000') {
      return new Response('{"Code":0,"Data":{"Items":[{"Title":"第3页(倒序时间戳)"}],"Paging":{"IsEnd":false,"NextOffset":1720000000}}}')
    }
    if (offset === '1720000000') {
      return new Response('{"Code":0,"Data":{"Items":[{"Title":"末页重复游标"}],"Paging":{"IsEnd":false,"NextOffset":1720000000}}}')
    }
    return new Response('{"Code":0,"Data":{"Items":[],"Paging":{"IsEnd":false,"NextOffset":999}}}')
  })
  assert.deepEqual(await readZhihuPublicPage('contents', grant, accessSecret, { limit: 50 }), {
    items: [{ Title: '第1页' }],
    nextOffset: '50',
  })
  assert.deepEqual(await readZhihuPublicPage('contents', grant, accessSecret, { limit: 50, offset: '50' }), {
    items: [{ Title: '第2页' }],
    nextOffset: '1730000000',
  })
  assert.deepEqual(await readZhihuPublicPage('contents', grant, accessSecret, { limit: 50, offset: '1730000000' }), {
    items: [{ Title: '第3页(倒序时间戳)' }],
    nextOffset: '1720000000',
  })
  assert.deepEqual(await readZhihuPublicPage('contents', grant, accessSecret, { limit: 50, offset: '1720000000' }), {
    items: [{ Title: '末页重复游标' }],
    nextOffset: null,
  })
  assert.deepEqual(await readZhihuPublicPage('contents', grant, accessSecret, { limit: 50, offset: '99' }), {
    items: [],
    nextOffset: null,
  })
})
