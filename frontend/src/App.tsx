import { BOTS, isBot } from './domain/bots'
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
      return (
        <Shell title={BOTS[id].name} icon={<BotFace bot={id} size="lg" />} extra={id === 'main' ? <Steps at={progress(s)} /> : undefined}>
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
