import type { Action } from './src/domain/state'
import type { AppState, Role } from './src/domain/types'
import type { Statistics } from './src/domain/stats'

export const connected = import.meta.env.MODE === 'backend'
export interface Snapshot { version: number; state: AppState & { analysis: Statistics } }

async function post(path: 'action' | 'inspect', role: Role, body: string | File) {
  const res = await fetch('/api/' + path + '?as=' + role, {
    method: 'POST',
    headers: { 'Content-Type': typeof body === 'string' ? 'application/json' : 'application/octet-stream' },
    body,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error)
  return data
}

export const inspect = (file: File) => post('inspect', 'yi', file)
export function submit(role: Role, version: number, action: Action | { type: 'jump'; stage: number }): Promise<Snapshot> {
  const body = JSON.stringify({ key: crypto.randomUUID(), version, action })
  // Only retry transport failures. Reuse the original idempotency key.
  return post('action', role, body).catch((error) => {
    if (error instanceof TypeError) return post('action', role, body)
    throw error
  })
}

export function subscribe(receive: (snapshot: Snapshot) => void, offline: () => void) {
  const events = new EventSource('/api/events')
  events.onmessage = (e) => receive(JSON.parse(e.data))
  events.onerror = offline
  return () => events.close()
}
