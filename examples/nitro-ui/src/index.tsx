import { provide } from '@gamitolab/contracts'
import { Framework } from 'app-contracts'
import { Application, registerApp } from 'nitro-ui-renderer'
import { App } from './App'
import './module-provider'

provide(Framework, { reload: () => Application.reloadRuntime() })
registerApp(App)
