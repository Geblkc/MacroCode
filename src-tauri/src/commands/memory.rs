//! `/perf` bellek ölçümü — süreç RSS raporu.
//!
//! WebView'un JS heap'i WebKitGTK/WKWebView'da JS'ten okunamaz; gerçek
//! tüketim `ps` benzeri RSS ile görülür. Linux'ta `/proc` taranarak ana
//! süreç + onun alt süreçleri (WebKitWebProcess, GPU, Network…) toplanır.
//! Diğer platformlarda `supported: false` döner (çağıran yalnız JS dökümünü
//! raporlar). Yalnız kullanıcı `/perf` yazınca çağrılır; arka plan maliyeti yok.

use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProcessMemoryEntry {
    pub pid: u32,
    pub name: String,
    /// main | webview | gpu | network | child
    pub role: String,
    pub rss_kb: u64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryReport {
    pub supported: bool,
    pub processes: Vec<ProcessMemoryEntry>,
    pub total_rss_kb: u64,
}

/// Ana süreç ve alt süreçlerinin RSS toplamı (Linux `/proc`; diğerlerinde boş).
#[tauri::command]
pub async fn memory_report() -> Result<MemoryReport, String> {
    super::blocking(read_report).await
}

fn read_report() -> Result<MemoryReport, String> {
    #[cfg(target_os = "linux")]
    {
        Ok(linux::read_report())
    }
    #[cfg(not(target_os = "linux"))]
    {
        Ok(MemoryReport {
            supported: false,
            processes: Vec::new(),
            total_rss_kb: 0,
        })
    }
}

#[cfg(any(target_os = "linux", test))]
fn parse_stat(content: &str) -> Option<(u32, u32, String)> {
    // Format: `pid (comm) state ppid ...` — comm boşluk/parantez içerebilir,
    // bu yüzden ilk `(` ve son `)` arası alınır.
    let open = content.find('(')?;
    let close = content.rfind(')')?;
    if close <= open {
        return None;
    }
    let pid: u32 = content[..open].trim().parse().ok()?;
    let name = content[open + 1..close].to_string();
    let mut fields = content[close + 1..].split_whitespace();
    let _state = fields.next()?;
    let ppid: u32 = fields.next()?.parse().ok()?;
    Some((pid, ppid, name))
}

#[cfg(any(target_os = "linux", test))]
fn parse_vm_rss_kb(status: &str) -> Option<u64> {
    for line in status.lines() {
        if let Some(rest) = line.strip_prefix("VmRSS:") {
            return rest.split_whitespace().next()?.parse().ok();
        }
    }
    None
}

#[cfg(any(target_os = "linux", test))]
fn classify_role(pid: u32, self_pid: u32, name: &str) -> &'static str {
    if pid == self_pid {
        return "main";
    }
    let lower = name.to_ascii_lowercase();
    if lower.contains("gpu") {
        "gpu"
    } else if lower.contains("network") {
        "network"
    } else if lower.contains("web") {
        "webview"
    } else {
        "child"
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use std::collections::{HashMap, VecDeque};

    pub(super) fn read_report() -> MemoryReport {
        let self_pid = std::process::id();
        let mut by_pid: HashMap<u32, (u32, String)> = HashMap::new();
        if let Ok(entries) = std::fs::read_dir("/proc") {
            for entry in entries.flatten() {
                let fname = entry.file_name();
                let Some(text) = fname.to_str() else { continue };
                if !text.bytes().all(|b| b.is_ascii_digit()) {
                    continue;
                }
                let Ok(stat) = std::fs::read_to_string(format!("/proc/{text}/stat")) else {
                    continue;
                };
                if let Some((pid, ppid, name)) = parse_stat(&stat) {
                    by_pid.insert(pid, (ppid, name));
                }
            }
        }

        // Ana süreçten başlayarak yalnız kendi süreç ağacımızı gez.
        let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
        for (pid, (ppid, _)) in &by_pid {
            children.entry(*ppid).or_default().push(*pid);
        }
        let mut queue = VecDeque::from([self_pid]);
        let mut processes = Vec::new();
        let mut total_rss_kb = 0u64;
        while let Some(pid) = queue.pop_front() {
            if let Some((_, name)) = by_pid.get(&pid) {
                let status =
                    std::fs::read_to_string(format!("/proc/{pid}/status")).unwrap_or_default();
                if let Some(rss_kb) = parse_vm_rss_kb(&status) {
                    processes.push(ProcessMemoryEntry {
                        pid,
                        name: name.clone(),
                        role: classify_role(pid, self_pid, name).to_string(),
                        rss_kb,
                    });
                    total_rss_kb = total_rss_kb.saturating_add(rss_kb);
                }
            }
            if let Some(kids) = children.get(&pid) {
                for kid in kids {
                    queue.push_back(*kid);
                }
            }
        }
        // Ana süreç her zaman başta; gerisi RSS'e göre azalan.
        processes.sort_by(|a, b| {
            let am = a.pid == self_pid;
            let bm = b.pid == self_pid;
            bm.cmp(&am).then(b.rss_kb.cmp(&a.rss_kb))
        });
        MemoryReport {
            supported: true,
            processes,
            total_rss_kb,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stat_satiri_parantezli_adi_dogru_ayirir() {
        let line = "1234 (WebKitWebProces) S 1 1234 1234 0 -1 4194560 0 0 0 0 1 0 0 0 20 0 1 0 10";
        assert_eq!(
            parse_stat(line),
            Some((1234, 1, "WebKitWebProces".to_string()))
        );

        let with_paren = "42 (my (weird) proc) R 7 42 42";
        assert_eq!(
            parse_stat(with_paren),
            Some((42, 7, "my (weird) proc".to_string()))
        );
        assert_eq!(parse_stat("bozuk satır"), None);
    }

    #[test]
    fn vm_rss_satiri_kb_olarak_okunur() {
        let status = "Name:\tmacrocode\nVmPeak:\t 900000 kB\nVmRSS:\t  12345 kB\nThreads:\t4\n";
        assert_eq!(parse_vm_rss_kb(status), Some(12345));
        assert_eq!(parse_vm_rss_kb("VmSize:\t 1 kB\n"), None);
    }

    #[test]
    fn surec_rolu_ada_gore_siniflanir() {
        assert_eq!(classify_role(10, 10, "macrocode"), "main");
        assert_eq!(classify_role(11, 10, "WebKitWebProcess"), "webview");
        assert_eq!(classify_role(12, 10, "WebKitGPUProcess"), "gpu");
        assert_eq!(classify_role(13, 10, "WebKitNetworkProcess"), "network");
        assert_eq!(classify_role(14, 10, "tsserver"), "child");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn rapor_kendi_surecini_icerir() {
        let report = read_report().expect("rapor");
        assert!(report.supported);
        let own = std::process::id();
        let main = report
            .processes
            .iter()
            .find(|p| p.pid == own)
            .expect("ana süreç raporda olmalı");
        assert_eq!(main.role, "main");
        assert!(main.rss_kb > 0);
        assert_eq!(report.processes[0].pid, own);
        assert!(report.total_rss_kb >= main.rss_kb);
    }
}
