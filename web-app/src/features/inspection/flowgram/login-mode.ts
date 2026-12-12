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
/** Definitions written before automatic discovery retain their explicit field labels. */
export function loginMode(data: Record<string, unknown>): 'ai' | 'manual' | undefined {
  if (data.loginMode === 'ai' || data.loginMode === 'manual') return data.loginMode;
  if (data.loginMode != null && data.loginMode !== '') return undefined;
  return ['usernameLabel', 'passwordLabel', 'submitLabel'].some(key => typeof data[key] === 'string' && data[key])
    ? 'manual'
    : 'ai';
}

export function savedSessionRef(data: Record<string, unknown>) {
  return typeof data.sessionRef === 'string' ? data.sessionRef.trim() : '';
}

export function managedLogin(data: Record<string, unknown>) {
  return typeof data.credentialRef === 'string' && data.credentialRef.startsWith('cred:');
}

export function loginProfileRequired(data: Record<string, unknown>) {
  return !savedSessionRef(data) && !(managedLogin(data) && loginMode(data) === 'manual');
}
