/**
 * Commit öncesi biçim kapıları.
 *
 * CI'da `npm run format:check`, `npm run lint` ve `cargo fmt --check` ayrı
 * adımlar; ESLint Prettier kuralı taşımadığı için elle biçimlenmiş kod lint'ten
 * geçip format kontrolünde düşüyordu. Bu hook yalnızca stage'lenen dosyalara
 * bakar, böylece commit'e giren her dosya CI kapılarından geçer.
 */
module.exports = {
  '*.{ts,tsx,js,jsx,mjs,cjs,json,md,css,html,yml,yaml}': ['prettier --write'],
  '*.{ts,tsx,js,jsx}': ['eslint --fix'],
  // cargo fmt dosya argümanı kabul etmez; tüm crate'i kontrol eder (yazmaz).
  'src-tauri/**/*.rs': [() => 'cargo fmt --check --manifest-path src-tauri/Cargo.toml'],
};
