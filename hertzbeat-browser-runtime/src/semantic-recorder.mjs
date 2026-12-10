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
import { createHash, randomUUID } from 'node:crypto';
import { semanticAuthenticationAction } from './semantic-authentication-action.mjs';
import { recordingPagePrivacy } from './recording-credential-privacy.mjs';
import { describeSemanticElement } from './semantic-element.mjs';
import { installSemanticDocument } from './semantic-recorder-document.mjs';
import { installSemanticGestures } from './semantic-recorder-gestures.mjs';
import { describeSemanticFrames } from './semantic-frame.mjs';
import { publicCaptureUrl } from './capture-origin.mjs';
import { semanticStep, semanticPath, parameterizedUrl, semanticOrigin } from './semantic-step.mjs';
import { MAX_RECORDED_ACTIONS } from './protocol.mjs';

const navigationDigest = url => createHash('sha256').update(url).digest('hex');

/** Replaceable recorder adapter: start(page), snapshot(), stop(), cancel(); it never owns the browser. */
export class SemanticRecorder {
  #session; #script; #config; #root; #origin; #documents = new Map(); #contexts = new Map();
  #steps = []; #failure; #result = { steps: [] }; #pending; #requested; #last; #loading = false; #rootDocument;
  #frameUrls = new Map(); #frameDocuments = new Map();
  #failedNavigation;
  #authentication; #boundary; #captureOrigins = new Set(); #transition; #currentOrigin; #navigationVersion = 0; #privateBoundary = false;
  #page; #guided = false; #guidedSubmitted = false;
  get atLimit() { return this.#steps.length >= MAX_RECORDED_ACTIONS; }
  get credentialSubmitted() { return this.#guidedSubmitted; }
  canFillCredential(page) {
    const root = this.#frameUrls.get(this.#root);
    return Boolean(page === this.#page && this.#session && this.#config?.manualOnly && this.#rootDocument
      && !this.#failure && !this.#failedNavigation && !this.#loading && !this.#pending && !this.#requested
      && this.#boundary?.state !== 'pending' && root?.own && root.clean);
  }

  async start(page, { manualOnly = false, originAware = false, initialOrigin } = {}) {
    await this.cancel();
    this.#page = page;
    const initial = new URL(page.url());
    if (initial.protocol === 'chrome-error:') throw new Error('PAGE_LOAD_FAILED');
    if (page.context().pages().length !== 1 || initial.username || initial.password
      || manualOnly && !['http:', 'https:'].includes(initial.protocol) || !manualOnly && /[?#]/.test(initial.href) || page.frames().some(frame => {
      if (frame === page.mainFrame()) return false;
      try { const url = new URL(frame.url()); return url.origin !== initial.origin || url.search || url.hash; }
      catch { return true; }
    })) {
      throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
    }
    this.#steps = []; this.#failure = undefined; this.#documents.clear(); this.#contexts.clear();
    this.#authentication = undefined; this.#privateBoundary = false; this.#boundary = undefined; this.#transition = undefined; this.#captureOrigins.clear();
    this.#frameUrls.clear(); this.#frameDocuments.clear();
    this.#pending = undefined; this.#requested = undefined; this.#last = undefined; this.#rootDocument = undefined; this.#loading = false;
    this.#origin = initialOrigin === undefined ? new URL(page.url()).origin : semanticOrigin(initialOrigin); this.#currentOrigin = this.#origin;
    const id = randomUUID().replaceAll('-', '');
    this.#config = { binding: `__hb_record_${id}`, control: `__hb_control_${id}`, epoch: id,
      origin: this.#origin, manualOnly: manualOnly === true, originAware: originAware === true, captureOrigins: [] };
    if (this.#opaque(initial.href)) {
      if (this.#publicBoundary(initial.href)) this.#pausePublic(initial.href);
      else this.#pauseAuthentication();
    }
    try {
      const session = this.#session = await page.context().newCDPSession(page);
      session.on('Runtime.executionContextCreated', ({ context }) => this.#contexts.set(context.id, context.auxData));
      session.on('Runtime.executionContextDestroyed', ({ executionContextId }) => {
        this.#contexts.delete(executionContextId); this.#frameDocuments.delete(executionContextId);
      });
      session.on('Runtime.executionContextsCleared', () => { this.#contexts.clear(); this.#frameDocuments.clear(); });
      session.on('Runtime.bindingCalled', event => this.#receive(event));
      session.on('Page.frameStartedNavigating', ({ frameId, url, loaderId, navigationType }) => {
        if (frameId !== this.#root || !this.#failedNavigation) return;
        // Chromium keeps this loader across HTTP redirects of the explicitly retried submission.
        const retry = typeof url === 'string' && ['reload', 'reloadBypassingCache'].includes(navigationType)
          && navigationDigest(url) === this.#failedNavigation.digest;
        this.#failedNavigation.retryLoader = retry ? loaderId : undefined;
      });
      session.on('Page.frameRequestedNavigation', event => {
        if (event.frameId !== this.#root) return;
        this.#navigationVersion++;
        if (this.#config?.manualOnly && this.#opaque(event.url)) {
          if (!this.#publicBoundary(event.url)) this.#pauseAuthentication();
          return;
        }
        if (this.#last?.type === 'input') this.#reject('WORKSPACE_RECORDING_UNSUPPORTED');
        else if (['tap', 'key'].includes(this.#last?.type)) this.#requested = this.#last;
      });
      session.on('Page.frameNavigated', ({ frame }) => {
        const value = frame.url + (frame.urlFragment ?? '');
        if (frame.id === this.#root && (frame.unreachableUrl || frame.url.startsWith('chrome-error:'))) {
          this.#navigationVersion++;
          this.#frameUrls.set(frame.id, { clean: false });
          // Chrome's error document has no operator actions or authentication evidence.
          const destination = frame.unreachableUrl;
          const observed = destination && this.#url(destination);
          const privateForm = this.#authentication?.state === 'pending';
          const canRetry = privateForm ? this.#submittedLogin(observed) : observed?.clean && publicCaptureUrl(destination, true);
          // Keep the form paused across operator approval. Retain only an exact destination digest.
          const digest = canRetry && navigationDigest(destination);
          if (!this.#config?.manualOnly || !digest || this.#boundary?.state === 'pending'
              || this.#failedNavigation && this.#failedNavigation.digest !== digest) {
            this.#reject('PAGE_LOAD_FAILED');
          } else this.#failedNavigation = { digest };
          return;
        }
        this.#frameUrls.set(frame.id, this.#url(value, frame.id === this.#root));
        if (frame.id === this.#root) this.#navigate(value, false, frame.loaderId);
      });
      session.on('Page.navigatedWithinDocument', event => {
        this.#frameUrls.set(event.frameId, this.#url(event.url, event.frameId === this.#root));
        if (event.frameId === this.#root) {
          // History API transitions have no frameRequestedNavigation event.
          if (event.navigationType === 'historyApi' && this.#last?.type === 'tap'
              && this.#last.frameId === this.#root) this.#requested = this.#last;
          this.#navigate(event.url, true);
        }
      });
      session.on('Page.frameStartedLoading', event => { if (event.frameId === this.#root) this.#loading = true; });
      session.on('Page.frameStoppedLoading', event => { if (event.frameId === this.#root) this.#loading = false; });
      for (const event of ['Page.windowOpen', 'Page.downloadWillBegin', 'Page.javascriptDialogOpening']) {
        session.on(event, () => this.#reject('WORKSPACE_RECORDING_UNSUPPORTED'));
      }
      session.on('Page.frameDetached', ({ frameId }) => {
        this.#frameUrls.delete(frameId);
        for (const [id, context] of this.#contexts) if (context?.frameId === frameId) this.#frameDocuments.delete(id);
      });
      await session.send('Page.enable');
      const tree = (await session.send('Page.getFrameTree')).frameTree;
      if (tree.frame.unreachableUrl || tree.frame.url.startsWith('chrome-error:')) throw new Error('PAGE_LOAD_FAILED');
      this.#root = tree.frame.id;
      const remember = node => {
        this.#frameUrls.set(node.frame.id, this.#url(node.frame.url + (node.frame.urlFragment ?? ''), node.frame.id === this.#root));
        node.childFrames?.forEach(remember);
      };
      remember(tree);
      await session.send('Runtime.enable');
      await session.send('Runtime.addBinding', { name: this.#config.binding });
      const source = this.#source();
      this.#script = (await session.send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier;
      for (const [contextId, context] of this.#contexts) {
        if (!context?.isDefault) continue;
        const installed = await session.send('Runtime.evaluate', { expression: source, contextId, timeout: 1000 });
        if (installed.exceptionDetails) throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
      }
      if (!this.#rootDocument || this.#failure) throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
    } catch (error) {
      await this.cancel();
      throw new Error(error?.message === 'PAGE_LOAD_FAILED' ? 'PAGE_LOAD_FAILED' : 'WORKSPACE_RECORDING_UNSUPPORTED');
    }
  }

  #receive(event) {
    if (!this.#session || event.name !== this.#config?.binding || this.#failure || this.#failedNavigation || event.payload.length > 8000) return;
    try {
      const context = this.#contexts.get(event.executionContextId);
      if (!context?.isDefault) return;
      const data = JSON.parse(event.payload);
      if (data.epoch !== this.#config.epoch || typeof data.documentId !== 'string' || data.documentId.length > 100
        || !Number.isSafeInteger(data.sequence)) throw new Error();
      const url = this.#frameUrls.get(context.frameId);
      const paused = this.#config.manualOnly && (this.#authentication?.state === 'pending' || this.#boundary?.state === 'pending');
      if (paused && context.frameId !== this.#root) return;
      if (!url?.clean && !paused) { this.#reject('WORKSPACE_RECORDING_UNSUPPORTED'); return; }
      if (data.kind === 'ready') {
        if (data.sequence !== 0 || this.#documents.has(data.documentId)) throw new Error();
        if (context.frameId !== this.#root && (!Array.isArray(data.frames) || !data.frames.length)) throw new Error();
        this.#frameDocuments.set(event.executionContextId, data.documentId);
        this.#documents.set(data.documentId, 1);
        if (context.frameId === this.#root) {
          this.#rootDocument = data.documentId;
          if (this.#boundary) this.#boundary.documentId = data.documentId;
        }
        return;
      }
      if (this.#documents.get(data.documentId) !== data.sequence) throw new Error();
      this.#documents.set(data.documentId, data.sequence + 1);
      if (['authentication', 'authentication-ready'].includes(data.kind)) {
        if (!this.#config.manualOnly || context.frameId !== this.#root || !url?.clean || url.origin !== this.#origin
            || this.#frameDocuments.get(event.executionContextId) !== data.documentId
            || Object.keys(data).some(key => !['epoch', 'documentId', 'sequence', 'kind', ...(data.kind === 'authentication' ? ['action'] : [])].includes(key))
            || data.action !== undefined
            && !['username', 'password', 'verification', 'submit', 'buttonClick', 'privateInput'].includes(data.action)) throw new Error();
        if (data.kind === 'authentication') {
          this.#pauseAuthentication(); this.#privateBoundary = true;
          if (data.action) {
            if (this.#guided && ['submit', 'buttonClick'].includes(data.action)) this.#guidedSubmitted = true;
            const actions = this.#authentication.actions ??= [];
            if (actions.at(-1) !== data.action && actions.length < 32) actions.push(data.action);
          }
        } else if (this.#authentication?.state === 'pending' && this.#privateBoundary && (!this.#guided || this.#guidedSubmitted)) {
          this.#authentication.state = 'complete'; this.#privateBoundary = false;
          this.#guided = false;
          this.#requested = undefined; this.#pending = undefined; this.#last = undefined;
        }
        return;
      }
      if (data.kind === 'unsupported') {
        this.#reject(data.error === 'WORKSPACE_RECORDING_LOGIN_REQUIRED' ? data.error : 'WORKSPACE_RECORDING_UNSUPPORTED'); return;
      }
      if (paused) return;
      if (data.kind === 'settled') {
        if (this.#pending?.action === data.action && this.#pending.documentId === data.documentId) {
          if (data.navigates === true) this.#requested = this.#pending;
          this.#pending = undefined;
        }
        return;
      }
      if (data.kind !== 'step') throw new Error();
      if (recordingPagePrivacy(this.#page)?.contains(data.step)) {
        this.#last = undefined; this.#pending = undefined; this.#requested = undefined; return;
      }
      const step = semanticStep({ ...data.step, ...(this.#config.originAware ? { sourceOrigin: url.origin } : {}) });
      // Recording captures human actions as a draft; it does not authorize automatic replay.
      // Preserve sourceOrigin so execution admission and replay can reject unsupported actions.
      if (url.origin !== this.#origin && !['tap', 'scroll'].includes(step.type)) return;
      if (context.frameId !== this.#root && !step.locator?.frames?.length) throw new Error();
      const index = this.#append(step, data.documentId);
      this.#requested = undefined;
      this.#last = { type: step.type, frameId: context.frameId, index, documentId: data.documentId, action: data.sequence };
      this.#pending = step.type === 'tap' ? this.#last : undefined;
    } catch { this.#reject('WORKSPACE_RECORDING_INCOMPLETE'); }
  }

  #append(step, documentId) {
    const previous = this.#steps.at(-1);
    const sameSegment = !this.#authentication || this.#steps.length > this.#authentication.afterStep;
    if (sameSegment && step.type === 'input' && previous?.step.type === 'input' && previous.documentId === documentId
      && JSON.stringify(previous.step.locator) === JSON.stringify(step.locator)) {
      previous.step = step; return this.#steps.length - 1;
    }
    if (sameSegment && ['select', 'check'].includes(step.type) && previous?.step.type === step.type && previous.documentId === documentId
      && JSON.stringify(previous.step) === JSON.stringify(step)) return this.#steps.length - 1;
    if (this.#steps.length >= MAX_RECORDED_ACTIONS) { this.#reject('WORKSPACE_RECORDING_LIMIT'); return -1; }
    this.#steps.push({ step, documentId });
    return this.#steps.length - 1;
  }

  #navigate(value, withinDocument = false, loaderId) {
    if (!this.#config || this.#failure) return;
    this.#navigationVersion++;
    try {
      if (this.#failedNavigation) {
        const destination = this.#url(value);
        const exact = navigationDigest(value) === this.#failedNavigation.digest;
        const privateRetry = this.#submittedLogin(destination)
          && (exact || loaderId && loaderId === this.#failedNavigation.retryLoader);
        if (withinDocument || !(exact && destination.clean || privateRetry)) {
          this.#reject('PAGE_LOAD_FAILED');
          return;
        }
        this.#failedNavigation = undefined;
      }
      if (this.#config.manualOnly && this.#opaque(value)) {
        if (this.#publicBoundary(value) && this.#authentication?.state !== 'pending') this.#pausePublic(value);
        else this.#pauseAuthentication();
        return;
      }
      if (this.#authentication?.state === 'pending') {
        if (new URL(value).origin !== this.#origin || this.#privateBoundary) return;
        this.#authentication.state = 'complete';
        this.#requested = undefined; this.#pending = undefined; this.#last = undefined;
        return;
      }
      if (withinDocument && this.#last?.type === 'input') throw new Error();
      const url = new URL(value);
      if (!this.#url(value).clean) throw new Error();
      const path = semanticPath(url.href.slice(url.origin.length));
      if (this.#authentication?.state === 'complete' && this.#steps.length <= this.#authentication.afterStep) return;
      const click = this.#requested ?? this.#pending;
      const step = click && this.#steps[click.index]?.step;
      if (['tap', 'key'].includes(step?.type)) {
        step.navigation = path;
        if (this.#config.originAware) step.navigationOrigin = url.origin;
      } else this.#append({ type: 'navigate', target: path, ...(this.#config.originAware
        ? { sourceOrigin: this.#currentOrigin, navigationOrigin: url.origin } : {}) }, this.#rootDocument);
      this.#currentOrigin = url.origin;
      if (this.#config.originAware && url.origin !== this.#origin) this.#boundary = {
        state: 'active', origin: url.origin, documentId: this.#rootDocument, afterStep: this.#steps.length };
      else this.#boundary = undefined;
      this.#requested = undefined; this.#pending = undefined; this.#last = undefined;
    } catch { this.#reject('WORKSPACE_RECORDING_UNSUPPORTED'); }
  }

  #reject(error) {
    if (this.#failure) return;
    this.#failure = error; this.#steps = []; this.#authentication = undefined; this.#privateBoundary = false; this.#boundary = undefined; this.#transition = undefined;
  }

  #url(value, mainFrame = true) {
    try {
      if (recordingPagePrivacy(this.#page)?.contains(value)) return { clean: false };
      const url = new URL(value);
      const http = ['http:', 'https:'].includes(url.protocol);
      const own = http && url.origin === this.#origin && !url.username && !url.password;
      // Only public foreign documents need their URL for a later explicit capture grant.
      return { origin: url.origin, own, href: url.origin !== this.#origin && publicCaptureUrl(value) ? value : undefined,
        clean: (!this.#config?.manualOnly || http)
        && (url.origin === this.#origin || this.#config?.originAware && this.#captureOrigins.has(url.origin) && publicCaptureUrl(value))
        && !url.username && !url.password && (!/[?#]/.test(url.href)
          || mainFrame && this.#config.manualOnly && url.origin === this.#origin && publicCaptureUrl(value, true)) };
    } catch { return { clean: false }; }
  }

  #submittedLogin(destination) {
    return destination?.own && this.#privateBoundary && this.#authentication?.state === 'pending'
      && ['submit', 'buttonClick'].includes(this.#authentication.actions?.at(-1));
  }

  #opaque(value) { return !this.#url(value).clean; }

  #publicBoundary(value) {
    return this.#config?.originAware && !recordingPagePrivacy(this.#page)?.contains(value) && publicCaptureUrl(value)
      && new URL(value).origin !== this.#origin;
  }

  #pausePublic(value) {
    const origin = new URL(value).origin;
    if (this.#boundary?.state === 'pending' && this.#boundary.origin === origin) {
      // Navigation while paused is not a captured click chain. Restart from the explicitly approved page.
      this.#steps = this.#steps.slice(0, this.#boundary.afterStep);
      this.#boundary.documentId = '';
      this.#transition = { value };
      return;
    }
    const click = this.#requested ?? this.#pending;
    const afterStep = click && ['tap', 'key'].includes(this.#steps[click.index]?.step.type) ? click.index : this.#steps.length;
    this.#transition = { value, click };
    this.#boundary = { state: 'pending', origin, documentId: '', afterStep };
    this.#requested = undefined; this.#pending = undefined; this.#last = undefined;
  }

  #source(origins = this.#captureOrigins) {
    return `(${installSemanticDocument.toString()})(${JSON.stringify({ ...this.#config, captureOrigins: [...origins] })},${describeSemanticElement.toString()},${installSemanticGestures.toString()},${describeSemanticFrames.toString()},${parameterizedUrl.toString()},${publicCaptureUrl.toString()},${semanticAuthenticationAction.toString()})`;
  }

  async captureOrigin(origin, documentId) {
    semanticOrigin(origin);
    const version = this.#navigationVersion;
    const current = () => this.#session && this.#config?.originAware && !this.#failure
      && this.#authentication?.state !== 'pending' && this.#boundary?.state === 'pending'
      && this.#boundary.origin === origin && this.#boundary.documentId === documentId
      && version === this.#navigationVersion;
    const check = () => { if (!current()) throw new Error('INVALID_WORKSPACE_COMMAND'); };
    check();
    const tree = (await this.#session.send('Page.getFrameTree')).frameTree;
    check();
    const value = tree.frame.url + (tree.frame.urlFragment ?? '');
    if (tree.frame.id !== this.#root || !publicCaptureUrl(value) || new URL(value).origin !== origin) {
      throw new Error('INVALID_WORKSPACE_COMMAND');
    }
    const context = [...this.#contexts].find(([id, context]) => context?.isDefault && context.frameId === this.#root
      && this.#frameDocuments.get(id) === documentId);
    if (!context) throw new Error('INVALID_WORKSPACE_COMMAND');
    let proposedScript;
    try {
      // Install the next-document policy first. Until the CAS commits, runtime rejects its events.
      proposedScript = (await this.#session.send('Page.addScriptToEvaluateOnNewDocument', {
        source: this.#source(new Set([...this.#captureOrigins, origin])) })).identifier;
      check();
      const granted = await this.#session.send('Runtime.evaluate', { contextId: context[0], returnByValue: true, timeout: 1000,
        expression: `window[${JSON.stringify(this.#config.control)}]?.grant(${JSON.stringify(documentId)},${JSON.stringify(origin)})` });
      check();
      if (granted.result?.value !== true || this.#frameDocuments.get(context[0]) !== documentId) throw new Error('INVALID_WORKSPACE_COMMAND');
      await this.#session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.#script });
      check();
      // Revalidate in the exact renderer context after every asynchronous policy update.
      const verified = await this.#session.send('Runtime.evaluate', { contextId: context[0], returnByValue: true, timeout: 1000,
        expression: `window[${JSON.stringify(this.#config.control)}]?.verify(${JSON.stringify(documentId)},${JSON.stringify(origin)})` });
      check();
      if (verified.result?.value !== true || this.#frameDocuments.get(context[0]) !== documentId) throw new Error('INVALID_WORKSPACE_COMMAND');
      this.#script = proposedScript; proposedScript = undefined;
      this.#captureOrigins.add(origin);
      // Use only the navigation observer's current URL, never overwrite it with a pre-await snapshot.
      const observed = this.#frameUrls.get(this.#root);
      if (!observed || observed.href !== value) { this.#reject('WORKSPACE_RECORDING_INCOMPLETE'); throw new Error('INVALID_WORKSPACE_COMMAND'); }
      this.#frameUrls.set(this.#root, this.#url(observed.href));
      this.#requested = this.#transition?.click;
      this.#boundary = undefined; this.#transition = undefined;
      this.#navigate(observed.href);
      return this.progress();
    } catch (error) {
      // A navigation racing issuance cannot inherit a half-applied capability. Close this recorder.
      if (proposedScript) await this.#session?.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: proposedScript }).catch(() => {});
      if (version !== this.#navigationVersion) this.#reject('WORKSPACE_RECORDING_INCOMPLETE');
      throw error;
    }
  }

  #pauseAuthentication() {
    if (this.#failure) return;
    this.#boundary = undefined; this.#transition = undefined;
    if (this.#authentication?.state !== 'pending') {
      const actions = this.#authentication?.afterStep === this.#steps.length ? this.#authentication.actions : undefined;
      this.#authentication = { afterStep: this.#steps.length, state: 'pending', ...(actions ? { actions } : {}) };
    }
    this.#requested = undefined; this.#pending = undefined; this.#last = undefined;
  }

  #recording() {
    return { steps: this.#steps.map(item => item.step),
      ...(this.#authentication ? { recordingAuthentication: { ...this.#authentication } } : {}),
      ...(this.#boundary?.documentId ? { recordingBoundary: { ...this.#boundary } } : {}) };
  }

  invalidate(error = 'WORKSPACE_RECORDING_INCOMPLETE') { this.#reject(error); }

  async markCredentialForm(page, { account, password, submit }) {
    const documentId = this.#rootDocument;
    if (!this.canFillCredential(page) || recordingPagePrivacy(page)?.contains(this.#recording())) throw new Error('RECORDING_FILL_UNAVAILABLE');
    const accepted = await account.evaluate((field, args) => window[args.control]?.credentialForm(
      args.documentId, field, args.password, args.submit), { documentId, control: this.#config.control, password, submit });
    if (accepted !== true || this.#rootDocument !== documentId) throw new Error('RECORDING_FILL_STALE');
    this.#guided = true; this.#guidedSubmitted = false;
    this.#pauseAuthentication(); this.#privateBoundary = true;
  }

  confirmCredentialFill() {
    if (!this.#guided || this.#failure || this.#authentication?.state !== 'pending') throw new Error('RECORDING_FILL_UNCONFIRMED');
    const actions = this.#authentication.actions ??= [];
    for (const action of ['username', 'password']) if (actions.at(-1) !== action && actions.length < 32) actions.push(action);
  }

  progress() {
    return this.#failure ? { steps: [], error: this.#failure }
      : structuredClone(this.#recording());
  }

  async captureInput() {
    if (!this.#session || this.#failure || this.#failedNavigation) return;
    for (const [contextId, context] of this.#contexts) {
      if (!context?.isDefault || !this.#frameDocuments.has(contextId)) continue;
      await this.#session.send('Runtime.evaluate', { expression: `window[${JSON.stringify(this.#config.control)}]?.capture()`,
        contextId, timeout: 1000 });
    }
  }

  async #markers(method, check) {
    if (this.#config.manualOnly && (this.#authentication?.state === 'pending' || this.#boundary?.state === 'pending')) return [];
    const markers = [];
    for (const [contextId, context] of this.#contexts) {
      if (!context?.isDefault || !this.#frameUrls.has(context.frameId)) continue;
      check?.(this.#frameUrls.get(context.frameId));
      const result = await this.#session.send('Runtime.evaluate', {
        expression: `window[${JSON.stringify(this.#config.control)}]?.${method}()`, contextId, returnByValue: true, timeout: 1000
      }).catch(() => { throw new Error('WORKSPACE_RECORDING_INCOMPLETE'); });
      const marker = result.result?.value;
      if (result.exceptionDetails || !this.#matchesMarker(contextId, marker)) throw new Error('WORKSPACE_RECORDING_INCOMPLETE');
      if (method === 'handoff' && marker.settled !== true) throw new Error('WORKSPACE_BUSY');
      markers.push({ contextId, marker });
    }
    if (!markers.length) throw new Error('WORKSPACE_RECORDING_INCOMPLETE');
    return markers;
  }

  #matchesMarker(contextId, marker) {
    return Boolean(marker?.documentId) && this.#frameDocuments.get(contextId) === marker.documentId
      && this.#documents.get(marker.documentId) === marker.sequence;
  }

  /** Verify the live renderer identities and settled input under the current document policy. */
  async confirmHandoff(page, checkOwner) {
    const session = this.#session, version = this.#navigationVersion;
    const check = frame => {
      checkOwner(frame?.origin);
      if (this.#failure) throw new Error(this.#failure);
      if (!session || session !== this.#session || !this.#config?.manualOnly) throw new Error('WORKSPACE_RECORDING_INCOMPLETE');
      if (this.#authentication?.state === 'pending' || frame && !frame.clean) throw new Error('WORKSPACE_SENSITIVE');
      if (this.#loading || this.#failedNavigation || this.#pending || this.#requested || this.#boundary?.state === 'pending'
          || version !== this.#navigationVersion) throw new Error('WORKSPACE_BUSY');
    };
    check();
    const markers = await this.#markers('handoff', check);
    check();
    if (markers.length !== page.frames().length || !markers.some(({ marker }) => marker.documentId === this.#rootDocument)
        || markers.some(({ contextId, marker }) => !this.#matchesMarker(contextId, marker))) throw new Error('WORKSPACE_RECORDING_INCOMPLETE');
  }

  async snapshot() {
    if (this.#failure) return { steps: [], error: this.#failure };
    if (!this.#session) return { steps: [], error: 'WORKSPACE_RECORDING_INCOMPLETE' };
    const version = this.#navigationVersion;
    // A renderer may disappear while navigation commits. That is pending capture, not lost evidence.
    if (this.#loading || this.#failedNavigation) return { steps: [], error: 'WORKSPACE_BUSY' };
    try {
      await this.#markers('marker');
      if (this.#failure) return { steps: [], error: this.#failure };
      if (version !== this.#navigationVersion || this.#loading || this.#pending) return { steps: [], error: 'WORKSPACE_BUSY' };
      if (this.#authentication?.state === 'pending' || this.#boundary?.state === 'pending') return structuredClone(this.#recording());
      return structuredClone(this.#recording());
    } catch {
      // Never downgrade an explicit recorder failure or a same-generation marker mismatch.
      if (this.#failure) return { steps: [], error: this.#failure };
      return { steps: [], error: version !== this.#navigationVersion ? 'WORKSPACE_BUSY' : 'WORKSPACE_RECORDING_INCOMPLETE' };
    }
  }

  async stop() {
    if (!this.#session) return structuredClone(this.#result);
    if (this.#failedNavigation) this.#reject('PAGE_LOAD_FAILED');
    if (this.#failure === 'PAGE_LOAD_FAILED') {
      this.#result = { steps: [], error: this.#failure };
      await this.#detach();
      return structuredClone(this.#result);
    }
    if (this.#authentication?.state === 'pending') {
      // Drain navigation notifications before deciding whether the boundary still blocks stop.
      try { await this.#session.send('Page.getFrameTree'); }
      catch { this.#reject('WORKSPACE_RECORDING_INCOMPLETE'); }
    }
    if (this.#authentication?.state === 'complete') {
      try { await this.#markers('marker'); }
      catch { this.#reject('WORKSPACE_RECORDING_INCOMPLETE'); }
    }
    if (this.#authentication && (this.#authentication.state === 'pending' || this.#steps.length <= this.#authentication.afterStep)) {
      // Explicit stop freezes the known public prefix; pending is not authentication proof.
      this.#result = this.#failure ? { steps: [], error: this.#failure } : this.#recording();
      await this.#detach();
      return structuredClone(this.#result);
    }
    if (this.#boundary?.state === 'pending') this.#steps = this.#steps.slice(0, this.#boundary.afterStep);
    try {
      await this.#session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.#script });
      this.#script = undefined;
      await this.#markers('stop');
      if (this.#loading) this.#reject('WORKSPACE_RECORDING_INCOMPLETE');
    } catch { this.#reject('WORKSPACE_RECORDING_INCOMPLETE'); }
    this.#result = this.#failure ? { steps: [], error: this.#failure } : this.#recording();
    await this.#detach();
    return structuredClone(this.#result);
  }

  async cancel() {
    this.#page = undefined; this.#guided = false; this.#guidedSubmitted = false;
    if (this.#session) {
      await this.#session.send('Runtime.evaluate', { expression: `window[${JSON.stringify(this.#config.control)}]?.stop()`, timeout: 1000 }).catch(() => {});
      await this.#detach();
    }
    this.#result = { steps: [] }; this.#steps = []; this.#authentication = undefined; this.#privateBoundary = false; this.#boundary = undefined; this.#transition = undefined; this.#captureOrigins.clear();
    this.#failedNavigation = undefined;
  }

  async #detach() {
    const session = this.#session;
    this.#session = undefined;
    try {
      if (this.#script) await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.#script });
      await Promise.allSettled([...this.#contexts].filter(([, context]) => context?.isDefault).map(([contextId]) =>
        session.send('Runtime.evaluate', { expression: `window[${JSON.stringify(this.#config.control)}]?.stop()`, contextId, timeout: 1000 })));
      await session.send('Runtime.removeBinding', { name: this.#config.binding });
    } catch { /* The page may have navigated or closed; detach still releases our protocol session. */ }
    finally {
      await session.detach().catch(() => {});
      this.#script = undefined; this.#config = undefined;
    }
  }
}
