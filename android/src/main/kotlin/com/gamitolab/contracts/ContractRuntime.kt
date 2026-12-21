package com.gamitolab.contracts

/** Who answers a line. */
internal sealed class LineProvider {
  /** The app's implementation of the generated provider interface. */
  class Host(val implementation: Any?) : LineProvider()

  /** The functions a JavaScript provider registered, wrapped by the core adapter. */
  class React(val functions: Any?) : LineProvider()
}

/** One line of the list. */
internal class Line(
  val id: Long,
  val contract: String,
  val provider: LineProvider,
  /** Null for a module-level line. */
  val scope: String?,
  var enabled: Boolean,
  /** The runtime generation of a React line; null for a host line. */
  val generation: Long?,
  /** Set for a React registration whose bundle hash differed: never routed to, it only changes failure causes. */
  val refusal: ContractFailureReason.ContractMismatch? = null,
) {
  /** JavaScript value sources this line's consumers attached to; released with the line. */
  val sources = ArrayList<JSValueSource<*>>()

  fun adopt(source: JSValueSource<*>) {
    if (sources.none { it === source }) sources += source
  }

  fun release(callingJavaScript: Boolean) {
    sources.forEach { it.close(callingJavaScript) }
    sources.clear()
  }
}

/** The native list, the four resolution rules, relays and lifecycle. Main thread only. */
internal class ContractRuntime(ports: RuntimePorts) {
  /** The bound ports; a later `bind` replaces them in place, as on iOS, and keeps the list. */
  var ports: RuntimePorts = ports
    private set

  private val lines = ArrayList<Line>()
  private var nextLineId = 1L
  private val relays = LinkedHashMap<RelayKey, Relay<*>>()
  private val portSubscriptions = ArrayList<PortSubscription>()

  /**
   * (contract, scope) of the React lines dropped at "will destroy", until the next runtime is ready: failures say
   * `RuntimeGone` instead of nobody. The new bundle may provide before "ready" (it evaluates in between): those
   * lines carry the new generation and answer at once, as on iOS.
   */
  private val gone = HashSet<Pair<String, String?>>()

  /** Host calls waiting on a React Promise member, failed with `RuntimeGone` at "will destroy". Main thread. */
  private val reactCalls = LinkedHashMap<Long, () -> Unit>()
  private var nextReactCall = 0L

  init {
    attachPorts()
  }

  private fun attachPorts() {
    portSubscriptions += ports.surfaceActivity.addListener { reattachAll() }
    portSubscriptions += ports.lifecycle.addListener(object : RuntimeLifecycleListener {
      override fun onRuntimeWillDestroy(generation: Long) = willDestroy()

      override fun onRuntimeReady(generation: Long) = ready()
    })
  }

  /** Swaps the ports: the old ones no longer reach the runtime; lines and relays stay. */
  private fun rebind(next: RuntimePorts) {
    detachPorts()
    ports = next
    attachPorts()
    reattachAll()
  }

  // Thread and generation checks.

  fun checkMain(contract: String, member: String?) {
    if (!ports.mainThread.isMainThread()) throw ContractException(contract, member, ContractFailureReason.WrongThread)
  }

  /** The second guard against a runtime that went away: a React line of another generation is never called. */
  fun checkGeneration(line: Line, member: String?) {
    val generation = line.generation ?: return
    if (generation != ports.lifecycle.generation) {
      throw ContractException(line.contract, member, ContractFailureReason.RuntimeGone)
    }
  }

  // Calls in flight to React providers.

  /** Tracks a call waiting on a React provider; [fail] runs once at "will destroy" unless it was untracked first. */
  fun trackReactCall(fail: () -> Unit): Long {
    val token = nextReactCall++
    reactCalls[token] = fail
    return token
  }

  fun untrackReactCall(token: Long) {
    reactCalls.remove(token)
  }

  val reactCallCount: Int get() = reactCalls.size

  // The list.

  fun linesOf(contract: String): List<Line> = lines.filter { it.contract == contract }

  /** Host: one line per contract; a later provide replaces the earlier one. */
  fun addHost(contract: String, implementation: Any?): Line {
    lines.filter { it.contract == contract && it.provider is LineProvider.Host }.forEach { drop(it) }
    return add(Line(nextLineId++, contract, LineProvider.Host(implementation), null, true, null))
  }

  /** React: a module-level provide replaces the module-level React line of that contract. */
  fun addReact(contract: String, functions: Any?, scope: String?, enabled: Boolean): Line {
    if (scope == null) {
      lines.filter { it.contract == contract && it.scope == null && it.provider is LineProvider.React }.forEach { drop(it) }
    }
    return add(Line(nextLineId++, contract, LineProvider.React(functions), scope, enabled, ports.lifecycle.generation))
  }

  /** A refused React registration. One per (contract, scope); it replaces an earlier one. */
  fun addRefused(contract: String, functions: Any?, scope: String?, refusal: ContractFailureReason.ContractMismatch): Line {
    lines.filter { it.contract == contract && it.scope == scope && it.refusal != null }.forEach { drop(it) }
    return add(Line(nextLineId++, contract, LineProvider.React(functions), scope, true, ports.lifecycle.generation, refusal))
  }

  fun remove(lineId: Long) {
    val line = lines.firstOrNull { it.id == lineId } ?: return
    drop(line)
    reattach(line.contract)
  }

  fun setEnabled(lineId: Long, enabled: Boolean) {
    val line = lines.firstOrNull { it.id == lineId } ?: return
    if (line.enabled == enabled) return
    line.enabled = enabled
    reattach(line.contract)
  }

  private fun add(line: Line): Line {
    lines += line
    reattach(line.contract)
    return line
  }

  private fun drop(line: Line, callingJavaScript: Boolean = true) {
    lines.remove(line)
    line.release(callingJavaScript)
  }

  // Resolution: the four resolution rules. It reads the list and the activity port only: no provider
  // code runs here.

  fun resolve(contract: String, member: String?, target: ConsumerTarget): Line {
    val generation = ports.lifecycle.generation
    fun live(line: Line) = line.contract == contract && line.refusal == null && line.enabled &&
      (line.generation == null || line.generation == generation)

    when (target) {
      is ConsumerTarget.Named -> {
        // Resolution rule 1: the named id's enabled line, active or not.
        return lines.filter { live(it) && it.scope == target.id }.maxByOrNull { it.id }
          ?: throw failure(contract, member, target.id, ContractFailureReason.NotProvidedHere(target.id))
      }
      ConsumerTarget.AnyProvider -> {
        // Resolution rule 2: of the active scopes that provide it, the one that became active last; ties: the latest line.
        val active = lines.mapNotNull { line ->
          val scope = line.scope ?: return@mapNotNull null
          if (!live(line)) return@mapNotNull null
          val state = ports.surfaceActivity.activity(scope)
          if (state != null && state.isActive) line to state.activatedAt else null
        }
        active.maxWithOrNull(compareBy<Pair<Line, Long>> { it.second }.thenBy { it.first.id })?.let { return it.first }
        // Resolution rule 3: the latest module-level line, whichever side provided it.
        lines.filter { live(it) && it.scope == null }.maxByOrNull { it.id }?.let { return it }
        // Resolution rule 4.
        throw failure(contract, member, null, ContractFailureReason.NoProvider)
      }
    }
  }

  /**
   * The cause of a failed resolution: a refused line of the current generation gives the mismatch; a React
   * line of a runtime that went away gives `RuntimeGone`; otherwise [fallback].
   */
  private fun failure(contract: String, member: String?, scope: String?, fallback: ContractFailureReason): ContractException {
    val generation = ports.lifecycle.generation
    val refused = lines.lastOrNull { it.contract == contract && it.refusal != null && it.generation == generation }
    if (refused != null) return ContractException(contract, member, refused.refusal!!)
    val stale = lines.any {
      it.contract == contract && it.generation != null && it.generation != generation && (scope == null || it.scope == scope)
    }
    val dropped = gone.any { it.first == contract && (scope == null || it.second == scope) }
    if (stale || dropped) return ContractException(contract, member, ContractFailureReason.RuntimeGone)
    return ContractException(contract, member, fallback)
  }

  // Values.

  fun <T> readValue(key: RelayKey, access: ValueAccess<T>): T {
    val line = resolve(key.contract, key.member, key.target)
    return when (val provider = line.provider) {
      is LineProvider.Host -> access.host(provider.implementation).value
      is LineProvider.React -> {
        checkGeneration(line, key.member)
        val source = access.js(provider.functions)
        line.adopt(source)
        source.current()
      }
    }
  }

  @Suppress("UNCHECKED_CAST")
  fun <T> addRelayListener(key: RelayKey, access: ValueAccess<T>, listener: (T) -> Unit, javaScript: Boolean): Long {
    val relay = relays.getOrPut(key) { Relay(key, access, this).also { it.reattach() } } as Relay<T>
    return relay.add(listener, javaScript)
  }

  fun removeRelayListener(key: RelayKey, token: Long) {
    val relay = relays[key] ?: return
    relay.remove(token)
    if (relay.isEmpty) {
      relay.detach()
      relays.remove(key)
    }
  }

  val relayCount: Int get() = relays.size

  /** Listener count over every relay; [javaScript] null counts both kinds. */
  fun relayListenerCount(javaScript: Boolean?): Int = relays.values.sumOf { it.count(javaScript) }

  private fun reattach(contract: String) {
    relays.values.filter { it.key.contract == contract }.forEach { it.reattach() }
  }

  private fun reattachAll() {
    relays.values.toList().forEach { it.reattach() }
  }

  // Lifecycle.

  private fun willDestroy() {
    val waiting = reactCalls.values.toList()
    reactCalls.clear()
    waiting.forEach { it() }
    lines.filter { it.provider is LineProvider.React }.forEach {
      gone += it.contract to it.scope
      drop(it, callingJavaScript = false) // as on iOS: no call into a runtime that is going away
    }
    relays.values.toList().forEach { relay ->
      relay.dropJavaScriptListeners()
      if (relay.isEmpty) {
        relay.detach()
        relays.remove(relay.key)
      }
    }
    reattachAll()
  }

  private fun ready() {
    gone.clear()
    reattachAll()
  }

  private fun detachPorts() {
    portSubscriptions.forEach { it.remove() }
    portSubscriptions.clear()
  }

  companion object {
    /**
     * The Android binding (`nitro/kotlin/.../BaseBinding.kt`), found by name at the first entry, the way the base finds
     * the module setup its build generates: only bytecode names it, so the runtime here stays free of the base and of
     * Android. An inert object (its class initializer binds nothing) with three static functions, `isMainThread`, `post`
     * and `bind`, which the library's consumer rules keep (`android/library/consumer-rules.pro`).
     */
    const val BINDER = "com.gamitolab.contracts.BaseBinding"

    /** The class [require] looks up: [BINDER]; tests point it at a fake and [unbindForTests] restores it. */
    @Volatile internal var binder: String = BINDER

    /** Guards [bound]: binding is a check-then-act, so two binds must not interleave. */
    private val lock = Any()

    @Volatile private var bound: ContractRuntime? = null

    /**
     * THE BINDING POINT: the Android binding calls this once with the real ports, from the first entry. A later call
     * replaces the ports in place and keeps every line. Tests call it with fakes.
     */
    fun bind(ports: RuntimePorts): ContractRuntime = synchronized(lock) {
      bound?.also { it.rebind(ports) } ?: ContractRuntime(ports).also { bound = it }
    }

    /**
     * The bound runtime. Unbound, this is the first entry into the library (a host's `Contracts.provide`, a consumer's
     * call, a JavaScript consume or provide), which binds it: on the main thread only. Off the main thread nothing is
     * bound and the call fails with `WrongThread`, like every other main-thread call, so the next main-thread entry
     * binds; it never waits for the main thread. The calls that may be made from any thread (Promise members, members
     * that return nothing, `addListener`) do not come here off the main thread: they post to it first ([mainThreadNow],
     * [postToMain]) and bind there. Without the binding class, `RuntimeGone` ("not bound").
     */
    fun require(contract: String, member: String?): ContractRuntime = bound ?: firstEntry(contract, member)

    /**
     * Whether the caller runs on the main thread: the bound port's answer; unbound, the binding's own check, which binds
     * nothing. Null without the binding class (nothing can tell; the call's first entry then fails "not bound").
     */
    fun mainThreadNow(): Boolean? {
      bound?.let { return it.ports.mainThread.isMainThread() }
      val binding = bindingClass() ?: return null
      return call(binding, "isMainThread", "", null) == true
    }

    /**
     * Runs [block] on a later main-thread turn, in order with the bound port's posts, and never waits for it: through
     * the bound port; unbound, through the binding's `post` (the same main thread), which binds nothing, so the first
     * entry [block] makes binds there. Without the binding class, `RuntimeGone` ("not bound") for [contract].
     */
    fun postToMain(contract: String, member: String?, block: () -> Unit) {
      bound?.let { return it.ports.mainThread.post(block) }
      val binding = bindingClass() ?: throw notBound(contract, member, binder)
      val post = try {
        binding.getMethod("post", Runnable::class.java)
      } catch (_: NoSuchMethodException) {
        throw notBound(contract, member, "${binding.name}.post")
      }
      try {
        post.invoke(null, Runnable { block() })
      } catch (failure: java.lang.reflect.InvocationTargetException) {
        throw failure.targetException
      }
    }

    private fun bindingClass(): Class<*>? = try {
      Class.forName(binder)
    } catch (_: ClassNotFoundException) {
      null
    }

    private fun firstEntry(contract: String, member: String?): ContractRuntime {
      val name = binder
      val binding = bindingClass() ?: throw notBound(contract, member, name)
      if (call(binding, "isMainThread", contract, member) != true) {
        throw ContractException(contract, member, ContractFailureReason.WrongThread)
      }
      synchronized(lock) { if (bound == null) call(binding, "bind", contract, member) }
      return bound ?: throw notBound(contract, member, name)
    }

    /** Calls a static function of the binding; what it throws reaches the caller as thrown. */
    private fun call(binding: Class<*>, function: String, contract: String, member: String?): Any? {
      val method = try {
        binding.getMethod(function)
      } catch (_: NoSuchMethodException) {
        throw notBound(contract, member, "${binding.name}.$function")
      }
      return try {
        method.invoke(null)
      } catch (failure: java.lang.reflect.InvocationTargetException) {
        throw failure.targetException
      }
    }

    private fun notBound(contract: String, member: String?, missing: String) = ContractException(
      contract,
      member,
      ContractFailureReason.RuntimeGone,
      "The contract runtime is not bound to the app yet: nothing can provide or consume $contract " +
        "($missing is missing; in a minified build, check that the library's keep rules are applied).",
    )

    /** The bound runtime or null. */
    fun current(): ContractRuntime? = bound

    fun unbindForTests() {
      bound?.detachPorts()
      bound = null
      binder = BINDER
    }
  }
}

/** One relay: follows the line [key] resolves to and fans its value out to listeners. */
internal class Relay<T>(val key: RelayKey, private val access: ValueAccess<T>, private val runtime: ContractRuntime) {
  private class Listener<T>(val call: (T) -> Unit, val javaScript: Boolean)

  private val listeners = LinkedHashMap<Long, Listener<T>>()
  private var nextToken = 0L
  private var current: Line? = null
  private var upstream: (() -> Unit)? = null
  private var hasLast = false
  private var last: T? = null

  val isEmpty: Boolean get() = listeners.isEmpty()

  fun add(listener: (T) -> Unit, javaScript: Boolean): Long {
    val token = nextToken++
    listeners[token] = Listener(listener, javaScript)
    return token
  }

  fun remove(token: Long) {
    listeners.remove(token)
  }

  fun count(javaScript: Boolean?): Int = listeners.values.count { javaScript == null || it.javaScript == javaScript }

  fun dropJavaScriptListeners() {
    listeners.entries.removeAll { it.value.javaScript }
  }

  /** Runs on every input change for the contract: attaches to the line resolution picks now, if it changed. */
  fun reattach() {
    val line = try {
      runtime.resolve(key.contract, key.member, key.target)
    } catch (_: ContractException) {
      null
    }
    if (line === current) return
    detach()
    current = line
    if (line == null) return // listeners stay; they hear from the next provider
    val value: T = try {
      // The adapter's getter and listener registration may throw anything a crossing can raise.
      when (val provider = line.provider) {
        is LineProvider.Host -> {
          val provided = access.host(provider.implementation)
          upstream = provided.addListener { deliver(it) }
          provided.value
        }
        is LineProvider.React -> {
          val source = access.js(provider.functions)
          line.adopt(source)
          upstream = source.addListener { deliver(it) }
          source.current()
        }
      }
    } catch (_: Throwable) {
      // The provider could not give its first value: stay unattached, so the next change of inputs retries.
      detach()
      return
    }
    deliver(value)
  }

  fun detach() {
    upstream?.invoke()
    upstream = null
    current = null
  }

  private fun deliver(value: T) {
    if (hasLast && valuesEqual(last, value)) return
    hasLast = true
    last = value
    listeners.values.toList().forEach { it.call(value) }
  }
}
