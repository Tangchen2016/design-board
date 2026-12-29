#!/bin/sh
# 打包 ~/Applications/Design Board.app：原生外壳 + 自己的图标
# 用法：pnpm app（或 sh app/build.sh）
set -e
APP="$HOME/Applications/Design Board.app"
cd "$(dirname "$0")"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Design Board</string>
  <key>CFBundleIdentifier</key><string>local.mine.design-board</string>
  <key>CFBundleExecutable</key><string>launch</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
EOF

swiftc -O main.swift shot.swift runtime.swift splash.swift -o "$APP/Contents/MacOS/launch"

# 工具打进 app：编译好的页面 + 打成单文件的服务 + dboard/skill/模板；不带 node_modules，Node 首次启动再下载
T="$APP/Contents/Resources/tool"
cd ..
NODE_OPTIONS=--no-warnings=ExperimentalWarning npx vite build --logLevel warn
npx esbuild serve.ts --bundle --platform=node --format=esm --target=node22 --log-level=warning --outfile=app/.cache/server.mjs
npm run --silent ops
cd app
rm -rf "$T" && mkdir -p "$T"
cp -R .cache/web .cache/server.mjs .cache/ops.mjs ../bin ../skill ../template "$T/"
echo "$(date +%s)-$(git -C .. rev-parse --short HEAD 2>/dev/null)" > "$T/.version"
rm -rf /tmp/design-board.iconset
swift icon.swift /tmp/design-board.iconset
iconutil -c icns /tmp/design-board.iconset -o icon.icns
cp icon.icns "$APP/Contents/Resources/icon.icns"

# 让 Finder / Dock 重新读图标
touch "$APP"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP"
echo "已更新 $APP"
