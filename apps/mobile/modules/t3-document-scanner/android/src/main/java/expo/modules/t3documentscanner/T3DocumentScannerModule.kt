package expo.modules.t3documentscanner

import android.app.Activity
import android.content.IntentSender
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val SCAN_REQUEST_CODE = 0x7D5C

/**
 * Launches the Play services document scanner and hands JS one JPEG URI per page.
 * Play services owns the camera, so the app needs no camera permission here.
 */
class T3DocumentScannerModule : Module() {
  private var pending: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("T3DocumentScanner")

    // Play services reports unsupported devices (no services, under 1.7 GB RAM) when scanning starts.
    Function("isSupported") { true }

    AsyncFunction("scan") { pageLimit: Int, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("ERR_SCANNER_NO_ACTIVITY", "Could not open the document scanner.", null)
        return@AsyncFunction
      }
      if (pending != null) {
        promise.reject("ERR_SCANNER_BUSY", "A document scan is already open.", null)
        return@AsyncFunction
      }
      pending = promise
      val options = GmsDocumentScannerOptions.Builder()
        .setGalleryImportAllowed(true)
        .setPageLimit(pageLimit.coerceAtLeast(1))
        .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
        .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
        .build()
      GmsDocumentScanning.getClient(options)
        .getStartScanIntent(activity)
        .addOnSuccessListener { sender ->
          try {
            activity.startIntentSenderForResult(sender, SCAN_REQUEST_CODE, null, 0, 0, 0)
          } catch (error: IntentSender.SendIntentException) {
            rejectPending("ERR_SCANNER_FAILED", error)
          }
        }
        .addOnFailureListener { error -> rejectPending("ERR_SCANNER_UNAVAILABLE", error) }
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, payload ->
      if (payload.requestCode != SCAN_REQUEST_CODE) return@OnActivityResult
      val promise = pending ?: return@OnActivityResult
      pending = null
      if (payload.resultCode != Activity.RESULT_OK) {
        promise.resolve(emptyList<String>())
        return@OnActivityResult
      }
      val result = GmsDocumentScanningResult.fromActivityResultIntent(payload.data)
      promise.resolve(result?.pages?.map { it.imageUri.toString() } ?: emptyList<String>())
    }
  }

  private fun rejectPending(code: String, error: Exception) {
    val promise = pending ?: return
    pending = null
    promise.reject(code, error.message ?: "Document scanning failed.", error)
  }
}
