/// The app-facing entry point: provide a contract from the host, consume one from whoever provides it.
@MainActor
public enum Contracts {
  /// Provides `contract` with `provider` until the returned handle withdraws it. A later call for the same contract
  /// replaces this one. Host providers survive a restart of the JavaScript runtime.
  @discardableResult
  public static func provide<C: Contract>(_ contract: C.Type, _ provider: C.Provider) -> Provision {
    let runtime = ContractRuntime.shared
    let line = runtime.addHostLine(contract: C.name, provider: provider)
    return Provision(runtime: runtime, lineId: line.id, contract: C.name)
  }

  /// A consumer of `contract`. Each call goes to whoever provides it when the call is made.
  public static func consume<C: Contract>(_ contract: C.Type) -> C.Consumer {
    C.consumer(.anyProvider)
  }

  /// A consumer that reaches only the provider inside the surface `id`, active or not.
  public static func consume<C: Contract>(_ contract: C.Type, surface id: String) -> C.Consumer {
    C.consumer(.named(id))
  }
}
