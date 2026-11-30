//! Ağ/streaming hatalarını kullanıcıya ve log'a taşıyan ortak yardımcı.
//!
//! `reqwest::Response::bytes_stream()` gövde hatalarını `Kind::Decode` ile
//! sardığı için hepsinin görünen metni "error decoding response body" olur.
//! Gerçek neden (`timeout`, `connection reset`, yarım chunked gövde) hata
//! zincirindedir; SSE proxy'lerinin ikisi de bu yardımcıyı kullanır.

/// Hatanın görünen metnini `source()` zinciriyle tek satırda birleştirir.
pub(crate) fn error_chain(e: &(dyn std::error::Error + 'static)) -> String {
    const MAX_CHARS: usize = 300;
    let mut out = e.to_string();
    let mut src = e.source();
    while let Some(s) = src {
        let msg = s.to_string();
        if !msg.is_empty() && !out.contains(&msg) {
            out.push_str(" → ");
            out.push_str(&msg);
            if out.chars().count() >= MAX_CHARS {
                break;
            }
        }
        src = s.source();
    }
    if out.chars().count() > MAX_CHARS {
        out = out.chars().take(MAX_CHARS).collect::<String>() + "…";
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hata_zinciri_alt_nedenleri_birlestirir() {
        #[derive(Debug)]
        struct Alt(&'static str);
        impl std::fmt::Display for Alt {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(self.0)
            }
        }
        impl std::error::Error for Alt {}

        #[derive(Debug)]
        struct Ust(Alt);
        impl std::fmt::Display for Ust {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("error decoding response body")
            }
        }
        impl std::error::Error for Ust {
            fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
                Some(&self.0)
            }
        }

        let msg = error_chain(&Ust(Alt("operation timed out")));
        assert!(msg.contains("error decoding response body"));
        assert!(msg.contains("operation timed out"));
    }

    #[test]
    fn hata_zinciri_cok_uzun_metni_kirpar() {
        #[derive(Debug)]
        struct Uzun;
        impl std::fmt::Display for Uzun {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                for _ in 0..100 {
                    f.write_str("abcde")?;
                }
                Ok(())
            }
        }
        impl std::error::Error for Uzun {}
        let msg = error_chain(&Uzun);
        assert!(msg.chars().count() <= 301);
        assert!(msg.ends_with('…'));
    }
}
