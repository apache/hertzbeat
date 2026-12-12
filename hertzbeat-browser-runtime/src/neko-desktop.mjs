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
import { execFile, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { Agent, request } from 'node:http';
import { createServer, isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { inspect, promisify } from 'node:util';
import { browserEnvironment } from './browser-launch.mjs';

const runFile = promisify(execFile);
const automationInfoBarHelper = fileURLToPath(new URL('../scripts/neko-automation-infobar.py', import.meta.url));
const REMOTE_ERROR = 'WORKSPACE_REMOTE_UNAVAILABLE';
const secret = () => randomBytes(32).toString('hex');

async function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, 'close').catch(() => {});
  child.kill('SIGTERM');
  await Promise.race([closed, delay(100)]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await Promise.race([closed, delay(100)]);
  }
}

async function availablePort(value) {
  if (value !== undefined && (!/^[0-9]{1,5}$/.test(value) || Number(value) < 1024 || Number(value) > 65535)) {
    throw new Error('INVALID_NEKO_PORT');
  }
  const server = createServer();
  server.listen(Number(value ?? 0), '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

/** Owns one flow's desktop; Neko and Xvfb are external optional system dependencies. */
export class NekoDesktop {
  #apiToken; #password; #session; #closed = false; #cleanup; #closing;
  // The model may use an environment proxy. Private desktop credentials must never use it.
  #agent = new Agent({ keepAlive: false, maxSockets: 1 });
  constructor({ serverUrl, mediaPort, apiToken, password, display, xauthority, cleanup = async () => {} }) {
    this.serverUrl = serverUrl; this.mediaPort = mediaPort; this.display = display; this.xauthority = xauthority;
    this.#apiToken = apiToken; this.#password = password; this.#cleanup = cleanup;
  }
  [inspect.custom]() { return 'NekoDesktop [credentials redacted]'; }
  toJSON() { return { provider: 'neko', width: 1280, height: 720 }; }

  static async open(environment = process.env, register) {
    const transport = environment.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT;
    if (!transport || transport === 'screenshot') return undefined;
    if (transport !== 'neko') throw new Error('INVALID_NEKO_CONFIGURATION');
    const binary = environment.HERTZBEAT_BROWSER_NEKO_BINARY;
    if (process.platform !== 'linux' || !isAbsolute(binary ?? '')) throw new Error('INVALID_NEKO_CONFIGURATION');
    const natIP = environment.HERTZBEAT_BROWSER_NEKO_NAT_IP ?? '127.0.0.1';
    if (!isIP(natIP)) throw new Error('INVALID_NEKO_CONFIGURATION');
    const env = browserEnvironment(environment);
    const directory = await mkdtemp(join(tmpdir(), 'hertzbeat-neko-'));
    const children = [];
    let stopping = false;
    const cleanup = async () => {
      stopping = true;
      // Signal every owned child before waiting; cancellation has a bounded 300ms cleanup slot.
      await Promise.all(children.map(stopProcess));
      await rm(directory, { recursive: true, force: true });
    };
    const apiToken = secret(), password = secret();
    const desktop = new NekoDesktop({ apiToken, password, cleanup });
    // Cancellation must already own children created while startup is waiting for readiness.
    const start = (executable, args, stdio = ['ignore', 'ignore', 'ignore']) => {
      if (stopping) throw new Error(REMOTE_ERROR);
      const child = spawn(executable, args, { env, cwd: directory, stdio });
      // Keep spawn failures inside the bounded readiness check, without leaking command/config content.
      child.on('error', () => {});
      children.push(child);
      return child;
    };
    try {
      register?.(desktop);
      const httpPort = await availablePort(environment.HERTZBEAT_BROWSER_NEKO_HTTP_PORT);
      let mediaPort = await availablePort(environment.HERTZBEAT_BROWSER_NEKO_MEDIA_PORT);
      while (mediaPort === httpPort) {
        if (environment.HERTZBEAT_BROWSER_NEKO_MEDIA_PORT) throw new Error('INVALID_NEKO_PORT');
        mediaPort = await availablePort();
      }
      const xauthority = join(directory, 'Xauthority');
      await writeFile(xauthority, '', { mode: 0o600 });
      const cookie = secret().slice(0, 32);
      const addCookie = async display => {
        const child = start('xauth', ['-f', xauthority], ['pipe', 'ignore', 'ignore']);
        child.stdin.on('error', () => {});
        child.stdin.end(`add ${display} MIT-MAGIC-COOKIE-1 ${cookie}\n`);
        const [code] = await Promise.race([once(child, 'close'), delay(1000).then(() => { throw new Error(REMOTE_ERROR); })]);
        if (code !== 0) throw new Error(REMOTE_ERROR);
      };
      // The server loads the cookie before choosing an unused display; add its client lookup entry afterwards.
      await addCookie(':0');
      const xvfb = start('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x720x24', '-auth', xauthority, '-nolisten', 'tcp'],
        ['ignore', 'ignore', 'ignore', 'pipe']);
      const display = await Promise.race([
        new Promise((resolve, reject) => {
          let value = '';
          xvfb.stdio[3].on('data', chunk => {
            value += chunk;
            if (value.includes('\n')) /^[0-9]{1,5}\n$/.test(value) ? resolve(`:${value.trim()}`) : reject(new Error(REMOTE_ERROR));
          });
          xvfb.once('error', reject);
          xvfb.once('exit', () => reject(new Error(REMOTE_ERROR)));
        }),
        delay(2000).then(() => { throw new Error(REMOTE_ERROR); }),
      ]);
      await addCookie(display);
      Object.assign(env, { DISPLAY: display, XAUTHORITY: xauthority });
      const configPath = join(directory, 'neko.json');
      await writeFile(configPath, JSON.stringify({
        member: { provider: 'multiuser', multiuser: { user_password: password, admin_password: secret(),
          user_profile: { can_share_media: false, sends_inactive_cursor: false, can_see_inactive_cursors: false } } },
        session: { api_token: apiToken, implicit_hosting: false, merciful_reconnect: false, locked_controls: true, cookie: { enabled: false } },
        server: { bind: `127.0.0.1:${httpPort}`, metrics: false, proxy: false },
        desktop: { display, screen: '1280x720@30', input: { enabled: false }, upload_drop: false, file_chooser_dialog: false },
        capture: { microphone: { enabled: false }, webcam: { enabled: false },
          // Do not capture another scope's shared PulseAudio sink.
          audio: { pipeline: 'audiotestsrc is-live=true wave=silence ! audioconvert ! opusenc ! appsink name=appsink' } },
        webrtc: { nat1to1: [natIP], tcpmux: mediaPort, icelite: true,
          iceservers: { frontend: [], backend: [{ urls: [] }] } },
      }), { mode: 0o600 });
      const neko = start(binary, ['serve', '--config', configPath]);
      Object.assign(desktop, { serverUrl: `http://127.0.0.1:${httpPort}`, mediaPort, display, xauthority });
      const expires = Date.now() + 6000;
      while (true) {
        try {
          const settings = await desktop.#request('/room/settings');
          if (settings.implicit_hosting !== false || settings.merciful_reconnect !== false || settings.locked_controls !== true) throw new Error(REMOTE_ERROR);
          break;
        } catch {
          if (Date.now() >= expires || neko.exitCode !== null || !neko.pid) throw new Error(REMOTE_ERROR);
          await delay(50);
        }
      }
      for (const child of [xvfb, neko]) child.once('exit', () => { if (!stopping) void desktop.close(); });
      return desktop;
    } catch (error) {
      await desktop.close();
      throw new Error(error.message.startsWith('INVALID_') ? error.message : REMOTE_ERROR);
    }
  }

  async #request(path, { method = 'GET', body, token = this.#apiToken, expected = 200 } = {}) {
    if (this.#closed) throw new Error(REMOTE_ERROR);
    try {
      const base = new URL(this.serverUrl);
      if (base.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(base.hostname) || !base.port
        || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error(REMOTE_ERROR);
      const payload = body === undefined ? undefined : JSON.stringify(body);
      return await new Promise((resolve, reject) => {
        const outgoing = request(new URL(`/api${path}`, base), { agent: this.#agent, method,
          headers: { Authorization: `Bearer ${token}`, ...(payload === undefined ? {} : {
            'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload),
          }) } }, response => {
          if (response.statusCode !== expected && !(expected === 200 && response.statusCode === 204)) {
            reject(new Error(REMOTE_ERROR)); response.destroy(); outgoing.destroy(); return;
          }
          const chunks = [];
          let size = 0;
          response.on('data', chunk => {
            size += chunk.length;
            if (size > 65536) { reject(new Error(REMOTE_ERROR)); outgoing.destroy(); response.destroy(); }
            else chunks.push(chunk);
          });
          response.on('error', reject);
          response.on('aborted', () => reject(new Error(REMOTE_ERROR)));
          response.on('end', () => {
            try { resolve(response.statusCode === 204 || expected === 401 ? undefined : JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
            catch (error) { reject(error); }
          });
        });
        // Covers connection, headers and the complete bounded body, without following redirects.
        const timer = setTimeout(() => { reject(new Error(REMOTE_ERROR)); outgoing.destroy(); }, 500);
        outgoing.once('close', () => clearTimeout(timer));
        outgoing.once('error', reject);
        outgoing.end(payload);
      });
    } catch { throw new Error(REMOTE_ERROR); }
  }

  async dismissStartupAutomationInfoBar(page) {
    const context = page.context();
    if (this.#closed || this.#session || page.url() !== 'about:blank'
        || context.pages().length !== 1 || context.pages()[0] !== page) return;
    let cdp;
    try {
      cdp = await context.newCDPSession(page);
      const { histogram } = await cdp.send('Browser.getHistogram', { name: 'InfoBar.Shown' });
      // Chromium's AUTOMATION_INFOBAR_DELEGATE is the stable UMA identifier 73.
      // The sandbox verifier can show that same global delegate in its temporary window.
      const [bucket] = histogram.buckets;
      if (histogram.buckets.length !== 1 || bucket.low !== 73 || bucket.high !== 74
          || histogram.count < 1 || bucket.count !== histogram.count) return;
      const strip = await page.evaluate(() => {
        const height = outerHeight - innerHeight;
        if (location.href !== 'about:blank' || !document.body || document.body.hasChildNodes()
            || devicePixelRatio !== 1 || screenX !== 0 || screenY !== 0 || outerWidth !== innerWidth
            || screen.width !== 1280 || screen.height !== 720 || outerHeight < 719 || outerHeight > 720
            || innerWidth < 1279 || innerWidth > 1280 || height < 32 || height > 80) return null;
        return [innerWidth, height];
      });
      if (!strip) return;
      await runFile('/usr/bin/python3', ['-I', automationInfoBarHelper, ...strip.map(String)], {
        env: { DISPLAY: this.display, XAUTHORITY: this.xauthority, LANG: 'C.UTF-8', OMP_THREAD_LIMIT: '1' },
        timeout: 1800, killSignal: 'SIGKILL', maxBuffer: 8192,
      });
    } catch {
      // An unrecognized notice, unsupported desktop, or missing OCR helper leaves startup usable.
    } finally {
      await cdp?.detach().catch(() => {});
    }
  }

  async take() {
    if (this.#session) return this.view();
    try {
      const session = await this.#request('/login', { method: 'POST', body: { username: `workspace-${randomUUID()}`, password: this.#password } });
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(session.id ?? '') || !/^[!-~]{16,1024}$/.test(session.token ?? '')
        || session.profile?.is_admin !== false || session.profile?.can_host !== true) throw new Error(REMOTE_ERROR);
      this.#session = { id: session.id, token: session.token };
      await this.#request('/room/settings', { method: 'POST', body: { locked_controls: false } });
      return this.view();
    } catch { await this.close(); throw new Error(REMOTE_ERROR); }
  }

  view() {
    if (this.#closed || !this.#session) throw new Error(REMOTE_ERROR);
    return { provider: 'neko', sessionId: this.#session.id, serverUrl: this.serverUrl, token: this.#session.token,
      mediaPort: this.mediaPort, width: 1280, height: 720 };
  }

  async connected() {
    if (this.#closed || !this.#session) return false;
    const session = await this.#request(`/sessions/${encodeURIComponent(this.#session.id)}`);
    return session.id === this.#session.id && session.state?.is_connected === true;
  }

  async release() {
    if (!this.#session && !this.#closed) return;
    try {
      const session = this.#session;
      await this.#request('/room/settings', { method: 'POST', body: { locked_controls: true } });
      // API ownership makes ResetKeys unconditional after locked_controls has cleared the previous host.
      await this.#request('/room/control/take', { method: 'POST' });
      await this.#request('/room/control/reset', { method: 'POST' });
      await this.#request(`/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' });
      await this.#request('/whoami', { token: session.token, expected: 401 });
      const control = await this.#request('/room/control');
      if (control.has_host !== false) throw new Error(REMOTE_ERROR);
      this.#session = undefined;
    } catch { await this.close(); throw new Error(REMOTE_ERROR); }
  }

  close() {
    if (this.#closing) return this.#closing;
    this.#closed = true;
    this.#agent.destroy();
    this.#session = undefined; this.#apiToken = undefined; this.#password = undefined;
    this.#closing = Promise.resolve().then(this.#cleanup);
    return this.#closing;
  }
}
