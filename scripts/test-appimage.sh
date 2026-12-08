#!/usr/bin/env bash
# MacroCode — yayın öncesi AppImage test akışı.
#
# Paketlenmiş (release) AppImage'i üretir, repodaki `bundles/` klasörüne
# toplar ve uygulamayı GERÇEKTEN çalıştırarak doğrular. Amaç: yeni sürümü
# GitHub Release'e göndermeden önce paketin boot edip oturum veritabanına
# yazdığını görmek (ACL/capability hataları yalnızca paket çalışırken ortaya çıkar).
#
# Kullanım:
#   bash scripts/test-appimage.sh                    # derle + çalıştır + doğrula
#   bash scripts/test-appimage.sh --skip-install      # node_modules hazırsa npm ci atla
#   bash scripts/test-appimage.sh --no-run            # yalnızca üret (çalıştırma)
#   SMOKE_RUN_SECONDS=30 bash scripts/test-appimage.sh  # çalışma süresi (varsayılan 15)
#
# Notlar:
#   • AppImage `--appimage-extract-and-run` ile çalıştırılır → libfuse2 gerekmez.
#   • Grafik ortamı için `xvfb-run` kullanılır (CI "smoke" işi gibi).
#   • Oturum veritabanı yedeklenir ve geri yüklenir — veri kaybı olmaz.
#   • `TAURI_SIGNING_PRIVATE_KEY` tanımlıysa derleme sürüm akışıyla aynı
#     olur (.sig dosyaları üretilir); tanımlı değilse updater artifact'ları
#     kapatılarak imzasız paket üretilir.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SKIP_INSTALL=0
NO_RUN=0
RUN_SECONDS="${SMOKE_RUN_SECONDS:-15}"

usage() {
  cat <<'EOF'
MacroCode — yayın öncesi AppImage test akışı.

Kullanım:
  bash scripts/test-appimage.sh                    # derle + çalıştır + doğrula
  bash scripts/test-appimage.sh --skip-install     # node_modules hazırsa npm ci atla
  bash scripts/test-appimage.sh --no-run           # yalnızca üret (çalıştırma)
  SMOKE_RUN_SECONDS=30 bash scripts/test-appimage.sh   # çalışma süresi (varsayılan 15)

Çıktı: bundles/ altında MacroCode_<sürüm>_amd64.AppImage + SHA256SUMS
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-install)
      SKIP_INSTALL=1
      shift
      ;;
    --no-run)
      NO_RUN=1
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      echo "hata: bilinmeyen argüman: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

log() { printf '\033[36m[test-appimage]\033[0m %s\n' "$*"; }
fail() { printf '\033[31m[test-appimage] BAŞARISIZ:\033[0m %s\n' "$*" >&2; exit 1; }

VERSION="$(sed -nE 's/.*"version": *"([^"]+)".*/\1/p' src-tauri/tauri.conf.json | head -n1)"
BUNDLE_DIR="src-tauri/target/release/bundle"

# pkg-config ile sistem bağımlılıklarını erkenden kontrol et (build-linux.sh ile aynı).
if command -v pkg-config >/dev/null 2>&1; then
  missing=()
  for dep in webkit2gtk-4.1 gtk+-3.0 librsvg-2.0 dbus-1; do
    pkg-config --exists "$dep" || missing+=("$dep")
  done
  if [[ ${#missing[@]} -gt 0 ]]; then
    fail "eksik sistem bağımlılıkları: ${missing[*]}
  Debian/Ubuntu: sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libssl-dev libdbus-1-dev build-essential
  Fedora:        sudo dnf install webkit2gtk4.1-devel gtk3-devel librsvg2-devel openssl-devel dbus-devel
  Arch:          sudo pacman -S webkit2gtk-4.1 gtk3 librsvg openssl dbus base-devel"
  fi
else
  log "UYARI: pkg-config yok — sistem bağımlılıkları önceden kontrol edilemedi"
fi

if [[ $NO_RUN -eq 0 ]]; then
  if ! command -v xvfb-run >/dev/null 2>&1; then
    fail "xvfb-run bulunamadı — AppImage çalıştırmak için gerekli (Arch: sudo pacman -S xorg-server-xvfb · Debian/Ubuntu: sudo apt install xvfb).
  Yalnızca paket üretmek istiyorsan: bash scripts/test-appimage.sh --no-run"
  fi
  command -v sqlite3 >/dev/null 2>&1 || log "UYARI: sqlite3 yok — yalnızca dosya varlığı doğrulacak"
else
  log "--no-run: AppImage yalnızca üretilecek, çalıştırılmayacak"
fi

# Imzalama: CI sürüm akışında `TAURI_SIGNING_PRIVATE_KEY` secret olarak gelir.
# Yerel testte anahtar yoksa `createUpdaterArtifacts` kapatılır — aksi halde
# Tauri imzasız .sig üretmeye çalışıp hata verir.
EXTRA_CONFIG_ARGS=()
SIGN_CONFIG=""
cleanup() { if [[ -n "${SIGN_CONFIG:-}" ]]; then rm -f "$SIGN_CONFIG"; fi; }
trap cleanup EXIT

if [[ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]]; then
  log "TAURI_SIGNING_PRIVATE_KEY tanımlı değil — test derlemesinde updater artifact'ları kapatılıyor"
  SIGN_CONFIG="$(mktemp --suffix=.json)"
  printf '%s\n' '{"bundle":{"createUpdaterArtifacts":false}}' >"$SIGN_CONFIG"
  EXTRA_CONFIG_ARGS=(--config "$SIGN_CONFIG")
fi

if [[ $SKIP_INSTALL -eq 0 ]]; then
  log "bağımlılıklar kuruluyor (npm ci)…"
  npm ci
fi

log "ön yüz derleniyor (npm run build)…"
npm run build

log "release AppImage derleniyor: MacroCode ${VERSION:-?} (birkaç dakika sürebilir)…"
npm run tauri build -- --bundles appimage "${EXTRA_CONFIG_ARGS[@]}"

log "AppImage bundles/ altına toplanıyor…"
mkdir -p bundles
# Tauri, AppImage yanında `MacroCode.AppDir/` dizinini de bırakır —
# yalnızca dosyalar (AppImage + varsa .sig) toplanır.
shopt -s nullglob
files=()
for f in "$BUNDLE_DIR"/appimage/*; do
  if [ -f "$f" ]; then files+=("$f"); fi
done
shopt -u nullglob
if [[ ${#files[@]} -eq 0 ]]; then
  fail "appimage paketi bulunamadı ($BUNDLE_DIR/appimage)"
fi
cp -f "${files[@]}" bundles/
chmod +x bundles/*.AppImage 2>/dev/null || true

log "SHA256SUMS üretiliyor…"
(
  cd bundles
  rm -f SHA256SUMS
  sha256sum -- * >SHA256SUMS
)

log "toplanan dosyalar:"
ls -lh bundles

if [[ $NO_RUN -eq 1 ]]; then
  log "TAMAM ✓ — AppImage üretildi (çalıştırma atlandı)"
  exit 0
fi

# ---- AppImage çalıştırma + doğrulama (smoke-test.sh deseni) ----
APP_ID="com.macrocode.app"
DATA_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/$APP_ID"
DB="$DATA_DIR/sessions.db"
BACKUP_DIR="$(mktemp -d)"
HAD_DB=0

restore_db() {
  if [[ $HAD_DB -eq 1 && -f "$BACKUP_DIR/sessions.db" ]]; then
    mkdir -p "$DATA_DIR"
    cp -f "$BACKUP_DIR/sessions.db" "$DB" 2>/dev/null || true
    [ -f "$BACKUP_DIR/sessions.db-wal" ] && cp -f "$BACKUP_DIR/sessions.db-wal" "$DB-wal" || true
    [ -f "$BACKUP_DIR/sessions.db-shm" ] && cp -f "$BACKUP_DIR/sessions.db-shm" "$DB-shm" || true
  elif [[ $HAD_DB -eq 0 ]]; then
    # Test öncesi veritabanı yoktu — test sırasında oluşan dosyayı kaldır.
    rm -f "$DB" "$DB-wal" "$DB-shm"
  fi
  rm -rf "$BACKUP_DIR"
}
trap 'cleanup; restore_db' EXIT

log "veritabanı yedekleniyor…"
if [ -f "$DB" ]; then
  HAD_DB=1
  cp -f "$DB" "$BACKUP_DIR/sessions.db"
  [ -f "$DB-wal" ] && cp -f "$DB-wal" "$BACKUP_DIR/sessions.db-wal" || true
  [ -f "$DB-shm" ] && cp -f "$DB-shm" "$BACKUP_DIR/sessions.db-shm" || true
fi

# Test öncesi DB'yi kaldır: "en az 2 satır yazıldı" doğrulaması paketin
# kendi yazdığı satırlara baksın (eski veriyle karışmasın).
rm -f "$DB" "$DB-wal" "$DB-shm"

shopt -s nullglob
APPIMAGE="$(ls -t bundles/*.AppImage 2>/dev/null | head -n1)"
shopt -u nullglob
[ -n "$APPIMAGE" ] || fail "bundles/ altında .AppImage yok"

log "çalıştırılıyor ($RUN_SECONDS sn): $APPIMAGE"
set +e
# CI "smoke" işindeki env'ler: GPU'suz ortamda WebKit çökmesin.
WEBKIT_DISABLE_DMABUF_RENDERER=1 \
WEBKIT_DISABLE_COMPOSITING_MODE=1 \
RUST_BACKTRACE=1 \
xvfb-run -a timeout -k 5 "$RUN_SECONDS" "$PWD/$APPIMAGE" --appimage-extract-and-run \
  >"$BACKUP_DIR/app.log" 2>&1
APP_RC=$?
set -e
# 0 = çıkış, 124 = timeout (beklenen), 137 = TERM yok sayıp SIGKILL (hâlâ sağlıklı).
if [ "$APP_RC" != "0" ] && [ "$APP_RC" != "124" ] && [ "$APP_RC" != "137" ]; then
  tail -50 "$BACKUP_DIR/app.log" >&2
  fail "AppImage beklenmeyen şekilde sonlandı (rc=$APP_RC)"
fi
if grep -qiE "panicked|thread .* panicked" "$BACKUP_DIR/app.log"; then
  tail -50 "$BACKUP_DIR/app.log" >&2
  fail "AppImage panic ile sonlandı"
fi

log "doğrulama: $DATA_DIR/sessions.db"
if [ ! -f "$DB" ]; then
  ls -la "$DATA_DIR" 2>/dev/null || echo "DATA_DIR yok" >&2
  tail -50 "$BACKUP_DIR/app.log" >&2
  fail "paket çalıştı ama oturum veritabanı oluşmadı"
fi

if command -v sqlite3 >/dev/null 2>&1; then
  ROWS="$(sqlite3 "$DB" "select count(*) from sessions;" 2>/dev/null || echo 0)"
  TABLES="$(sqlite3 "$DB" "select count(*) from sqlite_master where type='table' and name in ('sessions','audit_log','pending_approvals');" 2>/dev/null || echo 0)"
  [ "$TABLES" = "3" ] || { tail -50 "$BACKUP_DIR/app.log" >&2; fail "beklenen tablolar eksik (bulunan: $TABLES/3) — migration çalışmamış"; }
  [ "$ROWS" -ge 2 ] || { tail -50 "$BACKUP_DIR/app.log" >&2; fail "sessions tablosuna yazılmadı (satır: $ROWS, beklenen >= 2) → ACL/yazma izni eksik"; }
  log "OK: $ROWS satır yazıldı, 3 tablo mevcut"
fi

SHA="$(grep -o '^[a-f0-9]\{64\}' bundles/SHA256SUMS | head -n1)"
echo
log "BAŞARILI ✓ — paket çalıştı ve doğrulandı:"
echo "  AppImage : $APPIMAGE"
echo "  SHA256   : ${SHA:0:16}… (tam liste: bundles/SHA256SUMS)"
echo "  Test etmek için: $PWD/$APPIMAGE"