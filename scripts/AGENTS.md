Kabuk betikleri: Linux paketleme (`build-linux.sh`), gizli bilgi taraması (`check-secrets.sh`), sürüm yayını (`release.sh`), duman testi (`smoke-test.sh`) ve yayın öncesi AppImage testi (`test-appimage.sh`).

Betikler depo kökünden `bash scripts/<ad>.sh` ile çağrılır. Sürüm veya paketleme betiklerinde değişiklik yaparken CI iş akışlarıyla (`release.yml`) uyumu koru; betiklere asla API anahtarı veya secret yazma.
