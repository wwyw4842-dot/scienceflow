import type { CSSProperties } from 'react'
import { botOf } from '../domain/bots'
import { isOver } from '../domain/live'
import { moodOf, type Mood } from '../domain/mood'
import type { BotId } from '../domain/types'
import { useLive, useRuns, useStore } from '../store'
import { tint } from './bits'

const FACES = import.meta.glob<string>('../assets/avatars/*.{jpg,webp}', { eager: true, query: '?url', import: 'default' })
const faceOf = (m: Mood, ext: 'jpg' | 'webp') => FACES[`../assets/avatars/${m}.${ext}`]
type Size = 'lg' | 'xl'

/** 小幽灵：按状态换表情，会动；系统开了“减少动态效果”就用静态图。外圈颜色和角标认得出是哪个 Bot */
export function Ghost({ mood = 'default', mark, className = '', style, size }: { mood?: Mood; mark: string; className?: string; style?: CSSProperties; size?: Size }) {
  return (
    <span className={`av face ${className} ${size ?? ''}`} style={style} data-mood={mood} aria-hidden="true">
      <picture key={mood}>
        <source media="(prefers-reduced-motion: reduce)" srcSet={faceOf(mood, 'jpg')} />
        <img src={faceOf(mood, 'webp')} alt="" draggable={false} />
      </picture>
      <i>{mark}</i>
    </span>
  )
}

/** Bot 的大头像。行内的小头像仍用一个字，太小看不清脸 */
export function BotFace({ bot, size }: { bot: BotId; size?: Size }) {
  const { s, role } = useStore()
  const live = useLive()
  const runs = useRuns()
  const now = [...live.filter((x) => !isOver(x.r, x.t)).map((x) => x.r), ...runs.filter((r) => r.began && r.status === 'run')]
  return <Ghost mood={moodOf(s, bot, role, live.length > 0 || now.length > 0, now.some((r) => r.bot === bot), runs)} mark={botOf(bot).mark} className={`a-${bot}`} style={tint(bot)} size={size} />
}
