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
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { bedrockIamOptions } from './bedrock-iam-config.mjs';
import { assertBrowserState, isBrowserAssertion } from './browser-assertion.mjs';
import { PROTOCOL_VERSION, safeArtifactName, validateRequest, bindReplayProfile } from './protocol.mjs';
import { openLocatorCache } from './locator-cache.mjs';
import { boundedExtraction } from './extraction.mjs';
import { createRuntimeShutdown } from './runtime-shutdown.mjs';
import { createLoginTrace } from './login-trace.mjs';
import { captureInspectionViewport, captureScreenshot as captureEvidence } from './screenshot.mjs';
import { replaySemanticStep } from './semantic-replay.mjs';
import { replayBudget, replayWithBudget } from './replay-budget.mjs';
import { waitForAuthentication, scopedStorage } from './auth-session.mjs';
import { observeReadinessRequests, waitForPageReady } from './page-readiness.mjs';
import { performLogin } from './login.mjs';
import { manualOnlyBootstrap } from './manual-only.mjs';
import { browserLaunchOptions } from './browser-launch.mjs';
import { browserEgressMode } from './browser-egress.mjs';
import { openOwnedBrowser } from './owned-browser.mjs';
import { targetPolicyFailure } from './target-policy-codes.mjs';
import { NekoDesktop } from './neko-desktop.mjs';
import { runRuntimeProbe, withProbeDeadline } from './runtime-probe.mjs';
import { configuredOrigin, navigationInScope, assertSingleOriginFrames, installModelTransport } from './target-scope.mjs';
import { NavigationDiagnostics } from './target-policy-diagnostics.mjs';

for (const method of ['debug', 'info', 'log', 'warn', 'error']) console[method] = () => {};

const MAX_REQUEST_BYTES = 512 * 1024;
const MAX_DURATION_MS = 120_000;
const MODEL_ENV = [
  'MIDSCENE_MODEL_BASE_URL', 'MIDSCENE_MODEL_API_KEY', 'MIDSCENE_MODEL_NAME', 'MIDSCENE_MODEL_FAMILY',
  'MIDSCENE_MODEL_TIMEOUT',
  'MIDSCENE_MODEL_RETRY_COUNT', 'MIDSCENE_INSIGHT_MODEL_TIMEOUT', 'MIDSCENE_INSIGHT_MODEL_RETRY_COUNT',
  'MIDSCENE_PLANNING_MODEL_TIMEOUT', 'MIDSCENE_PLANNING_MODEL_RETRY_COUNT',
];
let activeRun;
let activeProgress;
let activePage;
let activeBrowser;
let activeAgent;
let activeArtifactPath;
const agentDestruction = new WeakMap();
let shuttingDown = false;
let activeModelAbort;
let sensitiveLoginActive = false;
let modelLoginBlocked = false;
let inputLines;
let inputIterator;
export const runtimeShutdown = createRuntimeShutdown(() => {
  shuttingDown = true;
  activeModelAbort?.abort();
  const agent = activeAgent;
  return { run: activeRun, progress: activeProgress, page: activePage, browser: activeBrowser,
    agent, flush: agent ? () => destroyAgent(agent, 250) : undefined,
    capture: activeProgress?.capture, path: activeArtifactPath, sensitive: sensitiveLoginActive };
});

async function readRequest() {
  inputLines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  inputIterator = inputLines[Symbol.asyncIterator]();
  const { value: data = '' } = await inputIterator.next();
  if (Buffer.byteLength(data) > MAX_REQUEST_BYTES) throw new Error('request_too_large');
  return JSON.parse(data);
}

async function releaseCredential(request, identity) {
  if (shuttingDown) throw new Error('runtime_cancelled');
  process.stderr.write(`HB_LOGIN:${JSON.stringify({ runId: request.runId, ...identity })}\n`);
  const { value = '' } = await inputIterator.next();
  if (value.length > 4096) throw new Error('credential_release_denied');
  let response;
  try { response = JSON.parse(value); } catch { throw new Error('credential_release_denied'); }
  if (response.releaseToken !== identity.releaseToken || response.error) throw new Error('credential_release_denied');
  return { username: response.username, password: response.password };
}

async function saveSession(request, state) {
  if (shuttingDown) throw new Error('runtime_cancelled');
  const session = request.task.session;
  process.stderr.write(`HB_SESSION:${JSON.stringify({ runId: request.runId, releaseToken: session.releaseToken,
    origin: configuredOrigin(request.task.url), storageState: state })}\n`);
  const { value = '' } = await inputIterator.next();
  let response;
  try { response = JSON.parse(value); } catch { throw new Error('session_save_failed'); }
  if (response.releaseToken !== session.releaseToken || response.saved !== 'true') throw new Error('session_save_failed');
}

function classifyFailure(error) {
  if (error?.code === 'RUNTIME_TIMEOUT') return 'RUNTIME_TIMEOUT';
  const text = String(error?.message ?? error);
  const targetFailure = targetPolicyFailure(text);
  if (targetFailure) return targetFailure;
  if (text === 'DOMAIN_UNVERIFIED') return 'BROWSER_TARGET_AUTHORIZATION_REQUIRED';
  if (['invalid_request', 'invalid_task', 'invalid_timeout', 'invalid_steps', 'unsupported_step',
    'request_too_large', 'invalid_locator_cache'].includes(text)) return 'INVALID_INSPECTION_STEPS';
  if (['frame_origin_not_allowed', 'navigation_origin_not_allowed', 'unsupported_popup'].includes(text)) return text.toUpperCase();
  if (text === 'invalid_target_url') return 'INVALID_TARGET_URL';
  if (text === 'model_destination_not_configured') return 'MODEL_DESTINATION_NOT_CONFIGURED';
  if (text === 'model_protocol_unsupported') return 'MODEL_PROTOCOL_UNSUPPORTED';
  if (['chatgpt_usage_unavailable', 'subscription_sharing_usage_limit_exceeded',
    'subscription_sharing_usage_unavailable', 'rate_limit_exceeded'].includes(text)) return 'MODEL_USAGE_LIMIT';
  if (['chatgpt_authorization_required', 'chatgpt_authentication_required', 'invalid_api_key',
    'insufficient_scope', 'subscription_sharing_permission_required'].includes(text)) return 'MODEL_AUTHORIZATION_REQUIRED';
  if (/^chatgpt_[a-z_]+$/.test(text) || text === 'subscription_sharing_unsupported_capability'
    || text === 'model_not_found') return 'MODEL_FAILURE';
  if (['auth_required', 'auth_expired', 'invalid_session', 'session_save_failed'].includes(text)) return text.toUpperCase();
  if (text === 'authentication_required') return 'AUTHENTICATION_FAILURE';
  if (text === 'invalid_login') return 'INVALID_LOGIN_CONFIGURATION';
  if (text === 'login_network_origin_blocked') return 'LOGIN_NETWORK_ORIGIN_BLOCKED';
  if (text === 'credential_origin_mismatch') return 'CREDENTIAL_ORIGIN_MISMATCH';
  if (text === 'login_failed') return 'LOGIN_FAILED';
  if (['login_sensitive_content', 'credential_release_denied', 'login_human_required', 'login_timeout', 'login_fields_invalid', 'login_fields_not_empty',
    'login_candidate_limit', 'login_element_not_found', 'login_discovery_invalid', 'login_discovery_stale', 'login_discovery_unavailable'].includes(text)) return text.toUpperCase();
  if (text === 'page_load_failed') return 'PAGE_LOAD_FAILED';
  if (text === 'page_ready_timeout') return 'PAGE_READY_TIMEOUT';
  if (text === 'browser_flow_invalid') return 'BROWSER_FLOW_INVALID';
  if (text === 'WORKSPACE_MANUAL_ONLY') return text;
  if (text === 'runtime_cancelled') return 'RUNTIME_CANCELLED';
  if (text === 'model_not_configured') return 'MODEL_NOT_CONFIGURED';
  if (['bedrock_inference_failed', 'bedrock_credentials_unavailable', 'bedrock_iam_not_authorized',
    'bedrock_iam_configuration_invalid', 'bedrock_request_not_authorized', 'bedrock_request_limit'].includes(text)) return 'MODEL_FAILURE';
  if (text === 'extraction_response_invalid') return 'EXTRACTION_RESPONSE_INVALID';
  if (text === 'assertion_response_invalid') return 'ASSERTION_RESPONSE_INVALID';
  if (text === 'model_family_unsupported') return 'MODEL_FAMILY_UNSUPPORTED';
  if (/MIDSCENE_MODEL|model.*(failed|error|timeout)/i.test(text)) return 'MODEL_FAILURE';
  const navigationCode = text.match(/net::(ERR_[A-Z_]{1,64})\b/);
  if (navigationCode) return `NAVIGATION_${navigationCode[1]}`;
  if (/net::ERR_|Navigation|Timeout.*goto|page\.goto: Timeout|ERR_NAME_NOT_RESOLVED/i.test(text)) return 'NAVIGATION_FAILURE';
  if (/^Assertion failed:/i.test(text) || text === 'assertion_failed') return 'BUSINESS_ASSERTION_FAILURE';
  return 'RUNTIME_FAILURE';
}

const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const SAFE_REVISION = /^[a-zA-Z0-9][a-zA-Z0-9.@_-]{0,63}$/;

function safeTaskId(taskId) {
  if (typeof taskId !== 'string' || !/^\d{1,19}$/.test(taskId)) return false;
  try {
    return BigInt(taskId) <= 9_223_372_036_854_775_807n;
  } catch {
    return false;
  }
}

/** Build an identity-bound, non-sensitive result for failures before execute() creates its result. */
export function rejectedResult(request, error) {
  const failureKind = classifyFailure(error);
  const stage = ['MODEL_NOT_CONFIGURED', 'MODEL_FAMILY_UNSUPPORTED'].includes(failureKind)
    ? 'MODEL_CONFIG' : 'PRECHECK';
  const task = request?.task;
  return {
    protocolVersion: PROTOCOL_VERSION,
    status: 'REJECTED',
    ...(SAFE_ID.test(request?.runId ?? '') ? { runId: request.runId } : {}),
    ...(safeTaskId(task?.id) ? { taskId: task.id } : {}),
    ...(SAFE_REVISION.test(request?.configRevision ?? '') ? { configRevision: request.configRevision } : {}),
    failureKind,
    stage,
    durationMs: 0,
    steps: [],
    artifactStatus: 'MISSING',
    reportStatus: 'NOT_STARTED',
    cleanupStatus: 'COMPLETE',
    modelRequestsUsed: 0,
    modelRequestBudget: 0,
  };
}

export async function runRequest(request, options = {}) {
  try {
    return await execute(request, options);
  } catch (error) {
    return rejectedResult(request, error);
  }
}

export async function execute(request, options = {}) {
  const input = validateRequest(request);
  configuredOrigin(input.task.url);
  const phase = input.task.phase;
  const browserStepsOnly = input.task.steps.length > 0
    && input.task.steps.every(step => step.locator || step.type === 'navigate' || isBrowserAssertion(step.type));
  const semanticOnly = input.task.login?.mode !== 'ai' && ((!phase || phase === 'check') && browserStepsOnly
    || phase === 'login' && request.configRevision === 'none');
  const executionMode = process.env.HERTZBEAT_BROWSER_ADAPTER === 'deterministic-test'
    ? 'DETERMINISTIC_TEST' : semanticOnly ? 'REAL_BROWSER' : 'REAL_MODEL';
  const flow = options.flow;
  if (phase && (!flow || (phase === 'open' ? !!flow.browser : !flow.browser || flow.url !== input.task.url))) throw new Error('browser_flow_invalid');
  bindReplayProfile(input.task, flow);
  if (flow?.manualOnly || input.task.manualOnly) {
    if (!manualOnlyBootstrap(flow, input.task)) throw new Error('WORKSPACE_MANUAL_ONLY');
    flow.manualOnly = true;
    flow.cacheIneligible = true;
  }
  if (phase && (input.task.login || input.task.session || input.task.steps.some(step => step.type === 'input'))) flow.cacheIneligible = true;
  const started = Date.now();
  const timeoutMs = request.timeoutMs;
  const recordedBudget = browserStepsOnly
    ? replayBudget(timeoutMs, started) : null;
  const assertStep = (page, step, responses) => {
    const remaining = (recordedBudget ?? replayBudget(timeoutMs, started)).action();
    // Leave time for the final authentication check before the evidence budget starts.
    return assertBrowserState(page, step, responses, Math.max(0, remaining - 250));
  };
  const artifactDir = resolve(options.artifactDir ?? process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR ?? './artifacts');
  await mkdir(artifactDir, { recursive: true, mode: 0o700 });
  const artifactRunId = `${input.task.id}-${input.runId.replaceAll('-', '')}`;
  const artifactPath = join(artifactDir, safeArtifactName(artifactRunId));
  const navigationDiagnostics = new NavigationDiagnostics(artifactDir);
  let browser = flow?.browser;
  let context = flow?.context;
  let desktop = flow?.desktop;
  let egress = flow?.egress;
  let policyStore = flow?.policyStore;
  let originPolicy = flow?.originPolicy;
  let nativePolicy = flow?.nativePolicy;
  let agent;
  const stepResults = [];
  let status = 'FAILED';
  let failureKind = 'RUNTIME_FAILURE';
  let stage = 'BROWSER_START';
  let artifactStatus = 'MISSING';
  let evidenceSuppressed = false;
  let previousArrival;
  const replayOwnedStep = (index, stepStarted) => async (page, step, target, timeout) => {
    const arrived = await replaySemanticStep(page, step, target, timeout, {
      replayProfile: input.task.replayProfile,
      previousTapNavigation: previousArrival?.index === index - 1 ? previousArrival.url : undefined,
      onAbortFailure: async () => {
        // The process owner exits before step catch can run; preserve this observed failure first.
        stepResults.push({ index, type: step.type, status: 'FAILED',
          durationMs: Date.now() - stepStarted, failureKind: 'RUNTIME_TIMEOUT' });
        evidenceSuppressed = true;
        activePage = undefined;
        activeArtifactPath = undefined;
        await runtimeShutdown.cancel('RUNTIME_TIMEOUT');
      },
    });
    previousArrival = arrived ? { index, url: arrived } : undefined;
  };
  let reportStatus = 'NOT_STARTED';
  let cleanupStatus = 'PENDING';
  let startupCleanupPartial = false;
  let diagnostic;
  let locatorCache;
  let modelRequestBudget = 0;
  let modelRequestsUsed = 0;
  const progress = { started, executionMode, modelRequestsUsed: 0, steps: stepResults };
  activeRun = input;
  activeProgress = progress;
  let restoreModelFetch;
  const state = flow?.state ?? { sessionVerified: false, authRejected: false, scopeFailure: undefined, responses: new Map() };
  const session = input.task.session ?? flow?.session;
  const reconcileScopeFailure = () => {
    if (state.scopeFailure && (status === 'PASSED' || failureKind === 'BUSINESS_ASSERTION_FAILURE')) {
      status = 'FAILED';
      failureKind = classifyFailure(new Error(state.scopeFailure));
      stage = 'STEP';
    }
  };
  const checkAuthentication = async () => {
    await navigationDiagnostics.waitForApproval(originPolicy, flow?.manualOnly);
    try { await flow?.manualPrivacy?.check(); }
    catch { sensitiveLoginActive = true; modelLoginBlocked = true; throw new Error('login_sensitive_content'); }
    if (state.scopeFailure) throw new Error(state.scopeFailure);
    if (!originPolicy && context && context.pages().some(page => page !== activePage && !page.isClosed())) throw new Error('unsupported_popup');
    if (!originPolicy && activePage) {
      await assertSingleOriginFrames(activePage, input.task.url, recordedBudget?.action()
        ?? Math.max(1, timeoutMs - (Date.now() - started)));
      if (state.scopeFailure) throw new Error(state.scopeFailure);
    }
    if (session && state.sessionVerified && (state.authRejected
      || !await waitForAuthentication(activePage, session, recordedBudget?.action()
        ?? Math.max(1, timeoutMs - (Date.now() - started))))) {
      sensitiveLoginActive = true;
      modelLoginBlocked = true;
      throw new Error('auth_expired');
    }
  };
  try {
    const adapter = process.env.HERTZBEAT_BROWSER_ADAPTER;
    let modelConfig;
    if (adapter !== 'deterministic-test' && !semanticOnly && (!phase || phase === 'check' || phase === 'login' && input.task.login?.mode === 'ai')) {
      stage = 'MODEL_CONFIG';
      if (!MODEL_ENV.every((name) => !['MIDSCENE_MODEL_BASE_URL', 'MIDSCENE_MODEL_NAME', 'MIDSCENE_MODEL_FAMILY']
        .includes(name) || process.env[name])) {
        throw new Error('model_not_configured');
      }
      modelConfig = Object.fromEntries(MODEL_ENV
        .filter((name) => process.env[name])
        .map((name) => [name, process.env[name]]));
      const require = createRequire(import.meta.url);
      const midsceneWebPath = require.resolve('@midscene/web');
      const sharedEnvPath = require.resolve('@midscene/shared/env/parse-model-config', {
        paths: [dirname(midsceneWebPath)],
      });
      const { validateModelFamily } = await import(pathToFileURL(sharedEnvPath));
      try {
        validateModelFamily(modelConfig.MIDSCENE_MODEL_FAMILY);
      } catch {
        throw new Error('model_family_unsupported');
      }
      activeModelAbort = new AbortController();
      const iam = process.env.MIDSCENE_MODEL_PROTOCOL === 'bedrock-chat-completions-sigv4'
        ? bedrockIamOptions(process.env, Math.min(started + timeoutMs, options.rootDeadline ?? Infinity), activeModelAbort.signal) : undefined;
      if (iam) {
        modelRequestBudget = iam.deployment.maxRequests;
        if (flow) {
          flow.iamRequestBudget ??= { used: 0, maxRequests: modelRequestBudget };
          iam.requestBudget = flow.iamRequestBudget;
        }
      }
      // Midscene's existing OpenAI client requires a key-shaped option. This public sentinel
      // never leaves the process: the IAM transport discards all caller authorization headers.
      if (iam) modelConfig.MIDSCENE_MODEL_API_KEY = 'bedrock-iam-no-bearer';
      restoreModelFetch = installModelTransport(modelConfig.MIDSCENE_MODEL_BASE_URL,
        async () => {
          await checkAuthentication();
          if (shuttingDown) throw new Error('runtime_cancelled');
          if (modelLoginBlocked) throw new Error('credential_release_denied');
          progress.modelRequestsUsed = ++modelRequestsUsed;
        }, process.env.MIDSCENE_MODEL_PROTOCOL || 'chat-completions', iam);
    }
    let page = flow?.page;
    if (!context) {
      const isolated = browserEgressMode(process.env) !== 'disabled';
      if (isolated && (!flow || phase !== 'open')) {
        throw Object.assign(new Error('DOMAIN_UNVERIFIED'), { code: 'DOMAIN_UNVERIFIED' });
      }
      if (isolated) {
        const owned = await openOwnedBrowser({ url: input.task.url, deadline: options.rootDeadline,
          domainBootstrap: options.domainBootstrap, storageState: session?.storageState,
          purpose: flow.manualOnly ? 'recording' : 'replay',
          register: value => Object.assign(flow, value),
          cancelled: () => shuttingDown,
          onFailure: () => { state.scopeFailure = 'BROWSER_TARGET_HARD_DENY'; } });
        ({ browser, context, page, desktop, egress, policyStore, originPolicy, nativePolicy } = owned);
        await options.ackBootstrap?.(owned.domainReply);
      } else {
        const { chromium } = await import('playwright');
        if (flow) {
          desktop = await NekoDesktop.open(process.env, allocated => { flow.desktop = allocated; });
          if (desktop) flow.desktop = desktop;
        }
        browser = await chromium.launch({ ...browserLaunchOptions(process.env, desktop), handleSIGTERM: false });
        context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block',
          ...(desktop ? { viewport: null } : {}), ...(session?.storageState ? { storageState: session.storageState } : {}) });
        page = await context.newPage();
        if (desktop && flow?.manualOnly) await desktop.dismissStartupAutomationInfoBar(page);
      }
      if (!originPolicy) await context.route('**/*', async route => {
        const allowed = !route.request().isNavigationRequest() || navigationInScope(route.request().url(), input.task.url);
        if (!allowed) state.scopeFailure = route.request().frame().parentFrame() ? 'frame_origin_not_allowed' : 'navigation_origin_not_allowed';
        if (allowed) await route.continue(); else await route.abort('blockedbyclient');
      });
      await nativePolicy?.ready(page);
      observeReadinessRequests(page, state.responses);
      page.on('response', response => {
        if (state.sessionVerified && [401, 403].includes(response.status()) && navigationInScope(response.url(), input.task.url)) state.authRejected = true;
      });
      if (flow) Object.assign(flow, { browser, context, page, state, url: input.task.url, session });
    }
    activeBrowser = browser;
    activePage = page;
    activeRun = input;
    activeArtifactPath = artifactPath;
    page.setDefaultTimeout(Math.min(timeoutMs, MAX_DURATION_MS));
    stage = phase === 'open' || !phase ? 'NAVIGATION' : 'STEP';
    sensitiveLoginActive = Boolean(session && !state.sessionVerified) || Boolean(flow?.sensitive) || Boolean(phase === 'open' && input.task.login);
    const loginTrace = input.task.login ? createLoginTrace(page, input.task.session ? undefined : artifactPath, step => stepResults.push(step)) : undefined;
    loginTrace?.setDeadline(started + timeoutMs, () => shuttingDown, () => {
      if (!runtimeShutdown.stopping) void page.close().catch(() => {});
    });
    const approvalPending = () => flow?.manualOnly === true && originPolicy?.approvalPending(page);
    const approvalDiagnostic = () => { diagnostic = { errorName: 'DomainApprovalRequired', errorCode: 'DOMAIN_APPROVAL_REQUIRED' }; };
    const navigate = async () => {
      const errorDocument = flow?.manualOnly && originPolicy
        ? page.waitForEvent('domcontentloaded', { timeout: Math.max(1, timeoutMs - (Date.now() - started)) }).then(() => true, () => false) : undefined;
      try { return await page.goto(input.task.url, { waitUntil: 'domcontentloaded', timeout: Math.min(timeoutMs, MAX_DURATION_MS) }); }
      catch (error) {
        if (!/\bnet::ERR_BLOCKED_BY_ADMINISTRATOR\b/.test(error?.message ?? '') || !await errorDocument || !approvalPending()) throw error;
        // A manual executor is usable while its initial document awaits a real native permission ACK.
        approvalDiagnostic();
      }
    };
    const navigation = !phase || phase === 'open' ? (loginTrace ? await loginTrace.phase('login-navigation', navigate, {}, true) : await navigate()) : undefined;
    if (!phase || phase === 'open') navigationDiagnostics.mark('GOTO_DONE');
    if (navigation && navigation.status() >= 400 && ![401, 403].includes(navigation.status())) throw new Error('page_load_failed');
    await checkAuthentication();
    const reused = session && await waitForAuthentication(page, session, recordedBudget?.action()
      ?? Math.max(1, timeoutMs - (Date.now() - started)));
    if (reused) {
      state.sessionVerified = true;
      sensitiveLoginActive = false;
      modelLoginBlocked = false;
    }
    if (phase === 'login' && !input.task.login && !session) throw new Error('invalid_login');
    if (phase && ['ready', 'check'].includes(phase) && sensitiveLoginActive) throw new Error('auth_required');
    if (phase === 'check' && !flow.ready) throw new Error('browser_flow_invalid');
    if ((navigation?.status() === 401 || navigation?.status() === 403) && !input.task.login) throw new Error(input.task.session ? 'auth_required' : 'authentication_required');
    if (session && phase !== 'open' && !reused && !input.task.login) throw new Error('auth_required');
    if (reused) stepResults.push({ index: -3, type: 'session-reuse', status: 'PASSED', durationMs: Date.now() - started, failureKind: null });
    if (input.task.login && !reused && (!phase || phase === 'login')) {
      stage = 'LOGIN';
      sensitiveLoginActive = true;
      const loginStarted = Date.now();
      let fillingStarted = loginStarted;
      try {
        if (input.task.login.mode === 'ai') {
          if (adapter === 'deterministic-test') throw new Error('login_discovery_unavailable');
          agent = await createAgent(page, modelConfig, input.runId, { ...options, loginDiscovery: true });
          activeAgent = agent;
        }
        await performLogin(page, input.task.login, Math.max(1, timeoutMs - (Date.now() - started)), {
          trace: loginTrace,
          executionMode: originPolicy?.executionMode,
          query: agent ? (...args) => agent.aiQuery(...args) : undefined,
          release: options.releaseCredential,
          humanRequired: options.humanRequired ? config => options.humanRequired(page, config) : undefined,
          cancelled: () => shuttingDown,
          cancellationOwnsPage: () => runtimeShutdown.stopping,
          beforeRelease: async () => {
            if (agent) await destroyAgent(agent, 2000);
            agent = undefined;
            activeAgent = undefined;
          },
          onSecretPhase: () => { modelLoginBlocked = true; fillingStarted = Date.now(); },
          onDiscovery: evidence => stepResults.push({ index: -2, type: evidence.visual ? 'login-discovery-visual' : 'login-discovery-dom',
            status: 'PASSED', durationMs: evidence.durationMs, failureKind: null }),
        });
        stepResults.push({ index: -1, type: 'login', status: 'PASSED', durationMs: Date.now() - fillingStarted, failureKind: null });
        sensitiveLoginActive = false;
        modelLoginBlocked = false;
      } catch (loginFailure) {
        stepResults.push({ index: -1, type: 'login', status: 'FAILED', durationMs: Date.now() - loginStarted,
          failureKind: classifyFailure(loginFailure) });
        throw loginFailure;
      }
    }
    if (session && phase !== 'open') {
      if (!await waitForAuthentication(page, session, recordedBudget?.action()
        ?? Math.max(1, timeoutMs - (Date.now() - started)))) throw new Error('auth_required');
      if (!reused) {
        if (!options.saveSession) throw new Error('session_save_failed');
        await options.saveSession(scopedStorage(await context.storageState({ indexedDB: true }), input.task.url));
      }
      state.sessionVerified = true;
      sensitiveLoginActive = false;
      modelLoginBlocked = false;
    }
    if (phase === 'open') await page.locator('body').waitFor({ state: 'visible', timeout: Math.max(1, timeoutMs - (Date.now() - started)) });
    if (phase === 'ready') {
      if (approvalPending()) approvalDiagnostic();
      else await waitForPageReady(page, input.task.readyText, Math.max(1, timeoutMs - (Date.now() - started)), { selector: input.task.readySelector, requestPath: input.task.readyRequestPath, responses: state.responses });
    }
    if (phase && phase !== 'check') {
      stepResults.push({ index: 0, type: phase, status: 'PASSED', durationMs: Date.now() - started, failureKind: null });
    } else if (adapter === 'deterministic-test') {
      for (const [index, step] of input.task.steps.entries()) {
        const stepStarted = Date.now();
        await checkAuthentication();
        if (!page.url().startsWith('file:') && !page.url().startsWith('http://127.0.0.1') && !page.url().startsWith('http://localhost')) {
          throw new Error('test_adapter_requires_local_fixture');
        }
        try {
          if (isBrowserAssertion(step.type)) {
            await assertStep(page, step, state.responses);
          } else if (step.locator || step.type === 'navigate') {
            await replayWithBudget(replayOwnedStep(index, stepStarted), page, step, input.task.url,
              recordedBudget ?? replayBudget(timeoutMs, started));
          } else if (step.type === 'wait') {
            await page.getByText(step.target, { exact: false }).first().waitFor({ state: 'visible', timeout: timeoutMs });
          } else if (step.type === 'tap') {
            await page.getByText(step.target, { exact: false }).first().click({ timeout: timeoutMs });
          } else if (step.type === 'assert') {
            const pass = (await page.locator('body').innerText()).includes(step.target);
            if (!pass) throw new Error('business_assertion_failed');
          } else {
            throw new Error('test_adapter_step_unsupported');
          }
          stepResults.push({ index, type: step.type, status: 'PASSED', durationMs: Date.now() - stepStarted, failureKind: null });
        } catch (stepError) {
          if (stepError?.skipEvidence) {
            stepResults.push({ index, type: step.type, status: 'FAILED', durationMs: Date.now() - stepStarted,
              failureKind: classifyFailure(stepError) });
            throw stepError;
          }
          const isAssertion = stepError?.message === 'assertion_failed'
            || step.type === 'assert' && stepError?.message === 'business_assertion_failed';
          stepResults.push({ index, type: step.type, status: 'FAILED', durationMs: Date.now() - stepStarted,
            failureKind: isAssertion ? 'BUSINESS_ASSERTION_FAILURE' : classifyFailure(stepError) });
          failureKind = isAssertion ? 'BUSINESS_ASSERTION_FAILURE' : classifyFailure(stepError);
          stage = isAssertion ? 'ASSERTION' : 'STEP';
          break;
        }
      }
    } else {
      await checkAuthentication();
      if (!semanticOnly) {
        stage = 'AGENT_START';
        const packageInfo = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
        locatorCache = await openLocatorCache(input, join(artifactDir, '.locator-cache'), {
          midscene: packageInfo.dependencies['@midscene/web'], playwright: packageInfo.dependencies.playwright,
          chromium: browser.version(), node: process.versions.node.split('.')[0],
        }, flow?.cacheIneligible);
        agent = await createAgent(page, modelConfig, input.runId, { ...options, cache: locatorCache.options });
        locatorCache.attach(agent);
        activeAgent = agent;
      }
      for (const [index, step] of input.task.steps.entries()) {
        stage = 'STEP';
        const stepStarted = Date.now();
        await checkAuthentication();
        let extractedText;
        try {
          if (isBrowserAssertion(step.type)) await assertStep(page, step, state.responses);
          else if (step.locator || step.type === 'navigate') await replayWithBudget(replayOwnedStep(index, stepStarted), page, step, input.task.url,
              recordedBudget ?? replayBudget(timeoutMs, started));
          else if (step.type === 'wait') await agent.aiWaitFor(step.target);
          else if (step.type === 'tap') {
            await locatorCache.prepare?.(agent, page);
            await agent.aiTap(step.target);
          }
          else if (step.type === 'input') await agent.aiInput(step.target, { value: step.value });
          else if (step.type === 'extract') extractedText = boundedExtraction(await agent.aiString(step.target));
          else if (step.type === 'assert') {
            // Midscene 1.9.8 returns undefined on a successful assertion by default.
            // keepRawResponse gives us an explicit pass flag and preserves the SDK's failure message.
            const result = await agent.aiAssert(step.target, undefined, { keepRawResponse: true, domIncluded: false });
            restoreModelFetch?.assertHealthy?.();
            if (typeof result?.pass !== 'boolean') throw new Error('assertion_response_invalid');
            if (!result.pass) {
              stepResults.push({ index, type: step.type, status: 'FAILED', durationMs: Date.now() - stepStarted,
                failureKind: 'BUSINESS_ASSERTION_FAILURE' });
              failureKind = 'BUSINESS_ASSERTION_FAILURE';
              stage = 'ASSERTION';
              break;
            }
          }
          restoreModelFetch?.assertHealthy?.();
          stepResults.push({ index, type: step.type, status: 'PASSED', durationMs: Date.now() - stepStarted,
            failureKind: null, ...(extractedText === undefined ? {} : { extractedText }) });
        } catch (stepError) {
          if (stepError?.skipEvidence) {
            stepResults.push({ index, type: step.type, status: 'FAILED', durationMs: Date.now() - stepStarted,
              failureKind: classifyFailure(stepError) });
            throw stepError;
          }
          try { restoreModelFetch?.assertHealthy?.(); } catch (modelError) { stepError = modelError; }
          failureKind = classifyFailure(stepError);
          stage = failureKind === 'BUSINESS_ASSERTION_FAILURE' ? 'ASSERTION' : 'STEP';
          stepResults.push({ index, type: step.type, status: 'FAILED', durationMs: Date.now() - stepStarted,
            failureKind });
          break;
        }
      }
    }
    await checkAuthentication();
    restoreModelFetch?.assertHealthy?.();
    const allStepsPassed = stepResults.filter((step) => step.index >= 0).length === (phase && phase !== 'check' ? 1 : input.task.steps.length)
      && stepResults.every((step) => step.index <= -100 || step.status === 'PASSED');
    status = allStepsPassed ? 'PASSED' : 'FAILED';
    if (allStepsPassed) {
      failureKind = null;
      stage = 'COMPLETE';
    }
    await locatorCache?.finish(agent, allStepsPassed && !shuttingDown, page);
    if (!evidenceSuppressed && !shuttingDown) artifactStatus = phase && phase !== 'check'
      ? 'REDACTED' : await captureRuntimeEvidence(page, artifactPath, recordedBudget?.capture());
  } catch (error) {
    evidenceSuppressed ||= error?.skipEvidence === true;
    startupCleanupPartial = error?.cleanupStatus === 'PARTIAL';
    diagnostic = { errorName: /^[A-Za-z]{1,40}$/.test(error?.name ?? '') ? error.name : 'Error',
      errorCode: originPolicy?.failureDiagnostic ?? (/^[A-Z_0-9]{1,48}$/.test(error?.code ?? '') ? error.code
        : String(error?.message ?? '').match(/net::(ERR_[A-Z_]{1,40})\b/)?.[1] ?? 'NONE') };
    try { restoreModelFetch?.assertHealthy?.(); } catch (modelError) { error = modelError; }
    failureKind = state.authRejected ? (state.sessionVerified ? 'AUTH_EXPIRED' : 'AUTH_REQUIRED')
      : originPolicy?.failure ?? (originPolicy?.waiting && !flow?.manualOnly ? 'BROWSER_TARGET_AUTHORIZATION_REQUIRED' : classifyFailure(error));
    if (['AUTH_REQUIRED', 'AUTH_EXPIRED', 'LOGIN_HUMAN_REQUIRED', 'LOGIN_FAILED'].includes(failureKind)) sensitiveLoginActive = true;
    if (failureKind === 'BUSINESS_ASSERTION_FAILURE') stage = 'ASSERTION';
    if (phase && phase !== 'check') stepResults.push({ index: 0, type: phase, status: 'FAILED', durationMs: Date.now() - started, failureKind });
    try {
      const page = context?.pages()[0];
      if ((!phase || phase === 'check') && !evidenceSuppressed && !shuttingDown && page && !page.isClosed()) {
        artifactStatus = await captureRuntimeEvidence(page, artifactPath, recordedBudget?.capture());
      }
    } catch { /* Keep the task failure result if evidence capture is unavailable. */ }
  } finally {
    // Cancellation owns evidence and cleanup; a rejected in-flight operation must not close its page first.
    if (!shuttingDown) {
      try {
        if (agent) await destroyAgent(agent, 2_000);
        reportStatus = agent ? 'FLUSHED_NO_HTML' : 'NOT_STARTED';
      } catch (reportFailure) {
        reportStatus = reportFailure?.message === 'report_flush_timeout' ? 'FLUSH_TIMEOUT' : 'FLUSH_FAILED';
      }
      if (!shuttingDown) {
        reconcileScopeFailure();
        try {
          if (flow && (status === 'PASSED' || failureKind === 'BUSINESS_ASSERTION_FAILURE')) {
            flow.sensitive = sensitiveLoginActive;
            if (phase === 'ready') flow.ready = true;
            if (phase === 'login') flow.ready = false;
            cleanupStatus = 'RETAINED';
          } else {
            const closed = await Promise.allSettled([originPolicy?.close(), browser ? browser.close() : context?.close(),
              egress?.close(), policyStore?.close(), desktop?.close()]);
            if (startupCleanupPartial || closed.some(result => result.status === 'rejected')) throw new Error('runtime_cleanup_failed');
            if (flow) Object.keys(flow).forEach(key => delete flow[key]);
            cleanupStatus = 'COMPLETE';
          }
        } catch {
          cleanupStatus = 'PARTIAL';
        }
        activeModelAbort?.abort();
        activeModelAbort = undefined;
        restoreModelFetch?.();
        activePage = undefined;
        activeBrowser = undefined;
        activeAgent = undefined;
        activeArtifactPath = undefined;
        activeRun = undefined;
        activeProgress = undefined;
        sensitiveLoginActive = false;
        modelLoginBlocked = false;
      }
    }
  }
    reconcileScopeFailure();
    return { protocolVersion: PROTOCOL_VERSION, runId: input.runId, taskId: input.task.id,
      configRevision: input.configRevision,
    status, failureKind, stage, executionMode, durationMs: Date.now() - started, steps: stepResults,
    artifactStatus, reportStatus, cleanupStatus, modelRequestsUsed, modelRequestBudget, diagnostic,
    locatorCacheStatus: locatorCache?.status ?? 'OFF',
    screenshot: artifactStatus === 'COMPLETE' ? artifactPath : null };
}

async function createAgent(page, modelConfig, runId, options) {
  if (options.agentFactory) return options.agentFactory(page, { modelConfig, runId, cache: options.cache ?? false });
  const { PlaywrightAgent } = await import('@midscene/web/playwright');
  const agent = new PlaywrightAgent(page, { modelConfig, generateReport: false, cache: options.cache ?? false,
    ...(options.loginDiscovery ? { forceSameTabNavigation: false } : {}),
    reportFileName: `inspection-${runId}`, autoPrintReportMsg: false });
  // Midscene's default device retries failed screenshots through an unmasked CDP capture.
  agent.interface.screenshotBase64 = async () => {
    const bytes = await captureInspectionViewport(page, { type: 'jpeg', quality: 90, timeout: 10_000 });
    return 'data:image/jpeg;base64,' + bytes.toString('base64');
  };
  return agent;
}

/** Report finalization has its own bounded grace period. */
async function destroyAgent(agent, timeoutMs) {
  let timer;
  try {
    const destruction = agentDestruction.get(agent) ?? Promise.resolve().then(() => agent.destroy());
    agentDestruction.set(agent, destruction);
    await Promise.race([
      destruction,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('report_flush_timeout')), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** All persisted runtime screenshots share this policy, including failures and signals. */
function captureRuntimeEvidence(page, path, timeoutMs) {
  if (shuttingDown || timeoutMs === 0) return Promise.resolve('MISSING');
  const capture = captureEvidence(page, path, { timeoutMs, sensitive: sensitiveLoginActive });
  if (activeProgress) activeProgress.capture = capture;
  return capture;
}

process.on('SIGTERM', () => { void runtimeShutdown.cancel(); });

async function main() {
  if (process.argv.includes('--probe')) {
    try {
      const result = await withProbeDeadline(probeRuntime, () => runtimeShutdown.cancel('RUNTIME_TIMEOUT'));
      if (runtimeShutdown.stopping) return;
      process.stdout.write(`${JSON.stringify(result)}\n`);
      process.exitCode = result.status === 'READY' ? 0 : 1;
    } catch (error) {
      if (runtimeShutdown.stopping && !error.probeTimedOut) return;
      const code = classifyProbeFailure(error);
      process.stdout.write(`${JSON.stringify({ protocolVersion: PROTOCOL_VERSION, status: 'ERROR', errorCode: code,
        ...(error.probeTimedOut ? { probeTimedOut: true } : {}),
        workspaceTransport: ['screenshot', 'neko'].includes(process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT)
          ? process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT : process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT ? 'unsupported' : 'screenshot',
        ...(Array.isArray(error.checks) ? { checks: error.checks } : {}) })}\n`);
      process.exitCode = 1;
    }
    return;
  }
  let request;
  try {
    request = await readRequest();
    const result = await runRequest(request, { releaseCredential: identity => releaseCredential(request, identity), saveSession: state => saveSession(request, state) });
    if (!shuttingDown) {
      process.stdout.write(`${JSON.stringify(result)}\n`);
      process.exitCode = result.status === 'PASSED' ? 0 : 1;
    }
  } catch (error) {
    if (!shuttingDown) {
      process.stdout.write(`${JSON.stringify(rejectedResult(request, error))}\n`);
      process.exitCode = 2;
    }
  } finally {
    inputLines?.close();
    process.stdin.destroy();
  }
}

/** Verify local runtime dependencies and Chromium startup without navigating or reading model configuration. */
export async function probeRuntime() {
  let desktop;
  let egress;
  const previousCache = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (process.env.HERTZBEAT_BROWSER_PLAYWRIGHT_CACHE) process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.HERTZBEAT_BROWSER_PLAYWRIGHT_CACHE;
  const cancelProbe = () => { void runtimeShutdown.cancel(); };
  for (const event of ['SIGINT', 'SIGHUP']) process.on(event, cancelProbe);
  // Probe startup owns every allocated child before waiting for readiness, just like a Flow.
  runtimeShutdown.configure({ cleanup: () => Promise.all([desktop?.close(), egress?.close()]) });
  try { return await runRuntimeProbe(process.env, {
    desktop: allocated => { desktop = allocated; }, browser: allocated => { activeBrowser = allocated; },
    egress: allocated => { egress = allocated; },
  }); }
  finally {
    activeBrowser = undefined; runtimeShutdown.configure({});
    for (const event of ['SIGINT', 'SIGHUP']) process.off(event, cancelProbe);
    if (previousCache === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH = previousCache;
  }
}

function classifyProbeFailure(error) {
  const code = String(error?.code ?? '');
  if (['NEKO_UNSUPPORTED_PLATFORM', 'NEKO_BINARY_MISSING', 'NEKO_XVFB_MISSING', 'NEKO_XAUTH_MISSING',
    'NEKO_XCLIP_MISSING', 'NEKO_CONFIGURATION_INVALID', 'NEKO_START_FAILED', 'NEKO_CLEANUP_FAILED',
    'NODE_VERSION_UNSUPPORTED', 'NODE_DEPENDENCY_MISSING', 'CHROMIUM_UNAVAILABLE',
    'BROWSER_EGRESS_UNSUPPORTED_PLATFORM', 'BROWSER_EGRESS_CONFIGURATION_INVALID', 'BROWSER_EGRESS_PROXY_MISSING',
    'BROWSER_EGRESS_TOOL_MISSING', 'BROWSER_EGRESS_CHROMIUM_MISSING', 'BROWSER_EGRESS_REQUIRED',
    'BROWSER_EGRESS_OPERATOR_CONFIG_REQUIRED', 'BROWSER_EGRESS_OPERATOR_CONFIG_INVALID', 'BROWSER_EGRESS_NATIVE_PROTOCOL_REQUIRED',
    'BROWSER_EGRESS_LAUNCH_FAILED', 'BROWSER_EGRESS_UNVERIFIED', 'BROWSER_EGRESS_CLEANUP_FAILED'].includes(code)) return code;
  const message = String(error?.message ?? error);
  if (code === 'ERR_MODULE_NOT_FOUND' || /Cannot find package/.test(message)) return 'NODE_DEPENDENCY_MISSING';
  if (/Executable doesn't exist|browserType\.launch/.test(message)) return 'CHROMIUM_UNAVAILABLE';
  return 'RUNTIME_START_FAILED';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
