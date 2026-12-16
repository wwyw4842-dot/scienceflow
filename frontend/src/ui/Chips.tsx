import { botOf, spaced, type Skill } from '../domain/bots'
import type { Mcp } from '../domain/mcp'
import type { BotId } from '../domain/types'
import { Icon } from './Icon'
import { Avatar } from './bits'

/** 从卡片或档案里点开一样东西 */
export interface Open { t: 'skill' | 'mcp'; id: string }
type OnOpen = (o: Open) => void

/** 技能、Bot、MCP 之间互相跳转的小标签 */
export const BotChip = ({ b, onBot, tiny }: { b: BotId; onBot: (b: BotId) => void; tiny?: boolean }) => <button type="button" className={tiny ? 'lk av-only' : 'lk'} title={botOf(b).name} aria-label={`看${spaced(botOf(b).name)}的档案`} onClick={() => onBot(b)}><Avatar who={b} size="sm" />{!tiny && botOf(b).name}</button>
export const McpChip = ({ m, onOpen }: { m: Mcp; onOpen: OnOpen }) => <button type="button" className="lk mcp" onClick={() => onOpen({ t: 'mcp', id: m.id })}><Icon name="plug" small />{m.name}</button>
export const SkillChip = ({ k, onOpen }: { k: Skill; onOpen: OnOpen }) => <button type="button" className="lk" onClick={() => onOpen({ t: 'skill', id: k.id })}>{k.name}</button>
