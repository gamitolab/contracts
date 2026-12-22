/**
 * The value hook. Reads a `ValueRef` through `useSyncExternalStore`, gated while the
 * calling component's surface is covered: changes reach JS with no React work, and the latest value arrives in one
 * render when the surface becomes active again. Following a provider change is native's (value relays): the
 * one listener registered here keeps firing for whoever provides.
 */
import { useRef, useSyncExternalStore } from 'react'
import { sameValue } from './equality'
import { ContractError } from './errors'
import { REASONS, type ContractFailureReason } from './names'
import { runtimeState } from './state'
import { useSurface, type SurfaceActivity } from './surface'
import type { ValueRef } from './types'

/** The current value of `ref`, `undefined` until somebody provides it. Re-renders on change, never while covered. */
export function useValue<T>(ref: ValueRef<T>): T | undefined {
  const surfaceId = useSurface().id
  const holder = useRef<GatedStore<T> | undefined>(undefined)
  let store = holder.current
  if (store === undefined || store.ref !== ref || store.surfaceId !== surfaceId) {
    store = gatedStore(ref, surfaceId, runtimeState.surfaces)
    holder.current = store
  }
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}

/** Nobody provides the value yet, or this JavaScript runtime has ended and hears of nobody any more. */
const WITHOUT_VALUE: ReadonlySet<ContractFailureReason> = new Set([REASONS.noProvider, REASONS.notProvidedHere, REASONS.runtimeGone])

interface GatedStore<T> {
  readonly ref: ValueRef<T>
  readonly surfaceId: string
  subscribe(notify: () => void): () => void
  getSnapshot(): T | undefined
}

function gatedStore<T>(ref: ValueRef<T>, surfaceId: string, activity: SurfaceActivity): GatedStore<T> {
  /** To be without a value is not an error here; every other failure is. */
  const read = (): T | undefined => {
    try {
      return ref.get()
    } catch (error) {
      if (error instanceof ContractError && WITHOUT_VALUE.has(error.reason)) return undefined
      throw error
    }
  }
  let snapshot = read()
  let pending = false

  return {
    ref,
    surfaceId,
    getSnapshot: () => snapshot,
    subscribe(notify) {
      const offer = (value: T | undefined) => {
        if (!activity.isActive(surfaceId)) {
          pending = true
          return
        }
        if (sameValue(value, snapshot)) return
        snapshot = value
        notify()
      }
      // Listen first, then read: a change between the render that read `snapshot` and this subscription, or between
      // the two lines on a JavaScript thread of its own, is not lost.
      const valueSubscription = ref.addListener((value) => offer(value))
      offer(read())
      const stopActivity = activity.subscribe(surfaceId, (active) => {
        if (!active || !pending) return
        pending = false
        offer(read())
      })
      return () => {
        valueSubscription.remove()
        stopActivity()
      }
    },
  }
}
