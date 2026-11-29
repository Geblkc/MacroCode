MCP taşıma (transport) uygulamaları: `stdio.ts` yerel süreç, `http.ts` HTTP tabanlı bağlantı.

İki transport da aynı arayüzü uygular; yeni bir transport eklenirse `mcp/` kayıt ve havuz katmanına bağlanmalıdır. Her transport için karşılık gelen `*.test.ts` testi zorunludur.
