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
import { randomBytes } from 'node:crypto';
import { openSync, writeSync, closeSync, constants } from 'node:fs';
import { join } from 'node:path';

const STAGES = new Set(['GATE_APPLY', 'OWNER_APPLY', 'NATIVE_APPLY', 'REQUEST_INSPECT']);
const CODES = new Set(['BROWSER_DNS_PROBE_FAILED', 'BROWSER_DNS_CLOSED', 'BROWSER_DNS_START_FAILED',
  'BROWSER_EGRESS_TARGET_UNCONFIRMED', 'BROWSER_EGRESS_TARGET_QUEUE_TIMEOUT', 'BROWSER_EGRESS_TARGET_REJECTED',
  'BROWSER_EGRESS_TARGET_STALE', 'BROWSER_EGRESS_TARGET_LIMIT', 'BROWSER_EGRESS_CLOSED',
  'BROWSER_EGRESS_LAUNCH_FAILED', 'BROWSER_EGRESS_UNVERIFIED', 'BROWSER_EGRESS_CLEANUP_FAILED',
  'TARGET_POLICY_INVALID', 'DOMAIN_INVALID', 'DOMAIN_UNVERIFIED', 'DOMAIN_STALE',
  'DOMAIN_CLOSED', 'DOMAIN_APPLY_FAILED', 'DOMAIN_CLEANUP_PARTIAL',
  'BROWSER_TARGET_DNS_UNRESOLVED', 'BROWSER_TARGET_POLICY_CONFLICT', 'BROWSER_TARGET_LIMIT']);

/** At most four value-free, private diagnostic files per policy session. */
export class TargetPolicyDiagnostics {
  #directory; #seen = new Set();
  constructor(directory = process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR) { this.#directory = directory; }
  async run(stage, action) {
    try { return await action(); }
    catch (error) { this.#record(stage, error); throw error; }
  }
  #record(stage, error) {
    let fd;
    try {
      if (!STAGES.has(stage) || this.#seen.has(stage) || this.#seen.size >= 4) return;
      this.#seen.add(stage);
      if (!this.#directory) return;
      const candidate = error?.code;
      const code = CODES.has(candidate) ? candidate : 'UNKNOWN';
      fd = openSync(join(this.#directory, `target-policy-diagnostics-${process.pid}-${randomBytes(8).toString('hex')}.jsonl`),
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      writeSync(fd, `${JSON.stringify({ stage, code })}\n`);
    } catch { /* Diagnostic failure must not alter the policy result. */ }
    finally { if (fd !== undefined) { try { closeSync(fd); } catch { /* Best effort only. */ } } }
  }
}

const NAVIGATION_STAGES = new Set(['GOTO_DONE', 'APPROVAL_WAIT_BEGIN', 'APPROVAL_WAIT_END']);
/** Three fixed navigation markers per request; no page or authentication data. */
export class NavigationDiagnostics {
  #directory; #seen = new Set();
  constructor(directory = process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR) { this.#directory = directory; }
  mark(stage) {
    let fd;
    try {
      if (!NAVIGATION_STAGES.has(stage) || this.#seen.has(stage) || this.#seen.size >= 3) return;
      this.#seen.add(stage);
      if (!this.#directory) return;
      fd = openSync(join(this.#directory, `navigation-diagnostics-${process.pid}-${randomBytes(8).toString('hex')}.jsonl`),
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      writeSync(fd, `${JSON.stringify({ stage })}\n`);
    } catch { /* Diagnostic I/O cannot change navigation or authorization. */ }
    finally { if (fd !== undefined) { try { closeSync(fd); } catch { /* Best effort only. */ } } }
  }
  async waitForApproval(policy, manualOnly) {
    if (policy && !manualOnly) {
      this.mark('APPROVAL_WAIT_BEGIN');
      await policy.waitForApproval();
      this.mark('APPROVAL_WAIT_END');
    }
  }
}
