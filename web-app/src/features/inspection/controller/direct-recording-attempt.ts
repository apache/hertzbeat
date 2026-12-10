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
import { z } from 'zod';
import { directRecordingTargetUrl } from '../model/direct-recording';

const pendingSchema = z
  .object({
    owner: z.string().max(1000),
    before: z.string().max(300000),
    input: z
      .object({
        requestId: z.string().uuid(),
        targetUrl: z
          .string()
          .max(2048)
          .refine(value => directRecordingTargetUrl(value) === value),
        collectorIdentity: z.string().max(128),
        editorJson: z.string().max(262144)
      })
      .strict(),
    createdId: z.string().uuid().optional()
  })
  .strict();
export type DirectRecordingAttempt = z.infer<typeof pendingSchema>;
const storageKey = (owner: string) => `inspection-direct-recording:${owner}`;

export function readDirectAttempt(owner: string): DirectRecordingAttempt | undefined {
  try {
    const raw = sessionStorage.getItem(storageKey(owner));
    const parsed = raw ? pendingSchema.safeParse(JSON.parse(raw)) : undefined;
    return parsed?.success && parsed.data.owner === owner ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
export function storeDirectAttempt(value: DirectRecordingAttempt) {
  try {
    sessionStorage.setItem(storageKey(value.owner), JSON.stringify(pendingSchema.parse(value)));
  } catch {
    throw new Error('inspection.recorder.storageFailed');
  }
}
export function clearDirectAttempt(owner: string) {
  sessionStorage.removeItem(storageKey(owner));
}
export function invalidDirectAttempt(owner: string) {
  try {
    return sessionStorage.getItem(storageKey(owner)) !== null && !readDirectAttempt(owner);
  } catch {
    return true;
  }
}
