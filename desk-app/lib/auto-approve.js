// 로컬 파이썬 자동 승인기용 설정·토큰 관리. 상태 폴더(<root>/auto-approve.json)에만 저장한다.
import {readFile} from 'node:fs/promises';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import {join} from 'node:path';
import {writeAtomic} from './store.js';

export const AUTO_APPROVE_FILE = 'auto-approve.json';

export function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export async function readAutoApproveConfig(root) {
  try {
    const raw = await readFile(join(root, AUTO_APPROVE_FILE), 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || typeof data.token !== 'string' || data.token.length < 32) return null;
    return {
      version: 1,
      enabled: data.enabled === true,
      token: data.token,
      createdAt: data.createdAt ?? null,
      updatedAt: data.updatedAt ?? null,
    };
  } catch {
    return null;
  }
}

export async function ensureAutoApproveConfig(root, {defaultEnabled = true} = {}) {
  const existing = await readAutoApproveConfig(root);
  if (existing) return existing;
  const now = new Date().toISOString();
  const config = {
    version: 1,
    enabled: Boolean(defaultEnabled),
    token: randomBytes(32).toString('base64url'),
    createdAt: now,
    updatedAt: now,
  };
  await writeAtomic(join(root, AUTO_APPROVE_FILE), JSON.stringify(config, null, 2));
  return config;
}
