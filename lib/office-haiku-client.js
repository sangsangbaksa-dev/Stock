import { Buffer } from 'node:buffer';

// Desktop only. Import from the local bridge, never a browser or hosted function.
const MODEL = 'claude-haiku-5-5';
const GREETINGS = [
  '안녕하세요, 사무실에 오신 걸 환영해요.',
  '어서 오세요. 오늘도 반갑습니다.',
  '반갑습니다. 편하게 둘러보세요.'
];
const BODY = JSON.stringify({
  model: MODEL,
  max_tokens: 64,
  output_config: { effort: 'low' },
  messages: [{ role: 'user', content: '사무실 입장 인사 하나를 골라 다음 목록의 문장 그대로 한 줄만 답하세요.\n' + GREETINGS.join('\n') }]
});
const noGreeting = status => ({ status, greeting: null });
const MAX_BYTES = 16_384;

async function readMessage(response) {
  if (response.status !== 200 || response.redirected || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
    throw new Error('Invalid response');
  }
  if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('Oversize');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new Error('Oversize');
      if (value.byteLength) chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
  } finally {
    reader.releaseLock();
  }
}

async function send(apiKey, fetcher, signal) {
  const response = await fetcher('https://api.anthropic.com/v1/messages', {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2026-10-21', authorization: 'Bearer ' + apiKey },
    body: BODY, signal
  });
  const message = await readMessage(response);
  if (message?.type !== 'message' || message.role !== 'assistant' || message.model !== MODEL) return noGreeting('unavailable');
  if (message.stop_reason === 'refusal') return noGreeting('refused');
  if (message.stop_reason !== 'end_turn' || !Array.isArray(message.content)) return noGreeting('unavailable');
  // Adaptive thinking can precede text. Do not display/retain it, allow tools, or render arbitrary model text.
  if (!message.content.every(block => ['thinking', 'redacted_thinking', 'text'].includes(block?.type))) return noGreeting('unavailable');
  const answers = message.content.filter(block => block.type === 'text');
  const greeting = answers.length === 1 && GREETINGS.find(option => option === answers[0].text);
  return greeting ? { status: 'ok', greeting } : noGreeting('unavailable');
}

/**
 * Call once per locally authorized, durably reserved entry. No environment reads, retries, or subscription fallback.
 * Return only display-safe text or a status, never provider messages, errors, headers, or credentials.
 */
export async function requestOfficeHaikuGreeting({ enabled = false, apiKey, fetcher = globalThis.fetch, timeoutMs = 3500 } = {}) {
  if (enabled !== true) return noGreeting('disabled');
  if (typeof apiKey !== 'string' || !apiKey.length || apiKey.length > 512 || /[^!-~]/.test(apiKey)
    || typeof fetcher !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10_000) return noGreeting('unavailable');
  const controller = new AbortController();
  let timer;
  try {
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => { controller.abort(); resolve(noGreeting('unavailable')); }, timeoutMs);
    });
    return await Promise.race([send(apiKey, fetcher, controller.signal), timeout]);
  } catch {
    return noGreeting('unavailable');
  } finally {
    clearTimeout(timer);
    controller.abort(); // Also terminate unread error bodies and pending reads when a server stops responding.
  }
}
