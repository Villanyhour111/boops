import ExpoModulesCore
import Foundation

/// The JS side of "Message a bot": writes the bot list the App Intents offer and hands their
/// messages to JS. Siri and Shortcuts only find intents compiled into the app target, so those
/// live in plugins/app-intents/BotMessageIntents.swift; keep the names below in step with it.
public final class T3AppIntentsModule: Module {
  private static let botsFileName = "bot-message-intents.json"
  private static let pendingKey = "t3.botMessageIntents.pending"
  private static let messageNotification = Notification.Name("T3BotMessageIntentReceived")

  private var observer: NSObjectProtocol?

  /// Without an App Group (Personal Team builds) the list stays in the app's own container,
  /// which still works: the intents run in the app process.
  private static var container: URL? {
    if let group = Bundle.main.object(forInfoDictionaryKey: "BoopsAppGroup") as? String,
      let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    {
      return url
    }
    return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
  }

  public func definition() -> ModuleDefinition {
    Name("T3AppIntents")

    Events("onMessage")

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(
        forName: Self.messageNotification, object: nil, queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onMessage")
      }
    }

    OnStopObserving {
      if let observer = self.observer {
        NotificationCenter.default.removeObserver(observer)
      }
      self.observer = nil
    }

    AsyncFunction("setBots") { (json: String) in
      guard let container = Self.container else { return }
      try FileManager.default.createDirectory(at: container, withIntermediateDirectories: true)
      try Data(json.utf8).write(
        to: container.appendingPathComponent(Self.botsFileName), options: .atomic)
    }

    Function("takePendingMessages") { () -> [String] in
      let defaults = UserDefaults.standard
      let pending = defaults.stringArray(forKey: Self.pendingKey) ?? []
      defaults.removeObject(forKey: Self.pendingKey)
      return pending
    }
  }
}
