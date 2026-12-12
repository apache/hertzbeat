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
/* Licensed to the Apache Software Foundation (ASF) under one or more contributor license agreements. */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, lstat, readFile, writeFile, rename, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const FORMAT = 2;
const MAX_FILE_BYTES = 128 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ignored = status => ({ status, options: false, attach() {}, async finish() {} });

/** Dedicated disposable namespace: never walks screenshots, sessions or model configuration. */
export async function pruneLocatorCaches(root, now = Date.now()) {
  let names;
  try { names = await readdir(root); } catch { return; }
  const files = [];
  for (const name of names) {
    if (!/^[a-f0-9]{64}\.json(?:\.[a-f0-9-]{36}\.tmp)?$/.test(name)) continue;
    const path = join(root, name);
    try {
      const info = await lstat(path);
      if (!info.isFile()) continue;
      const stale = now - info.mtimeMs > (name.endsWith('.tmp') ? 60_000 : RETENTION_MS);
      if (stale || info.size > MAX_FILE_BYTES) await unlink(path);
      else if (name.endsWith('.json')) files.push({ path, size: info.size, time: info.mtimeMs });
    } catch { /* Concurrent writers and retention sweeps may remove an entry. */ }
  }
  let size = files.reduce((total, file) => total + file.size, 0);
  for (const file of files.sort((a, b) => a.time - b.time)) {
    if (size <= MAX_TOTAL_BYTES) break;
    try { await unlink(file.path); size -= file.size; } catch { /* Disposable cache. */ }
  }
}

function safePaths(value, prompt) {
  if (!Array.isArray(value) || !value.length || value.length > 4) return null;
  if (!value.every(path => typeof path === 'string' && path.length <= 2048 && path.startsWith('/')
    && !/@(?:value|password|token|secret|cookie)\b/i.test(path)
    // Retain structural paths and author-supplied public labels only, never page-derived values.
    && [...path.matchAll(/(["'])(.*?)\1/g)].every(match => match[2] && prompt.includes(match[2])))) return null;
  return value;
}

async function locatorFingerprint(element) {
  return digest(await element.evaluate(node => ({ tag: node.tagName,
    role: node.getAttribute('role'), label: node.getAttribute('aria-label'),
    text: node.textContent?.trim().slice(0, 256), href: node.getAttribute('href'), type: node.getAttribute('type') })));
}

/** Author opt-in declares read-only actions; it never enables plan replay or authentication. */
export async function openLocatorCache(request, root, versions, scopeIneligible = false) {
  const { task } = request;
  if (!task.cache) return ignored('OFF');
  if (scopeIneligible || task.login || task.session || task.steps.some(step => step.type === 'input')) return ignored('INELIGIBLE');
  const prompts = new Map(task.steps.filter(step => step.type === 'tap').map(step => [digest(step.target), step.target]));
  if (!prompts.size) return ignored('INELIGIBLE');
  // The private deployment root is the actual workspace boundary in this single-Manager MVP.
  // Expanded URL/steps separate parameterized invocations; neither is persisted.
  const key = digest({ format: FORMAT, versions, workflow: task.cache.workflowRef, node: task.cache.nodeId,
    target: task.url, steps: task.steps, model: request.configRevision });
  const path = join(root, `${key}.json`);
  let records = [];
  try {
    await mkdir(root, { recursive: true, mode: 0o700 });
    if (!(await lstat(root)).isDirectory()) return ignored('UNAVAILABLE');
    await pruneLocatorCaches(root);
    const info = await lstat(path);
    if (!info.isFile() || info.size > MAX_FILE_BYTES || Date.now() - info.mtimeMs > RETENTION_MS) throw new Error('miss');
    const saved = JSON.parse(await readFile(path, 'utf8'));
    if (saved.format !== FORMAT || saved.key !== key || !Array.isArray(saved.records) || saved.records.length > 12) throw new Error('miss');
    records = saved.records.map(record => {
      if (!prompts.has(record.promptHash) || !safePaths(record.xpaths, prompts.get(record.promptHash))
        || !Array.isArray(record.fingerprints) || record.fingerprints.length !== record.xpaths.length
        || !record.fingerprints.every(value => /^[a-f0-9]{64}$/.test(value))) throw new Error('miss');
      return { type: 'locate', prompt: prompts.get(record.promptHash), cache: { xpaths: record.xpaths },
        locatorFingerprints: record.fingerprints };
    });
  } catch { /* Corrupt, incompatible or unreadable entries fall back to fresh location. */ }
  const result = {
    status: records.length ? 'LOADED' : 'MISS',
    // Pinned public TaskCache API: readonly updates memory without automatic YAML writes.
    options: { id: randomUUID(), strategy: 'read-only', cacheDir: root },
    attach(agent) {
      if (!agent.taskCache) { result.status = 'UNAVAILABLE'; return; }
      agent.taskCache.cacheFilePath = undefined;
      agent.taskCache.cache = { midsceneVersion: versions.midscene, cacheId: key, caches: structuredClone(records) };
      agent.taskCache.cacheOriginalLength = records.length;
    },
    async prepare(agent, page) {
      if (!agent?.taskCache) return;
      let invalidate = false;
      try {
        for (const record of agent.taskCache.cache.caches) {
          for (const [index, xpath] of (record.cache?.xpaths ?? []).entries()) {
            const element = page.locator(`xpath=${xpath}`).first();
            if (await element.count()) {
              if (!await element.evaluate(node => !node.closest('form')
                && !node.matches('input,textarea,select,[contenteditable]'))) invalidate = true;
              if (record.locatorFingerprints?.[index]
                && await locatorFingerprint(element) !== record.locatorFingerprints[index]) invalidate = true;
            }
          }
        }
      } catch { invalidate = true; }
      if (invalidate) {
        // Discard all hints before the next action; never retry an already executed action.
        agent.taskCache.cache.caches = [];
        agent.taskCache.cacheOriginalLength = 0;
        result.status = 'INVALIDATED';
      }
    },
    async finish(agent, completed, page) {
      if (!completed || !agent?.taskCache || !page) return;
      let temporary;
      try {
        const unique = new Map();
        for (const record of agent.taskCache.cache.caches) {
          const hash = digest(record.prompt);
          const xpaths = safePaths(record.cache?.xpaths, record.prompt ?? '');
          if (record.type !== 'locate' || !prompts.has(hash) || !xpaths) continue;
          // Never retain form/credential locators if an author enables this on an unsuitable page.
          let safe = true;
          const fingerprints = [];
          for (const xpath of xpaths) {
            const element = page.locator(`xpath=${xpath}`).first();
            if (!await element.count() || !await element.evaluate(node =>
              !node.closest('form') && !node.matches('input,textarea,select,[contenteditable]'))) { safe = false; break; }
            fingerprints.push(await locatorFingerprint(element));
          }
          if (!safe) continue;
          unique.set(hash, { promptHash: hash, xpaths, fingerprints });
        }
        const bytes = JSON.stringify({ format: FORMAT, key, records: [...unique.values()] });
        if (Buffer.byteLength(bytes) > MAX_FILE_BYTES || !unique.size) return;
        temporary = `${path}.${randomUUID()}.tmp`;
        await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx' });
        await rename(temporary, path); // Whole snapshots, last writer wins; no shared SDK YAML mutation.
        temporary = undefined;
        await pruneLocatorCaches(root);
      } catch { /* Cache I/O cannot replace a result or trigger action replay. */ }
      finally { if (temporary) await unlink(temporary).catch(() => {}); }
    },
  };
  return result;
}
