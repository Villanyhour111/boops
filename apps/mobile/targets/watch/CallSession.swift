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

  /// Microphone and speaker run on separate engines: on the watch, an engine that also
  /// records (with or without voice processing) did not play.
  private var micEngine: AVAudioEngine?
  private var outputEngine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var queuedBuffers = 0
  /// Queued bot buffers with sound in them. The model streams silence between replies, so
  /// queued audio alone does not mean the bot is talking.
  private var queuedLoud = 0
  private var loudUntil = Date.distantPast
  private var loudFrames = 0
  private var botPeak: Float = 0
  private var botRms: Float = 0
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
  private var configurationObservers: [NSObjectProtocol] = []
  /// The local tone each call plays first, which shows whether output works at all.
  private var toneStatus = "pending"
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
      while current == self.generation {
        self.reportStatus(self.audioSummary)
        try? await Task.sleep(for: .seconds(5))
      }
    }
  }

  private var audioSummary: String {
    let session = AVAudioSession.sharedInstance()
    let input = micEngine.map { $0.inputNode.outputFormat(forBus: 0) }
    let output = outputEngine.map { $0.outputNode.outputFormat(forBus: 0) }
    let outputs = session.currentRoute.outputs.map(\.portType.rawValue).joined(separator: "+")
    func state(_ engine: AVAudioEngine?) -> String {
      engine?.isRunning == true ? "running" : engine == nil ? "missing" : "stopped"
    }
    func format(_ format: AVAudioFormat?) -> String {
      format.map { "\(Int($0.sampleRate))Hz/\($0.channelCount)ch" } ?? "-"
    }
    return "mic \(state(micEngine)) \(format(input)), speaker \(state(outputEngine)) \(format(output))"
      + ", tone \(toneStatus), taps \(micTaps), frames in \(framesReceived), played \(buffersPlayed)"
      + ", loud \(loudFrames), peak \(String(format: "%.3f", botPeak)), rms \(String(format: "%.3f", botRms))"
      + ", out \(outputs), vol \(String(format: "%.2f", session.outputVolume)), muted \(muted)"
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
    guard isActive, audioActivated, micAllowed, micEngine == nil else { return }
    do {
      try startAudio()
    } catch {
      finish(generation, failure: (error as? CallError)?.message ?? "The watch could not start audio.")
    }
  }

  private func stopAudio() {
    for observer in configurationObservers {
      NotificationCenter.default.removeObserver(observer)
    }
    configurationObservers = []
    micEngine?.inputNode.removeTap(onBus: 0)
    micEngine?.stop()
    player?.stop()
    outputEngine?.stop()
    micEngine = nil
    outputEngine = nil
    player = nil
    queuedBuffers = 0
    queuedLoud = 0
    loudUntil = .distantPast
  }

  private func startAudio() throws {
    // No voice processing: on the watch it kept the speaker silent. Voice chat mode without it
    // turns playback down, so the session stays in the default mode.
    try? AVAudioSession.sharedInstance().setMode(.default)

    let output = AVAudioEngine()
    let player = AVAudioPlayerNode()
    output.attach(player)
    output.connect(player, to: output.mainMixerNode, format: playFormat)
    output.connect(output.mainMixerNode, to: output.outputNode, format: nil)
    try output.start()
    player.play()
    outputEngine = output
    self.player = player
    playTestTone()

    let mic = AVAudioEngine()
    let input = mic.inputNode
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
    try mic.start()
    micEngine = mic

    // A route or session change stops an engine without telling the call; start it again.
    for engine in [output, mic] {
      configurationObservers.append(
        NotificationCenter.default.addObserver(
          forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
        ) { [weak self] _ in
          MainActor.assumeIsolated {
            guard let self, self.isActive, engine === self.outputEngine || engine === self.micEngine
            else { return }
            do {
              try engine.start()
              if engine === self.outputEngine { self.player?.play() }
              self.reportStatus("\(engine === self.micEngine ? "mic" : "speaker") engine restarted")
            } catch {
              self.reportStatus("engine restart failed: \(error.localizedDescription)")
            }
          }
        })
    }
  }

  /// A short quiet beep through the speaker path; the status line says whether it played back.
  private func playTestTone() {
    let frames = AVAudioFrameCount(Self.rate * 0.25)
    guard let player,
      let tone = AVAudioPCMBuffer(pcmFormat: playFormat, frameCapacity: frames),
      let samples = tone.floatChannelData?[0]
    else { return }
    tone.frameLength = frames
    for index in 0..<Int(frames) {
      samples[index] = 0.2 * sinf(2 * .pi * 660 * Float(index) / Float(Self.rate))
    }
    toneStatus = "pending"
    loudFrames = 0
    botPeak = 0
    botRms = 0
    let current = generation
    player.scheduleBuffer(tone, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      Task { @MainActor in
        guard let self, current == self.generation, self.player === player else { return }
        self.toneStatus = "played"
        self.reportStatus("test tone played back")
      }
    }
  }

  private func capture(_ pcm: Data) {
    guard isActive, phase != .connecting, !muted else { return }
    // Without echo cancellation the mic would hear the bot, so it stays shut while the bot is
    // audible, and a moment after; only once the tone proved playback drains.
    if toneStatus == "played" && (queuedLoud > 0 || Date() < loudUntil) { return }
    outgoing.append(pcm)
  }

  private func play(_ pcm: Data) {
    framesReceived += 1
    guard let player, let buffer = floatBuffer(pcm) else { return }
    let (peak, rms) = Self.level(buffer)
    botPeak = max(botPeak, peak)
    botRms = max(botRms, rms)
    // About -40 dBFS: quieter than speech, louder than the model's silence.
    let loud = rms > 0.01
    queuedBuffers += 1
    if loud {
      loudFrames += 1
      queuedLoud += 1
      if phase == .listening { phase = .speaking }
    }
    let current = generation
    // Played back, not just consumed: stopping a player also completes its buffers.
    player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      Task { @MainActor in
        guard let self, current == self.generation, self.player === player else { return }
        self.queuedBuffers -= 1
        self.buffersPlayed += 1
        if loud {
          self.queuedLoud -= 1
          self.loudUntil = Date().addingTimeInterval(0.4)
        }
        if self.queuedLoud == 0 && self.phase == .speaking { self.phase = .listening }
      }
    }
  }

  private static func level(_ buffer: AVAudioPCMBuffer) -> (peak: Float, rms: Float) {
    guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return (0, 0) }
    var peak: Float = 0
    var sum: Float = 0
    for index in 0..<Int(buffer.frameLength) {
      let sample = samples[index]
      peak = max(peak, abs(sample))
      sum += sample * sample
    }
    return (peak, (sum / Float(buffer.frameLength)).squareRoot())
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
    toneStatus = "pending"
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
