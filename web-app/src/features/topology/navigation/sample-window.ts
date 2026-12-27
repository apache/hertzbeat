/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { ExactTimeWindow } from '@/shared/query-context';

/** Explore reads one day at a time; include the actual sample even when the sender started outside the receiver window. */
export function sampleWindow(window: ExactTimeWindow, timestamp: number): ExactTimeWindow {
  const day = 86_400_000;
  if (!Number.isFinite(timestamp)) return window;
  if (timestamp < window.from) return { from: timestamp, to: Math.min(window.to, timestamp + day) };
  if (timestamp >= window.to) {
    // Trace reads exclude the end millisecond.
    const to = timestamp + 1;
    return { from: Math.max(window.from, to - day), to };
  }
  if (window.to - window.from <= day) return window;
  const from = Math.max(window.from, Math.min(timestamp - day / 2, window.to - day));
  return { from, to: from + day };
}
