import { InboxScreen } from './screens/InboxScreen'
import { LibraryScreen } from './screens/LibraryScreen'
import { MapScreen } from './screens/MapScreen'
import { MentorScreen } from './screens/MentorScreen'
import { NodeScreen } from './screens/NodeScreen'
import { TraceScreen } from './screens/TraceScreen'
import { useStore } from './store'
import { Shell, inboxTitle } from './ui/Shell'

export function App() {
  const { s, role, route } = useStore()
  const nodeTitle = s.nodes.find((n) => n.id === (route.id ?? 'interpret'))?.title ?? '结果解读与成文'
  switch (route.page) {
    case 'map':
      return <Shell title="研究地图"><MapScreen /></Shell>
    case 'node':
      return <Shell title="非线性 U 型检验" crumb={{ text: '研究地图', to: 'map/utest' }}><NodeScreen /></Shell>
    case 'trace':
      return <Shell title={nodeTitle} crumb={{ text: '过程追溯', to: 'trace/interpret' }}><TraceScreen /></Shell>
    case 'inbox':
      return <Shell title={inboxTitle(role)}>{role === 'pi' ? <MentorScreen /> : <InboxScreen key={role} />}</Shell>
    case 'library':
      return <Shell title="技能与流程库"><LibraryScreen /></Shell>
  }
}
