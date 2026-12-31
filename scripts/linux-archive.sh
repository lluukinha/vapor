#!/bin/sh
# Assemble the upstream Linux x86-64 download after npm run dist:linux64.
set -eu
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
id=$(node -p "require('./package.json').build.appId")
desktop="packaging/linux/$id.desktop"
metadata="packaging/linux/$id.metainfo.xml"
test -x dist/my-tv/my-tv
grep -Fq "<release version=\"$version\"" "$metadata" || {
  echo "Update the AppStream release for $version first." >&2
  exit 1
}
desktop-file-validate "$desktop"
appstreamcli validate --no-net --strict "$metadata"
share=dist/my-tv/share
install -Dm644 LICENSE "$share/licenses/$id/LICENSE"
install -Dm644 "$desktop" "$share/applications/$id.desktop"
install -Dm644 "$metadata" "$share/metainfo/$id.metainfo.xml"
for size in 64 128 256 512; do
  dir="${size}x${size}"
  install -Dm644 "build/icons/$dir.png" "$share/icons/hicolor/$dir/apps/$id.png"
done
cd dist
archive="my-tv-$version-linux-x86_64.tar.gz"
tar --owner=0 --group=0 --mode='go-w' --exclude=my-tv/resources/app-update.yml --exclude=my-tv/add-to-steam.sh \
  --exclude=my-tv/steam-artwork -czf "$archive" my-tv
sha256sum "$archive" > "$archive.sha256"
sha256sum -c "$archive.sha256"
