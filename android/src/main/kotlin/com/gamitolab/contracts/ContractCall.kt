package com.gamitolab.contracts

import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.Continuation
import kotlin.coroutines.ContinuationInterceptor
import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.startCoroutine
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.suspendCoroutine

/**
 * What the generated consumers call (`FIXED_RUNTIME` in `src/generator/emit/names.ts`). Each call resolves the line at the time of the call
 * (`ContractRuntime.resolve`), checks the thread and the runtime generation, then calls exactly one provider: the host
 * closure with the app's implementation, or the JavaScript closure with the stored functions. A host provider's
 * exception becomes `ProviderFailed` with its own message, like a JavaScript one, so a
 * JavaScript consumer of a host line gets the marker; JavaScript failures arrive already typed by the core adapter.
 */
@Suppress("UNCHECKED_CAST")
internal object ContractCall {
  /** A sync member. Main thread only; off it, `WrongThread` and nothing runs. */
  fun <P, C, F, R> sync(contract: Contract<P, C, F>, member: String, target: ConsumerTarget, host: (P) -> R, js: (F) -> R): R {
    val runtime = ContractRuntime.require(contract.name, member)
    runtime.checkMain(contract.name, member)
    val line = runtime.resolve(contract.name, member, target)
    return when (val provider = line.provider) {
      is LineProvider.Host -> try {
        host(provider.implementation as P)
      } catch (error: Exception) {
        throw ContractCore.hostProviderFailed(contract, member, error)
      }
      is LineProvider.React -> {
        runtime.checkGeneration(line, member)
        js(provider.functions as F)
      }
    }
  }

  /**
   * A Promise member as a `suspend` call, with `kotlin.coroutines` only. Any thread: resolution and the
   * provider run on the main thread, whatever dispatcher the caller has (React's calls arrive through nitro-core's
   * `Promise.async`, on a worker); the caller resumes on its own dispatcher. Off the main thread the call is posted
   * to it, also as the first entry into the library, which then binds there; it never waits for the main thread.
   * A failure resumes the caller with the exception, never a synchronous throw.
   */
  suspend fun <P, C, F, R> promise(
    contract: Contract<P, C, F>,
    member: String,
    target: ConsumerTarget,
    host: suspend (P) -> R,
    js: suspend (F) -> R,
  ): R = suspendCoroutine { caller ->
    val start = start@{
      lateinit var main: MainThreadPort
      val call: suspend () -> R = try {
        val runtime = ContractRuntime.require(contract.name, member)
        main = runtime.ports.mainThread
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
            runtime.checkGeneration(line, member)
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
      call.startCoroutine(Continuation(caller.context + OnMainThread(main)) { result ->
        result.fold({ caller.resume(it) }, { caller.resumeWithException(it) })
      })
    }
    // Off the main thread the call is posted to it, bound or not: unbound, it binds there as any first entry does.
    if (ContractRuntime.mainThreadNow() != false) {
      start()
    } else {
      try {
        ContractRuntime.postToMain(contract.name, member, start)
      } catch (error: Throwable) {
        caller.resumeWithException(error)
      }
    }
  }

  /** Resumes every continuation on the main thread: at once when already there, otherwise posted in order. */
  private class OnMainThread(private val main: MainThreadPort) :
    AbstractCoroutineContextElement(ContinuationInterceptor), ContinuationInterceptor {
    override fun <T> interceptContinuation(continuation: Continuation<T>): Continuation<T> = object : Continuation<T> {
      override val context: CoroutineContext = continuation.context

      override fun resumeWith(result: Result<T>) {
        if (main.isMainThread()) continuation.resumeWith(result) else main.post { continuation.resumeWith(result) }
      }
    }
  }

  /**
   * Runs this React call and hands its result (or failure) to the caller on a later main-thread turn. While it waits,
   * [runtime] tracks it: at "will destroy" the caller gets `RuntimeGone` (also on a later turn), and whatever the old
   * runtime settles afterwards is ignored. Exactly one outcome reaches the caller.
   */
  private suspend fun <R> (suspend () -> R).resumeOnNextTurn(runtime: ContractRuntime, contract: String, member: String): R =
    suspendCoroutine { outer ->
      val main = runtime.ports.mainThread
      val answered = AtomicBoolean(false)
      fun answer(result: Result<R>) {
        if (answered.compareAndSet(false, true)) main.post { outer.resumeWith(result) }
      }
      val tracked = runtime.trackReactCall {
        answer(Result.failure(ContractException(contract, member, ContractFailureReason.RuntimeGone)))
      }
      startCoroutine(Continuation(outer.context) { result ->
        if (main.isMainThread()) runtime.untrackReactCall(tracked) else main.post { runtime.untrackReactCall(tracked) }
        answer(result)
      })
    }

  /**
   * A member that returns nothing. On the main thread it runs before it returns, a React provider included,
   * in order with the caller's other calls, and its failures throw like a sync member's. From another thread it
   * returns at once and runs on a later main-thread turn, in the order it was posted (as the first entry into the
   * library, it binds there); a failure there has no caller to reach and is dropped.
   */
  fun <P, C, F> void(contract: Contract<P, C, F>, member: String, target: ConsumerTarget, host: (P) -> Unit, js: (F) -> Unit) {
    if (ContractRuntime.mainThreadNow() != false) {
      sync(contract, member, target, host, js)
      return
    }
    ContractRuntime.postToMain(contract.name, member) {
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
