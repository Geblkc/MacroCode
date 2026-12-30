<div align="center">
  <img src="public/macrocode-logo.svg" width="110" alt="MacroCode logo" />
  <h1>MacroCode</h1>
  <p><strong>Açık kaynaklı kodlama ajanı — kendi anahtarını getir, verilerin sende kalsın.</strong></p>
  <p>
    <a href="https://github.com/Geblkc/MacroCode/releases"><img src="https://img.shields.io/github/v/release/Geblkc/MacroCode?label=release&color=0a7ea4" alt="Sürüm" /></a>
    <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-0a7ea4" alt="Platform" />
    <img src="https://img.shields.io/badge/Tauri-v2-24c8db" alt="Tauri v2" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0--only-blue.svg" alt="Lisans: GPL-2.0-only" /></a>
  </p>
  <p><a href="README.md">English</a> · <strong>Türkçe</strong> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.ru.md">Русский</a></p>
</div>

<img width="800" alt="MacroCode demosu — ajan bir projeyi okuyor, dosyaları düzenliyor ve komutlar çalıştırıyor" src="design/macrocode-demo.gif" />

<p align="center"><em>Demo (32 saniye) · <a href="design/MacroCode.mp4">MP4 olarak izle</a></em></p>

<img width="960" alt="MacroCode masaüstü uygulaması — v1.4.6 yeni oturum ekranı" src="design/MacroCode.png" />

## MacroCode nedir?

MacroCode, açık kaynaklı bir masaüstü kodlama ajanıdır. Bir proje klasörünü gösterir,
görevi düz metin olarak yazarsın; ajan kodunu okur, değişiklikler yapar ve komutlar
çalıştırır — hiçbir şey yazılmadan veya çalıştırılmadan önce onayını alır. Yerel bir
Tauri uygulaması olarak çalışır, API anahtarlarını işletim sistemi anahtar zincirinde
tutar ve doğrudan seçtiğin AI sağlayıcısıyla konuşur.

## Neler yapabilir?

- **Projen üzerinde çalışır:** dosyaları okur ve arar, kodu düzenler, shell komutları çalıştırır ve `exec_readonly` ile güvenli salt-okunur kabuk incelemesi yapar.
- **Salt okunur başlar:** `ask` yalnızca soruları yanıtlar; `plan` hiçbir şey değiştirmeden analiz eder; `build` dosya düzenleyebilir ve komut çalıştırabilir. `Shift+Tab` ile dönersin.
- **Kendi sağlayıcını ve modelini kullanırsın:** Anthropic, OpenAI, Google Gemini, Ollama, OpenRouter, DeepSeek, xAI, MiniMax, Kimi (Moonshot AI), GLM (Zhipu AI), NVIDIA ve EVREN LLM — ayrıca OpenAI uyumlu her uç nokta.
- **Çoklu çalışma alanı:** kenar çubuğu oturumları proje klasörüne göre gruplar; bir oturumu açmak kendi çalışma alanına geçer.
- **Ajan takımları:** `/team` ile takım arkadaşları ekle, isteğe bağlı yazma yetkisi ve koşu başına token/maliyet bütçesiyle paralel görev devret.
- **MCP sunucuları:** HTTP/SSE veya stdio üzerinden dış araçlar bağla; her MCP araç çağrısı onay ister.
- **Skills ve notlar:** `~/.macrocode/skills/<isim>/SKILL.md` dosyalarından yeniden kullanılabilir beceriler yükle, `/note` ile kalıcı proje notları tut.
- **Sohbete görsel ekle:** `Ctrl+V` ile yapıştır veya sürükle-bırak; isteme en fazla 4 görsel eklenir.
- **Hataları geri alır:** `/snapshot` ile proje anlık görüntüsü al, `/restore <id>` ile sonra geri yükle.
- **Yerleşik Git:** `/git` ile durum ve diff'leri gör, dosya stage et, commit at, pull ve push yap.
- **Kişiselleştir:** 5 arayüz dili (TR/EN/DE/FR/ES), yüksek kontrast modu, özel fontlar, arka planlar ve temalar.
- **Oturumlarını saklar:** konuşmayı yeniden adlandır, ara, dışa aktar, yedekle veya kopyala.
- **Tasarımı gereği gizli:** API anahtarları işletim sistemi anahtar zincirindedir; MacroCode sunucusu ya da telemetri yoktur.

## Kurulum

Platformuna uygun paketi [Releases](https://github.com/Geblkc/MacroCode/releases)
sayfasından indir (Linux `.deb` / `.rpm` / `.AppImage`, Windows `.msi` / `.exe`, macOS `.dmg`).

Ya da kaynaktan derle:

```bash
npm install
npm run tauri dev    # tam masaüstü uygulaması (Rust + Tauri araç zinciri gerekir)
npm run build        # tip kontrolü + web derlemesi
npm test             # birim testleri
```

## Headless CLI (container)

Aynı agent motoru GUI, Tauri veya Xvfb olmadan Node tabanlı bir CLI olarak da
çalışır (benchmark ve container otomasyonu için). API anahtarını ortam
değişkeninden okur, yalnızca verdiğiniz model endpoint'ine istek atar; models.dev,
updater veya başka bir servise çağrı yapmaz.

```bash
npm ci
npm run build:cli                     # → dist-cli/macrocode.js
docker build -f Dockerfile.headless -t macrocode-headless:1.4.6 .
docker run --rm \
  -v "$PWD:/workspace" -w /workspace \
  -e MACROCODE_API_KEY="$MACROCODE_API_KEY" \
  macrocode-headless:1.4.6 \
  --prompt "Görevi tamamla" \
  --provider openai --api-format openai-chat \
  --base-url "$PROXY_URL/v1" --model "$MODEL" \
  --context-window 128000 --max-output-tokens 32768 \
  --auto-approve
```

- **Biçimler:** `openai-chat`, `anthropic-messages`, `gemini` — her biri kendi
  `--base-url` proxy'nizle.
- **Çıkış kodları:** `0` başarılı, `1` hata, `2` geçersiz argüman/config,
  `3` max adım, `4` onay gerekli (`--auto-approve` yok), `130` interrupt.
- **Çıktı:** final yanıt stdout'a, araç günlükleri stderr'e; `--json` JSONL akar.

Ayrıntılı başvuru: [`docs/HEADLESS.md`](docs/HEADLESS.md) · kurulum ve sürüm
sabitleme: [`docs/INSTALL.md`](docs/INSTALL.md).

## Nasıl kullanılır?

1. **Anahtarını ekle.** `/key` yaz (veya **Ayarlar**'ı aç), sağlayıcının API anahtarını
   yapıştırıp kaydet. [Ollama](https://ollama.com) için `http://localhost:11434` gibi
   bir yerel URL yeterlidir.
2. **Modelini seç.** `/model` komutunu veya model seçiciyi kullan. Bir sağlayıcı,
   anahtarı kaydedildikten sonra listelerde görünür.
3. **Projeni aç.** Klasör seçmek için `/root` yaz (veya başlık çubuğundaki çalışma
   alanı menüsünü kullan). Projeden çıkmak için `/root off`.
4. **Modunu seç.** `/mode` — ya da giriş kutusunda `Shift+Tab` — şu sırayı döner:
   `ask` (yalnızca yanıt) → `plan` (salt okunur analiz) → `build` (dosya düzenleyebilir ve komut çalıştırabilir).
5. **Görevi ver.** İstediğini düz metin olarak yazıp Enter'a bas. Ajan projeni okur
   ve arar; her dosya değişikliğini ve komutu bir onay kartında gösterir — oradan kabul et veya reddet.
6. **Sonlandır.** Riskli işlerden önce `/snapshot` al, `/undo` ile geri al veya
   `/restore <id>` ile geri yükle, kullanımı `/tokens` ile gör, oturumu `/export` veya `/backup` ile kaydet.

Komut önerilerini görmek için `/` yaz, tüm listeyi görmek için `/help` yaz.

### Günlük komutlar

| Ne yapacaksın | Komut |
|---|---|
| API anahtarı ekle veya değiştir | `/key` |
| Sağlayıcı / model / çaba değiştir | `/provider <ad>`, `/model`, `/effort` |
| Proje klasörü aç / dosyaları ve bağlamı gör | `/root`, `/files`, `/context` |
| Kodlama modunu değiştir | `/mode`, `/build`, `/plan`, `/ask` |
| Kabuk komutlarını sınırla | `/permissions [off\|readonly\|ask\|auto]`, `/approval [mod]` |
| Takım arkadaşlarını yönet | `/team [add\|remove\|clear\|delegate]` |
| Skill yükle / proje notu düş | `/skill`, `/skill refresh`, `/note <metin>` |
| Geri yükleme noktası kaydet / geri dön | `/snapshot`, `/snapshots`, `/restore <id>` |
| Bekleyen değişikliği geri al / uygula | `/undo`, `/apply` |
| Git durumu, diff, commit… | `/git` |
| Bağlamı sıkıştır | `/compact [force]` |
| Token kullanımını ve maliyeti gör | `/tokens` |
| Konuşmayı kaydet veya kopyala | `/export`, `/backup`, `/copy` |
| Tanılama | `/log`, `/audit`, `/report`, `/perf` |
| Ekranı temizle / sıfırdan başla | `/clear`, `/reset`, `/session` |
| Tüm komutları gör | `/help` |

### Klavye kısayolları

| Tuşlar | İşlem |
|---|---|
| `Enter` | Mesajı gönder |
| `Shift+Enter` | Alt satıra geç |
| Giriş kutusunda `↑` `↓` | Komut geçmişi |
| `Shift+Tab` (giriş kutusunda) | `ask → plan → build` döngüsü (geriye: `Alt+Shift+Tab`) |
| `Ctrl+V` / sürükle-bırak | Görsel ekle |
| `Ctrl+C` (akış sırasında) | Koşuyu iptal et |
| `Ctrl+N` | Yeni oturum |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Oturumlar arası geçiş |
| `Ctrl+F` | Konuşmada ara |

## Yapılandırma ve gizlilik

- **Ayarlar:** sağlayıcılar, modeller, MCP sunucuları, sohbet davranışı, takım bütçeleri, görünüm ve dil sekmeli **Ayarlar** penceresinde.
- **Anahtar deposu:** API anahtarları işletim sistemi anahtar zincirinde tutulur (anahtar zinciri yoksa yalnızca yerel yedek) ve yapılandırdığın sağlayıcı dışında makinenden çıkmaz.
- **Onaylar:** dosya yazma ve kabuk komutları onaya tabidir; `/approval` ve `/permissions` ile politikayı sıkılaştırıp gevşetebilirsin.
- **Mobil:** ayrı ve bağımsız bir mobil yoldaş uygulama [`mobile/`](mobile/README.md) klasöründe yaşar.

## Katkı

Geliştirme kurulumu, kod kuralları ve pull request kontrol listesi için
[`CONTRIBUTING.md`](CONTRIBUTING.md) dosyasına bak. Güvenlik bildirimleri için
[`SECURITY.md`](SECURITY.md) adımlarını izle.

## Lisans

MacroCode, **GNU Genel Kamu Lisansı v2.0 yalnızca** (`GPL-2.0-only`) altındadır —
tam metin için [`LICENSE`](LICENSE) dosyasına bak.
