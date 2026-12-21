/**
 * Surfaces in React: which one a component belongs to, and whether the user sees it.
 *
 * A surface is one place where React renders: a screen, a tab, a card inside a native list. A component provides
 * under its surface, so the surface the user sees is the one that answers, and a value does not re-render a covered
 * one. Without any information there is one surface, always active.
 */
import { createContext, createElement, useContext, useMemo, type ReactNode } from 'react'

/** The surface of a component nobody placed in one. */
export const DEFAULT_SURFACE = 'app'

/** Runs `update` and commits the React updates it makes before it returns. */
export type Flush = <T>(update: () => T) => T

export interface ContractSurfaceProps {
  /** The id the native side reports this surface under. */
  id: string
  /**
   * For a renderer that can commit on demand: with it, state a provider changes inside a host's sync call is on screen
   * when the call returns.
   */
  flush?: Flush
  children?: ReactNode
}

export interface Surface {
  readonly id: string
  readonly flush: Flush | undefined
}

const SurfaceContext = createContext<Surface | undefined>(undefined)

/** Places everything inside it in the surface `id`. React Native apps do not need it: each root view is a surface. */
export function ContractSurface({ id, flush, children }: ContractSurfaceProps) {
  // One object per surface: a new one would render everything inside again each time the parent renders.
  const surface = useMemo(() => ({ id, flush }), [id, flush])
  return createElement(SurfaceContext.Provider, { value: surface }, children)
}

/** What an entry (`react-native.ts`) adds for its framework. */
export interface Environment {
  /** A React hook: the id of the framework's own root, when it has one. */
  useRootId?(): string | undefined
  /** This JavaScript runtime said hello to native. */
  connected?(): void
}

let environment: Environment = {}

export function setEnvironment(next: Environment): void {
  environment = next
}

export const currentEnvironment = (): Environment => environment

/** The surface of the calling component. */
export function useSurface(): Surface {
  const placed = useContext(SurfaceContext)
  const root = environment.useRootId?.()
  return placed ?? { id: root ?? DEFAULT_SURFACE, flush: undefined }
}

/** Which surfaces native reported as covered. One it says nothing about is active. */
export class SurfaceActivity {
  private readonly covered = new Set<string>()
  private readonly listeners = new Map<string, Set<(isActive: boolean) => void>>()

  isActive(id: string): boolean {
    return !this.covered.has(id)
  }

  changed(id: string, isActive: boolean): void {
    if (isActive === this.isActive(id)) return
    if (isActive) this.covered.delete(id)
    else this.covered.add(id)
    for (const listener of [...(this.listeners.get(id) ?? [])]) listener(isActive)
  }

  subscribe(id: string, listener: (isActive: boolean) => void): () => void {
    const own = this.listeners.get(id) ?? new Set()
    this.listeners.set(id, own.add(listener))
    return () => {
      own.delete(listener)
      if (own.size === 0 && this.listeners.get(id) === own) this.listeners.delete(id)
    }
  }
}
