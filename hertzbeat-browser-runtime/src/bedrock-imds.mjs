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
import { request } from 'node:http';

const HOST = '169.254.169.254';
const ROOT = '/latest/meta-data/iam/security-credentials/';
const fail = () => new Error('bedrock_credentials_unavailable');

/** Dedicated metadata transport: no global fetch, proxy, redirects, environment or files. */
export function metadataRequest({ method, path, headers, signal }, httpRequest = request) {
  return new Promise((resolve, reject) => {
    let done = false, size = 0;
    const chunks = [];
    const finish = (error, value) => { if (!done) { done = true; error ? reject(fail()) : resolve(value); } };
    const req = httpRequest({ hostname: HOST, port: 80, method, path, headers, signal, agent: false }, response => {
      if (response.statusCode !== 200) { response.destroy(); finish(fail()); return; }
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 16384) { response.destroy(); req.destroy(); finish(fail()); } else chunks.push(chunk);
      });
      response.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
      response.on('error', () => finish(fail()));
      response.on('aborted', () => finish(fail()));
    });
    req.on('error', () => finish(fail()));
    req.end();
  });
}

/** Per-request IMDSv2 only; no IMDSv1 fallback or ambient AWS credential chain. */
export async function instanceRoleCredentials({ signal, deadline, now = Date.now, transport = metadataRequest }) {
  if (!Number.isSafeInteger(deadline) || deadline <= now() || signal?.aborted) throw fail();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, Math.min(2000, deadline - now()));
  const check = () => { if (controller.signal.aborted || signal?.aborted || now() >= deadline) throw fail(); };
  const call = async (method, path, headers) => {
    check();
    // Race injected transports too: a non-cooperative completion cannot publish credentials late.
    let stop;
    const cancelled = new Promise((_, reject) => {
      stop = () => reject(fail());
      controller.signal.addEventListener('abort', stop, { once: true });
    });
    try { const result = await Promise.race([transport({ method, path, headers, signal: controller.signal }), cancelled]); check(); return result; }
    finally { controller.signal.removeEventListener('abort', stop); }
  };
  try {
    const token = await call('PUT', '/latest/api/token', { 'X-aws-ec2-metadata-token-ttl-seconds': '60' });
    if (typeof token !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(token)) throw fail();
    const headers = { 'X-aws-ec2-metadata-token': token };
    const role = (await call('GET', ROOT, headers)).trim();
    if (!/^[\w+=,.@-]{1,64}$/.test(role)) throw fail();
    const value = JSON.parse(await call('GET', ROOT + encodeURIComponent(role), headers));
    const expiration = Date.parse(value.Expiration);
    if (value.Code !== 'Success' || typeof value.AccessKeyId !== 'string' || !/^[A-Z0-9]{16,128}$/.test(value.AccessKeyId)
      || typeof value.SecretAccessKey !== 'string' || !/^[A-Za-z0-9/+=]{16,256}$/.test(value.SecretAccessKey)
      || typeof value.Token !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(value.Token)
      || !Number.isFinite(expiration) || expiration <= now() + 30000) throw fail();
    check();
    return { accessKeyId: value.AccessKeyId, secretAccessKey: value.SecretAccessKey, sessionToken: value.Token, expiration: new Date(expiration) };
  } catch { throw fail(); }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); controller.abort(); }
}
