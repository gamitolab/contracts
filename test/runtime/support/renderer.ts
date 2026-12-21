/**
 * The smallest real React renderer the runtime tests need: `react-reconciler` 0.34.0 (the version the
 * Nitro UI renderer uses, already in the lock) with a host config that keeps plain objects. No
 * `react-test-renderer` is in the lock, and the Nitro UI renderer needs native views, so neither is used.
 *
 * The root is a concurrent root (tag 1), like the Nitro UI renderer's roots. `render` and `unmount` commit before
 * they return (`updateContainerSync` + `flushSyncWork`, as the Nitro UI renderer's sync path does); updates
 * scheduled from outside React are committed by `settle()`; `flushSync(fn)` is the reconciler's own flush, the
 * one an integration would pass to `<ContractSurface flush>`.
 */
import type { ReactNode } from 'react'
import Reconciler from 'react-reconciler'

type Instance = { type: string; props: Record<string, unknown>; children: (Instance | TextInstance)[] }
type TextInstance = { text: string }
type Container = { children: (Instance | TextInstance)[] }

const DefaultEventPriority = 32
let currentUpdatePriority = 0

const hostConfig = {
  supportsMutation: true,
  supportsPersistence: false,
  supportsMicrotasks: true,
  supportsHydration: false,
  isPrimaryRenderer: true,
  createInstance: (type: string, props: Record<string, unknown>): Instance => ({ type, props, children: [] }),
  createTextInstance: (text: string): TextInstance => ({ text }),
  shouldSetTextContent: () => false,
  resetTextContent: () => {},
  commitTextUpdate: (t: TextInstance, _old: string, text: string) => {
    t.text = text
  },
  appendInitialChild: (p: Instance, c: Instance | TextInstance) => void p.children.push(c),
  appendChild: (p: Instance, c: Instance | TextInstance) => void p.children.push(c),
  appendChildToContainer: (p: Container, c: Instance | TextInstance) => void p.children.push(c),
  insertBefore: (p: Instance, c: Instance | TextInstance, b: Instance | TextInstance) => void p.children.splice(p.children.indexOf(b), 0, c),
  insertInContainerBefore: (p: Container, c: Instance | TextInstance, b: Instance | TextInstance) => void p.children.splice(p.children.indexOf(b), 0, c),
  removeChild: (p: Instance, c: Instance | TextInstance) => void p.children.splice(p.children.indexOf(c), 1),
  removeChildFromContainer: (p: Container, c: Instance | TextInstance) => void p.children.splice(p.children.indexOf(c), 1),
  detachDeletedInstance: () => {},
  clearContainer: (c: Container) => {
    c.children.length = 0
  },
  finalizeInitialChildren: () => false,
  getRootHostContext: () => ({}),
  getChildHostContext: (parent: object) => parent,
  getPublicInstance: (i: Instance) => i,
  prepareForCommit: () => null,
  resetAfterCommit: () => {},
  commitUpdate: (i: Instance, _type: string, _old: unknown, props: Record<string, unknown>) => {
    i.props = props
  },
  hideInstance: () => {},
  unhideInstance: () => {},
  hideTextInstance: () => {},
  unhideTextInstance: () => {},
  preparePortalMount: () => {},
  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  noTimeout: -1,
  setCurrentUpdatePriority: (p: number) => {
    currentUpdatePriority = p
  },
  getCurrentUpdatePriority: () => currentUpdatePriority,
  resolveUpdatePriority: () => currentUpdatePriority || DefaultEventPriority,
  scheduleMicrotask: (fn: () => void) => queueMicrotask(fn),
  shouldAttemptEagerTransition: () => false,
  trackSchedulerEvent: () => {},
  resolveEventTimeStamp: () => performance.now(),
  resolveEventType: () => null,
  requestPostPaintCallback: () => {},
  maySuspendCommit: () => false,
  preloadInstance: () => false,
  startSuspendingCommit: () => {},
  suspendInstance: () => {},
  suspendOnActiveViewTransition: () => {},
  waitForCommitToBeReady: () => null,
  getInstanceFromNode: () => null,
  beforeActiveInstanceBlur: () => {},
  afterActiveInstanceBlur: () => {},
  prepareScopeUpdate: () => {},
  getInstanceFromScope: () => null,
  resetFormInstance: () => {},
  NotPendingTransition: null,
  HostTransitionContext: { $$typeof: Symbol.for('react.context'), Provider: null, Consumer: null, _currentValue: null, _currentValue2: null, _threadCount: 0 },
}

// biome-ignore lint: the host config is checked by the reconciler at run time, not by its declared type.
const reconciler = Reconciler(hostConfig as any)

export interface TestRoot {
  /** Renders `node` and commits before returning. */
  render(node: ReactNode): void
  /** Unmounts and commits before returning (cleanups have run). */
  unmount(): void
  /** Errors React reported as uncaught (no boundary caught them). */
  readonly uncaught: unknown[]
  /** The text of the committed tree. */
  text(): string
}

export function createTestRoot(): TestRoot {
  const container: Container = { children: [] }
  const uncaught: unknown[] = []
  const root = reconciler.createContainer(
    container,
    1,
    null,
    false,
    null,
    'test-',
    (error) => void uncaught.push(error),
    () => {},
    () => {},
    () => {},
    null,
  )
  const textOf = (n: Instance | TextInstance): string => ('text' in n ? n.text : n.children.map(textOf).join(''))
  return {
    render(node) {
      reconciler.updateContainerSync(node, root, null, null)
      reconciler.flushSyncWork()
    },
    unmount() {
      reconciler.updateContainerSync(null, root, null, null)
      reconciler.flushSyncWork()
    },
    uncaught,
    text: () => container.children.map(textOf).join(''),
  }
}

/** Runs `fn`; React updates it schedules are committed before this returns (the reconciler's `flushSync`). */
export function flushSync<T>(fn: () => T): T {
  if (reconciler.isAlreadyRendering()) return fn()
  return reconciler.flushSyncFromReconciler(fn)
}

/** Lets React commit updates scheduled from outside a render (microtasks and the scheduler's timers). */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}
