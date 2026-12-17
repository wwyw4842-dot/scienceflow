import { botOf, isCore } from './domain/bots'
import type { BotId } from './domain/types'
import { AccountScreen } from './screens/AccountScreen'
import { BotScreen, NewTalk } from './screens/BotScreen'
import { LibraryScreen } from './screens/LibraryScreen'
import { MapScreen } from './screens/MapScreen'
import { MessagesScreen } from './screens/MessagesScreen'
import { SignIn } from './screens/SignIn'
import { TraceScreen } from './screens/TraceScreen'
import { useStore } from './store'
import { BotFace } from './ui/Face'
import { Shell } from './ui/Shell'

import { Research } from './Research'

export function App() {
  const { role, signedIn, route, mine, known, team } = useStore()
  if (!team) return null
  if (!signedIn) return <SignIn />
  if (team.on && team.person && team.group && new URLSearchParams(location.search).has('research'))
    return <Research user={team.person.id} group={team.group} mentor={team.person.can.includes('anchor.change')} />
  switch (route.page) {
    case 'bot': {
      const want = route.id ?? 'main'
      // 自己建的，名单还没拿到就先空着，别闪一下总管
      if (!isCore(want) && !known) return <Shell title=""><div className="chat" /></Shell>
      const id: BotId = isCore(want) ? want : (mine.find((b) => b.id === want)?.id ?? 'main')
      return (
        <Shell title={botOf(id).name} icon={<BotFace bot={id} size="lg" />} extra={<NewTalk id={id} />}>
          <BotScreen key={id + role} id={id} />
        </Shell>
      )
    }
    case 'msg':
      return <Shell title="消息"><MessagesScreen key={role} /></Shell>
    case 'trace':
      return <Shell title="过程追溯"><TraceScreen /></Shell>
    case 'library':
      return <Shell title="流程配方"><LibraryScreen key={role} /></Shell>
    case 'me':
      return <Shell title="账号和成员"><AccountScreen /></Shell>
    case 'map':
      return <Shell title="研究地图"><MapScreen /></Shell>
  }
}
