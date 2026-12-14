import AppIntents
import Foundation

// Compiled into the app target by withIosAppIntents.cjs: Siri and Shortcuts only discover App
// Intents in the app (or an extension), not in a CocoaPods library. The app's T3AppIntents module
// writes the bot list and takes the messages; keep the names below in step with it.
private enum BotMessageIntentStore {
  static let botsFileName = "bot-message-intents.json"
  static let pendingKey = "t3.botMessageIntents.pending"
  static let messageNotification = Notification.Name("T3BotMessageIntentReceived")

  /// One bot as JS writes it; see `IntentBot` in botMessageIntents.ts.
  struct Bot: Codable {
    let id: String
    let environmentId: String
    let projectId: String
    let threadId: String
    let name: String
    let environmentLabel: String
    let avatarFileName: String
  }

  private struct BotList: Codable {
    let version: Int
    let bots: [Bot]
  }

  /// Without an App Group (Personal Team builds) the list stays in the app's own container.
  static var container: URL? {
    if let group = Bundle.main.object(forInfoDictionaryKey: "BoopsAppGroup") as? String,
      let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    {
      return url
    }
    return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
  }

  static func bots() -> [Bot] {
    guard
      let url = container?.appendingPathComponent(botsFileName),
      let data = try? Data(contentsOf: url),
      let list = try? JSONDecoder().decode(BotList.self, from: data),
      list.version == 1
    else {
      return []
    }
    return list.bots
  }

  static func avatarURL(_ fileName: String) -> URL? {
    guard
      let url = container?
        .appendingPathComponent("avatars", isDirectory: true)
        .appendingPathComponent(fileName),
      FileManager.default.fileExists(atPath: url.path)
    else {
      return nil
    }
    return url
  }

  /// Persisted first, so a cold start keeps the message until JS has started and takes it.
  static func enqueue(_ bot: Bot, text: String) throws {
    let message = [
      "id": UUID().uuidString,
      "botId": bot.id,
      "environmentId": bot.environmentId,
      "projectId": bot.projectId,
      "threadId": bot.threadId,
      "botName": bot.name,
      "text": text,
    ]
    let data = try JSONSerialization.data(withJSONObject: message)
    let defaults = UserDefaults.standard
    var pending = defaults.stringArray(forKey: pendingKey) ?? []
    pending.append(String(decoding: data, as: UTF8.self))
    defaults.set(pending, forKey: pendingKey)
    NotificationCenter.default.post(name: messageNotification, object: nil)
  }
}

struct BotEntity: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Bot"
  static let defaultQuery = BotEntityQuery()

  fileprivate let bot: BotMessageIntentStore.Bot

  var id: String { bot.id }

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(
      title: "\(bot.name)",
      subtitle: bot.environmentLabel.isEmpty ? nil : "\(bot.environmentLabel)",
      image: BotMessageIntentStore.avatarURL(bot.avatarFileName).map {
        DisplayRepresentation.Image(url: $0)
      }
    )
  }
}

struct BotEntityQuery: EntityStringQuery {
  func entities(for identifiers: [BotEntity.ID]) async throws -> [BotEntity] {
    let wanted = Set(identifiers)
    return BotMessageIntentStore.bots().filter { wanted.contains($0.id) }.map(BotEntity.init)
  }

  func entities(matching string: String) async throws -> [BotEntity] {
    BotMessageIntentStore.bots()
      .filter { $0.name.localizedCaseInsensitiveContains(string) }
      .map(BotEntity.init)
  }

  func suggestedEntities() async throws -> [BotEntity] {
    BotMessageIntentStore.bots().map(BotEntity.init)
  }
}

/// Opens the app and hands the message to JS, which sends it like the composer does.
struct MessageBotIntent: AppIntent {
  static let title: LocalizedStringResource = "Message a Bot"
  static let description = IntentDescription("Sends a message to one of your bots.")
  static let openAppWhenRun = true

  @Parameter(title: "Bot", requestValueDialog: "Which bot?")
  var bot: BotEntity

  @Parameter(title: "Message", requestValueDialog: "What should I send?")
  var text: String

  static var parameterSummary: some ParameterSummary {
    Summary("Message \(\.$bot) \(\.$text)")
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    try BotMessageIntentStore.enqueue(bot.bot, text: text)
    return .result()
  }
}

struct BoopsAppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: MessageBotIntent(),
      phrases: [
        "Message a bot in \(.applicationName)",
        "Send a message in \(.applicationName)",
      ],
      shortTitle: "Message a Bot",
      systemImageName: "bubble.left.and.text.bubble.right"
    )
  }
}
