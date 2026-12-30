/**
 * Faz 3 — Yeni dosya oluşturma (create-only, O_EXCL).
 * Mevcut dosya hedefi reddedilir (Rust) → Türkçe mesajla iletilir.
 */
import { strArg } from '../toolspec';
import type { ToolCall } from '../types';
import { decideTool } from '../policy';
import { t } from '../../i18n/core';
import { getToolRuntime } from '../../runtime';

export async function toolWriteFile(
  root: string,
  call: ToolCall,
  writeImpl?: (root: string, path: string, content: string) => Promise<void>,
): Promise<string> {
  const d = decideTool('write_file', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const path = strArg(call.args, 'path', '');
  if (!path) throw new Error('path gerekli');
  if (typeof call.args.content !== 'string') throw new Error('content gerekli');
  const content = call.args.content;
  if (writeImpl) {
    await writeImpl(root, path, content);
  } else {
    await getToolRuntime().writeFile(root, path, content);
  }
  return `/// oluşturuldu: ${path}`;
}
