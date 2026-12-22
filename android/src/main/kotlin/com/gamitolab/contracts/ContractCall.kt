@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.Continuation
import kotlin.coroutines.ContinuationInterceptor
import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.startCoroutine
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.suspendCancellableCoroutine

/**
 * What the generated consumers call (`FIXED_RUNTIME` in `src/generator/emit/names.ts`). Each call resolves the line at the time of the call
 * (`ContractRuntime.resolve`), checks the thread and the runtime generation, then calls exactly one provider: the host
 * closure with the app's implementation, or the JavaScript closure with the stored functions. A host provider's
 * exception becomes `ProviderFailed` with its own message, like a JavaScript one, so a
 * JavaScript consumer of a host line gets the marker; JavaScript failures arrive already typed by the core adapter.
 */
@Suppress("UNCHECKED_CAST")
@InternalContractsApi
object ContractCall {
  /** A sync member. Main thread only; off it, `WrongThread` and nothing runs. */
  fun <P, C, F, R> sync(contract: Contract<P, C, F>, member: String, target: ConsumerTarget, host: (P) -> R, js: (F) -> R): R {
    val runtime = ContractRuntime.onMain(contract.name, member)
    val line = runtime.resolve(contract.name, member, target)
    return when (val provider = line.provider) {
      is LineProvider.Host -> try {
        host(provider.implementation as P)
      } catch (error: Exception) {
        throw ContractCore.hostProviderFailed(contract, member, error)
      }
      is LineProvider.React -> js(provider.functions as F)
    }
  }

  /**
   * A Promise member as a `suspend` call. Any thread: resolution and the
   * provider run on the main thread, whatever dispatcher the caller has (React's calls arrive through nitro-core's
   * `Promise.async`, on a worker); the caller resumes on its own dispatcher. Off the main thread the call is posted
   * to it, and never waits for it.
   * A failure resumes the caller with the exception, never a synchronous throw. Cancelling the caller (`withTimeout`, a
   * scope that ends) ends its wait at once, and a host provider's own work with it; what React answers later is dropped.
   */
  suspend fun <P, C, F, R> promise(
    contract: Contract<P, C, F>,
    member: String,
    target: ConsumerTarget,
    host: suspend (P) -> R,
    js: suspend (F) -> R,
  ): R = suspendCancellableCoroutine { caller ->
    val start = start@{
      if (!caller.isActive) return@start // cancelled before main got to it: nobody is asked
      val call: suspend () -> R = try {
        val runtime = ContractRuntime.onMain(contract.name, member)
        val line = runtime.resolve(contract.name, member, target)
        when (val provider = line.provider) {
          is LineProvider.Host -> ({
            try {
              host(provider.implementation as P)
            } catch (error: Exception) {
              throw ContractCore.hostProviderFailed(contract, member, error)
            }
          })
          is LineProvider.React -> {
            // JavaScript settles the Promise inside one of its own calls. The caller resumes on a later main-thread
            // turn, never inside that call: code after the `await` (a runtime restart, for one) must not run inside
            // the runtime's dispatcher entry, where the Android runtime aborts on deactivation.
            // If the runtime goes away first, the caller fails with `RuntimeGone` instead of waiting.
            val settled: suspend () -> R = { js(provider.functions as F) }
            ({ settled.resumeOnNextTurn(runtime, contract.name, member) })
          }
        }
      } catch (error: Throwable) {
        caller.resumeWithException(error)
        return@start
      }
      // The provider's own context: the caller's, with the main thread as dispatcher.
      call.startCoroutine(Continuation(caller.context + OnMainThread) { result ->
        result.fold({ caller.resume(it) }, { caller.resumeWithException(it) })
      })
    }
    if (MainThread.isCurrent()) start() else MainThread.post(start)
  }

  /** Resumes every continuation on the main thread: at once when already there, otherwise posted in order. */
  private object OnMainThread : AbstractCoroutineContextElement(ContinuationInterceptor), ContinuationInterceptor {
    override fun <T> interceptContinuation(continuation: Continuation<T>): Continuation<T> = object : Continuation<T> {
      override val context: CoroutineContext = continuation.context

      override fun resumeWith(result: Result<T>) {
        if (MainThread.isCurrent()) continuation.resumeWith(result) else MainThread.post { continuation.resumeWith(result) }
      }
    }
  }

  /**
   * Runs this React call and hands its result (or failure) to the caller on a later main-thread turn. While it waits,
   * [runtime] tracks it: at "will destroy" the caller gets `RuntimeGone` (also on a later turn), and whatever the old
   * runtime settles afterwards is ignored. Exactly one outcome reaches the caller.
   */
  private suspend fun <R> (suspend () -> R).resumeOnNextTurn(runtime: ContractRuntime, contract: String, member: String): R =
    suspendCancellableCoroutine { outer ->
      val answered = AtomicBoolean(false)
      fun answer(result: Result<R>) {
        if (answered.compareAndSet(false, true)) MainThread.post { outer.resumeWith(result) }
      }
      val tracked = runtime.trackReactCall {
        answer(Result.failure(ContractException(contract, member, ContractFailureReason.RuntimeGone)))
      }
      outer.invokeOnCancellation { MainThread.post { runtime.untrackReactCall(tracked) } }
      startCoroutine(Continuation(outer.context) { result ->
        if (MainThread.isCurrent()) runtime.untrackReactCall(tracked) else MainThread.post { runtime.untrackReactCall(tracked) }
        answer(result)
      })
    }

  /**
   * A member that returns nothing. On the main thread it runs before it returns, a React provider included,
   * in order with the caller's other calls, and its failures throw like a sync member's. From another thread it
   * returns at once and runs on a later main-thread turn, in the order it was posted; a failure there has no caller to reach and is dropped.
   */
  fun <P, C, F> void(contract: Contract<P, C, F>, member: String, target: ConsumerTarget, host: (P) -> Unit, js: (F) -> Unit) {
    if (MainThread.isCurrent()) {
      sync(contract, member, target, host, js)
      return
    }
    MainThread.post {
      try {
        sync(contract, member, target, host, js)
      } catch (_: Throwable) {
        // A void call made off the main thread cannot report back: nobody waits for an answer.
      }
    }
  }

  /** A value member: a consumed value that follows the provider. Reading is main thread only; listening hops to it. */
  fun <P, C, F, T> value(
    contract: Contract<P, C, F>,
    member: String,
    target: ConsumerTarget,
    host: (P) -> ProvidedValue<T>,
    js: (F) -> JSValueSource<T>,
  ): ConsumedValue<T> = ConsumedValue(
    RelayKey(contract.name, member, target),
    ValueAccess(host = { host(it as P) }, js = { js(it as F) }),
  )
}
