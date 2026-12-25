<div align="center">
  <img src="public/macrocode-logo.svg" width="110" alt="MacroCode logo" />
  <h1>MacroCode</h1>
  <p><strong>Kontrol sende olan bir AI terminali — kendi anahtarını getir, verilerin sende kalsın.</strong></p>
  <p>
    <a href="https://github.com/Geblkc/MacroCode/releases"><img src="https://img.shields.io/github/v/release/Geblkc/MacroCode?label=release&color=0a7ea4" alt="Sürüm" /></a>
    <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-0a7ea4" alt="Platform" />
    <img src="https://img.shields.io/badge/Tauri-v2-24c8db" alt="Tauri v2" />
    <a href="https://github.com/Geblkc/macrocode-action"><img src="https://img.shields.io/badge/GitHub%20Action-MacroCode%20Review-0a7ea4?logo=githubactions&logoColor=white" alt="GitHub Action: MacroCode Review" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0--only-blue.svg" alt="Lisans: GPL-2.0-only" /></a>
  </p>
  <p><a href="README.md">English</a> · <strong>Türkçe</strong> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.ru.md">Русский</a></p>
</div>

<img width="960" height="540" alt="MacroCode demosu — ajan testleri çalıştırıp dosya okuyor" src="design/macrocode-en.gif" />

<p align="center">
  <strong>Demo</strong> (21 saniye) ·
  <a href="https://github.com/Geblkc/MacroCode/releases/download/v1.3.5/macrocode-en.gif">İngilizce</a> ·
  <a href="https://github.com/Geblkc/MacroCode/releases/download/v1.3.5/macrocode-tr.gif">Türkçe</a> ·
  <a href="https://github.com/Geblkc/MacroCode/releases">tüm sürümler</a>
</p>

## MacroCode nedir?

MacroCode, açık kaynaklı bir kodlama ajanı uygulamasıdır. Bir proje klasörünü
gösterir, görevi düz metin olarak yazarsın; ajan kodunu okur, değişiklikler yapar
ve komutlar çalıştırır — hiçbir şey yazılmadan veya çalıştırılmadan önce onayını alır.

## Neler yapabilir?

- **Projen üzerinde çalışır:** dosyaları okur, kodda arama yapar, dosyaları düzenler ve shell komutları çalıştırır.
- **Salt okunur başlar:** `ask` yalnızca soruları yanıtlar; `plan` hiçbir şey değiştirmeden analiz eder.
- **Kendi AI sağlayıcını ve modelini kullanırsın:** Anthropic, OpenAI, Google Gemini, Ollama, OpenRouter, DeepSeek, xAI, MiniMax, Kimi (Moonshot AI), GLM (Zhipu AI), NVIDIA ve EVREN LLM.
- **Hataları geri alır:** riskli işlerden önce proje anlık görüntüsü alır, sonra geri yüklersin.
- **Yerleşik Git:** durum ve diff'leri görür, dosya stage eder, commit atar ve uygulama içinden senkronize edersin.
- **Oturumlarını saklar:** konuşmayı istediğin zaman dışa aktarır, yedeklersin veya kopyalarsın.

## Kurulum

Platformuna uygun paketi [Releases](https://github.com/Geblkc/MacroCode/releases)
sayfasından indir (Linux `.deb` / `.rpm` / `.AppImage`, Windows `.msi` / `.exe`, macOS `.dmg`).

Ya da kaynaktan derle:

```bash
npm install
npm run tauri dev    # tam masaüstü uygulaması (Rust + Tauri araç zinciri gerekir)
npm run build        # tip kontrolü + web derlemesi
```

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
| Sağlayıcı / model değiştir | `/provider <ad>`, `/model` |
| Proje klasörü aç / dosyaları listele | `/root`, `/files` |
| Kodlama modunu değiştir | `/mode`, `/build`, `/plan`, `/ask` |
| Kabuk komutlarını sınırla | `/permissions [off\|readonly\|ask\|auto]` |
| Geri yükleme noktası kaydet / geri dön | `/snapshot`, `/snapshots`, `/restore <id>` |
| Bekleyen değişikliği geri al / uygula | `/undo`, `/apply` |
| Git durumu, diff, commit… | `/git` |
| Token kullanımını ve maliyeti gör | `/tokens` |
| Konuşmayı kaydet veya kopyala | `/export`, `/backup`, `/copy` |
| Ekranı temizle / sıfırdan başla | `/clear`, `/reset` |
| Tüm komutları gör | `/help` |

### Klavye kısayolları

| Tuşlar | İşlem |
|---|---|
| `Enter` | Mesajı gönder |
| Giriş kutusunda `↑` `↓` | Komut geçmişi |
| `Shift+Tab` (giriş kutusunda) | `ask → plan → build` döngüsü |
| `Ctrl+N` | Yeni oturum |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Oturumlar arası geçiş |
| `Ctrl+F` | Konuşmada ara |

## GitHub Actions — MacroCode Review

MacroCode ayrıca yapay zekâ destekli pull request incelemeleri için bir GitHub
Action olarak da yayınlanır. Kendi sağlayıcı anahtarını depo gizli anahtarı
(secret) olarak verirsin; Action PR diff'ini GitHub API üzerinden okur, modelinden
somut bulgular ister ve bunları satır içi inceleme yorumu olarak yayınlar. PR
kodunu hiçbir zaman checkout etmez veya çalıştırmaz; arada MacroCode sunucusu ya
da telemetri yoktur.

Action ayrı bir depoda yaşar:
**[Geblkc/macrocode-action](https://github.com/Geblkc/macrocode-action)** (GPL-2.0-only).

1. Sağlayıcı anahtarını depo gizli anahtarı olarak ekle, örneğin `ANTHROPIC_API_KEY`.
2. `.github/workflows/review.yml` dosyasını oluştur — bkz.
   [`examples/macrocode-review.yml`](examples/macrocode-review.yml):

```yaml
name: review

on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  macrocode:
    runs-on: ubuntu-latest
    steps:
      - uses: Geblkc/macrocode-action@v1
        with:
          api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          provider: anthropic
          model: claude-sonnet-4-5
```

Desteklenen sağlayıcılar: Anthropic, OpenAI, OpenRouter, DeepSeek, xAI, Gemini ve
OpenAI uyumlu her uç nokta (`custom` + `base-url`). Fork PR'ları salt okunur token
alır; action README'sinde anlatıldığı gibi `comment-mode: annotations` kullan veya
`pull_request_target` ile tetikle. Tüm girdiler, çıktılar ve maliyet kontrolleri
o depoda belgelenmiştir.

## Lisans

MacroCode, **GNU Genel Kamu Lisansı v2.0 yalnızca** (`GPL-2.0-only`) altındadır —
tam metin için [`LICENSE`](LICENSE) dosyasına bak.
