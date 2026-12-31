#!/bin/sh
# minnow.app을 만든다. macOS 알림은 .app으로 묶고 서명한 앱에서만 나온다.
#   scripts/bundle-mac.sh && open target/release/minnow.app
set -eu
cd "$(dirname "$0")/.."
python3 scripts/build-release.py
version=$(sed -n 's/^version = "\(.*\)"/\1/p' app/Cargo.toml | head -1)
app=target/release/minnow.app
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
# 데몬과 명령도 같은 폴더에 있어야 창이 찾는다.
cp target/release/minnow target/release/minnow-app "$app/Contents/MacOS/"
cp app/icons/icon.icns "$app/Contents/Resources/"
cat > "$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>dev.minnow.app</string>
  <key>CFBundleName</key><string>minnow</string>
  <key>CFBundleExecutable</key><string>minnow-app</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
EOF
# 개발자 인증서 없이 이 Mac에서 쓰는 서명. 인증서가 있으면 SIGN에 이름을 넣는다.
codesign --force --sign "${SIGN:--}" "$app/Contents/MacOS/minnow"
codesign --force --sign "${SIGN:--}" "$app"
echo "$app"
# 나눠 줄 dmg. 열어서 응용 프로그램 폴더로 끌어다 놓는다.
stage=$(mktemp -d)
cp -R "$app" "$stage/"
ln -s /Applications "$stage/Applications"
mkdir -p dist
dmg="dist/minnow-$version-mac-$(uname -m).dmg"
hdiutil create -volname minnow -srcfolder "$stage" -ov -format UDZO "$dmg"
rm -rf "$stage"
echo "$dmg"
# 더블클릭으로 /Applications에 설치되고 CLI를 /usr/local/bin에 등록하는 pkg.
scripts_dir=$(mktemp -d)
cat > "$scripts_dir/postinstall" <<'POSTINSTALL'
#!/bin/sh
mkdir -p /usr/local/bin
ln -sf /Applications/minnow.app/Contents/MacOS/minnow /usr/local/bin/minnow
# 앱의 주인을 쓰는 사람으로 바꿔 암호 없이 업데이트되게 한다.
user=$(stat -f %Su /dev/console)
case "$user" in
  ''|root|loginwindow|_mbsetupuser) ;;
  *) chown -R "$user" /Applications/minnow.app || true ;;
esac
exit 0
POSTINSTALL
chmod +x "$scripts_dir/postinstall"
pkg="dist/minnow-$version-mac-$(uname -m).pkg"
pkgbuild --component "$app" --install-location /Applications \
  --identifier dev.minnow.app --version "$version" \
  --scripts "$scripts_dir" "$pkg"
rm -rf "$scripts_dir"
echo "$pkg"
