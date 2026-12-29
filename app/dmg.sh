#!/bin/sh
# 打安装包 dist/DesignBoard-<版本>.dmg：先 build.sh，再连同 /Applications 快捷方式装进 dmg
# 用法：
#   sh app/dmg.sh                                           # 未签名本地安装包
#   SIGN_ID="Developer ID Application: Your Name (TEAMID)" sh app/dmg.sh   # 签名（配置了公证凭据时自动公证）
set -e
cd "$(dirname "$0")"
sh build.sh
APP="$HOME/Applications/Design Board.app"
# 可选：传 SIGN_ID 启用 Developer ID 签名（hardened runtime，公证要求）；app 里只有 launch 一个可执行文件
if [ -n "$SIGN_ID" ]; then
  codesign --force --options runtime --timestamp -s "$SIGN_ID" "$APP"
  codesign --verify --strict "$APP"
fi
VER="$(date +%Y%m%d)-$(git -C .. rev-parse --short HEAD)"
STAGE=$(mktemp -d)
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
mkdir -p ../dist
OUT="../dist/DesignBoard-$VER.dmg"
rm -f "$OUT"
hdiutil create -volname "Design Board" -srcfolder "$STAGE" -format UDZO -ov "$OUT" >/dev/null
rm -rf "$STAGE"
if [ -n "$SIGN_ID" ]; then
  codesign --force --timestamp -s "$SIGN_ID" "$OUT"
  # 公证：先运行一次 xcrun notarytool store-credentials design-board 存好凭据；没存就跳过（别人首次打开要右键→打开）
  if xcrun notarytool history --keychain-profile "${NOTARY_PROFILE:-design-board}" >/dev/null 2>&1; then
    xcrun notarytool submit "$OUT" --keychain-profile "${NOTARY_PROFILE:-design-board}" --wait
    xcrun stapler staple "$OUT"
  else
    echo "未配置公证凭据，跳过公证"
  fi
else
  echo "未设置 SIGN_ID，跳过签名与公证（传 SIGN_ID=\"Developer ID Application: ...\" 可启用）"
fi
echo "已生成 $(cd ../dist && pwd)/$(basename "$OUT")"
