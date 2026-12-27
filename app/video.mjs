/** Video adapters. Only the configured endpoint is fetched by this process. */
import { isIP } from 'node:net';
import { findCli, runCli } from './cli.mjs';
import { DEFAULT_BODY, PROTECTED_RULES, CATEGORIES, DIFFICULTIES } from './prompts.mjs';
import { instructions, agentTask, materialText } from './web/compose.mjs';

const GOOGLE = 'https://generativelanguage.googleapis.com/v1beta';
const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 120_000;
const INVALID_DRAFT = '解析结果缺少有效的菜谱信息。请检查视频内容、补充字幕或更换解析方式。';
class VideoError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Reject userinfo and browser-normalized forms such as http:\\host/path.
function httpUrl(raw, maxLength) {
  if (typeof raw !== 'string' || raw.length > maxLength || !/^https?:\/\//i.test(raw)
      || /[\s\\\x00-\x1f\x7f]/.test(raw)) return null;
  const parsed = URL.parse(raw);
  if (!parsed || parsed.username || parsed.password) return null;
  return parsed;
}

function readConfig(provider, config) {
  const settings = config?.[provider];
  if (!settings || typeof settings !== 'object') return null;
  if (provider === 'agent' && (settings.type ?? 'http') !== 'http') {
    return findCli(settings.type) ? { mode: 'cli', type: settings.type } : null;
  }
  const { apiKey = '', model, mode } = settings;
  if (typeof apiKey !== 'string' || apiKey.length > 4096 || /[^\x21-\x7e]/.test(apiKey)) return null;
  const gemini = provider === 'llm' && mode === 'gemini';
  const endpoint = httpUrl(settings.endpoint || (gemini ? GOOGLE : ''), 2048);
  if (!endpoint || endpoint.hash) return null;
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname);
  if (provider === 'agent') return local ? { endpoint: endpoint.href, apiKey, mode: 'agent' } : null;
  if (!local && (endpoint.protocol !== 'https:' || !apiKey)) return null;
  if (typeof model !== 'string' || !model.trim() || model.length > 128 || /[\x00-\x1f]/.test(model)) return null;
  if (gemini) {
    if (endpoint.search || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(model)) return null;
    endpoint.pathname = endpoint.pathname.replace(/\/+$/, '') + '/models/' + model + ':generateContent';
  } else if (!['video_url', 'transcript'].includes(mode)) return null;
  return { endpoint: endpoint.href, apiKey, model, mode };
}

/** A configuration check, not a network or credential probe. */
export function videoStatus(config) {
  return { llm: !!readConfig('llm', config), agent: !!readConfig('agent', config) };
}

export function cliStatus() {
  return { codex: !!findCli('codex'), agy: !!findCli('agy') };
}

function youtubeUrl(parsed) {
  let id;
  if (parsed.hostname === 'youtu.be') {
    id = parsed.pathname.slice(1);
  } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(parsed.hostname)) {
    id = parsed.pathname === '/watch' ? parsed.searchParams.get('v')
      : parsed.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)\/?$/)?.[1];
  }
  if (!id || !/^[\w-]{11}$/.test(id)) {
    throw new VideoError(400, 'Gemini 模式需要公开的 YouTube 视频链接。其他网站请选用支持该平台的本地 Agent 或切换到字幕模式。');
  }
  return 'https://www.youtube.com/watch?v=' + id;
}

function makeRequest(settings, parsed, url, transcript, prompt) {
  const { mode, apiKey, model } = settings;
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (apiKey) {
    if (mode === 'gemini') headers['x-goog-api-key'] = apiKey;
    else headers.Authorization = 'Bearer ' + apiKey;
  }
  let payload;
  const message = materialText(mode, transcript);
  if (mode === 'agent') {
    payload = { version: 1, url, transcript, prompt };
  } else if (mode === 'gemini') {
    const parts = [{ fileData: { fileUri: youtubeUrl(parsed) } }, { text: message }];
    payload = {
      systemInstruction: { parts: [{ text: prompt }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json' }
    };
  } else {
    if (mode === 'transcript' && !transcript) throw new VideoError(400, '字幕模式需要粘贴视频字幕或文字稿。');
    // Keep the source URL on this computer in text-only mode.
    const content = mode === 'transcript' ? message : [
      { type: 'video_url', video_url: { url } },
      { type: 'text', text: message }
    ];
    payload = { model, messages: [{ role: 'system', content: prompt }, { role: 'user', content }], stream: false };
  }
  return { method: 'POST', headers, body: JSON.stringify(payload), redirect: 'error' };
}

async function readResult(response) {
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    const status = response.status;
    if (status === 401 || status === 403) throw new VideoError(502, '解析服务拒绝了请求，请检查密钥、模型权限和视频访问权限。');
    if (status === 429) throw new VideoError(429, '解析服务限流或额度不足，请稍后再试或检查额度。');
    if (status === 404) throw new VideoError(502, '找不到解析接口或模型，请核对电脑端配置。');
    if ([400, 415, 422].includes(status)) throw new VideoError(422, '解析服务无法读取这份素材，请核对链接类型和模型能力，或切换为字幕模式。');
    throw new VideoError(502, '解析服务暂时不可用，请稍后再试。');
  }
  if (!response.body) throw new VideoError(502, INVALID_DRAFT);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new VideoError(502, '解析结果过大，请缩短素材后再试。');
    chunks.push(chunk);
  }
  return json(Buffer.concat(chunks).toString('utf8'));
}

function json(value) {
  try {
    return JSON.parse(value);
  } catch {
    throw new VideoError(502, '解析服务没有返回有效的 JSON 菜谱，请核对接口协议后重试。');
  }
}

function extractDraft(result, mode) {
  if (mode === 'agent') return result?.recipe ?? result;
  let content;
  if (mode === 'gemini') {
    const parts = result?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      content = parts.filter(p => !p?.thought && typeof p?.text === 'string').map(p => p.text).join('');
    }
  } else {
    content = result?.choices?.[0]?.message?.content;
  }
  return json(unfence(content));
}

function unfence(content) {
  if (typeof content !== 'string' || !content.trim()) throw new VideoError(422, INVALID_DRAFT);
  if (Buffer.byteLength(content) > MAX_BYTES) throw new VideoError(413, '请只粘贴菜谱 JSON，内容不能超过 1 MiB。');
  const text = content.trim();
  if (text.startsWith('```') && text.endsWith('```')) return text.slice(3, -3).trim().replace(/^json\s*/i, '');
  return text;
}

// Only whitelisted fields ever reach the client. Drafts cannot override the
// source, id, timestamps, cover, or favorite flag of an existing recipe.
function validateDraft(data, sourceUrl) {
  const valid = ok => { if (!ok) throw new VideoError(422, INVALID_DRAFT); };
  function text(value, max, optional = false) {
    if (optional && value === undefined) return '';
    valid(typeof value === 'string' && value.length <= max && (optional || value.trim())
      && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value));
    return value.trim();
  }
  valid(data && typeof data === 'object' && !data.error);
  const { category, difficulty, minutes, servings, ingredients, steps } = data;
  valid(CATEGORIES.includes(category) && DIFFICULTIES.includes(difficulty));
  valid(Number.isInteger(minutes) && minutes >= 1 && minutes <= 10080);
  valid(Number.isInteger(servings) && servings >= 1 && servings <= 999);
  valid([ingredients, steps].every(items => Array.isArray(items) && items.length > 0 && items.length <= 100));
  return {
    title: text(data.title, 80), category, difficulty, minutes, servings,
    ingredients: ingredients.map(item => ({ name: text(item?.name, 80), amount: text(item?.amount, 80, true) })),
    steps: steps.map((step, index) => {
      const item = { text: text(step?.text, 2000), note: text(step?.note, 2000, true) };
      // 旧服务的 note 仅作未标来源的备注。新注解必须有明确来源，不接收关联编号。
      if (step.notes === undefined) return item;
      if (item.note) throw new VideoError(422, '第 ' + (index + 1) + ' 步混用了旧备注和新版注解，请把小知识逐条放进 notes 并标明来源。');
      valid(Array.isArray(step.notes) && step.notes.length <= 20);
      let modelCount = 0;
      item.notes = step.notes.map(note => {
        if (!['video', 'model'].includes(note?.source)) {
          throw new VideoError(422, '第 ' + (index + 1) + ' 步有注解未标明有效来源。请将 source 标为 video 或 model 后重试。');
        }
        if (note.source === 'model' && ++modelCount > 2)
          throw new VideoError(422, '第 ' + (index + 1) + ' 步的模型补充超过 2 条，请精简后重试。');
        return { title: text(note.title, 80), source: note.source, text: text(note.text, 2000) };
      });
      return item;
    }),
    sourceUrl
  };
}

function source(input) {
  const { url: rawUrl, transcript = '' } = input ?? {};
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  const parsed = httpUrl(url, 4096);
  const host = parsed?.hostname.replace(/\.$/, '');
  // Basic input hygiene. A separate Agent must enforce its own DNS, redirect
  // and outbound access policy whenever it resolves or downloads a video.
  if (!parsed || !host.includes('.') || isIP(host) || /\.(?:internal|local|localhost|lan)$/.test(host)) {
    throw new VideoError(400, '请填写有效的公开视频链接，使用 http 或 https 域名地址，不要包含账号和密码。');
  }
  if (typeof transcript !== 'string' || transcript.length > 50000) throw new VideoError(400, '字幕需为 5 万字以内的文字。');
  return { parsed, url, transcript: transcript.trim() };
}

function compose({ promptBody = DEFAULT_BODY, extra = '' }) {
  if (typeof promptBody !== 'string' || !promptBody.trim() || promptBody.length > 12000 ||
      typeof extra !== 'string' || extra.length > 1000) throw new VideoError(400, '请检查提示词长度和本次要求。');
  return instructions({ body: promptBody, extra, rules: PROTECTED_RULES });
}

export function manualPrompt(input) {
  const material = source(input);
  return agentTask(compose(input), material);
}

export function manualDraft(input) {
  const { url } = source({ url: input?.url });
  const text = unfence(input?.result);
  let data;
  try { data = JSON.parse(text); }
  catch { throw new VideoError(422, '请粘贴完整的菜谱 JSON，去掉额外说明后重试。'); }
  if (data?.error) throw new VideoError(422, INVALID_DRAFT);
  return validateDraft(data?.recipe ?? data, url);
}

export async function parseVideo(input, config) {
  const provider = input?.provider;
  if (provider !== 'llm' && provider !== 'agent') throw new VideoError(400, '请选择大模型或本地 Agent。');
  const { parsed, url, transcript } = source(input);
  const settings = readConfig(provider, config);
  if (!settings) throw new VideoError(503, '所选解析服务尚未配置或配置不完整，请先在电脑端设置。');
  const prompt = compose(input);
  if (settings.mode === 'cli') {
    const result = await runCli(settings.type, agentTask(prompt, { url, transcript }));
    return manualDraft({ url, result });
  }
  const request = makeRequest(settings, parsed, url, transcript, prompt);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await fetch(settings.endpoint, { ...request, signal });
    const result = await readResult(response);
    const draft = validateDraft(extractDraft(result, settings.mode), url);
    if (settings.apiKey.length >= 8 && JSON.stringify(draft).includes(settings.apiKey)) {
      throw new VideoError(502, '解析结果包含敏感字段，已拦截。请检查服务配置。');
    }
    return draft;
  } catch (error) {
    if (error instanceof VideoError) throw error;
    if (signal.aborted || error?.name === 'TimeoutError') throw new VideoError(504, '解析超过两分钟，请稍后重试或缩短视频。');
    throw new VideoError(502, '无法连接解析服务，请检查电脑网络、服务地址或本地 Agent 是否已启动。');
  }
}
