import Foundation
import Security
import WatchConnectivity

/// What the iPhone app syncs over WatchConnectivity: each environment, a watch-only credential
/// for it, and its bots. The watch keeps the last copy so it works without the phone nearby.
struct WatchPayload: Codable, Equatable {
  struct Environment: Codable, Equatable, Identifiable {
    let environmentId: String
    let label: String
    let httpBaseUrl: String
    let connectUrl: String?
    let token: String
    let bots: [Bot]
    var id: String { environmentId }
  }

  struct Bot: Codable, Equatable, Identifiable, Hashable {
    let projectId: String
    let threadId: String
    let name: String
    let avatar: String?
    var id: String { projectId }
  }

  let version: Int
  let environments: [Environment]
}

/// A bot and the environment that hosts it: everything a call needs.
struct CallTarget: Identifiable, Hashable {
  let environmentId: String
  /// Where to reach the server, in the order to try: T3 Connect first, since the watch is
  /// often off the tailnet and LAN the phone uses.
  let baseUrls: [String]
  let token: String
  let bot: WatchPayload.Bot
  var id: String { "\(environmentId)/\(bot.projectId)" }
}

@MainActor
final class WatchStore: NSObject, ObservableObject {
  @Published private(set) var payload: WatchPayload?

  override init() {
    super.init()
    payload = Self.decode(Keychain.read())
    if WCSession.isSupported() {
      WCSession.default.delegate = self
      WCSession.default.activate()
    }
  }

  var targets: [CallTarget] {
    (payload?.environments ?? []).flatMap { environment in
      environment.bots.map {
        CallTarget(
          environmentId: environment.environmentId,
          baseUrls: [environment.connectUrl, environment.httpBaseUrl].compactMap { $0 }
            .reduce(into: []) { urls, url in if !urls.contains(url) { urls.append(url) } },
          token: environment.token,
          bot: $0
        )
      }
    }
  }

  fileprivate func receive(_ context: [String: Any]) {
    guard let json = context["payload"] as? String,
      let decoded = Self.decode(json),
      decoded.version == 1
    else { return }
    if decoded != payload {
      payload = decoded
      Keychain.write(json)
    }
  }

  private static func decode(_ json: String?) -> WatchPayload? {
    guard let data = json?.data(using: .utf8) else { return nil }
    return try? JSONDecoder().decode(WatchPayload.self, from: data)
  }
}

extension WatchStore: WCSessionDelegate {
  nonisolated func session(
    _ session: WCSession,
    activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    let context = session.receivedApplicationContext
    Task { @MainActor in self.receive(context) }
  }

  nonisolated func session(
    _ session: WCSession,
    didReceiveApplicationContext applicationContext: [String: Any]
  ) {
    Task { @MainActor in self.receive(applicationContext) }
  }
}

/// The synced payload holds bearer credentials, so it lives in the watch's Keychain.
private enum Keychain {
  private static let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "boops.watch",
    kSecAttrAccount as String: "payload",
  ]

  static func read() -> String? {
    var request = query
    request[kSecReturnData as String] = true
    var result: AnyObject?
    guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data
    else { return nil }
    return String(data: data, encoding: .utf8)
  }

  static func write(_ value: String) {
    let data = Data(value.utf8)
    let update: [String: Any] = [kSecValueData as String: data]
    if SecItemUpdate(query as CFDictionary, update as CFDictionary) == errSecItemNotFound {
      var insert = query
      insert[kSecValueData as String] = data
      insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
      SecItemAdd(insert as CFDictionary, nil)
    }
  }
}
