import ExpoModulesCore
import UIKit

/// Floats over the top of its screen's scroll view and stretches that scroll view's top edge
/// effect down under its own glass, images and labels, the way a tall Messages header does. The
/// scroll view is the one the screen registered with its header, which can change as the screen's
/// content remounts.
final class T3ScrollEdgeContainerView: ExpoView {
  private var interaction: UIInteraction?
  private var retry: Timer?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      retry?.invalidate()
      retry = nil
      // Fabric recycles views; a recycled one must not keep shaping the old screen's edge.
      if let interaction { removeInteraction(interaction) }
      interaction = nil
      return
    }
    attach()
    // A list can mount after this view does; recheck cheaply until it leaves the window.
    if retry == nil {
      retry = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated { self?.attach() }
      }
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    attach()
  }

  deinit {
    retry?.invalidate()
  }

  private func attach() {
    guard #available(iOS 26.0, *), window != nil else { return }
    let scrollView = owningViewController()?.contentScrollView(for: .top)
    let current = interaction as? UIScrollEdgeElementContainerInteraction
    if let current, current.scrollView === scrollView { return }
    if let current { removeInteraction(current) }
    interaction = nil
    guard let scrollView else { return }
    let added = UIScrollEdgeElementContainerInteraction()
    added.scrollView = scrollView
    added.edge = .top
    addInteraction(added)
    interaction = added
  }

  private func owningViewController() -> UIViewController? {
    var responder: UIResponder? = next
    while let current = responder {
      if let controller = current as? UIViewController { return controller }
      responder = current.next
    }
    return nil
  }
}
