/**
 * Headless CLI yapılandırma dosyası okuyucu (`--config macrocode.json`).
 */
import { promises as fsp } from 'node:fs';
import { CliArgError, type CliConfigFile } from './args';

export async function loadCliConfigFile(path: string): Promise<CliConfigFile> {
  let raw: string;
  try {
    raw = await fsp.readFile(path, 'utf8');
  } catch (e) {
    throw new CliArgError(
      `config dosyası okunamadı: ${path} (${e instanceof Error ? e.message : String(e)})`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CliArgError(`config dosyası geçersiz JSON: ${path}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CliArgError(`config dosyası bir JSON nesnesi olmalı: ${path}`);
  }
  return parsed as CliConfigFile;
}
