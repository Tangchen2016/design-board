// Design Board 原生外壳：WKWebView 打开本地服务（5199），不再借用 Chrome
// 构建：sh app/build.sh（runtime.swift 准备工具和设计稿目录，shot.swift 是内置截图服务）
import AppKit
import WebKit

let url = URL(string: "http://localhost:5199")!
// 一个窗口 = 一个 WKWebView；多个窗口可以各开一个项目
final class Win: NSObject, NSWindowDelegate {
  let win: NSWindow
  let web: WKWebView
  var obs: NSKeyValueObservation?

  init(conf: WKWebViewConfiguration, ui: WKUIDelegate, first: Bool) {
    web = WKWebView(frame: .zero, configuration: conf)
    win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1600, height: 1000), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    super.init()
    web.uiDelegate = ui
    win.title = "Design Board"
    win.contentView = web
    win.isReleasedWhenClosed = false
    win.delegate = self
    win.collectionBehavior = [.moveToActiveSpace] // 激活时跟到当前桌面，不跳去别的 Space
    win.tabbingMode = .disallowed
    if first {
      win.setFrameAutosaveName("DesignBoard")
      if !win.setFrameUsingName("DesignBoard") { win.center() }
    } else if let k = NSApp.keyWindow {
      win.setFrame(k.frame, display: false)
      win.setFrameTopLeftPoint(win.cascadeTopLeft(from: NSPoint(x: k.frame.minX, y: k.frame.maxY)))
    } else { win.center() }
    // 跟随页面标题（项目名 · Design Board）
    obs = web.observe(\.title, options: .new) { [weak self] w, _ in self?.win.title = w.title ?? "Design Board" }
    win.makeKeyAndOrderFront(nil)
  }

  func windowWillClose(_: Notification) { (NSApp.delegate as? App)?.wins.removeAll { $0 === self } }
}

final class App: NSObject, NSApplicationDelegate, WKUIDelegate, WKScriptMessageHandler {
  var wins: [Win] = []
  var watching = false
  let shots = ShotServer()
  lazy var conf: WKWebViewConfiguration = {
    let c = WKWebViewConfiguration()
    c.preferences.setValue(true, forKey: "developerExtrasEnabled") // 右键「检查元素」
    c.userContentController.add(self, name: "db") // 页面 → app：webkit.messageHandlers.db.postMessage('pick-dir')
    return c
  }()

  // 设置里「更改设计稿目录」：弹系统选择框，换好后刷新所有窗口
  func userContentController(_: WKUserContentController, didReceive m: WKScriptMessage) {
    guard m.name == "db" else { return }
    if m.body as? String == "retry", let w = wins.first(where: { $0.web === m.webView }) { return boot(w) }
    guard m.body as? String == "pick-dir" else { return }
    pickDataDir { self.wins.forEach { $0.web.load(URLRequest(url: url)) } }
  }

  @discardableResult
  func open(_ req: URLRequest?, conf c: WKWebViewConfiguration? = nil) -> Win {
    let w = Win(conf: c ?? conf, ui: self, first: wins.isEmpty)
    wins.append(w)
    if let req { w.web.load(req) }
    return w
  }

  func applicationDidFinishLaunching(_: Notification) {
    menus()
    let w = open(nil)
    NSApp.activate(ignoringOtherApps: true)
    shots.start()
    boot(w)
  }

  /// 启动页 → 准备 Node 和服务 → 打开设计稿；出错留在启动页，点「重试」再来
  func boot(_ w: Win) {
    w.web.loadHTMLString(splashHTML(nodeReady() ? "正在启动…" : "首次启动，正在下载运行环境 Node"), baseURL: nil)
    // 页面可能还没加载完，调用失败就稍后再试
    func call(_ js: String, _ n: Int = 20) {
      DispatchQueue.main.async { w.web.evaluateJavaScript(js) { _, e in if e != nil, n > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { call(js, n - 1) } } } }
    }
    serverQueue.async {
      if let err = ensureNode(progress: { got, total in call("prog(\(got), \(total))", 0) }) { return call("fail(\(jsStr(err)))") }
      call("step('正在启动…')", 0)
      ensureServer(restart: prepare())
      DispatchQueue.main.async {
        w.web.load(URLRequest(url: url))
        if !self.watching { self.watching = true; watchServer() }
      }
    }
  }

  func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { true }

  // 已经在运行时再次打开 / 点 Dock：把最近的窗口拉到当前桌面（配合 moveToActiveSpace）
  func applicationDidBecomeActive(_: Notification) {
    if NSApp.keyWindow == nil { wins.last?.win.makeKeyAndOrderFront(nil) }
  }
  func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows _: Bool) -> Bool {
    if NSApp.keyWindow == nil { wins.last?.win.makeKeyAndOrderFront(nil) }
    return true
  }

  // window.open：带 nw=1 的开新窗口（项目「新窗口打开」）；其余（画板标题链接）在本窗口打开
  func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
    if a.request.url?.query?.contains("nw=1") == true { return open(nil, conf: c).web }
    w.load(a.request)
    return nil
  }

  var web: WKWebView? { (NSApp.keyWindow?.contentView as? WKWebView) ?? wins.last?.web }
  @objc func reload() { web?.reload() }
  @objc func back() { web?.goBack() }
  @objc func newWindow() { open(URLRequest(url: url)) }
  @objc func settings() { web?.evaluateJavaScript("dispatchEvent(new Event('db-settings'))") }

  // 只放必须的菜单项；⌘Z、⌘\、⌘0 不占用，留给页面自己处理
  func menus() {
    let main = NSMenu()
    let app = NSMenu()
    app.addItem(withTitle: "设置…", action: #selector(settings), keyEquivalent: ",")
    app.addItem(.separator())
    app.addItem(withTitle: "退出 Design Board", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    let file = NSMenu(title: "文件")
    file.addItem(withTitle: "新窗口", action: #selector(newWindow), keyEquivalent: "n")
    file.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    let edit = NSMenu(title: "编辑")
    edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    let view = NSMenu(title: "显示")
    view.addItem(withTitle: "刷新", action: #selector(reload), keyEquivalent: "r")
    view.addItem(withTitle: "返回", action: #selector(back), keyEquivalent: "[")
    let window = NSMenu(title: "窗口")
    window.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    NSApp.windowsMenu = window
    for (m, t) in [(app, "Design Board"), (file, "文件"), (edit, "编辑"), (view, "显示"), (window, "窗口")] {
      let item = NSMenuItem(title: t, action: nil, keyEquivalent: "")
      item.submenu = m
      main.addItem(item)
    }
    NSApp.mainMenu = main
  }
}

let delegate = App()
NSApplication.shared.delegate = delegate
NSApp.setActivationPolicy(.regular)
NSApp.run()
