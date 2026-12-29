// 运行环境：工具在 app 里，设计稿在用户自己的目录里
//   Design Board.app/Contents/Resources/tool   打包进来的工具（编译好的页面 web/、服务 server.mjs、dboard、skill），不带依赖
//   ~/Library/Application Support/Design Board/runtime   工具的可写副本，服务在这里跑；版本变了才重新同步
//   runtime/node   Node 不打进 app，首次启动从 nodejs.org 下载固定版本并校验 sha256
//   runtime/projects → 设计稿目录（默认 ~/Design Board，设置里可换）
import AppKit

let home = NSHomeDirectory()
let support = "\(home)/Library/Application Support/Design Board"
let runtime = "\(support)/runtime"
let confFile = "\(support)/config.json"
let bundled = (Bundle.main.resourcePath ?? "") + "/tool"
let fm = FileManager.default

func sh(_ cmd: String) {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/bin/sh")
  p.arguments = ["-c", cmd]
  try? p.run()
  p.waitUntilExit()
}
func q(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }

/// 设计稿目录：config.json 里的 projects，没有就用 ~/Design Board
func dataDir() -> String {
  if let d = fm.contents(atPath: confFile), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let p = j["projects"] as? String { return p }
  return "\(home)/Design Board"
}

/// 准备运行目录，返回是否需要重启服务（工具版本变了）
func prepare() -> Bool {
  try? fm.createDirectory(atPath: support, withIntermediateDirectories: true)
  let ver = { (d: String) in (try? String(contentsOfFile: "\(d)/.version", encoding: .utf8)) ?? "" }
  var changed = false
  if ver(bundled) != ver(runtime) {
    // ponytail: rsync 整份工具，只在 app 更新后的第一次启动发生；下载好的 node 留着
    sh("mkdir -p \(q(runtime)) && /usr/bin/rsync -a --delete --exclude /projects --exclude /shots --exclude /node \(q(bundled + "/")) \(q(runtime + "/"))")
    changed = true
  }
  // 设计稿目录：第一次用就放一个示例项目和给 Agent 看的 AGENTS.md
  let data = dataDir()
  try? fm.createDirectory(atPath: data, withIntermediateDirectories: true)
  let hasProject = ((try? fm.contentsOfDirectory(atPath: data)) ?? []).contains { fm.fileExists(atPath: "\(data)/\($0)/project.json") }
  if !hasProject { sh("cp -R \(q(runtime + "/template/example")) \(q(data + "/example"))") }
  if !fm.fileExists(atPath: "\(data)/AGENTS.md") { try? fm.copyItem(atPath: "\(runtime)/template/AGENTS.md", toPath: "\(data)/AGENTS.md") }
  // runtime/projects 软链到设计稿目录
  let link = "\(runtime)/projects"
  if (try? fm.destinationOfSymbolicLink(atPath: link)) != data {
    try? fm.removeItem(atPath: link)
    try? fm.createSymbolicLink(atPath: link, withDestinationPath: data)
    changed = true
  }
  return changed
}

// Node 版本和官方包的 sha256（https://nodejs.org/dist/v22.22.3/SHASUMS256.txt），升级时一起改
let nodeVersion = "v22.22.3"
// 包大小用来算下载进度
let nodeSizes = ["arm64": 25_951_828, "x64": 27_491_632]
let nodeSums = ["arm64": "753c1629e168cc788ccc46ab61e0b35549fce08c07f82fcd3bb0d41f7fb01e7b", "x64": "939beff36e3adf3f93c5a9078d559e53245b488d5d47c5faf9fa0f1d21ede54d"]
let nodeBin = "\(runtime)/node"
func nodeReady() -> Bool { (try? String(contentsOfFile: "\(support)/node.version", encoding: .utf8)) == nodeVersion && fm.isExecutableFile(atPath: nodeBin) }

/// 下载 Node 到 runtime/node（progress：已下载、总字节）；失败返回原因
func ensureNode(progress: @escaping (Int, Int) -> Void = { _, _ in }) -> String? {
  if nodeReady() { return nil }
  #if arch(arm64)
    let arch = "arm64"
  #else
    let arch = "x64"
  #endif
  let name = "node-\(nodeVersion)-darwin-\(arch)"
  let tmp = NSTemporaryDirectory() + "db-node-\(UUID().uuidString)"
  defer { try? fm.removeItem(atPath: tmp) }
  try? fm.createDirectory(atPath: tmp, withIntermediateDirectories: true)
  let dl = Process()
  dl.executableURL = URL(fileURLWithPath: "/usr/bin/curl")
  dl.arguments = ["-fsSL", "--retry", "2", "-o", tmp + "/n.tar.xz", "https://nodejs.org/dist/\(nodeVersion)/\(name).tar.xz"]
  try? dl.run()
  while dl.isRunning {
    let got = (try? fm.attributesOfItem(atPath: tmp + "/n.tar.xz")[.size] as? Int) ?? 0
    progress(got, nodeSizes[arch]!)
    Thread.sleep(forTimeInterval: 0.25)
  }
  if dl.terminationStatus != 0 { return "下载 Node 运行环境失败，请检查网络后重试" }
  let p = Process(), out = Pipe()
  p.executableURL = URL(fileURLWithPath: "/usr/bin/shasum")
  p.arguments = ["-a", "256", tmp + "/n.tar.xz"]
  p.standardOutput = out
  try? p.run()
  p.waitUntilExit()
  let sum = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?.split(separator: " ").first.map(String.init)
  if sum == nil || !fm.fileExists(atPath: tmp + "/n.tar.xz") { return "下载 Node 运行环境失败，请检查网络后重试" }
  if sum != nodeSums[arch] { return "下载的 Node 校验不通过，已丢弃，请重试" }
  sh("cd \(q(tmp)) && /usr/bin/tar -xJf n.tar.xz \(name)/bin/node && mv -f \(q(tmp + "/" + name + "/bin/node")) \(q(nodeBin))")
  if !fm.isExecutableFile(atPath: nodeBin) { return "解压 Node 失败" }
  try? nodeVersion.write(toFile: "\(support)/node.version", atomically: true, encoding: .utf8)
  return nil
}

/// 启动服务（后台常驻，关掉 app 也保留，下次秒开）；工具版本变了先停掉旧的
func ensureServer(restart: Bool) {
  if restart { sh("/usr/sbin/lsof -ti tcp:5199 -sTCP:LISTEN | xargs kill 2>/dev/null; sleep 0.5") }
  if up() { return }
  let downloads = "\(home)/Downloads/Design Board"
  sh("cd \(q(runtime)) && DB_SHOTS=\(q(downloads)) nohup ./node server.mjs > \(q(support + "/server.log")) 2>&1 &")
  for _ in 0..<60 where !up() { Thread.sleep(forTimeInterval: 0.5) }
}

/// 起停服务都排在这个队列里，不会同时起两份
let serverQueue = DispatchQueue(label: "design-board.server")
/// 看护：每 3 秒看一眼，连续两次没应答就重新启动服务
func watchServer(_ misses: Int = 0) {
  serverQueue.asyncAfter(deadline: .now() + 3) {
    let n = up() ? 0 : misses + 1
    if n >= 2 { ensureServer(restart: false) }
    watchServer(n >= 2 ? 0 : n)
  }
}

func up() -> Bool {
  var ok = false
  let sem = DispatchSemaphore(value: 0)
  var req = URLRequest(url: url, timeoutInterval: 0.5)
  req.httpMethod = "HEAD"
  URLSession.shared.dataTask(with: req) { _, r, _ in
    ok = r != nil
    sem.signal()
  }.resume()
  sem.wait()
  return ok
}

/// 换设计稿目录（设置里「更改」）：选文件夹 → 写配置 → 重新软链 → 重启服务
func pickDataDir(then: @escaping () -> Void) {
  let p = NSOpenPanel()
  p.canChooseDirectories = true
  p.canChooseFiles = false
  p.canCreateDirectories = true
  p.prompt = "用这个目录"
  p.message = "选择存放设计稿的目录（每个子目录是一个项目）"
  p.directoryURL = URL(fileURLWithPath: dataDir())
  guard p.runModal() == .OK, let path = p.url?.path else { return }
  let j = try! JSONSerialization.data(withJSONObject: ["projects": path], options: .prettyPrinted)
  fm.createFile(atPath: confFile, contents: j)
  serverQueue.async {
    ensureServer(restart: prepare())
    DispatchQueue.main.async(execute: then)
  }
}
