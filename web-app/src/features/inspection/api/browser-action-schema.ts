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
import { recordingOriginSchema } from './recording-origin-schema';
import { hasRecordedUrlParameters, ordinaryInputTarget, type RecordedStep } from '../model/browser-actions';
import { isNavigationPath } from '../model/navigation-path';
const name = z
  .string()
  .min(1)
  .max(200)
  .refine(value => Boolean(value.trim()))
  .regex(/^\P{Cc}+$/u)
  .refine(value => !hasRecordedUrlParameters(value));
const path = z.string().max(2048).refine(isNavigationPath);
const frames = z
  .array(z.object({ kind: z.enum(['testId', 'id', 'title']), name }).strict())
  .min(1)
  .max(3)
  .optional();
const locator = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('role'),
      role: z.enum(['button', 'link', 'checkbox', 'radio', 'combobox']),
      name,
      frames
    })
    .strict(),
  z.object({ kind: z.literal('label'), name, frames }).strict(),
  z.object({ kind: z.literal('testId'), name, frames }).strict(),
  z.object({ kind: z.literal('id'), name, frames }).strict(),
  z.object({ kind: z.literal('page'), name: z.literal('Page'), frames }).strict()
]);
const source = { sourceOrigin: recordingOriginSchema.optional() };
const arrival = { navigationOrigin: recordingOriginSchema.optional() };
const target = { target: name, locator, ...source };
const aligned = (value: { target: string; locator: { name: string } }) => value.target === value.locator.name;
const position = z.number().min(0).max(1_000_000);
const distance = z.number().min(-4096).max(4096);
export const recordedStepSchema = z
  .discriminatedUnion('type', [
    z
      .object({
        type: z.literal('tap'),
        target: name,
        locator: locator.optional(),
        navigation: path.optional(),
        ...source,
        ...arrival
      })
      .strict()
      .refine(
        value =>
          (!value.locator || value.target === value.locator.name) && (!value.navigation || Boolean(value.locator))
      ),
    z
      .object({
        type: z.literal('input'),
        ...target,
        value: z
          .string()
          .max(500)
          .refine(value => !hasRecordedUrlParameters(value))
      })
      .strict()
      .refine(value => value.locator.kind !== 'role' && aligned(value) && ordinaryInputTarget(value.target)),
    z
      .object({
        type: z.literal('select'),
        ...target,
        value: z
          .string()
          .max(500)
          .refine(value => !hasRecordedUrlParameters(value))
      })
      .strict()
      .refine(value => aligned(value) && ordinaryInputTarget(value.target)),
    z
      .object({ type: z.literal('check'), ...target, checked: z.boolean() })
      .strict()
      .refine(aligned),
    z
      .object({ type: z.literal('scroll'), ...target, x: position, y: position })
      .strict()
      .refine(aligned),
    z
      .object({ type: z.literal('key'), ...target, key: z.literal('Enter'), navigation: path.optional(), ...arrival })
      .strict()
      .refine(aligned),
    z
      .object({ type: z.literal('drag'), ...target, dx: distance, dy: distance })
      .strict()
      .refine(aligned),
    z
      .object({ type: z.literal('dragdrop'), ...target, destination: locator })
      .strict()
      .refine(aligned),
    z.object({ type: z.literal('navigate'), target: path, ...source, ...arrival }).strict()
  ])
  .refine(
    value =>
      !('navigationOrigin' in value && value.navigationOrigin) ||
      Boolean(value.sourceOrigin && (value.type === 'navigate' || ('navigation' in value && value.navigation)))
  ) satisfies z.ZodType<RecordedStep>;
