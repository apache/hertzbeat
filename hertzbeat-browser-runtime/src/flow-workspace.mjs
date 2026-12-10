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
import { WorkspaceFrame } from './workspace-frame.mjs';
import { SemanticRecorder } from './semantic-recorder.mjs';
import { WorkspaceInteraction } from './workspace-interaction.mjs';
import { captureWorkspaceCheckpoint } from './workspace-stream.mjs';
import { browserEgressMode } from './browser-egress.mjs';
import { NekoPrivacyGuard } from './neko-privacy-guard.mjs';
import { manualOnlyBootstrap } from './manual-only.mjs';
import { configuredOrigin } from './target-scope.mjs';
import { authenticated, scopedStorage } from './auth-session.mjs';
import { hasHumanChallenge } from './login-discovery.mjs';
import { parameterizedUrl } from './semantic-step.mjs';
import { publicCaptureUrl } from './capture-origin.mjs';
import { fillCredentialForm, recordingFillOrigin } from './recording-credential.mjs';
import { recordingMaskAvailable, recordingPagePrivacy } from './recording-credential-privacy.mjs';

const recordingFailures = new Set(['WORKSPACE_RECORDING_UNSUPPORTED', 'WORKSPACE_RECORDING_LOGIN_REQUIRED',
  'WORKSPACE_RECORDING_INCOMPLETE', 'WORKSPACE_RECORDING_LIMIT', 'PAGE_LOAD_FAILED']);

function snapshotRouteAllowed(url) {
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
    && !parameterizedUrl(url.origin + url.pathname)
    && (!/[?#]/.test(url.href) || publicCaptureUrl(url.href, true));
}

/** Step-boundary control of the executor's page; never creates or owns another browser. */
export class FlowWorkspace {
  #busy = false;
  #domainBusy = false;
  #human = false;
  #recording = false;
  #reviewPage;
  #recordingOwner;
  #credentialView;
  #recorder;
  #uncertain = false;
  #frame = new WorkspaceFrame();
  #interaction;
  #environment;
  #privacy; #privacyFailure; #sensitive = false; #privacyFactory;
  constructor(flow, { recorder = new SemanticRecorder(), privacyGuard = () => new NekoPrivacyGuard(), environment = process.env } = {}) {
    this.flow = flow; this.#recorder = recorder; this.#interaction = new WorkspaceInteraction(flow, recorder);
    this.#privacyFactory = privacyGuard;
    this.#environment = environment;
  }

  assertExecutable(task) {
    if (this.flow.manualOnly && !manualOnlyBootstrap(this.flow, task)) throw new Error('WORKSPACE_MANUAL_ONLY');
    if (task?.phase === 'open' && task.manualOnly === true && this.#environment.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT === 'screenshot'
        && browserEgressMode(this.#environment) === 'disabled') {
      throw new Error('DOMAIN_UNVERIFIED');
    }
    if (this.#sensitive) throw new Error('WORKSPACE_SENSITIVE');
    if (this.#busy || this.#domainBusy) throw new Error('WORKSPACE_BUSY');
    if (this.#human) throw new Error('WORKSPACE_HUMAN_CONTROL');
    if (this.#uncertain) throw new Error('WORKSPACE_ACTION_UNCONFIRMED');
    if (this.flow.page?.isClosed() || this.flow.state?.scopeFailure) throw new Error('WORKSPACE_UNAVAILABLE');
  }

  async execute(action, task) {
    this.assertExecutable(task);
    this.#busy = true;
    try { return await action(); } finally { this.#busy = false; }
  }

  async renewConnection() {
    if (this.#sensitive || this.#busy || this.#domainBusy || !this.#human || !this.flow.desktop || !await this.flow.desktop.connected()) {
      throw new Error('WORKSPACE_KEEPALIVE_REJECTED');
    }
  }

  /** Private pipe only. A browser client can neither supply material nor select an origin here. */
  async fillRecordingCredential(command, release) {
    const { page, rootDeadline, originPolicy, egress } = this.flow;
    const origin = recordingFillOrigin(command, rootDeadline);
    if (this.#busy || this.#domainBusy || typeof release !== 'function' || !this.#credentialSurface(page)
        || origin !== configuredOrigin(page.url())) throw new Error('RECORDING_FILL_UNAVAILABLE');
    const displayed = this.#credentialView;
    if (!displayed || displayed.id !== command.frameId || displayed.leaseId !== command.leaseId) throw new Error('RECORDING_FILL_STALE');
    const capability = originPolicy.capability;
    const admitted = () => this.#verifiedPageRecording() && this.flow.egress === egress && this.flow.originPolicy === originPolicy
      && originPolicy.capability.generation === capability.generation && originPolicy.capability.networkPolicyFingerprint === capability.networkPolicyFingerprint
      && page === this.flow.page && this.flow.context === page.context() && this.flow.context.pages().length === 1
      && !originPolicy.failure && !this.flow.state?.scopeFailure && Date.now() < Math.min(this.flow.workspaceDeadline, rootDeadline)
      && page.frames().every(frame => originPolicy.allows(frame.url()));
    const check = async () => {
      const current = () => {
        if (!this.#credentialSurface(page) || egress.targetAuthority?.generation !== displayed.generation
            || egress.targetAuthority?.revision !== displayed.revision || !admitted()) throw new Error('RECORDING_FILL_STALE');
      };
      current();
      try { await this.#interaction.checkSurface(page, command.frameId, command.leaseId); }
      catch { throw new Error('RECORDING_FILL_STALE'); }
      current();
    };
    this.#busy = true;
    try {
      await check();
      await fillCredentialForm({ page, origin, command, release, check, recorder: this.#recorder, admitted,
        expiresAt: Math.min(this.flow.workspaceDeadline, rootDeadline) });
    } catch (error) {
      if (error.message === 'RECORDING_FILL_UNCONFIRMED') this.#uncertain = true;
      throw error;
    } finally { this.#busy = false; }
  }

  /** Private Collector capture. Authentication state never enters a workspace reply. */
  async workspaceState({ readyText } = {}) {
    if (typeof readyText !== 'string' || !readyText.trim() || readyText.length > 500 || parameterizedUrl(readyText)) {
      throw new Error('AUTH_SUCCESS_NOT_CONFIRMED');
    }
    if (this.#busy || this.#domainBusy || this.#recording) throw new Error('SESSION_SNAPSHOT_REJECTED');
    const { page, context, desktop, originPolicy, egress, rootDeadline, workspaceDeadline } = this.flow;
    let identity, network, permission;
    let navigation = 0;
    let input;
    const navigated = frame => { if (frame === page.mainFrame()) navigation++; };
    const requested = request => {
      try { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigation++; }
      catch { navigation++; }
    };
    const check = () => {
      if (!this.flow.manualOnly || !this.#human || this.#sensitive || this.#uncertain || this.flow.sensitive
          || !this.flow.ready || this.flow.session || this.flow.state?.scopeFailure || !page || page.isClosed()
          || this.flow.page !== page || this.flow.context !== context || page.context() !== context
          || !desktop || this.flow.desktop !== desktop || context.pages().length !== 1 || navigation
          || this.flow.rootDeadline !== rootDeadline || rootDeadline !== undefined && Date.now() >= rootDeadline
          || this.flow.workspaceDeadline !== workspaceDeadline || workspaceDeadline !== undefined && Date.now() >= workspaceDeadline) {
        throw new Error('SESSION_SNAPSHOT_REJECTED');
      }
      const target = new URL(this.flow.url), current = new URL(page.url());
      if (current.origin !== target.origin || !snapshotRouteAllowed(target) || !snapshotRouteAllowed(current)
          || page.frames().some(frame => {
            if (frame === page.mainFrame()) return false;
            try { const url = new URL(frame.url()); return url.origin !== target.origin || url.search || url.hash; }
            catch { return true; }
          })) throw new Error('SESSION_SNAPSHOT_REJECTED');
      const view = desktop.view();
      if (identity && ['provider', 'sessionId', 'token'].some(key => view[key] !== identity[key])) throw new Error('SESSION_SNAPSHOT_REJECTED');
      if (this.flow.originPolicy !== originPolicy || this.flow.egress !== egress
          || originPolicy && (originPolicy.capability.status !== 'VERIFIED' || originPolicy.approvalPending(page)
            || !originPolicy.allows(page.url()) || permission !== undefined && permission !== JSON.stringify(originPolicy.capability))
          || egress && (egress.capability?.status !== 'VERIFIED' || network !== undefined && network !== JSON.stringify(egress.capability))) {
        throw new Error('SESSION_SNAPSHOT_REJECTED');
      }
      if (this.#recorder.progress?.().recordingAuthentication?.state === 'pending') throw new Error('AUTH_SUCCESS_NOT_CONFIRMED');
    };
    this.#busy = true;
    try {
      check();
      identity = { ...desktop.view() };
      permission = originPolicy ? JSON.stringify(originPolicy.capability) : undefined;
      network = egress ? JSON.stringify(egress.capability) : undefined;
      page.on('framenavigated', navigated); page.on('request', requested);
      input = await page.evaluateHandle(() => {
        const abort = new AbortController();
        const observation = { changed: false, stop: () => abort.abort() };
        for (const type of ['pointerdown', 'keydown', 'input', 'change', 'wheel']) {
          document.addEventListener(type, event => { if (event.isTrusted) observation.changed = true; }, { capture: true, signal: abort.signal });
        }
        return observation;
      });
      const confirm = async () => {
        check();
        if (!await desktop.connected()) throw new Error('SESSION_SNAPSHOT_REJECTED');
        if (!await authenticated(page, { loginUrl: this.flow.url, readyText }) || await hasHumanChallenge(page.mainFrame())
            || await input.evaluate(value => value.changed)) throw new Error('AUTH_SUCCESS_NOT_CONFIRMED');
        check();
      };
      await confirm();
      const state = scopedStorage(await context.storageState({ indexedDB: true }), this.flow.url);
      if (Buffer.byteLength(JSON.stringify(state)) > 262144) throw new Error('SESSION_STATE_LIMIT');
      await confirm();
      return state;
    } catch (error) {
      throw new Error(['AUTH_SUCCESS_NOT_CONFIRMED', 'SESSION_STATE_LIMIT'].includes(error?.message)
        ? error.message : 'SESSION_SNAPSHOT_REJECTED');
    } finally {
      page?.off('framenavigated', navigated); page?.off('request', requested);
      await input?.evaluate(value => value.stop()).catch(() => {});
      await input?.dispose().catch(() => {});
      this.#busy = false;
    }
  }

  /** Collector-only RPC; public workspace actions never select origins or grant policy. */
  async domainCommand(command) {
    const policy = this.flow.originPolicy;
    const targetInteractive = policy?.capability?.mode === 'managed-target-v1' && policy.executionMode === 'INTERACTIVE';
    if ((!targetInteractive && (!this.flow.manualOnly || !this.#human || this.#busy)) || this.#domainBusy || this.#sensitive || this.#uncertain
        || (!this.flow.desktop && !this.#verifiedPageRecording()) || !this.flow.page || this.flow.page.isClosed()) throw new Error('DOMAIN_INVALID');
    if (!policy) throw new Error('DOMAIN_UNVERIFIED');
    this.#domainBusy = true;
    try {
      if (command.type === 'domainPending') return await policy.pending(command.binding);
      if (!['domainApply', 'domainReset'].includes(command.type)) throw new Error('DOMAIN_INVALID');
      if (command.type === 'domainApply') return await policy.apply(command);
      const result = await policy.reset(command);
      if (this.#recordingOwner) {
        this.#credentialView = undefined;
        this.#recordingOwner.checkpointLease = undefined;
        this.#recordingOwner.awaitingTake = false;
      }
      return result;
    } catch (error) {
      if (['DOMAIN_UNVERIFIED', 'DOMAIN_APPLY_FAILED', 'DOMAIN_CLEANUP_PARTIAL'].includes(error?.code ?? error?.message)) await policy.close();
      throw error;
    }
    finally { this.#domainBusy = false; }
  }

  async command(command) {
    if (command.action !== 'release' && this.flow.desktop && recordingPagePrivacy(this.flow.page)) throw new Error('WORKSPACE_SENSITIVE');
    if (this.#sensitive && !['release', 'stop'].includes(command.action)) throw new Error('WORKSPACE_SENSITIVE');
    if (this.#busy || this.#domainBusy) throw new Error('WORKSPACE_BUSY');
    // Stop/release are safe even after a page closes or its navigation leaves scope.
    if (command.action === 'release' || command.action === 'stop') {
      this.#credentialView = undefined;
      if (!this.#human) throw new Error('WORKSPACE_HUMAN_CONTROL_REQUIRED');
      this.#busy = true;
      try {
        if (command.action === 'release') {
          await this.flow.originPolicy?.release();
          this.#recordingOwner = undefined;
          this.#reviewPage = undefined;
          this.#recording = false;
          try { if (this.#sensitive) await this.#privacyFailure; else await this.flow.desktop?.release(); }
          catch (error) { this.#uncertain = true; throw error; }
          await this.#privacy?.stop(); this.#privacy = undefined;
          await this.#recorder.cancel(); this.#human = false; await this.#interaction.close(); await this.#frame.clear(); return {};
        }
        this.#recording = false;
        this.#interaction.prepareStop();
        const result = this.#sensitive ? { steps: [], error: 'WORKSPACE_SENSITIVE' }
          : this.#uncertain ? { steps: [], error: 'WORKSPACE_ACTION_UNCONFIRMED' } : await this.#recorder.stop();
        if (result.error === 'WORKSPACE_BUSY') {
          this.#recording = true;
          return { steps: result.steps, ...(result.recordingAuthentication ? { recordingAuthentication: result.recordingAuthentication } : {}),
            recordingError: 'WORKSPACE_BUSY', ...(this.flow.desktop ? { desktop: this.#desktopView() } : {}) };
        }
        if (result.error) {
          const continued = await this.#continueManualControl(result.error);
          if (continued) return continued;
          if (this.flow.manualOnly) return result;
        }
        if (!result.error && (result.steps?.length || result.recordingAuthentication)) this.#reviewPage = this.flow.page;
        return this.flow.desktop && !this.#uncertain ? { ...result, desktop: this.#desktopView() } : result;
      } catch (error) {
        const continued = await this.#continueManualControl(error.message);
        if (continued) return continued;
        throw error;
      } finally { await this.#interaction.releaseInput(); this.#busy = false; }
    }
    if (this.#uncertain && command.action !== 'view') throw new Error('WORKSPACE_ACTION_UNCONFIRMED');
    const page = this.flow.page;
    if (!page || page.isClosed() || this.flow.state?.scopeFailure || !this.flow.ready) throw new Error('WORKSPACE_UNAVAILABLE');
    const livePage = command.action === 'view' || command.action === 'interact';
    const pageOnly = this.flow.workspaceTransport === 'screenshot' || !this.flow.desktop && (this.flow.manualOnly || livePage)
      && this.#environment.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT === 'screenshot';
    const pendingAtAdmission = pageOnly && this.#assertPageRecording(page, command.action);
    if (command.action === 'reattachRecording') {
      if (Object.keys(command).some(key => !['id', 'type', 'deadline', 'action'].includes(key))) throw new Error('INVALID_WORKSPACE_COMMAND');
      return this.#reattachRecording(page);
    }
    if (command.action === 'take') {
      this.#credentialView = undefined;
      this.#busy = true;
      try {
        if (this.flow.desktop) {
          await this.#assertRecordable(page);
          // A manual-only scope is permanently barred from automation. Its recorder filters private fields,
          // while ordinary SPA loading and human login must not trigger a whole-page control policy.
          if (!this.flow.manualOnly && !this.#privacy) {
            this.#privacy = this.#privacyFactory();
            await this.#privacy.start(page, () => this.#rejectNativePrivacy(), { manualOnly: this.flow.manualOnly === true });
          }
          if (this.#sensitive) throw new Error('WORKSPACE_SENSITIVE');
          // Native input has no per-action private-pipe notification with which to invalidate locator caches.
          this.flow.cacheIneligible = true;
        }
        if (pageOnly && this.#recording && this.#recordingOwner?.awaitingTake) {
          this.#assertCheckpointOwner(page);
          this.#recordingOwner.awaitingTake = false;
          return {};
        }
        this.#recordingOwner = undefined; // An ordinary retake replaces the held input lease.
        await this.#interaction.begin();
        const desktop = await this.flow.desktop?.take();
        if (pageOnly) this.#assertPageRecording(page, 'take');
        if (this.#sensitive) throw new Error('WORKSPACE_SENSITIVE');
        this.#human = true;
        return desktop ? { desktop } : {};
      } catch (error) {
        if (this.flow.desktop) this.#uncertain = true;
        if (this.#sensitive) throw new Error('WORKSPACE_SENSITIVE');
        throw error;
      } finally { this.#busy = false; }
    }
    if (!this.#human) throw new Error('WORKSPACE_HUMAN_CONTROL_REQUIRED');
    if (this.flow.desktop && ['interact', 'input', 'tap'].includes(command.action)
        || pageOnly && ['input', 'tap'].includes(command.action)) {
      throw new Error('WORKSPACE_TRANSPORT_MISMATCH');
    }
    switch (command.action) {
      case 'view': {
        const result = this.flow.desktop ? { desktop: this.#desktopView() } : await this.#interaction.view();
        if (pageOnly) {
          this.#assertPageRecording(page);
          if (!this.#human) throw new Error('WORKSPACE_HUMAN_CONTROL_REQUIRED');
          this.#credentialView = undefined;
          if (!recordingPagePrivacy(page) && this.#credentialSurface(page) && await recordingMaskAvailable(page)) {
            await this.#interaction.checkSurface(page, result.frame.id, result.frame.leaseId);
            if (this.#credentialSurface(page)) {
              const { generation, revision } = this.flow.egress.targetAuthority;
              this.#credentialView = { id: result.frame.id, leaseId: result.frame.leaseId, generation, revision };
              result.frame.credentialFillSupported = true;
            }
          }
          return result;
        }
        if (!this.#recording) return result;
        const recording = this.#recorder.progress();
        return { ...result, steps: recording.steps,
          ...(recording.recordingAuthentication ? { recordingAuthentication: recording.recordingAuthentication } : {}),
          ...(recording.recordingBoundary ? { recordingBoundary: recording.recordingBoundary } : {}),
          ...(recording.error ? { recordingError: recording.error } : {}) };
      }
      case 'interact': {
        if (command.interaction?.type === 'pickAssertion' && (this.#recording || this.#reviewPage !== page)) {
          throw new Error('INVALID_WORKSPACE_COMMAND');
        }
        this.#busy = true;
        let result;
        try { result = await this.#interaction.command(command, this.#recording); }
        catch (error) {
          if (['WORKSPACE_STALE_FRAME', 'WORKSPACE_INPUT_SEQUENCE', 'INVALID_WORKSPACE_COMMAND', 'WORKSPACE_BUSY',
            'WORKSPACE_RECORDING_UNSUPPORTED', 'WORKSPACE_RECORDING_LOGIN_REQUIRED'].includes(error.message)) {
            if (this.#recording && command.interaction?.leaseId === this.#interaction.leaseId
                && ['WORKSPACE_STALE_FRAME', 'WORKSPACE_INPUT_SEQUENCE'].includes(error.message)) this.#recorder.invalidate();
            throw error;
          }
          this.#uncertain = true; this.#recording = false; await this.#recorder.cancel();
          throw new Error('WORKSPACE_ACTION_UNCONFIRMED');
        } finally { this.#busy = false; }
        if (pageOnly) this.#assertPageRecording(page);
        return result;
      }
      case 'frame':
        this.#busy = true;
        try {
          const recording = this.#recording ? await this.#recorder.snapshot() : undefined;
          if (recording?.error && recording.error !== 'WORKSPACE_BUSY') {
            const continued = await this.#continueManualControl(recording.error);
            if (continued) return continued;
            if (this.flow.desktop || !recordingFailures.has(recording.error)) throw new Error(recording.error);
          }
          // A snapshot may await a renderer or navigation. Never reuse a desktop view obtained before it.
          let result;
          if (pageOnly) {
            if (this.#assertPageRecording(page, 'frame') || pendingAtAdmission || recording?.error === 'WORKSPACE_BUSY'
                || this.#recording && this.#interaction.inputPending) {
              return this.#deferredCheckpoint(page, recording);
            }
            let frame, captureError;
            try { frame = await captureWorkspaceCheckpoint(page); }
            catch (error) {
              if (!['WORKSPACE_FRAME_UNAVAILABLE', 'WORKSPACE_STALE_FRAME'].includes(error.message)) throw error;
              captureError = error;
            }
            // Navigation can invalidate even a masked image before capture returns.
            if (this.#assertPageRecording(page, 'frame') || (recording && captureError?.message === 'WORKSPACE_STALE_FRAME')) {
              const current = await this.#recorder.snapshot();
              // Never attach pixels or steps from the previous document to this checkpoint.
              this.#assertPageRecording(page, 'frame');
              return this.#deferredCheckpoint(page, current, recording?.error);
            }
            if (captureError) throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
            result = { frame };
          } else {
            result = this.flow.desktop ? { desktop: this.#desktopView() }
              : { frame: await this.#frame.capture(page, !this.flow.sensitive && !this.flow.session) };
          }
          if (!recording) return result;
          return { ...result, steps: recording.steps,
            ...(recording.recordingAuthentication ? { recordingAuthentication: recording.recordingAuthentication } : {}),
          ...(recording.recordingBoundary ? { recordingBoundary: recording.recordingBoundary } : {}),
            ...(recording.error ? { recordingError: recording.error } : {}) };
        } catch (error) {
          const continued = await this.#continueManualControl(error.message);
          if (continued) return continued;
          throw error;
        }
        finally { this.#busy = false; }
      case 'captureOrigin':
        if (!this.#recording || !this.flow.manualOnly) throw new Error('INVALID_WORKSPACE_COMMAND');
        this.#busy = true;
        try {
          const result = await this.#recorder.captureOrigin(command.origin, command.documentId);
          return { ...result, ...(this.flow.desktop ? { desktop: this.#desktopView() } : {}) };
        } catch (error) {
          if (['INVALID_WORKSPACE_COMMAND', 'WORKSPACE_RECORDING_UNSUPPORTED'].includes(error.message)) throw new Error('WORKSPACE_COMMAND_REJECTED');
          throw error;
        } finally { this.#busy = false; }
      case 'record':
        this.#reviewPage = undefined;
        this.#credentialView = undefined;
        this.#busy = true;
        try {
          if (pageOnly) {
            const { originPolicy, egress, rootDeadline } = this.flow;
            const { generation, networkPolicyFingerprint } = originPolicy.capability;
            this.#recordingOwner = { page, context: this.flow.context, originPolicy, egress, rootDeadline,
              generation, networkPolicyFingerprint, checkpointLease: this.#interaction.leaseId };
          }
          if (command.originAware !== true && this.flow.originPolicy && configuredOrigin(page.url()) !== configuredOrigin(this.flow.url)) {
            throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
          }
          await this.#assertRecordable(page);
          await this.#recorder.start(page, { manualOnly: this.flow.manualOnly === true, originAware: command.originAware === true, ...(this.flow.url ? { initialOrigin: new URL(this.flow.url).origin } : {}) }); this.#recording = true;
          if (pageOnly) {
            this.#assertPageRecording(page, 'record');
            this.#assertCheckpointOwner(page);
            return { recordingReattachSupported: true };
          }
          return this.flow.desktop ? { desktop: this.#desktopView() } : {};
        } catch (error) {
          this.#recordingOwner = undefined;
          if (pageOnly) { this.#recording = false; await this.#recorder.cancel(); }
          const continued = await this.#continueManualControl(error.message);
          if (continued) return continued;
          throw error;
        }
        finally { this.#busy = false; }
      case 'input':
      case 'tap': {
        if (typeof command.target !== 'string' || !command.target.trim() || command.target.length > 200
            || /[\r\n\x00-\x1f]/.test(command.target)) throw new Error('INVALID_WORKSPACE_COMMAND');
        const input = command.action === 'input';
        if (input && (typeof command.value !== 'string' || command.value.length > 500 || typeof command.frameId !== 'string')) {
          throw new Error('INVALID_WORKSPACE_COMMAND');
        }
        if (!input && this.#recording && this.#recorder.atLimit) throw new Error('WORKSPACE_RECORDING_LIMIT');
        this.#busy = true;
        let button;
        try {
          await this.#assertRecordable(page);
          button = input ? await this.#frame.input(page, command.frameId, command.target)
            : command.frameId ? await this.#frame.target(page, command.frameId, command.target) : undefined;
        }
        catch (error) { await this.#frame.clear(); this.#busy = false; throw error; }
        // Even a timed-out click may have changed the page. Do not reuse locator cache afterwards.
        this.flow.cacheIneligible = true;
        try {
          // Strict role matching rejects ambiguous targets; never read inputs, DOM values or credentials.
          if (input) await button.fill(command.value, { timeout: 3000 });
          else await (button ?? page.getByRole('button', { name: command.target, exact: true })).click({ timeout: 3000 });
          return {};
        } catch {
          this.#uncertain = true;
          this.#recording = false;
          await this.#recorder.cancel();
          throw new Error('WORKSPACE_ACTION_UNCONFIRMED');
        }
        finally { await this.#frame.clear(); this.#busy = false; }
      }
      default: throw new Error('INVALID_WORKSPACE_COMMAND');
    }
  }
  async close() {
    this.#recordingOwner = undefined;
    let privateCloseFailed = false;
    const privacy = recordingPagePrivacy(this.flow.page);
    if (privacy?.restricted) {
      privacy.block();
      try { await this.flow.context.close(); } catch { privateCloseFailed = true; }
    }
    const results = await Promise.allSettled([
      () => this.flow.originPolicy?.close(), () => this.flow.egress?.close(),
      () => this.flow.policyStore?.close(), () => this.flow.desktop?.close(),
      () => this.#privacy?.stop(), () => this.#privacyFailure, () => this.#recorder.cancel(),
      () => this.#interaction.close(), () => this.#frame.clear(),
    ].map(action => Promise.resolve().then(action)));
    if (privateCloseFailed || results.some(value => value.status === 'rejected')) throw new Error('DOMAIN_CLEANUP_PARTIAL');
  }
  #desktopReady() {
    return Boolean(this.#human && this.flow.ready && this.flow.page && !this.flow.page.isClosed()
      && !this.flow.state?.scopeFailure && !this.#sensitive && !this.flow.sensitive && !this.#uncertain && this.flow.desktop);
  }
  #verifiedPageRecording() {
    const { workspaceTransport, manualOnly, desktop, originPolicy, egress } = this.flow;
    const policy = originPolicy?.capability, network = egress?.capability;
    return workspaceTransport === 'screenshot' && manualOnly === true && !desktop && !this.flow.sensitive && !this.flow.session
      && originPolicy?.executionMode === 'INTERACTIVE' && policy?.mode === 'managed-target-v1' && policy.status === 'VERIFIED'
      && network?.status === 'VERIFIED' && Boolean(policy.generation) && policy.generation === network.generation
      && Boolean(policy.networkPolicyFingerprint) && policy.networkPolicyFingerprint === network.networkPolicyFingerprint;
  }
  #credentialSurface(page) {
    try {
      this.#assertPageRecording(page);
      this.#assertCheckpointOwner(page);
      const { egress, originPolicy } = this.flow;
      const native = egress.targetAuthority, origin = configuredOrigin(this.flow.url);
      return this.#recorder.canFillCredential?.(page) === true && !this.#interaction.inputPending && !this.#recordingOwner.awaitingTake
        && originPolicy.waiting === false && !originPolicy.approvalPending(page)
        && native?.protocol === 'managed-target-v1' && typeof native.generation === 'string' && Boolean(native.generation)
        && typeof native.revision === 'string' && /^(0|[1-9][0-9]*)$/.test(native.revision)
        && page.frames().every(frame => configuredOrigin(frame.url()) === origin && originPolicy.allows(frame.url()));
    } catch { return false; }
  }
  #assertPageRecording(page, action) {
    if (this.flow.sensitive || this.flow.session) throw new Error('WORKSPACE_SENSITIVE');
    if (this.#domainBusy) throw new Error('WORKSPACE_BUSY');
    if (this.#uncertain || !this.#verifiedPageRecording() || page !== this.flow.page || page.isClosed()
        || this.flow.state?.scopeFailure) throw new Error('WORKSPACE_REMOTE_UNAVAILABLE');
    const { originPolicy } = this.flow;
    if (action === 'frame' && this.#human && this.#recording && originPolicy.approvalPending?.(page) === true) {
      this.#assertCheckpointOwner(page);
      const current = page.url();
      // Probe only an admitted renderer or Chromium's own error document.
      if (!originPolicy.allows(current) && !current.startsWith('chrome-error:')) throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
      return true; // Only the recorder's status may be read for this held document.
    }
    if (action !== 'take' && !originPolicy.allows(page.url())) throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
    return false;
  }
  #assertCheckpointOwner(page) {
    if (this.#recordingOwner?.checkpointLease !== this.#interaction.leaseId) throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
    this.#assertRecordingOwner(page);
  }
  #assertRecordingOwner(page) {
    const { originPolicy, egress, rootDeadline, workspaceDeadline } = this.flow;
    const owner = this.#recordingOwner, capability = originPolicy?.capability;
    const pages = owner?.context?.pages();
    if (!owner || !this.#human || !this.#recording || !this.flow.ready || originPolicy?.failure
        || page !== owner.page || originPolicy !== owner.originPolicy || egress !== owner.egress
        || !owner.context || this.flow.context !== owner.context || page.context() !== owner.context
        || !this.flow.browser?.isConnected() || owner.context.browser() !== this.flow.browser
        || pages.length !== 1 || pages[0] !== page
        || capability.generation !== owner.generation || capability.networkPolicyFingerprint !== owner.networkPolicyFingerprint
        || rootDeadline !== owner.rootDeadline || !Number.isSafeInteger(rootDeadline) || !Number.isSafeInteger(workspaceDeadline)
        || workspaceDeadline > rootDeadline || Date.now() >= workspaceDeadline) throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
  }
  async #reattachRecording(page) {
    const { originPolicy, egress } = this.flow;
    const authority = egress?.targetAuthority;
    const check = origin => {
      this.#assertPageRecording(page, 'reattachRecording');
      this.#assertRecordingOwner(page);
      this.#interaction.assertSettled();
      if (originPolicy.waiting !== false) throw new Error('WORKSPACE_BUSY');
      const current = egress.targetAuthority;
      const permitted = origin ? originPolicy.allows(origin) : page.frames().every(frame => originPolicy.allows(frame.url()));
      if (authority?.protocol !== 'managed-target-v1' || !authority.revision || !authority.generation
          || current?.generation !== authority.generation || current.revision !== authority.revision || !permitted) {
        throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
      }
    };
    this.#busy = true;
    try {
      check();
      await this.#recorder.confirmHandoff(page, check);
      check();
      this.#interaction.rotateLease();
      this.#recordingOwner.checkpointLease = this.#interaction.leaseId;
      this.#recordingOwner.awaitingTake = true;
      return { recordingContinues: true };
    } finally { this.#busy = false; }
  }
  #deferredCheckpoint(page, snapshot, previousError) {
    this.#assertCheckpointOwner(page);
    if (previousError && previousError !== 'WORKSPACE_BUSY') throw new Error(previousError);
    if (snapshot?.error && snapshot.error !== 'WORKSPACE_BUSY') throw new Error(snapshot.error);
    // snapshot verifies the live session. progress also sees failures delivered since that read.
    const progress = this.#recorder.progress?.();
    if (progress?.error) throw new Error(progress.error);
    if (!Array.isArray(snapshot?.steps) || !Array.isArray(progress?.steps)) throw new Error('WORKSPACE_RECORDING_INCOMPLETE');
    return { recordingError: 'WORKSPACE_BUSY', steps: [] };
  }
  #desktopView() {
    if (!this.#desktopReady()) throw new Error('WORKSPACE_REMOTE_UNAVAILABLE');
    return this.flow.desktop.view();
  }
  async #continueManualControl(code) {
    const eligible = () => recordingFailures.has(code) && this.flow.manualOnly === true && this.#desktopReady();
    if (!eligible()) return undefined;
    const owner = this.flow.desktop;
    const before = { ...owner.view() };
    try { await this.#recorder.cancel(); }
    catch { this.#uncertain = true; throw new Error('WORKSPACE_ACTION_UNCONFIRMED'); }
    this.#recording = false;
    if (!eligible() || owner !== this.flow.desktop) throw new Error('WORKSPACE_REMOTE_UNAVAILABLE');
    const desktop = owner.view();
    if (desktop.provider !== 'neko' || ['provider', 'serverUrl', 'sessionId', 'token', 'mediaPort', 'width', 'height']
      .some(key => desktop[key] !== before[key])) throw new Error('WORKSPACE_REMOTE_UNAVAILABLE');
    return { desktop, steps: [], recordingError: code };
  }
  #rejectNativePrivacy() {
    if (this.#sensitive) return;
    this.#sensitive = true; this.#uncertain = true; this.#recording = false;
    this.flow.sensitive = true; this.flow.cacheIneligible = true;
    this.#recorder.invalidate('WORKSPACE_RECORDING_LOGIN_REQUIRED');
    // Native credentials never enter the controlled authInput lane. Dispose this scope rather than resume a model on it.
    this.#privacyFailure = Promise.resolve(this.flow.desktop.close()).catch(() => {});
  }
  async #assertRecordable(page) {
    // This private, model-free scope belongs to the human for its entire lifetime.
    // Credential controls remain usable, while the recorder skips their events before reading values.
    if (this.flow.manualOnly && !this.flow.session && (this.flow.desktop || this.#verifiedPageRecording())) return;
    if (this.flow.sensitive || this.flow.session) throw new Error('WORKSPACE_SENSITIVE');
    try { await this.flow.manualPrivacy?.check(); }
    catch { throw new Error('WORKSPACE_SENSITIVE'); }
    await this.#frame.assertSafe(page);
  }
}
