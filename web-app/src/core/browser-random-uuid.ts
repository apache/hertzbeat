/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/** Plain HTTP can supply cryptographic random bytes even when the browser omits randomUUID. */
export function installBrowserRandomUuid() {
  const provider = globalThis.crypto;
  if (typeof provider?.getRandomValues !== 'function' || provider.randomUUID !== undefined) return;

  const randomUUID: Crypto['randomUUID'] = () => {
    const bytes = provider.getRandomValues(new Uint8Array(16));
    // RFC 4122 version 4 and variant 10 occupy six of the 128 bits.
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  Reflect.defineProperty(provider, 'randomUUID', { value: randomUUID, configurable: true, writable: true });
}
