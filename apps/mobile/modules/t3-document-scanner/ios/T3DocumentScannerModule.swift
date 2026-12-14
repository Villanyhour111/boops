import ExpoModulesCore
import VisionKit

/// Presents the system document camera and hands JS one JPEG file URI per scanned page.
/// Cancelling resolves an empty list.
public final class T3DocumentScannerModule: Module {
  private var session: ScanSession?

  public func definition() -> ModuleDefinition {
    Name("T3DocumentScanner")

    // False on the simulator and on devices without a capable camera.
    Function("isSupported") { () -> Bool in
      VNDocumentCameraViewController.isSupported
    }

    // VisionKit has no page cap; JS trims extra pages.
    AsyncFunction("scan") { (_: Int, promise: Promise) in
      guard VNDocumentCameraViewController.isSupported else {
        promise.reject("ERR_SCANNER_UNSUPPORTED", "Document scanning isn't available on this device.")
        return
      }
      guard self.session == nil else {
        promise.reject("ERR_SCANNER_BUSY", "A document scan is already open.")
        return
      }
      guard let presenter = self.appContext?.utilities?.currentViewController() else {
        promise.reject("ERR_SCANNER_NO_PRESENTER", "Could not open the document scanner.")
        return
      }
      let session = ScanSession(promise: promise) { self.session = nil }
      self.session = session
      let controller = VNDocumentCameraViewController()
      controller.delegate = session
      presenter.present(controller, animated: true)
    }.runOnQueue(.main)
  }
}

private final class ScanSession: NSObject, VNDocumentCameraViewControllerDelegate {
  private let promise: Promise
  private let onFinish: () -> Void

  init(promise: Promise, onFinish: @escaping () -> Void) {
    self.promise = promise
    self.onFinish = onFinish
  }

  func documentCameraViewController(
    _ controller: VNDocumentCameraViewController,
    didFinishWith scan: VNDocumentCameraScan
  ) {
    let pages = (0..<scan.pageCount).map { scan.imageOfPage(at: $0) }
    controller.dismiss(animated: true)
    DispatchQueue.global(qos: .userInitiated).async {
      do {
        let uris = try Self.writePages(pages)
        self.finish { $0.resolve(uris) }
      } catch {
        self.finish {
          $0.reject("ERR_SCANNER_WRITE", "Could not save the scanned pages: \(error.localizedDescription)")
        }
      }
    }
  }

  func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
    controller.dismiss(animated: true)
    finish { $0.resolve([String]()) }
  }

  func documentCameraViewController(
    _ controller: VNDocumentCameraViewController,
    didFailWithError error: Error
  ) {
    controller.dismiss(animated: true)
    finish { $0.reject("ERR_SCANNER_FAILED", "Document scanning failed: \(error.localizedDescription)") }
  }

  private func finish(_ settle: @escaping (Promise) -> Void) {
    DispatchQueue.main.async {
      settle(self.promise)
      self.onFinish()
    }
  }

  private static func writePages(_ pages: [UIImage]) throws -> [String] {
    let directory = FileManager.default.temporaryDirectory
      .appendingPathComponent("t3-document-scan", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return try pages.map { page in
      guard let data = page.jpegData(compressionQuality: 0.9) else {
        throw CocoaError(.fileWriteUnknown)
      }
      let url = directory.appendingPathComponent("\(UUID().uuidString).jpg")
      try data.write(to: url, options: .atomic)
      return url.absoluteString
    }
  }
}
