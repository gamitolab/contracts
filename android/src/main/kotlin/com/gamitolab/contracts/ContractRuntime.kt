@file:OptIn(InternalContractsApi::class)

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

/** The native list, the surfaces, the four resolution rules, the relays and the runtime's lifecycle. Main thread only. */
internal class ContractRuntime {
  private val lines = ArrayList<Line>()
  private var nextLineId = 1L
  private val relays = LinkedHashMap<RelayKey, Relay<*>>()

  /** A surface the integration reported. [activatedAt] orders the activations; later is higher. */
  private class Surface(val isActive: Boolean, val activatedAt: Long)

  private val surfaces = LinkedHashMap<String, Surface>()
  private var activations = 0L

  /** Tells JavaScript about a surface, so a covered screen does not render. */
  private var tellJS: ((String, Boolean) -> Unit)? = null

  /** The JavaScript runtime that provides now; 0 before the first one says hello. */
  var generation = 0L
    private set

  /**
   * (contract, scope) of the React lines a runtime took with it, until the next one starts: failures say
   * `RuntimeGone` instead of nobody.
   */
  private val gone = HashSet<Pair<String, String?>>()

  /** Host calls waiting on a React Promise member, failed with `RuntimeGone` when their runtime ends. */
  private val reactCalls = LinkedHashMap<Long, () -> Unit>()
  private var nextReactCall = 0L

  // Surfaces.

  fun setSurface(id: String, isActive: Boolean) {
    if (isActive) activations += 1
    surfaces[id] = Surface(isActive, if (isActive) activations else surfaces[id]?.activatedAt ?: 0L)
    surfaceChanged(id, isActive)
  }

  fun removeSurface(id: String) {
    if (surfaces.remove(id) != null) surfaceChanged(id, true)
  }

  private fun surfaceChanged(id: String, isActive: Boolean) {
    tellJS?.invoke(id, isActive)
    reattachAll()
  }

  /** When the surface became active, null while it is not. One that nobody reported is active since the beginning. */
  private fun activation(id: String): Long? {
    val surface = surfaces[id] ?: return 0L
    return if (surface.isActive) surface.activatedAt else null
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
  fun addReact(contract: String, functions: Any?, scope: String?, enabled: Boolean, generation: Long): Line {
    if (scope == null) {
      lines.filter { it.contract == contract && it.scope == null && it.provider is LineProvider.React }.forEach { drop(it) }
    }
    return add(Line(nextLineId++, contract, LineProvider.React(functions), scope, enabled, generation))
  }

  /** A refused React registration. One per (contract, scope); it replaces an earlier one. */
  fun addRefused(contract: String, functions: Any?, scope: String?, refusal: ContractFailureReason.ContractMismatch, generation: Long): Line {
    lines.filter { it.contract == contract && it.scope == scope && it.refusal != null }.forEach { drop(it) }
    return add(Line(nextLineId++, contract, LineProvider.React(functions), scope, true, generation, refusal))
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

  // Resolution: the four resolution rules. It reads the list and the surfaces only: no provider
  // code runs here.

  fun resolve(contract: String, member: String?, target: ConsumerTarget): Line {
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
          activation(scope)?.let { line to it }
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
        val source = access.js(provider.functions)
        line.adopt(source)
        source.current()
      }
    }
  }

  @Suppress("UNCHECKED_CAST")
  private fun <T> relay(key: RelayKey, access: ValueAccess<T>): Relay<T> =
    relays.getOrPut(key) { Relay(key, access, this).also { it.reattach() } } as Relay<T>

  fun <T> addRelayListener(key: RelayKey, access: ValueAccess<T>, listener: (T) -> Unit, javaScript: Boolean): Long =
    relay(key, access).add(listener, javaScript)

  fun <T> followRelay(key: RelayKey, access: ValueAccess<T>, follower: (Result<T>) -> Unit) = relay(key, access).follow(follower)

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

  /** JavaScript of a new runtime said hello. [tellJS] reports surfaces to it. */
  fun runtimeStarted(generation: Long, tellJS: ((String, Boolean) -> Unit)?) {
    runtimeEnded(this.generation)
    this.generation = generation
    this.tellJS = tellJS
    gone.clear()
    if (tellJS != null) surfaces.forEach { (id, surface) -> tellJS(id, surface.isActive) }
    reattachAll()
  }

  /** The runtime of [generation] is gone, or about to be: its lines leave the list without a call into it. */
  fun runtimeEnded(generation: Long) {
    if (generation != this.generation) return
    tellJS = null
    val waiting = reactCalls.values.toList()
    reactCalls.clear()
    waiting.forEach { it() }
    lines.filter { it.provider is LineProvider.React }.forEach {
      if (it.refusal == null) gone += it.contract to it.scope
      drop(it, callingJavaScript = false)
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

  companion object {
    @Volatile var shared = ContractRuntime()
      private set

    /** The runtime, for an entry that must be called on main; [entry] names it in the failure. */
    fun onMain(contract: String, member: String? = null): ContractRuntime {
      if (!MainThread.isCurrent()) throw ContractException(contract, member, ContractFailureReason.WrongThread)
      return shared
    }

    fun resetForTests(): ContractRuntime = ContractRuntime().also { shared = it }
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
  private val followers = ArrayList<(Result<T>) -> Unit>()

  val isEmpty: Boolean get() = listeners.isEmpty() && followers.isEmpty()

  /** Adds a follower of JavaScript's: told of every resolution, successful or not, and of every value. */
  fun follow(follower: (Result<T>) -> Unit) {
    followers += follower
  }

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
    followers.clear()
  }

  /** Runs on every input change for the contract: attaches to the line resolution picks now, if it changed. */
  fun reattach() {
    val line = try {
      runtime.resolve(key.contract, key.member, key.target)
    } catch (failure: ContractException) {
      tellFollowers(Result.failure(failure))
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
    } catch (failure: Throwable) {
      tellFollowers(Result.failure(failure))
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

  private fun tellFollowers(result: Result<T>) = followers.toList().forEach { it(result) }

  private fun deliver(value: T) {
    tellFollowers(Result.success(value))
    if (hasLast && valuesEqual(last, value)) return
    hasLast = true
    last = value
    listeners.values.toList().forEach { it.call(value) }
  }
}
