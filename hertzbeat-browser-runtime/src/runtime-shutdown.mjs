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
import { captureScreenshot } from './screenshot.mjs';
import { terminationResult } from './termination-result.mjs';

// Fits inside the Collector's existing 3-second process-tree cleanup grace.
const CANCEL_CAPTURE_MS = 900;
const CANCEL_EXIT_MS = 2400;
// Keep cleanup (300ms), result flush (100ms), and scheduling margin inside the same deadline.
const CANCEL_CLOSE_RESERVE_MS = 450;

async function within(action, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(action).then(value => ({ complete: true, value }), () => ({ complete: false, timedOut: false })),
      new Promise(resolve => { timer = setTimeout(() => resolve({ complete: false, timedOut: true }), timeoutMs); })
    ]);
  } finally { clearTimeout(timer); }
}

/** One idempotent owner: evidence first, bounded cleanup, then exit even if page/SDK calls stall. */
export function createRuntimeShutdown(snapshot) {
  let pending;
  let stopping = false;
  let hooks = {};
  return {
    get stopping() { return stopping; },
    configure(value) { hooks = value; },
    cancel(reason = 'RUNTIME_CANCELLED') {
      if (pending) return pending;
      stopping = true;
      const state = snapshot();
      const browser = state.browser ?? hooks.browser?.();
      const started = performance.now();
      const watchdog = setTimeout(() => process.exit(124), CANCEL_EXIT_MS);
      pending = Promise.resolve().then(async () => {
        hooks.closeInput?.();
        process.stdin.destroy();
        let screenshot = null;
        if (!state.sensitive && state.path && (state.capture || state.page && !state.page.isClosed())) {
          const captured = await within(() => state.capture ?? captureScreenshot(state.page, state.path, { timeoutMs: CANCEL_CAPTURE_MS, sensitive: state.sensitive }), CANCEL_CAPTURE_MS);
          if (captured.complete && captured.value === 'COMPLETE') screenshot = state.path;
        }
        let report = 'NOT_STARTED';
        if (state.agent) {
          const flushed = await within(() => state.flush ? state.flush() : state.agent.destroy(), 250);
          if (flushed.complete) report = 'FLUSHED_NO_HTML';
          else report = flushed.timedOut ? 'FLUSH_TIMEOUT' : 'FLUSH_FAILED';
        }
        const closeBudget = Math.max(0, CANCEL_EXIT_MS - (performance.now() - started) - CANCEL_CLOSE_RESERVE_MS);
        const closed = !browser || (await within(() => browser.close(), closeBudget)).complete;
        const cleaned = !hooks.cleanup || (await within(hooks.cleanup, 300)).complete;
        if (state.run && state.progress) {
          const result = terminationResult(state.run, state.progress, report, screenshot, reason);
          result.cleanupStatus = closed && cleaned && (!browser || !browser.isConnected()) ? 'COMPLETE' : 'PARTIAL';
          await within(() => new Promise(resolve => process.stdout.write(
            `${JSON.stringify(hooks.wrapResult ? hooks.wrapResult(result) : result)}\n`, resolve)), 100);
        }
      }).finally(() => { clearTimeout(watchdog); process.exit(124); });
      return pending;
    }
  };
}
