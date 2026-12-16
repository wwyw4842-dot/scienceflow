/** Bot 头像的表情。只反映真实状态，不单独存 */
import { botLine } from './runs'
import { changedAnchor, nextStep } from './state'
import type { AppState, BotId, Role } from './types'

export type Mood = 'default' | 'coding' | 'loading' | 'happy' | 'confused' | 'alert' | 'sleeping'
/** busy：现在有一趟活正在放；doing：这个 Bot 就在做其中一趟 */
export function moodOf(s: AppState, bot: BotId, me: Role, busy = false, doing = false): Mood {
  if (doing) return bot === 'main' ? 'loading' : 'coding'
  if (bot === 'main') {
    if (busy) return 'loading'
    if (changedAnchor(s)) return 'alert'
    const turn = nextStep(s)
    return !turn ? 'happy' : turn.role === me ? 'confused' : 'default'
  }
  const { tone } = botLine(s, bot, me)
  return tone === 'idle' ? 'sleeping' : tone === 'run' ? 'coding' : tone === 'warn' ? 'alert' : s.phase === 'final' ? 'happy' : 'default'
}
