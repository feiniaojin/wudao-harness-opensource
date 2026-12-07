// wkprobe — 裸 WKWebView 像素/计算样式探针（系统 WebKit 引擎，macOS 12 地板机定谳用）。
// 用法：wkprobe <url> <out.png> <w> <h> <waitMs> [pre.js] [post.js]
//   透明无边框窗（同宠物窗管线：isOpaque=false + drawsBackground=false KVC）；
//   pre.js 在文档起点注入（atDocumentStart）；加载完成后等 waitMs → 跑 post.js
//   （返回值打印）→ 再等 0.6s → takeSnapshot 出 PNG。
//   不截屏：takeSnapshot 是 WebKit 的离屏渲染，只含本窗 web 内容。
import Cocoa
import WebKit

let a = CommandLine.arguments
guard a.count >= 6 else { FileHandle.standardError.write("usage: wkprobe url out w h waitMs [pre.js] [post.js]\n".data(using: .utf8)!); exit(2) }
let url = URL(string: a[1])!
let out = a[2]
let w = Double(a[3])!, h = Double(a[4])!
let waitMs = Int(a[5]) ?? 1500
let preFile = a.count > 6 && a[6] != "-" ? a[6] : nil
let postFile = a.count > 7 && a[7] != "-" ? a[7] : nil
let postWait = a.count > 8 ? (Int(a[8]) ?? 0) : 0
let finalFile = a.count > 9 && a[9] != "-" ? a[9] : nil

final class Delegate: NSObject, WKNavigationDelegate {
  let loaded = DispatchSemaphore(value: 0)
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { loaded.signal() }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    FileHandle.standardError.write("nav fail: \(error)\n".data(using: .utf8)!); loaded.signal()
  }
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    FileHandle.standardError.write("prov fail: \(error)\n".data(using: .utf8)!); loaded.signal()
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = Delegate()
let rect = NSRect(x: 0, y: 0, width: w, height: h)
let win = NSWindow(contentRect: rect, styleMask: [.borderless], backing: .buffered, defer: false)
win.isOpaque = false
win.backgroundColor = .clear
win.level = .floating
win.collectionBehavior = [.transient, .ignoresCycle]
let cfg = WKWebViewConfiguration()
if let f = preFile, let code = try? String(contentsOfFile: f, encoding: .utf8) {
  cfg.userContentController.addUserScript(WKUserScript(source: code, injectionTime: .atDocumentStart, forMainFrameOnly: true))
}
let web = WKWebView(frame: rect, configuration: cfg)
web.setValue(false, forKey: "drawsBackground") // wry 同款私有 KVC（macos-private-api）
web.navigationDelegate = delegate
win.contentView = web
win.setFrameOrigin(NSPoint(x: -20000, y: -20000)) // 屏外：不闪窗
win.orderFrontRegardless()

func finish() {
  let sc = WKSnapshotConfiguration()
  sc.rect = rect
  sc.snapshotWidth = NSNumber(value: w * 2)
  web.takeSnapshot(with: sc) { img, err in
    if let img = img, let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
       let png = rep.representation(using: .png, properties: [:]) {
      try? png.write(to: URL(fileURLWithPath: out))
      print("snapshot: \(out) \(rep.pixelsWide)x\(rep.pixelsHigh)")
    } else {
      print("snapshot FAILED: \(String(describing: err))")
      exit(1)
    }
    exit(0)
  }
}
func runFinal() {
  if let f = finalFile, let code = try? String(contentsOfFile: f, encoding: .utf8) {
    web.evaluateJavaScript(code) { result, err in
      if let err = err { print("final js error: \(err)") }
      if let r = result { print("final: \(r)") }
      Thread.sleep(forTimeInterval: 0.3)
      finish()
    }
  } else { finish() }
}
func afterLoad() {
  if let f = postFile, let code = try? String(contentsOfFile: f, encoding: .utf8) {
    web.evaluateJavaScript(code) { result, err in
      if let err = err { print("js error: \(err)") }
      if let r = result { print("js result: \(r)") }
      Thread.sleep(forTimeInterval: Double(max(800, postWait)) / 1000.0)
      runFinal()
    }
  } else { finish() }
}
web.load(URLRequest(url: url))
DispatchQueue.global().async {
  _ = delegate.loaded.wait(timeout: .now() + .seconds(40))
  Thread.sleep(forTimeInterval: Double(waitMs) / 1000.0)
  DispatchQueue.main.async { afterLoad() }
}
RunLoop.main.run()
