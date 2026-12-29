// 截图服务：用后台不可见的 WKWebView 渲染画板，取代 headless Chrome
// 只听 127.0.0.1:5198，给本地服务（导出）和 dboard（截图、读画板列表）调用：
//   GET  /shot?url=&w=&h=&scale=&out=   → 写 PNG，返回 {"path"}
//   GET  /text?url=&sel=                → 返回选择器元素的 textContent {"text"}
//   POST /pdf  {"items":[{url,w,h}],"out"} → 每块画板一页，合并成一个 PDF
import AppKit
import Network
import PDFKit
import WebKit

let SHOT_PORT: UInt16 = 5198

/// 离屏渲染专用窗口：禁止 AppKit 自动拉回可见屏幕，也不参与焦点/全屏 Space
private final class OffscreenWindow: NSWindow {
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
}

final class Shot: NSObject, WKNavigationDelegate {
  private let win: NSWindow
  private let web: WKWebView
  private var loaded: (() -> Void)?
  private var queue: [(@escaping () -> Void) -> Void] = []
  private var busy = false
  private var lastDone = Date.distantPast
  private static let offscreenOrigin = NSPoint(x: -30000, y: -30000)

  override init() {
    // 放在屏幕外且完全透明、不拦鼠标、不进全屏 Space、压在桌面层以下，WebKit 照常绘制且绝不会盖到任何 App
    win = OffscreenWindow(contentRect: NSRect(origin: Self.offscreenOrigin, size: NSSize(width: 1440, height: 900)), styleMask: [.borderless], backing: .buffered, defer: false)
    web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1440, height: 900))
    super.init()
    win.isReleasedWhenClosed = false
    win.alphaValue = 0
    win.isOpaque = false
    win.backgroundColor = .clear
    win.hasShadow = false
    win.ignoresMouseEvents = true
    win.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow)) - 1)
    win.collectionBehavior = [.ignoresCycle, .stationary, .fullScreenNone]
    win.isExcludedFromWindowsMenu = true
    win.contentView = web
    web.navigationDelegate = self
  }

  func webView(_: WKWebView, didFinish _: WKNavigation!) { loaded?() }

  /// 串行执行：上一个渲染完再开始下一个
  private func enqueue(_ job: @escaping (@escaping () -> Void) -> Void) {
    queue.append(job)
    next()
  }
  private func next() {
    guard !busy else { return }
    guard !queue.isEmpty else {
      win.orderOut(nil)
      return
    }
    busy = true
    let job = queue.removeFirst()
    job { [weak self] in
      self?.lastDone = Date()
      self?.busy = false
      self?.next()
    }
  }

  /// 打开页面并等它真正画完（根节点有内容、字体加载完），最多等 15 秒
  /// clean：要出图（PNG / PDF）。WebKit 画模糊阴影共用一块缓冲区，上一次绘制后约 2 秒才释放，
  /// 这之前画的阴影下缘会多出一行 1px 的线，所以离上一个任务不到 2.2 秒就等够再截：单张不受影响，连续导出每块多等约 2 秒
  private func render(_ url: URL, w: CGFloat, h: CGFloat, clean: Bool = false, then: @escaping (Bool) -> Void) {
    win.setFrame(NSRect(origin: Self.offscreenOrigin, size: NSSize(width: w, height: h)), display: false)
    web.frame = NSRect(x: 0, y: 0, width: w, height: h)
    win.orderBack(nil)
    let start = Date()
    loaded = { [weak self] in
      guard let self else { return }
      self.loaded = nil
      func poll() {
        self.web.evaluateJavaScript("!!window.__boardError || (document.fonts.status === 'loaded' && !!document.getElementById('root')?.childElementCount)") { r, _ in
          if (r as? Bool) == true {
            let wait = max(0.4, clean ? 2.2 - Date().timeIntervalSince(self.lastDone) : 0)
            DispatchQueue.main.asyncAfter(deadline: .now() + wait) { then(true) }
          } else if Date().timeIntervalSince(start) > 15 {
            then(false)
          } else {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1, execute: poll)
          }
        }
      }
      poll()
    }
    web.load(URLRequest(url: url))
  }

  func png(_ url: URL, w: CGFloat, h: CGFloat, scale: CGFloat, out: String, done: @escaping (String?) -> Void) {
    enqueue { fin in
      self.render(url, w: w, h: h, clean: true) { ok in
        guard ok else { done("页面 15 秒内没有渲染完"); return fin() }
        let c = WKSnapshotConfiguration()
        c.rect = NSRect(x: 0, y: 0, width: w, height: h)
        let bsf = self.win.backingScaleFactor
        c.snapshotWidth = NSNumber(value: Double(w * scale / bsf))
        self.web.takeSnapshot(with: c) { img, err in
          defer { fin() }
          guard let img else { return done(err?.localizedDescription ?? "截图失败") }
          // 按「画板尺寸 × 倍率」输出精确像素，不受屏幕是不是 Retina 影响
          let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(w * scale), pixelsHigh: Int(h * scale), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
          rep.size = NSSize(width: w, height: h)
          NSGraphicsContext.saveGraphicsState()
          NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
          img.draw(in: NSRect(x: 0, y: 0, width: w, height: h))
          NSGraphicsContext.restoreGraphicsState()
          do {
            try FileManager.default.createDirectory(atPath: (out as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
            try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
            done(nil)
          } catch { done(error.localizedDescription) }
        }
      }
    }
  }

  func text(_ url: URL, sel: String, done: @escaping (String?, String?) -> Void) {
    enqueue { fin in
      self.render(url, w: 1440, h: 900) { ok in
        guard ok else { done(nil, "页面 15 秒内没有渲染完"); return fin() }
        let js = "document.querySelector(\(String(data: try! JSONEncoder().encode(sel), encoding: .utf8)!))?.textContent ?? null"
        self.web.evaluateJavaScript(js) { r, err in
          done(r as? String, r == nil ? (err?.localizedDescription ?? "页面里找不到 \(sel)") : nil)
          fin()
        }
      }
    }
  }

  /// 渲染检查：返回渲染错误（没有错误返回 nil）
  func probe(_ url: URL, w: CGFloat, h: CGFloat, done: @escaping (String?) -> Void) {
    enqueue { fin in
      self.render(url, w: w, h: h) { ok in
        self.web.evaluateJavaScript("window.__boardError || (document.getElementById('root')?.childElementCount ? '' : '画板是空的')") { r, _ in
          let e = (r as? String) ?? ""
          done(!ok && e.isEmpty ? "15 秒内没有渲染完" : e.isEmpty ? nil : e)
          fin()
        }
      }
    }
  }

  func pdf(_ items: [(URL, CGFloat, CGFloat)], out: String, done: @escaping (String?) -> Void) {
    let doc = PDFDocument()
    var rest = items
    func step() {
      guard !rest.isEmpty else {
        try? FileManager.default.createDirectory(atPath: (out as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
        return done(doc.write(toFile: out) ? nil : "写入 PDF 失败")
      }
      let (url, w, h) = rest.removeFirst()
      enqueue { fin in
        self.render(url, w: w, h: h, clean: true) { _ in
          let c = WKPDFConfiguration()
          c.rect = NSRect(x: 0, y: 0, width: w, height: h)
          self.web.createPDF(configuration: c) { r in
            if case let .success(data) = r, let one = PDFDocument(data: data), let page = one.page(at: 0) {
              doc.insert(page, at: doc.pageCount)
            }
            fin()
            step()
          }
        }
      }
    }
    step()
  }
}

/// 极简 HTTP：只处理本机请求，读完整个请求再分发
final class ShotServer {
  let shot = Shot()
  var listener: NWListener?

  func start() {
    let params = NWParameters.tcp
    params.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: SHOT_PORT)!)
    guard let l = try? NWListener(using: params) else { return } // 端口被占（另一个 app 实例在跑）就不起
    l.newConnectionHandler = { [weak self] c in
      c.start(queue: .main)
      self?.read(c, Data())
    }
    l.start(queue: .main)
    listener = l
  }

  private func read(_ c: NWConnection, _ buf: Data) {
    c.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] d, _, end, err in
      var all = buf
      if let d { all.append(d) }
      if let r = all.range(of: Data("\r\n\r\n".utf8)) {
        let head = String(decoding: all[..<r.lowerBound], as: UTF8.self)
        let len = head.split(separator: "\r\n").first { $0.lowercased().hasPrefix("content-length:") }.flatMap { Int($0.split(separator: ":")[1].trimmingCharacters(in: .whitespaces)) } ?? 0
        let body = all[r.upperBound...]
        if body.count >= len { return self?.handle(c, head, Data(body)) ?? () }
      }
      if end || err != nil { return c.cancel() }
      self?.read(c, all)
    }
  }

  private func reply(_ c: NWConnection, _ obj: [String: Any], _ code: Int = 200) {
    let body = try! JSONSerialization.data(withJSONObject: obj)
    let head = "HTTP/1.1 \(code) OK\r\nContent-Type: application/json\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n"
    c.send(content: Data(head.utf8) + body, completion: .contentProcessed { _ in c.cancel() })
  }

  private func handle(_ c: NWConnection, _ head: String, _ body: Data) {
    let line = head.split(separator: "\r\n").first?.split(separator: " ") ?? []
    guard line.count >= 2, let u = URLComponents(string: "http://x" + line[1].replacingOccurrences(of: "+", with: "%20")) else { return reply(c, ["error": "bad request"], 400) }
    // 只给本机程序用：调用方都带 X-Design-Board 头，网页跨站带不了（会先发预检，这里不应答）
    let headers = head.lowercased().split(separator: "\r\n").dropFirst()
    guard u.path == "/ping" || headers.contains(where: { $0.hasPrefix("x-design-board:") }) else { return reply(c, ["error": "拒绝访问"], 403) }
    let q = Dictionary((u.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
    let num = { (k: String, d: CGFloat) in CGFloat(Double(q[k] ?? "") ?? Double(d)) }
    // 只渲染本机服务上的页面
    let local = { (s: String?) -> URL? in s.flatMap(URL.init(string:)).flatMap { ["localhost", "127.0.0.1"].contains($0.host ?? "") ? $0 : nil } }
    switch u.path {
    case "/ping":
      reply(c, ["ok": true])
    case "/shot":
      guard let url = local(q["url"]), let out = q["out"], out.hasPrefix("/"), out.lowercased().hasSuffix(".png") else { return reply(c, ["error": "缺少 url，或 out 不是绝对路径的 .png"], 400) }
      shot.png(url, w: num("w", 1440), h: num("h", 900), scale: min(max(num("scale", 1), 1), 4), out: out) { e in self.reply(c, e.map { ["error": $0] } ?? ["path": out], e == nil ? 200 : 500) }
    case "/probe":
      guard let url = local(q["url"]) else { return reply(c, ["error": "缺少 url"], 400) }
      shot.probe(url, w: num("w", 1440), h: num("h", 900)) { e in self.reply(c, e.map { ["error": $0] } ?? ["ok": true]) }
    case "/text":
      guard let url = local(q["url"]) else { return reply(c, ["error": "缺少 url"], 400) }
      shot.text(url, sel: q["sel"] ?? "body") { t, e in self.reply(c, e.map { ["error": $0] } ?? ["text": t ?? ""], e == nil ? 200 : 500) }
    case "/pdf":
      guard let j = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let out = j["out"] as? String, out.hasPrefix("/"), out.lowercased().hasSuffix(".pdf"), let raw = j["items"] as? [[String: Any]] else { return reply(c, ["error": "参数不对"], 400) }
      let items = raw.compactMap { i -> (URL, CGFloat, CGFloat)? in
        guard let url = local(i["url"] as? String) else { return nil }
        return (url, CGFloat((i["w"] as? Double) ?? 1440), CGFloat((i["h"] as? Double) ?? 900))
      }
      shot.pdf(items, out: out) { e in self.reply(c, e.map { ["error": $0] } ?? ["path": out, "count": items.count], e == nil ? 200 : 500) }
    default:
      reply(c, ["error": "not found"], 404)
    }
  }
}
