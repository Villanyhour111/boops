import ExpoModulesCore
import UIKit

/// Wraps the app's navigator so the open phone menu zooms the page out without transforming it.
/// iOS 27's scroll-edge effect aborts (`_UIIntervalFromCGRect`, CGRectNull) when the native header
/// and its scroll view sit under a scaled ancestor, so the live page always stays untransformed:
/// while `progress` is above 0, an untouchable cover shows a scaled snapshot of it instead.
final class T3PageRecedeView: ExpoView {
  /// How far the page shrinks at `progress` 1.
  var amount: CGFloat = 0.06 {
    didSet { update() }
  }

  /// The menu's open fraction, 0 to 1.
  var progress: CGFloat = 0 {
    didSet {
      let closing = progress < oldValue
      update(refresh: closing)
    }
  }

  private var cover: UIView?
  private var snapshot: UIView?

  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    // React mounts the navigator after the cover can exist; the cover always stays on top.
    if let cover, subview !== cover { bringSubviewToFront(cover) }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let cover else { return }
    cover.frame = bounds
    layoutSnapshot()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { removeCover() }
  }

  /// A page that changes under a closing menu (picking a destination) zooms back as the new page.
  private func update(refresh: Bool = false) {
    let value = progress.isFinite ? min(max(progress, 0), 1) : 0
    guard value > 0, window != nil, bounds.width > 0, bounds.height > 0 else {
      removeCover()
      return
    }
    let cover = self.cover ?? makeCover()
    if snapshot == nil || refresh { takeSnapshot(into: cover) }
    layoutSnapshot()
  }

  private func makeCover() -> UIView {
    let cover = UIView(frame: bounds)
    cover.isUserInteractionEnabled = false
    cover.accessibilityElementsHidden = true
    cover.backgroundColor = backdropColor()
    addSubview(cover)
    self.cover = cover
    return cover
  }

  private func takeSnapshot(into cover: UIView) {
    // Every subview but the cover is React's: the navigator.
    let page = subviews.first { $0 !== cover }
    guard let fresh = page?.snapshotView(afterScreenUpdates: false) else { return }
    fresh.isUserInteractionEnabled = false
    snapshot?.removeFromSuperview()
    cover.addSubview(fresh)
    snapshot = fresh
  }

  private func layoutSnapshot() {
    guard let snapshot else { return }
    let value = progress.isFinite ? min(max(progress, 0), 1) : 0
    let scale = 1 - value * amount
    snapshot.transform = .identity
    snapshot.frame = bounds
    snapshot.transform = CGAffineTransform(scaleX: scale, y: scale)
  }

  private func removeCover() {
    snapshot?.removeFromSuperview()
    snapshot = nil
    cover?.removeFromSuperview()
    cover = nil
  }

  /// What showed around the shrunken page when the navigator itself was scaled.
  private func backdropColor() -> UIColor {
    var view = superview
    while let current = view {
      if let color = current.backgroundColor, color.cgColor.alpha > 0 { return color }
      view = current.superview
    }
    return window?.backgroundColor ?? .systemBackground
  }
}
