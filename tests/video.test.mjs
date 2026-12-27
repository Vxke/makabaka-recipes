import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { parseVideo, videoStatus } from '../app/video.mjs';
import { startServer } from '../app/server.mjs';

const title = '黄瓜沙拉';
const recipe = {
  title, category: '快手菜', minutes: 5, servings: 2, difficulty: '简单',
  ingredients: [{ name: '黄瓜', amount: '一根' }],
  steps: [{ text: '切片。', note: '擦干表面水分。' }]
};
const agent = { endpoint: 'http://127.0.0.1:8791/recipe', apiKey: 'agent-secret-value' };
const llm = { mode: 'gemini', apiKey: 'llm-secret-value', model: 'gemini-3.5-flash-lite' };
const chat = { mode: 'video_url', apiKey: llm.apiKey, model: 'vision', endpoint: 'https://model.example/v1/chat/completions' };
const url = 'https://media.example/video.mp4';
const transcript = '切黄瓜。';
const input = { url, transcript, provider: 'llm' };
const chatReply = content => Response.json({ choices: [{ message: { content } }] });

test('only reports enabled providers, rejects remote agents, malformed settings and unencrypted remote API keys', () => {
  assert.deepEqual(videoStatus(), { llm: false, agent: false });
  assert.deepEqual(videoStatus({ agent, llm }), { llm: true, agent: true });
  assert.deepEqual(videoStatus({ llm: { ...llm, apiKey: '' }, agent: { endpoint: 'https://agent.example' } }), { llm: false, agent: false });
  assert.equal(videoStatus({ llm: { ...chat, endpoint: 'http://model.example' } }).llm, false);
  assert.equal(videoStatus({ llm: { ...chat, endpoint: 'http://localhost:11344/v1/chat/completions', apiKey: '' } }).llm, true);
  assert.equal(videoStatus({ llm: { ...llm, model: '../../bad' } }).llm, false);
  assert.equal(videoStatus({ llm: { ...llm, apiKey: 'injected\nheader' } }).llm, false);
  assert.equal(videoStatus({ llm: { ...chat, mode: 'unknown' } }).llm, false);
  assert.equal(videoStatus({ agent: { endpoint: 'http://[::1]:4567/' } }).agent, true);
});

test('Gemini receives an actual YouTube file part, a system instruction and no tracking parameter', async t => {
  const yt = 'https://youtu.be/AbcD12_X-y0?si=tracking';
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ content: { parts: [{ thought: true, text: 'ignore' }, { text: JSON.stringify(recipe) }] } }]
  }));
  assert.deepEqual(await parseVideo({ ...input, url: yt }, { llm }), { ...recipe, sourceUrl: yt });
  assert.equal(fetch.mock.callCount(), 1);
  const [endpoint, req] = fetch.mock.calls[0].arguments;
  assert.equal(endpoint, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.equal(req.headers['x-goog-api-key'], llm.apiKey);
  assert.equal(req.method, 'POST');
  assert.equal(req.redirect, 'error');
  assert.ok(req.signal instanceof AbortSignal);
  assert.ok(!req.body.includes('tracking') && !req.body.includes(llm.apiKey));
  const body = JSON.parse(req.body);
  assert.equal(body.contents[0].parts[0].fileData.fileUri, 'https://www.youtube.com/watch?v=AbcD12_X-y0');
  assert.ok(body.contents[0].parts[1].text.includes(transcript));
  assert.ok(body.systemInstruction.parts[0].text.includes('ingredients'));
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
});

test('video_url forwards a multimodal Chat Completions request, handles fenced JSON', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => chatReply('```json\n' + JSON.stringify(recipe) + '\n```'));
  assert.deepEqual(await parseVideo(input, { llm: chat }), { ...recipe, sourceUrl: url });
  const [endpoint, req] = fetch.mock.calls[0].arguments;
  assert.equal(endpoint, chat.endpoint);
  assert.equal(req.headers.Authorization, 'Bearer ' + llm.apiKey);
  const body = JSON.parse(req.body);
  assert.equal(body.model, 'vision');
  assert.equal(body.stream, false);
  assert.deepEqual(body.messages[1].content[0], { type: 'video_url', video_url: { url } });
  assert.ok(body.messages[1].content[1].text.includes(transcript));
});

test('text-only mode requires captions, keeps the URL local, and never falls back silently', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => chatReply(JSON.stringify(recipe)));
  const config = { llm: { ...chat, mode: 'transcript' } };
  await assert.rejects(parseVideo({ ...input, transcript: ' ' }, config), { status: 400 });
  assert.deepEqual(await parseVideo(input, config), { ...recipe, sourceUrl: url });
  assert.equal(fetch.mock.callCount(), 1);
  const req = fetch.mock.calls[0].arguments[1];
  assert.ok(req.body.includes(transcript) && !req.body.includes(url) && !req.body.includes('video_url'));
});

test('Agent receives only the agreed payload, extras discarded and missing optional note normalized', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    recipe: { ...recipe, sourceUrl: 'https://ignored.example', id: 'ignored', image: 'ignored', steps: [{ text: '切片。' }] }
  }));
  assert.deepEqual(await parseVideo({ ...input, provider: 'agent' }, { agent, llm }), {
    ...recipe, sourceUrl: url, steps: [{ text: '切片。', note: '' }]
  });
  const [endpoint, req] = fetch.mock.calls[0].arguments;
  assert.equal(endpoint, agent.endpoint);
  assert.equal(req.headers.Authorization, 'Bearer ' + agent.apiKey);
  const { prompt, ...rest } = JSON.parse(req.body);
  assert.deepEqual(rest, { version: 1, url, transcript });
  assert.ok(prompt.includes('视频提到') && prompt.includes('固定规则'));
});

test('refuses invalid sources, unknown providers and disabled configuration before calling fetch', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected'); });
  for (const invalid of ['file:///etc', 'https://127.0.0.1', 'https://localhost', 'http://[::1]/', 'https://a:b@x.example/', 'https://bad.local', 'https://bad.example/' + 'x'.repeat(4096)]) {
    await assert.rejects(parseVideo({ ...input, url: invalid }, { llm: chat }), { status: 400 });
  }
  await assert.rejects(parseVideo({ ...input, transcript: '哈'.repeat(50001) }, { llm: chat }), { status: 400 });
  await assert.rejects(parseVideo({ ...input, provider: 'constructor' }, { llm }), { status: 400 });
  await assert.rejects(parseVideo(input, { llm }), /YouTube/);
  await assert.rejects(parseVideo(input, {}), { status: 503 });
  assert.equal(fetch.mock.callCount(), 0);
});

test('invalid drafts are rejected without truncation or invented recipes', async t => {
  let patch;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...recipe, ...patch }));
  for (patch of [
    { title: ' ' }, { error: 'unreadable' }, { title: 'x'.repeat(81) }, { minutes: '5' },
    { servings: 0 }, { servings: 1.5 }, { category: 'unknown' }, { difficulty: false },
    { steps: [] }, { steps: [{ text: 'x', note: { bad: true } }] }, { steps: [null] },
    { ingredients: [{ name: '' }] }, { ingredients: Array(101).fill(recipe.ingredients[0]) }
  ]) {
    await assert.rejects(parseVideo({ ...input, provider: 'agent' }, { agent }), { status: 422 });
  }
});

test('error messages never echo raw upstream data, HTTP failures, credentials or thrown exceptions', async t => {
  let handler;
  t.mock.method(globalThis, 'fetch', async () => handler());
  for (const [status, invoke] of [
    [502, () => { throw Error('bad ' + llm.apiKey); }],
    [504, () => { throw new DOMException(llm.apiKey, 'TimeoutError'); }],
    [502, () => new Response(llm.apiKey, { status: 401 })],
    [429, () => new Response(llm.apiKey, { status: 429 })],
    [502, () => new Response(llm.apiKey)],
    [502, () => new Response('x'.repeat(1048577))],
    [502, () => chatReply(llm.apiKey)],
    [502, () => chatReply(JSON.stringify({ ...recipe, title: llm.apiKey }))],
    [422, () => chatReply('{"error":"unreadable"}')]
  ]) {
    handler = invoke;
    await assert.rejects(parseVideo(input, { llm: chat }), err => err.status === status && !err.message.includes(llm.apiKey));
  }
});

test('loopback integration with actual app and simulated services, generated drafts require an explicit save', async t => {
  const requests = [];
  const mockServer = createServer(async (req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    for await (const text of req) raw += text;
    const body = JSON.parse(raw);
    requests.push({ path: req.url, headers: req.headers, body });
    res.setHeader('content-type', 'application/json');
    const text = JSON.stringify(recipe);
    if (req.url === '/agent') res.end(text);
    else if (req.url.endsWith(':generateContent')) {
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }));
    } else {
      res.end(JSON.stringify({ choices: [{ message: { content: text } }] }));
    }
  });
  await new Promise((resolve, reject) => mockServer.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => mockServer.close());
  const endpoint = 'http://127.0.0.1:' + mockServer.address().port;
  const { server, localUrl } = await startServer({ memory: true, examples: [] });
  t.after(() => server.close());
  async function api(path, method = 'GET', body) {
    const response = await fetch(localUrl + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await response.json();
    assert.ok(response.ok, JSON.stringify(data));
    return data;
  }
  let draft;
  for (const mode of ['gemini', 'video_url', 'transcript', 'agent']) {
    const google = mode === 'gemini';
    const source = google ? 'https://www.youtube.com/watch?v=AbcD12_X-y0' : url;
    const config = {
      llm: { ...(google ? llm : chat), mode: mode === 'agent' ? 'transcript' : mode,
        endpoint: endpoint + (google ? '/v1beta' : '/v1/chat/completions') },
      agent: { ...agent, endpoint: endpoint + '/agent' }
    };
    const saved = await api('config', 'PUT', config);
    assert.equal(saved.agent.apiKey, undefined);
    assert.equal(saved.llm.apiKey, undefined);
    const data = await api('video', 'POST', { provider: mode === 'agent' ? 'agent' : 'llm', url: source, transcript });
    draft = data.recipe;
    assert.equal(draft.title, title);
    assert.equal(draft.sourceUrl, source);
    assert.equal(draft.steps[0].note, recipe.steps[0].note);
    assert.deepEqual((await api('recipes')).recipes, []);
  }
  assert.equal(requests.length, 4);
  assert.equal(requests[0].headers['x-goog-api-key'], llm.apiKey);
  assert.equal(requests[1].headers.authorization, 'Bearer ' + llm.apiKey);
  assert.equal(requests[3].headers.authorization, 'Bearer ' + agent.apiKey);
  await api('recipes', 'POST', { ...draft, title: '核对后再保存' });
  assert.equal((await api('recipes')).recipes[0].title, '核对后再保存');
});
