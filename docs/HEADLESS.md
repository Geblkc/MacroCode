# MacroCode Headless CLI

MacroCode'un aynı agent motorunu GUI, Tauri veya kullanıcı etkileşimi
gerektirmeden çalıştıran Node tabanlı headless CLI'sı. Benchmark/harness
çalıştırıcıları ve container içi otomasyon için tasarlanmıştır.

- Tek komutla görev alır, onay beklemeden (`--auto-approve`) bitirir.
- Yalnızca verilen model endpoint'ine (proxy) ağ isteği yapar.
- API anahtarı yalnızca ortam değişkeninden (veya config dosyasındaki env
  adından) okunur; komut satırında düz metin verilmez.
- Tanımlı çıkış kodlarıyla sonlanır.

## Kapsam

Headless CLI ilk sürümde yalnızca çekirdek araçları destekler:

| Araç | Açıklama |
|---|---|
| `read_file`, `list_dir` | Workspace içi dosya okuma/listeleme (sayfalı) |
| `grep`, `glob` | İçerik ve dosya adı arama |
| `write_file` | Yeni dosya oluşturma (create-only) |
| `edit_file`, `propose_patch` | Arama-değiştirme / dosya yazma yamaları |
| `exec`, `exec_readonly` | Komut çalıştırma (`shell: false`, süreç ağacı sonlandırmalı) |

Kapsam dışı: MCP, ACP, LSP, ekip/alt-agent (`delegate`, `subagent`,
`team_task`), snapshot, oturum geçmişi/SQLite, updater, models.dev kataloğu.

## Kurulum

### Kaynaktan

```bash
git checkout v1.4.6          # sürüm sabitleme (veya güncel sürüm etiketi)
npm ci                       # lockfile üzerinden bağımlılıklar
npm run build:cli            # src/cli/main.ts → dist-cli/macrocode.js
node dist-cli/macrocode.js --help
```

`package.json` içinde `bin.macrocode` tanımlıdır; paket global kurulumla
(`npm link` / `npm i -g .`) `macrocode` komutu olarak da çağrılabilir.

### Container imajı

```bash
npm ci
npm run build:cli
docker build -f Dockerfile.headless -t macrocode-headless:1.4.6 .
docker run --rm \
  -v "$PWD:/workspace" -w /workspace \
  -e MACROCODE_API_KEY="$MACROCODE_API_KEY" \
  macrocode-headless:1.4.6 \
  --prompt "Görevi tamamla" \
  --provider openai \
  --api-format openai-chat \
  --base-url "$PROXY_URL/v1" \
  --model "$MODEL" \
  --auto-approve
```

İmaj `node:22-bookworm-slim` tabanlıdır; WebKitGTK, GTK, Xvfb veya Rust
içermez. Root olmayan kullanıcıyla çalışır, çalışma dizini `/workspace`'tir.

## Kullanım

```bash
macrocode \
  --prompt "Görevi tamamla" \
  --workspace /workspace \
  --provider openai \
  --api-format openai-chat \
  --base-url http://proxy:8080/v1 \
  --model model-adi \
  --context-window 128000 \
  --max-output-tokens 32768 \
  --auto-approve \
  --max-steps 100
```

### Bayraklar

| Bayrak | Açıklama |
|---|---|
| `--prompt "<metin>"` | Görev metni |
| `--prompt-file <dosya>` | Görevi dosyadan oku |
| (stdin) | `--prompt`/`--prompt-file` yoksa ve stdin TTY değilse görev stdin'den okunur |
| `--workspace <dizin>` | Workspace kökü (varsayılan: çalışma dizini) |
| `--provider <ad>` | `openai` \| `anthropic` \| `gemini` |
| `--api-format <biçim>` | `openai-chat` \| `anthropic-messages` \| `gemini` |
| `--base-url <url>` | Model endpoint'i / proxy taban URL'si (zorunlu) |
| `--model <ad>` | Model kimliği (zorunlu) |
| `--api-key-env <ad>` | API anahtarını taşıyan ortam değişkeni (varsayılan `MACROCODE_API_KEY`) |
| `--config <dosya>` | JSON yapılandırma dosyası |
| `--context-window <n>` | Bağlam penceresi üst ayarı |
| `--max-output-tokens <n>` | Azami çıktı token'ı üst ayarı |
| `--auto-approve` | Onay gerektiren araçları otomatik onayla (container kullanımı) |
| `--max-steps <n>` | Adım bütçesi (varsayılan 100) |
| `--mode <build\|plan\|ask>` | Agent modu (varsayılan `build`) |
| `--json` | Olayları JSONL olarak stdout'a akıt |
| `--offline` | Yalnızca model endpoint'i (varsayılan; kapatılamaz) |
| `--help`, `-h` | Yardım |
| `--version` | Sürüm |

`--api-key <değer>` **desteklenmez** (düz metin anahtar komut satırına
yazılmaz; süreç listesinde görünür).

### Ortam değişkenleri

| Değişken | Açıklama |
|---|---|
| `MACROCODE_API_KEY` | API anahtarı (veya `--api-key-env` ile başka bir ad) |
| `MACROCODE_BASE_URL` | Proxy/model endpoint taban URL'si |
| `MACROCODE_MODEL` | Model kimliği |
| `MACROCODE_PROVIDER` | `openai` \| `anthropic` \| `gemini` |
| `MACROCODE_API_FORMAT` | API biçimi |
| `MACROCODE_WORKSPACE` | Workspace kökü |
| `MACROCODE_CONTEXT_WINDOW` | Bağlam penceresi |
| `MACROCODE_MAX_OUTPUT_TOKENS` | Azami çıktı token'ı |
| `MACROCODE_MAX_STEPS` | Adım bütçesi |

Öncelik sırası: **CLI bayrağı > ortam değişkeni > config dosyası > varsayılan.**

### Config dosyası

```json
{
  "provider": "openai",
  "apiFormat": "openai-chat",
  "baseUrl": "http://proxy:8080/v1",
  "model": "model-adi",
  "apiKeyEnv": "MACROCODE_API_KEY",
  "limits": {
    "contextWindow": 128000,
    "maxOutputTokens": 32768
  },
  "offline": true,
  "maxSteps": 100
}
```

`--config macrocode.json` ile yüklenir. API anahtarının kendisi dosyada
tutulmaz; yalnızca onu taşıyan ortam değişkeninin adı (`apiKeyEnv`) yazılır.

## Onay davranışı

- `--auto-approve` **verilmezse** onay gerektiren ilk araç isteğinde
  (dosya yazma, komut çalıştırma, yama) CLI beklemeden durur, isteği
  stderr'e yazar ve çıkış kodu **4** ile sonlanır. Araç çalıştırılmaz.
- `--auto-approve` verilirse onay gerektiren araçlar otomatik onaylanır.
  Workspace dışı yazma, bloklu dosya/dizin erişimi ve `rm` gibi sert
  kilitler bu bayrakla da açılmaz.
- Salt-okunur araçlar (`read_file`, `list_dir`, `grep`, `glob`) onay
  gerektirmez.

## Limit önceliği

Bağlam penceresi ve azami çıktı token'ı için çözümleme sırası:

1. Açık değer (`--context-window` / `--max-output-tokens`, env, config)
2. Kullanıcı model kaydı
3. Canlı/model kataloğu değeri
4. Varsayılan

Bilinmeyen model varsayılanları: **128.000 bağlam penceresi**, **8.192 azami
çıktı token'ı**. Çıktı limiti açıkça verildiğinde aynen istek gövdesine yazılır
(eski 16k kırpması kaldırıldı); yalnızca güvenlik amacıyla çok yüksek bir tavan
(2.000.000) uygulanır.

## Ağ politikası

- Headless CLI **varsayılan olarak çevrimdışıdır**: yalnızca `--base-url`
  origin'ine istek gider.
- Başka bir hosta/origine istek atılmaz; yönlendirme (3xx) yanıtları hata
  sayılır ve ikinci istek oluşmaz.
- API anahtarı yalnızca aynı origin'e gönderilir.
- models.dev, canlı model listesi, güncelleme kontrolü, MCP ve git remote
  çağrıları CLI paketinde bulunmaz.

### Proxy örnekleri

API biçimi başına eklenen yol:

| API biçimi | `--base-url` | İstek URL'si |
|---|---|---|
| `openai-chat` | `http://proxy:8080/v1` | `http://proxy:8080/v1/chat/completions` |
| `openai-chat` | `http://proxy:8080/v1/chat/completions` | aynen |
| `anthropic-messages` | `http://proxy:8080/v1` | `http://proxy:8080/v1/messages` |
| `anthropic-messages` | `http://proxy:8080` | `http://proxy:8080/v1/messages` |
| `gemini` | `http://proxy:8080` | `http://proxy:8080/v1beta/models/<model>:streamGenerateContent?key=…&alt=sse` |
| `gemini` | `http://proxy:8080/v1beta` | aynı biçim `/v1beta` korunarak |

Anthropic akışı masaüstünde olduğu gibi `stream_anthropic` köprüsünü değil,
doğrudan `fetch` yolunu kullanır (`fetchImpl` enjeksiyonu). Rust köprüsü
yalnızca Tauri'de devreye girer.

## Çıktı ve çıkış kodları

- Final asistan yanıtı **stdout**'a yazılır.
- Araç günlükleri, uyarılar ve hatalar **stderr**'e gider.
- `--json` modunda olaylar stdout'a JSONL olarak akar (son satır
  `{"type":"result","text":"..."}`).

| Kod | Anlam |
|---|---|
| `0` | Başarılı final yanıtı |
| `1` | Model/API/ağ hatası veya araç hatasıyla tamamlanamama |
| `2` | Geçersiz argüman/config |
| `3` | `--max-steps` sınırına ulaşılması |
| `4` | Onay politikası nedeniyle güvenlik dışı araç isteği |
| `130` | Kullanıcı interrupt'ı (`SIGINT`/`SIGTERM`) |

`SIGINT`/`SIGTERM` aktif agent'ı ve çocuk süreçleri iptal eder.

## Sürüm sabitleme

- Kaynak: `git checkout v1.4.6` (veya yeni sürüm etiketi).
- Node bağımlılıkları: `npm ci` (yalnızca `package-lock.json` üzerinden).
- Docker imajı: `macrocode-headless:1.4.6` etiketi; CI'da yayımlanan imajlar
  için digest (`image@sha256:…`) kullanımı önerilir.

## Sorun giderme

- **`--base-url veya MACROCODE_BASE_URL gerekli` / `--model ... gerekli`**:
  zorunlu alanlar eksik; bayrak, env veya config geçin.
- **`API anahtarı eksik: MACROCODE_API_KEY`**: anahtarı ortam değişkeniyle
  sağlayın (veya `--api-key-env` ile başka bir değişken adı verin).
- **Çıkış kodu 2**: argüman/config hatası; stderr'deki `✗` satırına bakın.
- **Çıkış kodu 4**: `--auto-approve` verilmeden onay gerektiren araç istendi.
- **Yönlendirme hatası / ağ politikası**: hedef URL farklı bir hosta
  yönlendiriyor; proxy'yi doğrudan `--base-url` olarak verin.
- **`Tauri komutu headless CLI'da kullanılamaz`**: CLI paketinde masaüstüne
  özgü bir yol çağrıldı; bu bir hatadır, kapsam dışı özellikleri kullanmayın.
