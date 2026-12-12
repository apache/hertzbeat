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
export type BrowserSession = {
  id: string;
  name: string;
  loginUrl: string;
  targetOrigin: string;
  readyText: string;
  authOrigins: string[];
  credentialRef: string;
  credentialBindingRef?: string;
  retentionMinutes: number;
  generation: number;
  status: 'NEEDS_LOGIN' | 'READY' | 'AUTH_REQUIRED' | 'REVOKED';
  checkedAt?: number | null | undefined;
  validUntil?: number | null | undefined;
  issueSequence: number;
  issueCode?: string | null | undefined;
};
export type BrowserSessionWrite = Pick<
  BrowserSession,
  'name' | 'loginUrl' | 'readyText' | 'authOrigins' | 'credentialRef' | 'credentialBindingRef' | 'retentionMinutes'
>;
export type OperatorInput = {
  type: 'frame' | 'click' | 'text' | 'key' | 'scroll';
  x?: number;
  y?: number;
  text?: string;
  key?: string;
  delta?: number;
};
export const browserSessionKeys = { all: () => ['browser-sessions'] as const };
export function sessionStatus(value: BrowserSession, now = Date.now()) {
  return value.status === 'READY' && value.validUntil && value.validUntil <= now ? 'EXPIRED' : value.status;
}

export type BrowserOperatorState = {
  frame: {
    image?: string | undefined;
    width?: number | undefined;
    height?: number | undefined;
    origin?: string | undefined;
    desktop?: { provider: 'neko'; serverUrl: string; sessionId: string; width: number; height: number } | undefined;
  };
  ended: boolean;
  error: string | undefined;
  busy: boolean;
  send: (input: OperatorInput) => Promise<boolean>;
  refresh: () => Promise<boolean>;
  complete: () => Promise<void>;
  cancel: () => Promise<void>;
};
