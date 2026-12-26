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

export function applyTextAreaEdit(stored: string, displayed: string, input: HTMLTextAreaElement): string {
  const edited = input.value;
  if (stored === displayed) return edited;

  // A textarea exposes CRLF and CR as LF. Keep the original separators outside the user's edit.
  const originalUnits = stored.match(/\r\n|./gs) ?? [];
  const tail = edited.slice(input.selectionEnd);
  let suffix = displayed.endsWith(tail) ? tail.length : 0;
  let prefix = 0;
  const overlap = Math.min(displayed.length, edited.length);
  while (prefix < overlap - suffix && displayed[prefix] === edited[prefix]) prefix++;
  while (suffix < overlap - prefix && displayed.at(-1 - suffix) === edited.at(-1 - suffix)) suffix++;
  const before = originalUnits.slice(0, prefix).join('');
  const after = originalUnits.slice(originalUnits.length - suffix).join('');
  return before + edited.slice(prefix, edited.length - suffix) + after;
}
