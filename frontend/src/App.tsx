import { BOTS, isBot, jobOf } from './domain/bots'
import { MEMBERS } from './domain/copy'
import { progress } from './domain/state'
import type { BotId } from './domain/types'
import { AccountScreen } from './screens/AccountScreen'
import { BotScreen } from './screens/BotScreen'
import { LibraryScreen } from './screens/LibraryScreen'
import { MapScreen } from './screens/MapScreen'
import { MessagesScreen } from './screens/MessagesScreen'
import { SignIn } from './screens/SignIn'
import { TraceScreen } from './screens/TraceScreen'
import { useStore } from './store'
import { BotFace } from './ui/Face'
import { Shell, Steps } from './ui/Shell'

export function App() {
  const { s, role, signedIn, route } = useStore()
  if (!signedIn) return <SignIn />
  switch (route.page) {
    case 'bot': {
      const id: BotId = route.id && isBot(route.id) ? route.id : 'main'
      const b = BOTS[id]
      return (
        <Shell title={b.name} sub={b.owner ? `${b.owner === role ? '你' : MEMBERS[b.owner].name}的 Bot，${jobOf(id, role)}` : b.job} icon={<BotFace bot={id} size="lg" />} extra={id === 'main' ? <Steps at={progress(s)} /> : undefined}>
          <BotScreen key={id + role} id={id} />
        </Shell>
      )
    }
    case 'msg':
      return <Shell title="消息" sub="老师派的任务、同学和别人的 Bot 发来的话"><MessagesScreen key={role} /></Shell>
    case 'trace':
      return <Shell title="过程追溯" sub="每个 Bot 用了什么工具，查了什么，交出了什么"><TraceScreen /></Shell>
    case 'library':
      return <Shell title="流程配方" sub="技能、Bot 和 MCP，点一个就能看到相关的"><LibraryScreen key={role} /></Shell>
    case 'me':
      return <Shell title="账号和成员" sub="你是谁，怎么打开，三个人各管什么"><AccountScreen /></Shell>
    case 'map':
      return <Shell title="研究地图" sub="自动跟着进度走，只看，不用改"><MapScreen /></Shell>
  }
}
