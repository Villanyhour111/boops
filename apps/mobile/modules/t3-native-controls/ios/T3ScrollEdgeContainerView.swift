import ExpoModulesCore
import UIKit

/// An invisible band over the top of its screen's scroll view that stretches the scroll view's top
/// edge effect down to its own bottom, the way a tall Messages header does. It takes no React
/// children: Fabric expects a view's subviews to be exactly the ones it mounted. The scroll view
/// can change as the screen's content remounts.
final class T3ScrollEdgeContainerView: ExpoView {
  private var interaction: UIInteraction?
  private var retry: Timer?
  /// UIKit fits the edge effect around the labels, images and glass in the container; an empty
  /// label filling it makes the blur one band, as under a native bar.
  private let shapeGuide: UILabel = {
    let label = UILabel()
    label.isAccessibilityElement = false
    label.accessibilityElementsHidden = true
    label.isUserInteractionEnabled = false
    label.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    return label
  }()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    shapeGuide.frame = bounds
    addSubview(shapeGuide)
  }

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
    shapeGuide.frame = bounds
    attach()
  }

  deinit {
    retry?.invalidate()
  }

  private func attach() {
    guard #available(iOS 26.0, *), window != nil else { return }
    let scrollView = screenScrollView()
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

  /// The screen's main scroll view under this view: its controller's registered one, else the
  /// largest vertical scroll view in the screen that this view overlays.
  private func screenScrollView() -> UIScrollView? {
    guard let controller = owningViewController() else { return nil }
    if let registered = controller.contentScrollView(for: .top) { return registered }
    guard let window else { return nil }
    let anchor = convert(CGPoint(x: bounds.midX, y: bounds.minY), to: window)
    var best: UIScrollView?
    var bestArea: CGFloat = 0
    func visit(_ view: UIView) {
      if view === self || view.isHidden { return }
      if let scrollView = view as? UIScrollView, !(view is UITextView) {
        let frame = scrollView.convert(scrollView.bounds, to: window)
        let area = frame.width * frame.height
        if frame.contains(anchor), area > bestArea {
          best = scrollView
          bestArea = area
        }
        // Rows' own scroll views sit inside the list; the list is the one wanted.
        return
      }
      view.subviews.forEach(visit)
    }
    visit(controller.view)
    return best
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
