/** Bot 头像的表情。只反映真实状态，不单独存 */
import { botLine, runs } from './runs'
import { changedAnchor, phaseOf } from './state'
import type { AppState, BotId, Role } from './types'

export type Mood = 'default' | 'coding' | 'loading' | 'happy' | 'confused' | 'alert' | 'sleeping'
/** busy：现在有一趟活正在做；doing：这个 Bot 就在做其中一趟 */
export function moodOf(s: AppState, bot: BotId, me: Role, busy = false, doing = false, list = runs(s)): Mood {
  if (doing) return bot === 'main' ? 'loading' : 'coding'
  if (bot === 'main') {
    if (busy) return 'loading'
    if (changedAnchor(s)) return 'alert'
    const at = phaseOf(s)
    return at === 'final' ? 'happy' : at === 'empty' && me === 'jia' ? 'confused' : 'default'
  }
  const { tone } = botLine(list, bot)
  return tone === 'idle' ? 'sleeping' : tone === 'run' ? 'coding' : tone === 'warn' ? 'alert' : phaseOf(s) === 'final' ? 'happy' : 'default'
}
