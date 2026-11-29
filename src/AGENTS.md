React frontend'in giriş noktası (`main.tsx`, `App.tsx`) ve tüm istemci kodu: `components/`, `hooks/`, `lib/`, `store/`, `styles/`, `types/`.

Tailwind yok, stiller elle yazılmış CSS. Uzun mantık `lib/` veya `hooks/` içinde tutulur, bileşenler sunuma odaklanır. Testler ilgili dosyanın yanında `*.test.ts(x)` olarak durur; UI metinleri sabit yazılmaz, `lib/i18n` üzerinden gelir.
