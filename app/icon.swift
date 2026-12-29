// 生成 app 图标：紫蓝渐变底 + 白色画板 + 选中框和控制点 + 鼠标指针
// 用法：swift icon.swift <输出目录 .iconset>
import AppKit

let out = CommandLine.arguments[1]
try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)

func rgb(_ h: UInt32, _ a: CGFloat = 1) -> NSColor {
  NSColor(srgbRed: CGFloat(h >> 16 & 255) / 255, green: CGFloat(h >> 8 & 255) / 255, blue: CGFloat(h & 255) / 255, alpha: a)
}

func draw(_ px: Int) -> Data {
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let s = CGFloat(px) / 1024
  // 坐标按设计稿习惯从左上角算
  func r(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> NSRect { NSRect(x: x * s, y: (1024 - y - h) * s, width: w * s, height: h * s) }
  func p(_ x: CGFloat, _ y: CGFloat) -> NSPoint { NSPoint(x: x * s, y: (1024 - y) * s) }
  func round(_ rect: NSRect, _ rad: CGFloat) -> NSBezierPath { NSBezierPath(roundedRect: rect, xRadius: rad * s, yRadius: rad * s) }

  // 底板：macOS 图标网格 824，四周留 100；底部投影
  let base = round(r(100, 100, 824, 824), 185)
  NSGraphicsContext.saveGraphicsState()
  let bs = NSShadow(); bs.shadowColor = NSColor(white: 0, alpha: 0.3); bs.shadowBlurRadius = 24 * s; bs.shadowOffset = NSSize(width: 0, height: -10 * s); bs.set()
  rgb(0x4F46E5).setFill(); base.fill()
  NSGraphicsContext.restoreGraphicsState()
  NSGradient(colors: [rgb(0x6366F1), rgb(0x7C3AED), rgb(0xC026D3)], atLocations: [0, 0.6, 1], colorSpace: .sRGB)!.draw(in: base, angle: -50)
  // 顶部高光
  NSGraphicsContext.saveGraphicsState()
  base.addClip()
  NSGradient(starting: NSColor(white: 1, alpha: 0.22), ending: NSColor(white: 1, alpha: 0))!.draw(fromCenter: p(330, 180), radius: 0, toCenter: p(330, 180), radius: 620 * s, options: [])
  NSGraphicsContext.restoreGraphicsState()

  // 后面一块半透明画板，表示多画板
  rgb(0xFFFFFF, 0.28).setFill(); round(r(300, 230, 480, 380), 44).fill()

  // 主画板：白底 + 投影
  let board = r(230, 300, 480, 400)
  NSGraphicsContext.saveGraphicsState()
  let sh = NSShadow(); sh.shadowColor = rgb(0x2E1065, 0.45); sh.shadowBlurRadius = 50 * s; sh.shadowOffset = NSSize(width: 0, height: -24 * s); sh.set()
  NSColor.white.setFill(); round(board, 44).fill()
  NSGraphicsContext.restoreGraphicsState()

  // 画板内容：顶栏、头像圆、两行文字
  rgb(0xEEF0FF).setFill(); round(r(230, 300, 480, 90), 44).fill(); NSRect(x: board.minX, y: r(0, 350, 0, 40).minY, width: board.width, height: 40 * s).fill()
  rgb(0x7C3AED).setFill(); NSBezierPath(ovalIn: r(280, 440, 96, 96)).fill()
  rgb(0xD4D7E5).setFill()
  round(r(404, 452, 240, 26), 13).fill()
  round(r(404, 498, 170, 26), 13).fill()

  // 被选中的按钮：实心块 + 选中框 + 四个控制点
  rgb(0x6366F1).setFill(); round(r(280, 578, 260, 72), 20).fill()
  let sel = r(264, 562, 292, 104)
  let path = NSBezierPath(rect: sel); path.lineWidth = 6 * s; rgb(0x0EA5E9).setStroke(); path.stroke()
  for c in [NSPoint(x: sel.minX, y: sel.minY), NSPoint(x: sel.maxX, y: sel.minY), NSPoint(x: sel.minX, y: sel.maxY), NSPoint(x: sel.maxX, y: sel.maxY)] {
    let h = NSRect(x: c.x - 16 * s, y: c.y - 16 * s, width: 32 * s, height: 32 * s)
    NSColor.white.setFill(); NSBezierPath(rect: h).fill()
    let hb = NSBezierPath(rect: h); hb.lineWidth = 6 * s; hb.stroke()
  }

  // 鼠标指针：黑底白边
  let cur = NSBezierPath()
  let pts: [(CGFloat, CGFloat)] = [(548, 560), (548, 790), (604, 736), (644, 828), (690, 808), (650, 718), (728, 712)]
  cur.move(to: p(pts[0].0, pts[0].1)); for q in pts.dropFirst() { cur.line(to: p(q.0, q.1)) }; cur.close()
  cur.lineJoinStyle = .round
  NSGraphicsContext.saveGraphicsState()
  let cs = NSShadow(); cs.shadowColor = NSColor(white: 0, alpha: 0.35); cs.shadowBlurRadius = 18 * s; cs.shadowOffset = NSSize(width: 0, height: -8 * s); cs.set()
  rgb(0x111827).setFill(); cur.fill()
  NSGraphicsContext.restoreGraphicsState()
  cur.lineWidth = 16 * s; NSColor.white.setStroke(); cur.stroke()
  rgb(0x111827).setFill(); cur.fill()

  NSGraphicsContext.restoreGraphicsState()
  return rep.representation(using: .png, properties: [:])!
}

for (size, scale) in [(16, 1), (16, 2), (32, 1), (32, 2), (128, 1), (128, 2), (256, 1), (256, 2), (512, 1), (512, 2)] {
  let name = scale == 1 ? "icon_\(size)x\(size).png" : "icon_\(size)x\(size)@2x.png"
  try! draw(size * scale).write(to: URL(fileURLWithPath: "\(out)/\(name)"))
}
