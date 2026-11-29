GitHub Actions iş akışları: `ci.yml` (test/lint/build), `codeql.yml` (güvenlik taraması), `release.yml` (paketleme ve yayın).

Workflow değişiklikleri sürüm dağıtımını etkiler; özellikle `release.yml` üzerinde çalışırken imzalama ve secrets kullanımına dikkat et, değişiklikleri yerel testlerle doğrula.
