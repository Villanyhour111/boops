import AVFAudio
import CallKit
import Foundation

/// One voice call with a bot. Audio runs through the Boops server, which holds the GPT-Live
/// session: watchOS has no WebRTC. Both directions carry 24 kHz mono 16-bit PCM.
///
/// Each call is a CallKit call: watchOS blocks WebSockets (low-level networking, TN3135) except
/// during a CallKit call or long-form audio playback.
@MainActor
final class CallSession: NSObject, ObservableObject {
  enum Phase: Equatable {
    case idle
    case connecting
    case listening
    case speaking
    case ended
    case failed(String)
  }

  @Published private(set) var phase: Phase = .idle
  @Published private(set) var target: CallTarget?
  @Published private(set) var muted = false
  @Published private(set) var startedAt: Date?

  private static let rate = 24_000.0
  private let wireFormat = AVAudioFormat(
    commonFormat: .pcmFormatInt16, sampleRate: rate, channels: 1, interleaved: true)!
  private let playFormat = AVAudioFormat(
    commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false)!

  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var socket: URLSessionWebSocketTask?
  private var queuedBuffers = 0
  // Without the system's echo cancellation the mic would hear the bot, so it stays shut while
  // the bot talks.
  private var echoCancelled = false
  private var generation = 0

  private let provider: CXProvider
  private let controller = CXCallController()
  private var callId: UUID?
  /// What the socket needs once CallKit has started the call.
  private var pending: (target: CallTarget, baseUrl: String, ticket: String, generation: Int)?

  override init() {
    let configuration = CXProviderConfiguration()
    configuration.supportsVideo = false
    configuration.maximumCallGroups = 1
    configuration.maximumCallsPerCallGroup = 1
    configuration.supportedHandleTypes = [.generic]
    configuration.includesCallsInRecents = false
    provider = CXProvider(configuration: configuration)
    super.init()
    provider.setDelegate(self, queue: nil)
  }

  var isActive: Bool {
    switch phase {
    case .connecting, .listening, .speaking: true
    default: false
    }
  }

  func start(_ target: CallTarget) {
    if isActive { hangUp() }
    generation += 1
    let current = generation
    self.target = target
    muted = false
    startedAt = nil
    phase = .connecting
    Task {
      do {
        let (baseUrl, ticket) = try await Self.mediaTicket(target)
        guard current == generation else { return }
        guard await AVAudioApplication.requestRecordPermission() else {
          throw CallError("Allow microphone access for Boops in Settings.")
        }
        // CallKit activates the session; the engine starts in `didActivate`.
        try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat)
        guard current == generation else { return }
        let id = UUID()
        callId = id
        pending = (target, baseUrl, ticket, current)
        let handle = CXHandle(type: .generic, value: target.bot.name)
        try await controller.request(CXTransaction(action: CXStartCallAction(call: id, handle: handle)))
      } catch {
        finish(current, failure: Self.describe(error))
      }
    }
  }

  func hangUp() {
    guard isActive else { return }
    send(text: #"{"type":"end"}"#)
    let id = callId
    finish(generation, failure: nil, endedBySystem: true)
    if let id {
      controller.request(CXTransaction(action: CXEndCallAction(call: id))) { _ in }
    }
  }

  func toggleMute() {
    guard isActive else { return }
    muted.toggle()
    send(text: muted ? #"{"type":"mute","muted":true}"# : #"{"type":"mute","muted":false}"#)
  }

  /// Back to the bot list once the ended or failed call has been seen.
  func dismiss() {
    guard !isActive else { return }
    phase = .idle
    target = nil
  }

  // MARK: Server

  private struct TicketResponse: Decodable { let ticket: String }

  /// A media ticket from the first address that answers, and that address.
  private static func mediaTicket(_ target: CallTarget) async throws -> (String, String) {
    var lastError: Error = CallError("The server address is not valid.")
    for baseUrl in target.baseUrls {
      do {
        return (baseUrl, try await mediaTicket(baseUrl: baseUrl, token: target.token))
      } catch let error as CallError where error.isFinal {
        throw error
      } catch {
        lastError = error
      }
    }
    throw lastError
  }

  private static func mediaTicket(baseUrl: String, token: String) async throws -> String {
    guard let url = URL(string: "\(trimmed(baseUrl))/api/auth/websocket-ticket/media")
    else { throw CallError("The server address is not valid.") }
    var request = URLRequest(url: url, timeoutInterval: 10)
    request.httpMethod = "POST"
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    let (data, response) = try await URLSession.shared.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    if status == 401 || status == 403 {
      throw CallError("Open Boops on your iPhone to reconnect the watch.", isFinal: true)
    }
    guard (200..<300).contains(status) else { throw CallError("Could not reach Boops (\(status)).") }
    return try JSONDecoder().decode(TicketResponse.self, from: data).ticket
  }

  private func connect(
    _ target: CallTarget, baseUrl: String, ticket: String, generation current: Int
  ) throws {
    guard var components = URLComponents(string: Self.trimmed(baseUrl)) else {
      throw CallError("The server address is not valid.")
    }
    components.scheme = components.scheme == "http" ? "ws" : "wss"
    components.path += "/api/bots/call-audio"
    components.queryItems = [
      URLQueryItem(name: "projectId", value: target.bot.projectId),
      URLQueryItem(name: "threadId", value: target.bot.threadId),
      URLQueryItem(name: "wsTicket", value: ticket),
    ]
    guard let url = components.url else { throw CallError("The server address is not valid.") }
    let socket = URLSession.shared.webSocketTask(with: url)
    self.socket = socket
    socket.resume()
    receive(socket, generation: current)
  }

  private func receive(_ socket: URLSessionWebSocketTask, generation current: Int) {
    socket.receive { [weak self] result in
      Task { @MainActor in
        guard let self, current == self.generation else { return }
        switch result {
        case .success(.data(let pcm)):
          self.play(pcm)
          self.receive(socket, generation: current)
        case .success(.string(let text)):
          if text.contains(#""connected""#), self.phase == .connecting {
            self.phase = .listening
            self.startedAt = Date()
            if let id = self.callId { self.provider.reportOutgoingCall(with: id, connectedAt: nil) }
          }
          self.receive(socket, generation: current)
        case .success:
          self.receive(socket, generation: current)
        case .failure:
          let reason = socket.closeReason.flatMap { String(data: $0, encoding: .utf8) }
          let failed = socket.closeCode.rawValue >= 4000 || self.phase == .connecting
          self.finish(
            current,
            failure: failed ? (reason?.isEmpty == false ? reason! : "The call dropped.") : nil)
        }
      }
    }
  }

  private func send(text: String) {
    socket?.send(.string(text)) { _ in }
  }

  // MARK: Audio

  private func startAudio() throws {
    let engine = AVAudioEngine()
    let input = engine.inputNode
    echoCancelled = (try? input.setVoiceProcessingEnabled(true)) != nil
    let player = AVAudioPlayerNode()
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: playFormat)

    let inputFormat = input.outputFormat(forBus: 0)
    guard let converter = AVAudioConverter(from: inputFormat, to: wireFormat) else {
      throw CallError("This watch's microphone format is not supported.")
    }
    let wireFormat = self.wireFormat
    input.installTap(onBus: 0, bufferSize: 2_400, format: inputFormat) { [weak self] buffer, _ in
      guard let pcm = Self.convert(buffer, with: converter, to: wireFormat) else { return }
      Task { @MainActor in self?.capture(pcm) }
    }
    try engine.start()
    player.play()
    self.engine = engine
    self.player = player
  }

  private func capture(_ pcm: Data) {
    guard isActive, phase != .connecting, !muted else { return }
    if !echoCancelled && queuedBuffers > 0 { return }
    socket?.send(.data(pcm)) { _ in }
  }

  private func play(_ pcm: Data) {
    guard let player, let buffer = floatBuffer(pcm) else { return }
    queuedBuffers += 1
    if phase == .listening { phase = .speaking }
    let current = generation
    player.scheduleBuffer(buffer) { [weak self] in
      Task { @MainActor in
        guard let self, current == self.generation else { return }
        self.queuedBuffers -= 1
        if self.queuedBuffers == 0 && self.phase == .speaking { self.phase = .listening }
      }
    }
  }

  private func floatBuffer(_ pcm: Data) -> AVAudioPCMBuffer? {
    let frames = pcm.count / 2
    guard frames > 0,
      let buffer = AVAudioPCMBuffer(pcmFormat: playFormat, frameCapacity: AVAudioFrameCount(frames)),
      let channel = buffer.floatChannelData?[0]
    else { return nil }
    buffer.frameLength = AVAudioFrameCount(frames)
    pcm.withUnsafeBytes { raw in
      let samples = raw.bindMemory(to: Int16.self)
      for index in 0..<frames {
        channel[index] = Float(Int16(littleEndian: samples[index])) / 32_768
      }
    }
    return buffer
  }

  private nonisolated static func convert(
    _ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter, to format: AVAudioFormat
  ) -> Data? {
    let ratio = format.sampleRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 32
    guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else {
      return nil
    }
    var consumed = false
    var error: NSError?
    converter.convert(to: output, error: &error) { _, status in
      if consumed {
        status.pointee = .noDataNow
        return nil
      }
      consumed = true
      status.pointee = .haveData
      return buffer
    }
    guard error == nil, output.frameLength > 0, let samples = output.int16ChannelData?[0] else {
      return nil
    }
    return Data(bytes: samples, count: Int(output.frameLength) * 2)
  }

  // MARK: Teardown

  /// `endedBySystem` is false when the call ended on this side of CallKit (the server, a
  /// failure), so CallKit hears about it here.
  private func finish(_ current: Int, failure: String?, endedBySystem: Bool = false) {
    guard current == generation, isActive else { return }
    generation += 1
    if let id = callId, !endedBySystem {
      provider.reportCall(with: id, endedAt: nil, reason: failure == nil ? .remoteEnded : .failed)
    }
    callId = nil
    pending = nil
    socket?.cancel(with: .normalClosure, reason: nil)
    socket = nil
    engine?.inputNode.removeTap(onBus: 0)
    player?.stop()
    engine?.stop()
    engine = nil
    player = nil
    queuedBuffers = 0
    phase = failure.map(Phase.failed) ?? .ended
  }

  private static func trimmed(_ base: String) -> String {
    base.hasSuffix("/") ? String(base.dropLast()) : base
  }

  private static func describe(_ error: Error) -> String {
    if let error = error as? CallError { return error.message }
    if (error as? URLError)?.code == .notConnectedToInternet {
      return "The watch is offline."
    }
    return "Could not reach Boops."
  }
}

private struct CallError: Error {
  let message: String
  /// Another address would give the same answer, such as a revoked credential.
  let isFinal: Bool
  init(_ message: String, isFinal: Bool = false) {
    self.message = message
    self.isFinal = isFinal
  }
}

extension CallSession: CXProviderDelegate {
  nonisolated func providerDidReset(_ provider: CXProvider) {
    MainActor.assumeIsolated { finish(generation, failure: nil, endedBySystem: true) }
  }

  nonisolated func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
    MainActor.assumeIsolated {
      guard let pending, pending.generation == generation, action.callUUID == callId else {
        action.fail()
        return
      }
      action.fulfill()
      provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: nil)
      do {
        try connect(
          pending.target, baseUrl: pending.baseUrl, ticket: pending.ticket,
          generation: pending.generation)
      } catch {
        finish(pending.generation, failure: Self.describe(error))
      }
    }
  }

  nonisolated func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    MainActor.assumeIsolated {
      action.fulfill()
      guard action.callUUID == callId else { return }
      send(text: #"{"type":"end"}"#)
      finish(generation, failure: nil, endedBySystem: true)
    }
  }

  nonisolated func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
    MainActor.assumeIsolated {
      action.fulfill()
      if action.callUUID == callId, muted != action.isMuted { toggleMute() }
    }
  }

  nonisolated func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    MainActor.assumeIsolated {
      guard isActive, engine == nil else { return }
      do {
        try startAudio()
      } catch {
        finish(generation, failure: Self.describe(error))
      }
    }
  }
}
