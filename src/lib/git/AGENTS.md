Git iş mantığı katmanı: Tauri komut sarmalayıcıları, status/diff ayrıştırma, commit mesajı üretimi ve güvenlik politikası.

Bileşenler doğrudan invoke yapmaz, bu katmanı kullanır. Force-push ve credential saklama yapılmaz; mutasyon işlemleri kullanıcı onayına bağlıdır.
