import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { connectHost } from 'marcapony-sdk/host'
import 'marcapony-sdk/ui.css'
import { App } from './App'
import './styles.css'

// Follow the dashboard's light or dark mode: this writes its theme onto the
// variables the kit reads. Outside the dashboard nothing arrives and the kit's
// defaults apply.
connectHost().applyTheme()

const root = document.getElementById('root')
if (!root) throw new Error('#root is missing from index.html')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
