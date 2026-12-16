import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@xyflow/react/style.css'
import './styles.css'
import './motion.css'
import { App } from './App'
import { StoreProvider } from './store'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StoreProvider><App /></StoreProvider>
  </StrictMode>,
)
