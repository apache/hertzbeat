/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Official ChatGPT plan route. This adapter never refreshes tokens or falls back to paid API calls.
// https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
const CHAT_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const RESPONSES_ENDPOINT = 'https://api.openai.com/v1/responses';
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
const SAFE_ERRORS = new Set([
  'subscription_sharing_usage_limit_exceeded', 'subscription_sharing_usage_unavailable',
  'subscription_sharing_unsupported_capability', 'subscription_sharing_permission_required',
  'invalid_api_key', 'insufficient_scope', 'model_not_found', 'rate_limit_exceeded',
]);
class AdapterError extends Error {}
const fail = code => { throw new AdapterError(code); };
const present = value => value !== null && value !== undefined;
const nonemptyOrInvalid = value => present(value) && (!Array.isArray(value) || value.length > 0);
const safeError = code => SAFE_ERRORS.has(code) ? code : 'chatgpt_inference_failed';

/** Only the screenshot/text contract used by Midscene is supported; tools are never silently dropped. */
export function toResponsesRequest(body) {
  if (!body || typeof body !== 'object' || typeof body.model !== 'string' || !body.model.trim()
      || body.model.length > 256 || !Array.isArray(body.messages) || !body.messages.length
      || body.messages.length > 128 || nonemptyOrInvalid(body.tools) || nonemptyOrInvalid(body.functions)
      || present(body.tool_choice) || present(body.function_call) || present(body.n) && body.n !== 1) {
    fail('chatgpt_request_unsupported');
  }
  const input = body.messages.map(message => {
    if (!message || !['system', 'developer', 'user', 'assistant'].includes(message.role)
        || nonemptyOrInvalid(message.tool_calls) || present(message.function_call)) fail('chatgpt_request_unsupported');
    const role = message.role === 'system' ? 'developer' : message.role;
    const parts = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;
    if (!Array.isArray(parts) || !parts.length) fail('chatgpt_request_unsupported');
    const content = parts.map(part => {
      if (part?.type === 'text' && typeof part.text === 'string') {
        return { type: role === 'assistant' ? 'output_text' : 'input_text', text: part.text };
      }
      if (role === 'user' && part?.type === 'image_url' && typeof part.image_url?.url === 'string'
          && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(part.image_url.url)) {
        const detail = part.image_url.detail;
        if (present(detail) && !['auto', 'low', 'high', 'original'].includes(detail)) fail('chatgpt_request_unsupported');
        return { type: 'input_image', image_url: part.image_url.url, ...(present(detail) ? { detail } : {}) };
      }
      fail('chatgpt_request_unsupported');
    });
    return { role, content };
  });
  // Never forward arbitrary extra-body fields, previous response IDs or persistence flags.
  const result = { model: body.model, input, store: false, stream: true };
  // Midscene's gpt-5 adapter injects reasoning_effort=none even without a user setting.
  // Account-selected models have different supported efforts. Let their official defaults apply;
  // explicit tuning requires a separate, capability-validated setting, not this inherited value.
  if (body.response_format?.type === 'json_object') result.text = { format: { type: 'json_object' } };
  else if (body.response_format?.type === 'json_schema' && body.response_format.json_schema) {
    const { name, schema, strict } = body.response_format.json_schema;
    if (typeof name !== 'string' || !schema || typeof schema !== 'object') fail('chatgpt_request_unsupported');
    result.text = { format: { type: 'json_schema', name, schema, ...(present(strict) ? { strict } : {}) } };
  } else if (present(body.response_format) && body.response_format.type !== 'text') fail('chatgpt_request_unsupported');
  return result;
}

function failure(code, status = 400) {
  return new Response(JSON.stringify({ error: { type: 'chatgpt_plan_error', code, message: code } }), {
    status, headers: { 'content-type': 'application/json', 'x-should-retry': 'false', 'x-hertzbeat-model-error': code },
  });
}

async function completedResponse(response) {
  // The official endpoint can omit Content-Type. Still require a valid terminal SSE
  // completion below; an explicitly incompatible media type remains an error.
  const contentType = response.headers.get('content-type');
  if (!response.body || (contentType !== null && !/^text\/event-stream(?:;|$)/i.test(contentType))) {
    fail('chatgpt_invalid_stream');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  let bytes = 0;
  let scanStart = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) fail('chatgpt_stream_interrupted');
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) fail('chatgpt_response_too_large');
      buffer += decoder.decode(value, { stream: true });
      // Accept both SSE newline forms, including a CRLF split across transport chunks.
      let match;
      while ((match = /\r?\n\r?\n/.exec(buffer.slice(scanStart)))) {
        const boundary = scanStart + match.index;
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + match[0].length);
        scanStart = 0;
        const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).replace(/^ /, '')).join('\n');
        if (!data) continue;
        let event;
        try { event = JSON.parse(data); } catch { fail('chatgpt_invalid_stream'); }
        if (event?.type === 'response.failed' || event?.type === 'error') fail(safeError(event.response?.error?.code ?? event.code));
        if (event?.type === 'response.incomplete') fail('chatgpt_response_incomplete');
        if (event?.type !== 'response.completed') continue;
        const completed = event.response;
        if (completed?.status !== 'completed' || !Array.isArray(completed.output)) fail('chatgpt_invalid_completion');
        return completed;
      }
      scanStart = Math.max(0, buffer.length - 3);
    }
  } finally {
    // Also releases an upstream connection on terminal failure or malformed/oversized content.
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function asChatCompletion(response, model, streaming) {
  const text = [];
  for (const item of response.output) {
    if (item?.type === 'reasoning') continue;
    if (item?.type !== 'message' || item.role !== 'assistant' || !Array.isArray(item.content)) fail('chatgpt_invalid_completion');
    for (const part of item.content) {
      if (part?.type === 'refusal') fail('chatgpt_response_refused');
      if (part?.type !== 'output_text' || typeof part.text !== 'string') fail('chatgpt_invalid_completion');
      text.push(part.text);
    }
  }
  const content = text.join('');
  if (!content.trim()) fail('chatgpt_empty_response');
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const usage = response.usage ? {
    prompt_tokens: count(response.usage.input_tokens), completion_tokens: count(response.usage.output_tokens),
    total_tokens: count(response.usage.total_tokens),
    prompt_tokens_details: { cached_tokens: count(response.usage.input_tokens_details?.cached_tokens) },
  } : undefined;
  const metadata = { id: 'chatcmpl-hertzbeat', created: Math.floor(Date.now() / 1000), model };
  if (!streaming) return Response.json({ ...metadata, object: 'chat.completion', usage,
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] });
  const chunk = { ...metadata, object: 'chat.completion.chunk', usage,
    choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }] };
  // Buffer until completion: partial text must never be mistaken for a passed visual assertion.
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
}

/** Keeps TLS, configured dispatcher and abort signal; OAuth credentials can reach only the official endpoint. */
export async function chatGptResponsesFetch(input, init, originalFetch) {
  try {
    const request = new Request(input, init);
    if (request.url !== CHAT_ENDPOINT || request.method !== 'POST') fail('chatgpt_request_unsupported');
    if (request.signal.aborted) fail('chatgpt_request_cancelled');
    const authorization = request.headers.get('authorization');
    if (!authorization || !/^Bearer [^\s]+$/.test(authorization)) fail('chatgpt_authentication_required');
    const raw = await request.text();
    if (Buffer.byteLength(raw) > MAX_REQUEST_BYTES) fail('chatgpt_request_too_large');
    let chat;
    try { chat = JSON.parse(raw); } catch { fail('chatgpt_request_unsupported'); }
    const body = toResponsesRequest(chat);
    const upstream = await originalFetch(RESPONSES_ENDPOINT, {
      method: 'POST', headers: { authorization, 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(body), signal: request.signal, redirect: 'error',
      ...(init?.dispatcher ? { dispatcher: init.dispatcher } : {}),
    });
    if (!upstream.ok) {
      // Never return provider body or headers: they may contain submitted content or credentials.
      await upstream.body?.cancel().catch(() => {});
      let code = 'chatgpt_inference_failed';
      if (upstream.status === 401 || upstream.status === 403) code = 'chatgpt_authorization_required';
      if (upstream.status === 429) code = 'chatgpt_usage_unavailable';
      return failure(code, upstream.status);
    }
    return asChatCompletion(await completedResponse(upstream), chat.model, chat.stream === true);
  } catch (error) {
    const code = error instanceof AdapterError
      ? error.message : 'chatgpt_transport_failed';
    return failure(code);
  }
}
