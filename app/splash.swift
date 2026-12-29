// 启动页：首次下载 Node 时显示进度，平时显示「正在启动」，出错可重试
import AppKit
import WebKit

/// 字符串转成 JS 字面量
func jsStr(_ s: String) -> String {
  String(data: try! JSONSerialization.data(withJSONObject: [s]), encoding: .utf8)!.dropFirst().dropLast().description
}

func splashHTML(_ status: String) -> String {
  let icon = NSApp.applicationIconImage.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) }?.base64EncodedString() ?? ""
  return """
  <!doctype html><meta charset="utf-8"><style>
  :root { --bg: #f6f6fa; --fg: #1d1d24; --sub: #7a7a88; --track: #e4e4ee; color-scheme: light dark; }
  @media (prefers-color-scheme: dark) { :root { --bg: #18181c; --fg: #f2f2f5; --sub: #8e8e9a; --track: #2c2c34; } }
  html, body { height: 100%; margin: 0; }
  body { background: radial-gradient(900px 500px at 50% -10%, rgba(124, 58, 237, .14), transparent 70%), var(--bg); color: var(--fg);
    font: 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; display: grid; place-items: center; -webkit-user-select: none; cursor: default; }
  main { display: flex; flex-direction: column; align-items: center; margin-top: -40px; }
  img { width: 128px; height: 128px; filter: drop-shadow(0 12px 24px rgba(79, 70, 229, .25)); }
  h1 { font-size: 24px; font-weight: 600; letter-spacing: -.2px; margin: 18px 0 6px; }
  #t { color: var(--sub); margin: 0 0 22px; min-height: 18px; text-align: center; max-width: 360px; line-height: 1.5; }
  .bar { width: 280px; height: 6px; border-radius: 3px; background: var(--track); overflow: hidden; position: relative; }
  #f { position: absolute; inset: 0 auto 0 0; width: 0; border-radius: 3px; background: linear-gradient(90deg, #6366f1, #7c3aed 60%, #c026d3); transition: width .3s ease; }
  .wait #f { width: 35%; animation: slide 1.2s ease-in-out infinite; }
  @keyframes slide { from { left: -35%; } to { left: 100%; } }
  #d { color: var(--sub); font-size: 12px; margin-top: 10px; min-height: 16px; font-variant-numeric: tabular-nums; }
  button { display: none; margin-top: 18px; padding: 7px 22px; border: 0; border-radius: 8px; color: #fff; font: inherit; font-weight: 500;
    background: linear-gradient(135deg, #6366f1, #7c3aed); box-shadow: 0 4px 12px rgba(99, 102, 241, .3); }
  button:active { transform: translateY(1px); }
  .err .bar, .err #d { display: none; } .err button { display: block; } .err #t { color: #e5484d; margin-bottom: 0; }
  </style>
  <body class="wait"><main>
    <img src="data:image/png;base64,\(icon)">
    <h1>Design Board</h1>
    <p id="t">\(status)</p>
    <div class="bar"><div id="f"></div></div>
    <div id="d"></div>
    <button onclick="webkit.messageHandlers.db.postMessage('retry')">重试</button>
  </main><script>
  const $ = (id) => document.getElementById(id), mb = (n) => (n / 1048576).toFixed(1);
  // 下载进度：got / total 字节
  function prog(got, total) { document.body.className = ''; $('f').style.width = Math.min(100, got / total * 100) + '%'; $('d').textContent = `${mb(got)} / ${mb(total)} MB`; }
  function step(t) { document.body.className = 'wait'; $('t').textContent = t; $('d').textContent = ''; }
  function fail(t) { document.body.className = 'err'; $('t').textContent = t; }
  </script>
  """
}
