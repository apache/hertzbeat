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
export type PublicValueType = 'TEXT' | 'NUMBER' | 'BOOLEAN';
export type SharedVariable = {
  id: string;
  reference: string;
  version: number;
  name: string;
  type: PublicValueType;
  valueJson: string;
  updatedAt: number;
};
export type VariableWrite = { name: string; type: PublicValueType; valueJson: string; expectedVersion: number };
export const sharedVariableKey = ['shared-variables'] as const;
export function literalJson(type: PublicValueType, text: string) {
  if (type === 'TEXT') return JSON.stringify(text);
  if (type === 'BOOLEAN' && ['true', 'false'].includes(text)) return text;
  const value = Number(text);
  if (type === 'NUMBER' && text.trim() && Number.isFinite(value) && Math.abs(value) <= 1e12)
    return JSON.stringify(value);
  throw new Error('INVALID_SHARED_VARIABLE');
}
