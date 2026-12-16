import { useEffect, useState } from 'react'
import type { BotId } from '../domain/types'
import { useStore } from '../store'
import { Icon } from './Icon'
import { Menu, at, type At } from './Menu'

const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

/** Bot 在哪个文件夹里干活。没选时点一下就挑，选了以后点开能再加、能去掉 */
export function Folders({ bot, thread }: { bot: BotId; thread: string }) {
  const { folders } = useStore()
  const [list, setList] = useState<string[]>([])
  const [where, setWhere] = useState<At | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { let on = true; void folders(bot, thread).then((x) => on && x && setList(x)); return () => { on = false } }, [bot, thread, folders])
  const change = async (x: Parameters<typeof folders>[2]) => {
    setBusy(true)
    const got = await folders(bot, thread, x)
    setBusy(false)
    if (got) setList(got)
  }
  return (
    <>
      <button type="button" className="link dir" title={list.join('\n') || undefined} disabled={busy} onClick={(e) => (list.length ? setWhere(at(e)) : void change({ how: 'ask' }))}>
        <Icon name="folder" small />{busy ? '正在选' : list.length ? `${nameOf(list[0])}${list.length > 1 ? ` 等 ${list.length} 个` : ''}` : '选文件夹'}
      </button>
      {where && <Menu where={{ x: where.x - 140, y: where.y - 50 - 38 * (list.length + 1) }} onClose={() => setWhere(null)} items={[{ label: '再加一个文件夹', run: () => void change({ how: 'ask' }) }, ...list.map((path) => ({ label: `去掉 ${nameOf(path)}`, run: () => void change({ how: 'drop', path }) }))]} />}
    </>
  )
}
