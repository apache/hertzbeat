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

export type ChildInput = { name: string; type: string; required: boolean };
const object = z.record(z.string(), z.unknown());
const inputSchema = z.object({
  properties: z.record(z.string(), z.object({ type: z.string() })),
  required: z.array(z.string()).default([])
});
const publicName = (name: string) => /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name);
const bindingError = () => new Error('INVALID_CHILD_INPUT_BINDING');

export function childInputs(snapshotJson: string, reference: string): ChildInput[] {
  try {
    const snapshot = z
      .object({ root: z.literal(reference), definitions: z.record(z.string(), object) })
      .parse(JSON.parse(snapshotJson));
    const schema = inputSchema.parse(snapshot.definitions[reference]?.inputSchema);
    const properties = Object.entries(schema.properties).filter(([name]) => !name.startsWith('_'));
    if (properties.some(([name]) => !publicName(name))) throw bindingError();
    return properties.map(([name, property]) => ({
      name,
      type: property.type,
      required: schema.required.includes(name)
    }));
  } catch {
    throw new Error('CHILD_INPUT_SCHEMA_UNAVAILABLE');
  }
}

/** Configuration contains selectors, never resolved values or code. Host fields cannot be overridden. */
export function compileChildBindings(value: unknown): Record<string, string[]> {
  if (value === undefined) return {};
  const result = z.record(z.string(), z.tuple([z.string().min(1), z.string().min(1)])).safeParse(value);
  if (!result.success || Object.keys(result.data).some(name => !publicName(name))) throw bindingError();
  return result.data;
}

export function replaceChildBinding(value: unknown, name: string, variable?: string): Record<string, string[]> {
  if (!publicName(name) || (variable !== undefined && !publicName(variable))) throw bindingError();
  const next = { ...compileChildBindings(value) };
  if (variable === undefined) delete next[name];
  else next[name] = ['start', variable];
  return next;
}

export function childBindingChoice(selector: unknown, variables: string[]) {
  const parsed = z.tuple([z.string(), z.string()]).safeParse(selector);
  const selected = parsed.success ? parsed.data.join('.') : undefined;
  const options: Array<{ value: string; label: string; disabled?: boolean }> = variables.map(name => ({
    value: `start.${name}`,
    label: name
  }));
  const unavailable = parsed.success && parsed.data[0] === 'start' && !variables.includes(parsed.data[1]);
  if (selected && !options.some(option => option.value === selected)) {
    // Existing API-authored upstream selectors remain intact; this editor authors parent text variables only.
    options.push({ value: selected, label: selected, disabled: true });
  }
  return { selected, options, unavailable };
}
