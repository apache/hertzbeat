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
/** Serializes complete target operations, not only control-socket writes. */
export function createTargetCommandQueue({ error, onExpired }) {
  const waiting = [];
  let active;
  let closed;
  const close = (reason = error('BROWSER_EGRESS_CLOSED')) => {
    if (closed) return;
    closed = reason;
    for (const entry of [active, ...waiting].filter(Boolean)) {
      clearTimeout(entry.timer);
      entry.reject(reason);
    }
    waiting.length = 0;
  };
  const expire = () => {
    if (closed) return;
    close(error('BROWSER_EGRESS_TARGET_UNCONFIRMED'));
    onExpired();
  };
  const drain = () => {
    if (closed || active || !waiting.length) return;
    const entry = waiting.shift();
    clearTimeout(entry.timer);
    entry.deadline = Math.min(entry.deadline, entry.currentDeadline());
    if (!Number.isSafeInteger(entry.deadline) || entry.deadline <= Date.now()) { entry.reject(error('BROWSER_EGRESS_TARGET_UNCONFIRMED')); expire(); return; }
    active = entry;
    entry.timer = setTimeout(expire, entry.deadline - Date.now());
    Promise.resolve().then(() => {
      if (closed) throw closed;
      if (entry.deadline <= Date.now()) { expire(); throw closed; }
      return entry.operation(() => {
        if (closed) throw closed;
        if (Math.min(entry.deadline, entry.currentDeadline()) <= Date.now()) { expire(); throw closed; }
      });
    }).then(entry.resolve, entry.reject).finally(() => {
      clearTimeout(entry.timer);
      active = undefined;
      drain();
    });
  };
  return {
    run(operation, deadline, currentDeadline = () => deadline) {
      if (closed) return Promise.reject(closed);
      if (!Number.isSafeInteger(deadline) || deadline <= Date.now()) {
        expire();
        return Promise.reject(closed);
      }
      if (active && waiting.length >= 4) return Promise.reject(error('BROWSER_EGRESS_TARGET_LIMIT'));
      return new Promise((resolve, reject) => {
        const entry = { operation, deadline, currentDeadline, resolve, reject };
        entry.timer = setTimeout(() => {
          const index = waiting.indexOf(entry);
          if (index < 0) return;
          waiting.splice(index, 1);
          const rootExpired = Math.min(deadline, currentDeadline()) <= Date.now();
          reject(error(rootExpired ? 'BROWSER_EGRESS_TARGET_UNCONFIRMED' : 'BROWSER_EGRESS_TARGET_QUEUE_TIMEOUT'));
          if (rootExpired) expire();
        }, Math.min(5500, deadline - Date.now()));
        waiting.push(entry);
        drain();
      });
    },
    close,
  };
}
