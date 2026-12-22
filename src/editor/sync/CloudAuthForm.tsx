import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { isAuthError, type SupabaseClient } from '@supabase/supabase-js'
import type { CloudSyncConfig } from './cloudClient'
import { GitHubCat } from '../github/GitHubCat'
import { attachSteam } from './passwordSteam'
import { openZhihuAuthorization, useZhihuAvailable } from './zhihuClient'
import './cloudAuth.css'

const RETURN_URL = 'https://dadealbit.xyz/editor/'
export type AuthMode = 'login' | 'register' | 'reset' | 'recovery'
export type AuthPhase = 'idle' | 'busy' | 'github' | 'done'

const labels = {
  login: ['登录', '正在登录', '已登录'],
  register: ['注册', '正在注册', '已提交注册'],
  reset: ['发送重置链接', '正在发送', '已提交请求'],
  recovery: ['保存新密码', '正在保存', '密码已更新'],
}

function authError(error: { code?: string; status?: number }) {
  if (error.code === 'invalid_credentials') return '邮箱或密码有误。'
  if (error.code === 'email_not_confirmed') return '请先点击验证邮件里的链接。'
  if (error.status === 429) return '操作过于频繁，请稍后再试。'
  if (error.code === 'weak_password') return '密码没有达到安全要求。请使用更长的密码。'
  if (error.code === 'same_password') return '请使用一个不同的新密码。'
  if (error.code === 'signup_disabled') return '暂未开放注册。'
  if (error.code === 'user_already_exists') return '该邮箱已经注册，请直接登录。'
  if (error.code === 'provider_disabled') return '暂未开放 GitHub 登录。'
  return '账号操作失败。请检查网络和输入信息后重试。'
}

function SteamPasswordField({ mode, value, onChange, disabled }: {
  mode: AuthMode
  value: string
  onChange(value: string): void
  disabled: boolean
}) {
  const field = useRef<HTMLInputElement>(null)
  const glass = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    if (!disabled && field.current && glass.current) return attachSteam(field.current, glass.current)
  }, [disabled])
  return <label>
    <span className="zh-cloud-password-label">
      {mode === 'recovery' ? '新密码' : '密码'}
      <span aria-hidden="true">划过雾面可查看局部密码</span>
    </span>
    <span className="zh-cloud-glass">
      <input ref={field} name="password" type="password" required disabled={disabled}
        minLength={mode === 'login' ? undefined : 6} spellCheck={false}
        autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={value}
        onChange={(event) => onChange(event.target.value)} />
      <canvas ref={glass} aria-hidden="true" />
    </span>
  </label>
}

function SteamLoginButton({ phase, mode, onDone }: {
  phase: AuthPhase
  mode: AuthMode
  onDone(): void
}) {
  const tick = useRef<SVGPathElement>(null)
  const state = phase === 'github' ? 'idle' : phase
  const [idle, pending, done] = labels[mode]
  // Only wait for the actual checkmark animation. Reduced motion has no animation to wait for.
  useLayoutEffect(() => {
    if (phase !== 'done') return
    let active = true
    const animations = tick.current?.getAnimations() ?? []
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (active) onDone()
    })
    return () => { active = false }
  }, [phase, onDone])

  return <button type="submit" className="zh-cloud-submit" data-phase={state} disabled={phase !== 'idle'}
    aria-live="polite" aria-label={state === 'busy' ? pending : state === 'done' ? done : idle}>
    <span aria-hidden="true" data-at={state === 'idle' ? 'now' : 'past'}>{idle}</span>
    <span aria-hidden="true" data-at={state === 'busy' ? 'now' : state === 'done' ? 'past' : 'next'}>
      <svg className="zh-cloud-spinner" width="18" height="18" viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".3" strokeWidth="2.5" />
        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <span className="zh-cloud-pending">{pending}</span>
    </span>
    <span aria-hidden="true" data-at={state === 'done' ? 'now' : 'next'}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
        strokeLinecap="round" strokeLinejoin="round">
        <path ref={tick} className="zh-cloud-tick" d="M5 12.5l4.5 4.5L19 7.5" pathLength="1" />
      </svg>
      {done}
    </span>
  </button>
}

function useGitHubEnabled(config: CloudSyncConfig, login: boolean) {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    // PKCE must return to the origin that holds the verifier.
    setEnabled(false)
    if (!login || location.origin !== new URL(RETURN_URL).origin) return
    const controller = new AbortController()
    void fetch(config.url.replace(/\/$/, '') + '/auth/v1/settings', {
      headers: { apikey: config.publishableKey }, signal: controller.signal,
    }).then(res => res.ok ? res.json() : null).then(settings => {
      if (!controller.signal.aborted) setEnabled(settings?.external?.github === true)
    }).catch(() => { /* Email login remains available if provider settings cannot be read. */ })
    return () => controller.abort()
  }, [config, login])
  return enabled
}

interface Props {
  client: SupabaseClient
  config: CloudSyncConfig
  mode: AuthMode
  phase: AuthPhase
  focusShare?: boolean
  setMode(mode: AuthMode): void
  setPhase(phase: AuthPhase): void
  setError(message: string): void
  setFeedback(message: string): void
  onDone(): void
}

export default function CloudAuthForm({ client, config, mode, phase, focusShare, setMode, setPhase,
  setError, setFeedback, onDone }: Props) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const github = useGitHubEnabled(config, mode === 'login')
  const zhihu = useZhihuAvailable(config, mode === 'login')
  const [zhihuBusy, setZhihuBusy] = useState(false)
  const disabled = phase !== 'idle' || zhihuBusy

  const signInWithZhihu = async () => {
    setZhihuBusy(true)
    setError('')
    setFeedback('')
    try { await openZhihuAuthorization(config) }
    catch {
      setError('无法启动知乎登录，请稍后重试。')
      setZhihuBusy(false)
    }
  }

  const changeMode = (next: AuthMode) => {
    setMode(next)
    setPassword('')
    setError('')
    setFeedback('')
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (disabled) return
    setPhase('busy')
    setError('')
    setFeedback('')
    const address = email.trim()
    try {
      if (mode === 'reset') {
        const { error } = await client.auth.resetPasswordForEmail(address, { redirectTo: RETURN_URL })
        if (error) throw error
        setFeedback('如果该邮箱已注册，你将收到重置链接。')
      } else if (mode === 'recovery') {
        const { error } = await client.auth.updateUser({ password })
        if (error) throw error
        setFeedback('密码已更新。')
      } else if (mode === 'register') {
        const { data, error } = await client.auth.signUp({ email: address, password, options: { emailRedirectTo: RETURN_URL } })
        if (error) throw error
        if (!data.session) setFeedback('请查看验证邮件，确认邮箱后即可登录。')
      } else {
        const { error } = await client.auth.signInWithPassword({ email: address, password })
        if (error) throw error
      }
      setPassword('')
      setPhase('done')
    } catch (cause) {
      setPhase('idle')
      setError(isAuthError(cause) ? authError(cause) : '账号操作失败。请检查网络连接后重试。')
    }
  }

  const signInWithGitHub = async () => {
    if (!github || disabled) return
    setError('')
    setFeedback('')
    setPhase('github')
    try {
      const { error } = await client.auth.signInWithOAuth({ provider: 'github', options: { redirectTo: RETURN_URL } })
      if (error) throw error
    } catch {
      setError('无法启动 GitHub 登录，请重试或使用邮箱登录。')
    } finally {
      setPhase('idle')
    }
  }

  return <form className="zh-cloud-form" onSubmit={submit}>
    {focusShare && mode !== 'recovery' && <p className="zh-cloud-note">登录后即可为当前文档生成公开只读分享链接。</p>}
    {mode !== 'recovery' && <label>邮箱
      <input type="email" name="email" autoComplete="email" value={email} disabled={disabled}
        onChange={(event) => setEmail(event.target.value)} required />
    </label>}
    {mode !== 'reset' && <SteamPasswordField key={mode} mode={mode} value={password} disabled={disabled} onChange={setPassword} />}
    <SteamLoginButton mode={mode} phase={phase} onDone={onDone} />
    {github && mode === 'login' && <GitHubCat onClick={signInWithGitHub} disabled={disabled}>
      {phase === 'github' ? '正在前往 GitHub…' : '使用 GitHub 登录'}
    </GitHubCat>}
    {zhihu && <div className="zh-cloud-actions">
      <button type="button" className="zh-btn-plain" disabled={disabled}
        onClick={() => void signInWithZhihu()}>{zhihuBusy ? '正在前往知乎…' : '使用知乎登录'}</button>
      <span className="zh-cloud-note">已有云端草稿时，先登录原账号，再绑定知乎。</span>
    </div>}
    {mode !== 'recovery' && <div className="zh-cloud-actions">
      {mode === 'login' ? <>
        <button type="button" className="zh-btn-plain" disabled={disabled} onClick={() => changeMode('register')}>注册账号</button>
        <button type="button" className="zh-btn-plain" disabled={disabled} onClick={() => changeMode('reset')}>忘记密码</button>
      </> : <button type="button" className="zh-btn-plain" disabled={disabled} onClick={() => changeMode('login')}>返回登录</button>}
    </div>}
  </form>
}
