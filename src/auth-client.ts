import { useCallback, useEffect, useRef, useState } from 'react'
import { readInvitation, readRecovery } from './invite-link'
import type { Account } from './types'

type AuthResponse = { user?: Account | null; setupRequired?: boolean; error?: string }

async function authRequest(path: string, options?: RequestInit): Promise<AuthResponse> {
  const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...options?.headers } })
  const body = await response.json().catch(() => ({})) as AuthResponse
  if (!response.ok) throw new Error(body.error || 'Ошибка авторизации')
  return body
}

export function useAuth() {
  const [recovery, setRecovery] = useState(() => readRecovery(new URL(location.href)))
  const [user, setUser] = useState<Account | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [setupRequired, setSetupRequired] = useState(false)

  // Один и тот же ответ запрашивали до трёх раз подряд: монтирование,
  // StrictMode и ручное обновление аккаунта попадали в один тик. Совпавшие по
  // времени вызовы теперь делят один запрос.
  const inFlight = useRef<Promise<Account | null> | null>(null)
  const refresh = useCallback(async () => {
    if (inFlight.current) return inFlight.current
    const request = authRequest('/api/auth/me').then((result) => {
      setUser(result.user ?? null)
      setSetupRequired(Boolean(result.setupRequired))
      return result.user ?? null
    }).finally(() => { inFlight.current = null })
    inFlight.current = request
    return request
  }, [])

  useEffect(() => {
    refresh().catch(() => setUser(null)).finally(() => setLoading(false))
  }, [refresh])

  // При повторной вставке ссылки в ту же вкладку меняется только фрагмент.
  // Браузер тогда не загружает страницу и не запускает обычную проверку входа.
  useEffect(() => {
    if (recovery) history.replaceState(null, '', location.pathname)
  }, [recovery])

  useEffect(() => {
    const openInvitation = () => {
      if (readRecovery(new URL(location.href))) {
        location.reload()
        return
      }
      const invitation = readInvitation(new URL(location.href))
      if (!invitation) return
      if (user?.role === 'admin' || user?.campaignMemberships?.some(member => member.campaignId === invitation.room)) {
        history.replaceState(null, '', location.pathname + location.search)
      } else {
        location.reload()
      }
    }
    window.addEventListener('hashchange', openInvitation)
    return () => window.removeEventListener('hashchange', openInvitation)
  }, [user])

  const acceptRecovery = async () => {
    if (!recovery?.token || user) return
    const accept = async () => authRequest(`/api/campaigns/${encodeURIComponent(recovery.room)}/guest-recovery/accept`, {
      method: 'POST', body: JSON.stringify({ token: recovery.token }),
    })
    const result = navigator.locks ? await navigator.locks.request('skazanie-guest-login', accept) : await accept()
    if (!result.user?.guest) throw new Error('Вход не подтверждён. Откройте игру заново.')
    history.replaceState(null, '', `${location.pathname}?room=${encodeURIComponent(recovery.room)}`)
    setUser(result.user)
    setRecovery(null)
  }

  const login = useCallback(async (email: string, password: string) => {
    setError('')
    try {
      const result = await authRequest('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) })
      setUser(result.user ?? null)
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Не удалось войти'
      setError(message)
      throw reason
    }
  }, [])

  const joinGuest = useCallback(async (nickname: string) => {
    const invitation = readInvitation(new URL(location.href))
    if (!invitation) throw new Error('Откройте полную ссылку от владельца кампании.')
    const { room, token } = invitation
    // Сессия общая для всех вкладок. После ожидания другая вкладка уже
    // могла занять место, в том числе под другим никнеймом.
    const join = async () => {
      const current = await authRequest('/api/auth/me', { cache: 'no-store' })
      if (current.user) {
        if (current.user.campaignMemberships?.some(member => member.campaignId === room)) return current
        throw new Error('В другой вкладке уже вошли в игру. Откройте ссылку в другом браузере или профиле.')
      }
      return authRequest(`/api/campaigns/${encodeURIComponent(room)}/join-guest`, {
        method: 'POST',
        body: JSON.stringify({ invite_token: token, nickname: nickname.trim() }),
      })
    }
    const result = navigator.locks ? await navigator.locks.request('skazanie-guest-login', join) : await join()
    if (!result.user) throw new Error('Не удалось войти в отряд. Попробуйте ещё раз.')
    history.replaceState(null, '', `${location.pathname}?room=${encodeURIComponent(room)}`)
    setError('')
    setUser(result.user)
  }, [])

  const register = useCallback(async (name: string, email: string, password: string) => {
    setError('')
    try {
      const result = await authRequest('/api/auth/register', { method: 'POST', body: JSON.stringify({ name, email, password }) })
      setUser(result.user ?? null)
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Не удалось создать аккаунт'
      setError(message)
      throw reason
    }
  }, [])

  const setupAdmin = useCallback(async (name: string, email: string, password: string, setupToken: string) => {
    setError('')
    try {
      const result = await authRequest('/api/auth/setup-admin', { method: 'POST', body: JSON.stringify({ name, email, password, setupToken }) })
      setUser(result.user ?? null)
      setSetupRequired(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось создать администратора')
      throw reason
    }
  }, [])

  const logout = useCallback(async () => {
    if (user?.guest && !window.confirm('Выйти из игры? Вернуться к этому герою по одному никнейму не получится. Чтобы продолжить позже, просто закройте вкладку.')) return
    try {
      await authRequest('/api/auth/logout', { method: 'POST', body: '{}' })
      setUser(null)
    } catch {
      window.alert('Не удалось завершить сеанс. Проверьте соединение и попробуйте ещё раз.')
    }
  }, [user?.guest])

  return { user, loading, error, setupRequired, login, joinGuest, register, setupAdmin, logout, refresh,
    recovery, acceptRecovery, dismissRecovery: () => setRecovery(null) }
}
