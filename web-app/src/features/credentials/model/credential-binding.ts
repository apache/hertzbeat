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
import type { Credential } from './credential-contract';
export function matchingCredentialOrigin(configured: string, target: string) {
  try {
    return new URL(configured).origin === new URL(target).origin;
  } catch {
    return false;
  }
}
/** Undefined is unauthorized; the empty string denotes a frozen legacy single-origin grant. */
export function credentialBindingFor(value: Credential, target: string): string | undefined {
  if (value.revoked) return undefined;
  const grant = value.bindings?.find(item => !item.revoked && matchingCredentialOrigin(item.targetOrigin, target));
  if (grant) return grant.reference;
  return matchingCredentialOrigin(value.targetOrigin, target) ? '' : undefined;
}
export function credentialBindingValid(value: Credential, target: string, reference: string) {
  if (value.revoked) return false;
  if (!reference) return matchingCredentialOrigin(value.targetOrigin, target);
  return (
    value.bindings?.some(
      item => item.reference === reference && !item.revoked && matchingCredentialOrigin(item.targetOrigin, target)
    ) ?? false
  );
}

export function credentialTargetOrigin(target: string): string {
  try {
    return new URL(target).origin;
  } catch {
    return target;
  }
}
