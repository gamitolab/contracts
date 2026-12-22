package com.gamitolab.contracts

/** Why a contract call or lookup failed. */
sealed class ContractFailureReason {
  /** Nobody provides the contract (resolution rule 4). */
  data object NoProvider : ContractFailureReason()

  /** The id named in the explicit form has no enabled provider of the contract (resolution rule 1). */
  data class NotProvidedHere(val id: String) : ContractFailureReason()

  /** The JavaScript bundle and the binary were generated from different versions of the contract. */
  data class ContractMismatch(val bundleHash: String, val binaryHash: String) : ContractFailureReason()

  /** The JavaScript runtime that provided the contract has gone away. */
  data object RuntimeGone : ContractFailureReason()

  /** A call that must run on the main thread was made from another thread. Nothing ran. */
  data object WrongThread : ContractFailureReason()

  /** The other side did not answer a synchronous call in time. Only when JavaScript has its own thread. */
  data object TimedOut : ContractFailureReason()

  /** The provider threw, or its Promise rejected, or React dropped that Promise and nothing can settle it any more. */
  data class ProviderFailed(val message: String) : ContractFailureReason()
}

/**
 * The library's typed failure. The cause is [reason]; `Throwable.cause` is not used (it is always null).
 *
 * The message starts with the marked JSON the JavaScript runtime parses when this exception crosses to it
 *, then a sentence. The exception records no stack trace, so the text that crosses stays small.
 */
class ContractException internal constructor(
  /** The contract's name. */
  val contract: String,
  /** The member, when the failure belongs to one. */
  val member: String?,
  /** Why it failed. */
  val reason: ContractFailureReason,
  sentence: String? = null,
) : RuntimeException(Wire.message(contract, member, reason, sentence), null, false, false)

/** The marked-JSON wire convention, both directions. */
internal object Wire {
  private val pattern = Regex(Regex.escape(WireNames.MARKER) + "(\\{[^{}]*\\})")

  /** What Nitro, 0.37 and 1.0, says of a promise that JavaScript's collector took before it settled. */
  private val dropped = Regex("Timeouted.*Promise.*was destroyed")

  /** What a failure of this runtime says: the marker, the flat JSON payload, a space, a sentence. */
  fun message(contract: String, member: String?, reason: ContractFailureReason, sentence: String? = null): String {
    val payload = LinkedHashMap<String, Any?>()
    payload[WireNames.KEY_VERSION] = WireNames.VERSION
    payload[WireNames.KEY_REASON] = reasonName(reason)
    payload[WireNames.KEY_CONTRACT] = contract
    payload[WireNames.KEY_MEMBER] = member
    when (reason) {
      is ContractFailureReason.ContractMismatch -> {
        payload[WireNames.KEY_BUNDLE_HASH] = reason.bundleHash
        payload[WireNames.KEY_BINARY_HASH] = reason.binaryHash
      }
      is ContractFailureReason.ProviderFailed -> payload[WireNames.KEY_MESSAGE] = reason.message
      is ContractFailureReason.NotProvidedHere -> payload[WireNames.KEY_ID] = reason.id
      else -> Unit
    }
    return WireNames.MARKER + encode(payload) + " " + (sentence ?: sentence(contract, member, reason))
  }

  /** The payload after the first marker in [raw], whatever surrounds it; null when absent or unreadable. */
  fun parse(raw: String): Map<String, Any?>? = find(raw)?.first

  /** The payload and the text after it. */
  private fun find(raw: String): Pair<Map<String, Any?>, String>? {
    val match = pattern.find(raw) ?: return null
    val payload = FlatJson(match.groupValues[1]).readObject() ?: return null
    return payload to raw.substring(match.range.last + 1).trim()
  }

  /**
   * The typed failure for an error that came back from a JavaScript provider. With the marker, the payload's
   * reason, contract, member and message; without it, `ProviderFailed` with the whole text.
   */
  fun fromJavaScript(contract: String, member: String, raw: String): ContractException {
    val (payload, after) = find(raw) ?: run {
      val message = if (dropped.containsMatchIn(raw)) "React dropped the promise without an answer." else raw
      return ContractException(contract, member, ContractFailureReason.ProviderFailed(message))
    }
    fun text(key: String) = payload[key] as? String
    val message = text(WireNames.KEY_MESSAGE) ?: after
    val bundleHash = text(WireNames.KEY_BUNDLE_HASH)
    val binaryHash = text(WireNames.KEY_BINARY_HASH)
    val reason = when (text(WireNames.KEY_REASON)) {
      ReasonNames.NO_PROVIDER -> ContractFailureReason.NoProvider
      ReasonNames.NOT_PROVIDED_HERE -> ContractFailureReason.NotProvidedHere(text(WireNames.KEY_ID) ?: "")
      ReasonNames.CONTRACT_MISMATCH ->
        if (bundleHash != null && binaryHash != null) ContractFailureReason.ContractMismatch(bundleHash, binaryHash)
        else ContractFailureReason.ProviderFailed(message)
      ReasonNames.RUNTIME_GONE -> ContractFailureReason.RuntimeGone
      ReasonNames.WRONG_THREAD -> ContractFailureReason.WrongThread
      ReasonNames.TIMED_OUT -> ContractFailureReason.TimedOut
      else -> ContractFailureReason.ProviderFailed(message)
    }
    // Contract and member from the payload when present (a null member stays null); otherwise the caller's.
    val payloadMember = if (payload.containsKey(WireNames.KEY_MEMBER)) text(WireNames.KEY_MEMBER) else member
    return ContractException(text(WireNames.KEY_CONTRACT) ?: contract, payloadMember, reason)
  }

  private fun reasonName(reason: ContractFailureReason): String = when (reason) {
    ContractFailureReason.NoProvider -> ReasonNames.NO_PROVIDER
    is ContractFailureReason.NotProvidedHere -> ReasonNames.NOT_PROVIDED_HERE
    is ContractFailureReason.ContractMismatch -> ReasonNames.CONTRACT_MISMATCH
    ContractFailureReason.RuntimeGone -> ReasonNames.RUNTIME_GONE
    ContractFailureReason.WrongThread -> ReasonNames.WRONG_THREAD
    ContractFailureReason.TimedOut -> ReasonNames.TIMED_OUT
    is ContractFailureReason.ProviderFailed -> ReasonNames.PROVIDER_FAILED
  }

  /**
   * The sentence after the object: the JS runtime's own (`describe` in src/runtime/errors.ts), word for word, so a
   * failure reads the same on every side. For `provider-failed` it is the provider's own message, as JavaScript writes it.
   */
  private fun sentence(contract: String, member: String?, reason: ContractFailureReason): String {
    val where = if (member == null) contract else "$contract.$member"
    return when (reason) {
      ContractFailureReason.NoProvider -> "Nobody provides $where."
      is ContractFailureReason.NotProvidedHere -> "The addressed screen does not provide $where."
      is ContractFailureReason.ContractMismatch ->
        "Contract $contract does not match: bundle ${reason.bundleHash}, binary ${reason.binaryHash}. Rebuild the one that is out of date."
      ContractFailureReason.RuntimeGone -> "The runtime that served $where is gone."
      ContractFailureReason.WrongThread -> "$where was called synchronously off the main thread."
      ContractFailureReason.TimedOut -> "$where was not answered in time by the other thread."
      is ContractFailureReason.ProviderFailed -> reason.message
    }
  }

  /** A flat JSON object whose string values cannot contain a raw brace, so `\{[^{}]*\}` finds all of it. */
  private fun encode(payload: Map<String, Any?>): String = buildString {
    append('{')
    payload.entries.forEachIndexed { index, (key, value) ->
      if (index > 0) append(',')
      appendString(key)
      append(':')
      when (value) {
        null -> append("null")
        is String -> appendString(value)
        is Number -> append(value.toString())
        else -> appendString(value.toString())
      }
    }
    append('}')
  }

  private fun StringBuilder.appendString(value: String) {
    append('"')
    for (c in value) {
      when (c) {
        '"' -> append("\\\"")
        '\\' -> append("\\\\")
        '\n' -> append("\\n")
        '\r' -> append("\\r")
        '\t' -> append("\\t")
        '\b' -> append("\\b")
        '\u000C' -> append("\\f")
        '{' -> append("\\u007b")
        '}' -> append("\\u007d")
        else -> if (c < ' ') append("\\u%04x".format(c.code)) else append(c)
      }
    }
    append('"')
  }
}

/** Reads one flat JSON object: string keys; string, number, boolean or null values. Null on anything else. */
private class FlatJson(private val text: String) {
  private var at = 0

  fun readObject(): Map<String, Any?>? = try {
    val result = LinkedHashMap<String, Any?>()
    skipSpace()
    expect('{')
    skipSpace()
    if (peek() == '}') {
      at += 1
    } else {
      while (true) {
        skipSpace()
        val key = readString()
        skipSpace()
        expect(':')
        skipSpace()
        result[key] = readValue()
        skipSpace()
        val next = text[at++]
        if (next == '}') break
        if (next != ',') throw IllegalArgumentException("expected , or }")
      }
    }
    skipSpace()
    if (at != text.length) throw IllegalArgumentException("trailing text")
    result
  } catch (_: RuntimeException) {
    null
  }

  private fun peek(): Char = text[at]

  private fun expect(c: Char) {
    if (text[at++] != c) throw IllegalArgumentException("expected $c")
  }

  private fun skipSpace() {
    while (at < text.length && text[at].isWhitespace()) at += 1
  }

  private fun readValue(): Any? = when {
    peek() == '"' -> readString()
    text.startsWith("null", at) -> { at += 4; null }
    text.startsWith("true", at) -> { at += 4; true }
    text.startsWith("false", at) -> { at += 5; false }
    else -> readNumber()
  }

  private fun readNumber(): Number {
    val start = at
    while (at < text.length && (text[at].isDigit() || text[at] in "+-.eE")) at += 1
    val raw = text.substring(start, at)
    return raw.toLongOrNull() ?: raw.toDouble()
  }

  private fun readString(): String {
    expect('"')
    val out = StringBuilder()
    while (true) {
      val c = text[at++]
      when (c) {
        '"' -> return out.toString()
        '\\' -> when (val e = text[at++]) {
          '"' -> out.append('"')
          '\\' -> out.append('\\')
          '/' -> out.append('/')
          'n' -> out.append('\n')
          'r' -> out.append('\r')
          't' -> out.append('\t')
          'b' -> out.append('\b')
          'f' -> out.append('\u000C')
          'u' -> {
            out.append(text.substring(at, at + 4).toInt(16).toChar())
            at += 4
          }
          else -> throw IllegalArgumentException("bad escape $e")
        }
        else -> out.append(c)
      }
    }
  }
}
