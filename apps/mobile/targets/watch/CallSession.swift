import AVFAudio
import CallKit
import Foundation

/// One voice call with a bot. Audio runs through the Boops server, which holds the GPT-Live
/// session: watchOS has no WebRTC. Both directions carry 24 kHz mono 16-bit PCM.
///
/// Everything goes over plain HTTP: watchOS blocks WebSockets and other low-level networking
/// (TN3135). One streamed POST carries the bot's audio down; short POSTs carry the microphone
/// up. Each call is a CallKit call, which keeps audio and networking alive with the wrist down.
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
  private var queuedBuffers = 0
  // Without the system's echo cancellation the mic would hear the bot, so it stays shut while
  // the bot talks.
  private var echoCancelled = false
  private var generation = 0

  private let provider: CXProvider
  private let controller = CXCallController()
  private var callId: UUID?

  /// The streamed response that carries the call; one session per call, so cancelling it ends
  /// everything.
  private var stream: URLSession?
  private var baseUrl: String?
  private var untriedUrls: [String] = []
  /// The server's id for the call, from its first frame; the microphone waits for it.
  private var serverCallId: String?
  private var received = Data()
  private var errorBody = Data()
  private var responseStatus = 0
  private var outgoing = Data()
  private var sender: Task<Void, Never>?

  // The engine needs both CallKit's audio session and the microphone permission.
  private var audioActivated = false
  private var micAllowed = false
  private var configurationObserver: NSObjectProtocol?
  private var voiceProcessing = true
  /// Counters for the status lines the server logs.
  private var micTaps = 0
  private var framesReceived = 0
  private var buffersPlayed = 0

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

  /// Hands the call to CallKit at once, so the system call screen shows on tap; the network
  /// work starts when CallKit performs the start action.
  func start(_ target: CallTarget) {
    if isActive { hangUp() }
    generation += 1
    let current = generation
    self.target = target
    muted = false
    startedAt = nil
    phase = .connecting
    do {
      // CallKit activates the session; the engine starts in `didActivate`.
      try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat)
    } catch {
      finish(current, failure: "The watch could not set up audio.")
      return
    }
    let id = UUID()
    callId = id
    let handle = CXHandle(type: .generic, value: target.bot.name)
    controller.request(CXTransaction(action: CXStartCallAction(call: id, handle: handle))) {
      [weak self] error in
      guard let error else { return }
      Task { @MainActor in
        self?.finish(current, failure: "The call could not start: \(error.localizedDescription)")
      }
    }
  }

  func hangUp() {
    guard isActive else { return }
    sendControl(#"{"type":"end"}"#)
    let id = callId
    finish(generation, failure: nil, endedBySystem: true)
    if let id {
      controller.request(CXTransaction(action: CXEndCallAction(call: id))) { _ in }
    }
  }

  func toggleMute() {
    guard isActive else { return }
    muted.toggle()
    sendControl(muted ? #"{"type":"mute","muted":true}"# : #"{"type":"mute","muted":false}"#)
  }

  /// Back to the bot list once the ended or failed call has been seen.
  func dismiss() {
    guard !isActive else { return }
    phase = .idle
    target = nil
  }

  // MARK: Server

  /// Runs once CallKit has started the call.
  private func beginCall(_ current: Int) {
    Task {
      guard await AVAudioApplication.requestRecordPermission() else {
        finish(current, failure: "Allow microphone access for Boops in Settings.")
        return
      }
      guard current == generation, let target else { return }
      micAllowed = true
      startAudioIfReady()
      untriedUrls = target.baseUrls
      openStream(current)
    }
  }

  /// Opens the call at the next address; T3 Connect comes first.
  private func openStream(_ current: Int) {
    guard let target, !untriedUrls.isEmpty else {
      finish(current, failure: "Could not reach Boops.")
      return
    }
    let base = Self.trimmed(untriedUrls.removeFirst())
    var components = URLComponents(string: "\(base)/api/bots/call-audio")
    components?.queryItems = [
      URLQueryItem(name: "projectId", value: target.bot.projectId),
      URLQueryItem(name: "threadId", value: target.bot.threadId),
    ]
    guard let url = components?.url else {
      openStream(current)
      return
    }
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("Bearer \(target.token)", forHTTPHeaderField: "Authorization")
    let configuration = URLSessionConfiguration.default
    // The server sends a keepalive every 15 seconds while the line is quiet.
    configuration.timeoutIntervalForRequest = 45
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: .main)
    stream?.invalidateAndCancel()
    stream = session
    baseUrl = base
    received = Data()
    errorBody = Data()
    responseStatus = 0
    session.dataTask(with: request).resume()
  }

  /// Splits the stream into `[kind: u8][length: u32 big-endian][payload]` frames.
  private func consume(_ data: Data) {
    received.append(data)
    while received.count >= 5 {
      let bytes = [UInt8](received.prefix(5))
      let length =
        Int(bytes[1]) << 24 | Int(bytes[2]) << 16 | Int(bytes[3]) << 8 | Int(bytes[4])
      guard received.count >= 5 + length else { return }
      let payload = received.subdata(in: received.startIndex + 5..<received.startIndex + 5 + length)
      received.removeSubrange(received.startIndex..<received.startIndex + 5 + length)
      if bytes[0] == 1 {
        play(payload)
      } else {
        control(payload)
      }
    }
  }

  private struct Control: Decodable {
    let type: String
    let callId: String?
  }

  private func control(_ payload: Data) {
    guard let message = try? JSONDecoder().decode(Control.self, from: payload),
      message.type == "connected", let id = message.callId, phase == .connecting
    else { return }
    serverCallId = id
    phase = .listening
    startedAt = Date()
    if let callId { provider.reportOutgoingCall(with: callId, connectedAt: nil) }
    startSending(generation)
    let current = generation
    Task { [weak self] in
      // CallKit normally hands over audio within a moment; activate it ourselves if it did not.
      try? await Task.sleep(for: .seconds(2))
      guard let self, current == self.generation else { return }
      if !self.audioActivated {
        do {
          try AVAudioSession.sharedInstance().setActive(true)
          self.audioActivated = true
          self.reportStatus("activated audio without CallKit")
          self.startAudioIfReady()
        } catch {
          self.reportStatus("audio session failed: \(error.localizedDescription)")
        }
      }
      try? await Task.sleep(for: .seconds(2))
      // Voice processing can leave the microphone silent; drop it and rebuild once.
      if current == self.generation, self.engine != nil, self.micTaps == 0, self.voiceProcessing {
        self.voiceProcessing = false
        self.reportStatus("no microphone input with voice processing; restarting without it")
        self.stopAudio()
        self.startAudioIfReady()
      }
      while current == self.generation {
        self.reportStatus(self.audioSummary)
        // The bot's audio arrives but nothing plays: voice processing can leave output dead.
        if self.framesReceived >= 25, self.buffersPlayed == 0, self.voiceProcessing {
          self.voiceProcessing = false
          self.reportStatus("audio arrives but does not play; restarting without voice processing")
          self.stopAudio()
          self.startAudioIfReady()
          try? await Task.sleep(for: .seconds(2))
          continue
        }
        try? await Task.sleep(for: .seconds(5))
      }
    }
  }

  private var audioSummary: String {
    let session = AVAudioSession.sharedInstance()
    let input = engine.map { $0.inputNode.outputFormat(forBus: 0) }
    let outputs = session.currentRoute.outputs.map(\.portType.rawValue).joined(separator: "+")
    return "engine \(engine?.isRunning == true ? "running" : engine == nil ? "missing" : "stopped")"
      + ", mic \(input.map { "\(Int($0.sampleRate))Hz/\($0.channelCount)ch" } ?? "-")"
      + ", taps \(micTaps), frames in \(framesReceived), played \(buffersPlayed)"
      + ", vp \(echoCancelled ? "on" : "off"), out \(outputs), muted \(muted)"
      + ", player \(player?.isPlaying == true ? "playing" : "idle")"
      + (player?.lastRenderTime == nil ? " not rendering" : " rendering")
      + ", output \(engine.map { "\(Int($0.outputNode.outputFormat(forBus: 0).sampleRate))Hz/\($0.outputNode.outputFormat(forBus: 0).channelCount)ch" } ?? "-")"
  }

  /// A line for the server's log, so a silent call can be told apart from a dead microphone.
  private func reportStatus(_ status: String) {
    let escaped = status.replacingOccurrences(of: "\\", with: "").replacingOccurrences(
      of: "\"", with: "'")
    sendControl(#"{"type":"status","status":""# + escaped + #""}"#)
  }

  /// Sends what the microphone gathered while the previous request was in flight, so the batch
  /// grows with latency instead of requests piling up.
  private func startSending(_ current: Int) {
    sender = Task { [weak self] in
      while let self, current == self.generation {
        guard !self.outgoing.isEmpty, let request = self.request("audio") else {
          try? await Task.sleep(for: .milliseconds(40))
          continue
        }
        var upload = request
        upload.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        let body = self.outgoing
        self.outgoing = Data()
        _ = try? await URLSession.shared.upload(for: upload, from: body)
      }
    }
  }

  private func sendControl(_ json: String) {
    guard var request = request("control") else { return }
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    Task { _ = try? await URLSession.shared.upload(for: request, from: Data(json.utf8)) }
  }

  private func request(_ path: String) -> URLRequest? {
    guard let baseUrl, let serverCallId, let target,
      var components = URLComponents(string: "\(baseUrl)/api/bots/call-audio/\(path)")
    else { return nil }
    components.queryItems = [URLQueryItem(name: "callId", value: serverCallId)]
    guard let url = components.url else { return nil }
    var request = URLRequest(url: url, timeoutInterval: 10)
    request.httpMethod = "POST"
    request.setValue("Bearer \(target.token)", forHTTPHeaderField: "Authorization")
    return request
  }

  /// The stream ended or never opened. Before the call connects, a network failure moves on
  /// to the next address.
  private func streamEnded(_ current: Int, error: Error?) {
    guard current == generation, isActive else { return }
    if phase == .connecting {
      if responseStatus == 401 || responseStatus == 403 {
        finish(current, failure: "Open Boops on your iPhone to reconnect the watch.")
      } else if responseStatus != 0 {
        let message = String(data: errorBody, encoding: .utf8) ?? ""
        finish(
          current,
          failure: message.isEmpty || message.count > 200
            ? "Could not reach Boops (\(responseStatus))." : message)
      } else if !untriedUrls.isEmpty {
        openStream(current)
      } else {
        finish(current, failure: Self.describe(error))
      }
      return
    }
    finish(current, failure: error == nil ? nil : "The call dropped.")
  }

  // MARK: Audio

  private func startAudioIfReady() {
    guard isActive, audioActivated, micAllowed, engine == nil else { return }
    do {
      try startAudio()
    } catch {
      finish(generation, failure: (error as? CallError)?.message ?? "The watch could not start audio.")
    }
  }

  private func stopAudio() {
    if let configurationObserver {
      NotificationCenter.default.removeObserver(configurationObserver)
    }
    configurationObserver = nil
    engine?.inputNode.removeTap(onBus: 0)
    player?.stop()
    engine?.stop()
    engine = nil
    player = nil
    queuedBuffers = 0
  }

  private func startAudio() throws {
    // Voice chat mode without voice processing lowers playback volume.
    try? AVAudioSession.sharedInstance().setMode(voiceProcessing ? .voiceChat : .default)
    let engine = AVAudioEngine()
    let input = engine.inputNode
    echoCancelled = voiceProcessing && (try? input.setVoiceProcessingEnabled(true)) != nil
    let player = AVAudioPlayerNode()
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: playFormat)
    // Wired by hand: with only the implicit link, the watch ran the mic but never played.
    engine.connect(engine.mainMixerNode, to: engine.outputNode, format: nil)

    let inputFormat = input.outputFormat(forBus: 0)
    guard let converter = AVAudioConverter(from: inputFormat, to: wireFormat) else {
      throw CallError("This watch's microphone format is not supported.")
    }
    let wireFormat = self.wireFormat
    input.installTap(onBus: 0, bufferSize: 2_400, format: inputFormat) { [weak self] buffer, _ in
      let pcm = Self.convert(buffer, with: converter, to: wireFormat)
      Task { @MainActor in
        self?.micTaps += 1
        if let pcm { self?.capture(pcm) }
      }
    }
    // A route or session change stops the engine without telling the call; start it again.
    configurationObserver = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.engine === engine, self.isActive else { return }
        do {
          try engine.start()
          self.player?.play()
          self.reportStatus("engine restarted after a configuration change")
        } catch {
          self.reportStatus("engine restart failed: \(error.localizedDescription)")
        }
      }
    }
    try engine.start()
    player.play()
    self.engine = engine
    self.player = player
  }

  private func capture(_ pcm: Data) {
    guard isActive, phase != .connecting, !muted else { return }
    if !echoCancelled && queuedBuffers > 0 { return }
    outgoing.append(pcm)
  }

  private func play(_ pcm: Data) {
    framesReceived += 1
    guard let player, let buffer = floatBuffer(pcm) else { return }
    queuedBuffers += 1
    if phase == .listening { phase = .speaking }
    let current = generation
    player.scheduleBuffer(buffer) { [weak self] in
      Task { @MainActor in
        guard let self, current == self.generation else { return }
        self.queuedBuffers -= 1
        self.buffersPlayed += 1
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
    sender?.cancel()
    sender = nil
    stream?.invalidateAndCancel()
    stream = nil
    serverCallId = nil
    outgoing = Data()
    stopAudio()
    audioActivated = false
    micAllowed = false
    voiceProcessing = true
    micTaps = 0
    framesReceived = 0
    buffersPlayed = 0
    phase = failure.map(Phase.failed) ?? .ended
  }

  private static func trimmed(_ base: String) -> String {
    base.hasSuffix("/") ? String(base.dropLast()) : base
  }

  private static func describe(_ error: Error?) -> String {
    if (error as? URLError)?.code == .notConnectedToInternet {
      return "The watch is offline."
    }
    return "Could not reach Boops."
  }
}

extension CallSession: URLSessionDataDelegate {
  nonisolated func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    MainActor.assumeIsolated {
      guard session === stream else { return }
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      responseStatus = status == 200 ? 0 : status
    }
    completionHandler(.allow)
  }

  nonisolated func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data
  ) {
    MainActor.assumeIsolated {
      guard session === stream else { return }
      if responseStatus == 0 {
        consume(data)
      } else {
        errorBody.append(data)
      }
    }
  }

  nonisolated func urlSession(
    _ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?
  ) {
    MainActor.assumeIsolated {
      guard session === stream else { return }
      streamEnded(generation, error: error)
    }
  }
}

extension CallSession: CXProviderDelegate {
  nonisolated func providerDidReset(_ provider: CXProvider) {
    MainActor.assumeIsolated { finish(generation, failure: nil, endedBySystem: true) }
  }

  nonisolated func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
    MainActor.assumeIsolated {
      guard action.callUUID == callId, isActive else {
        action.fail()
        return
      }
      action.fulfill()
      provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: nil)
      beginCall(generation)
    }
  }

  nonisolated func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    MainActor.assumeIsolated {
      action.fulfill()
      guard action.callUUID == callId else { return }
      sendControl(#"{"type":"end"}"#)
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
      guard isActive else { return }
      audioActivated = true
      startAudioIfReady()
    }
  }
}

private struct CallError: Error {
  let message: String
  init(_ message: String) { self.message = message }
}
