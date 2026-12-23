import { connectHost } from 'marcapony-sdk/host'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { followSiteTheme } from './site-theme'
import './styles.css'

// Inside the customer portal the portal's theme replaces the defaults in
// styles.css, the portal's address follows the app's path (reload and shared
// links keep the page) and a link the portal opens moves the app there.
// Outside a frame these do nothing and site-theme.ts applies the website's
// theme instead.
const host = connectHost()
host.applyTheme()
host.trackLocation()
host.onGo((path) => window.location.assign(path))
host.onChange(({ surface, theme }) => {
  if (surface !== 'standalone') document.documentElement.dataset.appearance = theme
})
followSiteTheme()

const root = document.getElementById('root')
if (!root) throw new Error('#root is missing from index.html')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
