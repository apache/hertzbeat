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

import { arrayOperation, elementStep, type ArrayProcessor, type ArrayMap } from './array-processor';
import type {
  CalculatedProcessor,
  CategoryProcessor,
  GrokProcessor,
  LookupProcessor,
  PipelineFormat
} from './log-processor-types';
export {
  pipelineFormats,
  type CalculatedProcessor,
  type CategoryProcessor,
  type LogCategory,
  type PipelineFormat
} from './log-processor-types';
export const logFieldTypes = [
  'log_message_remapper',
  'log_date_remapper',
  'log_status_remapper',
  'service_remapper'
] as const;
export const idFieldTypes = ['span_remapper', 'trace_remapper'] as const;
export const idFormats = ['auto', 'decimal', 'hex'] as const;
export const decoderFormats = ['base64', 'hex_utf8', 'hex_integer'] as const;
export type DecoderFormat = (typeof decoderFormats)[number];
export type IdFormat = (typeof idFormats)[number];
type FieldSources = { source: string; fallbackSources?: string[] | undefined };
type IdRemapper = FieldSources & { type: (typeof idFieldTypes)[number]; format?: IdFormat | undefined };
export type FieldRemapper = IdRemapper | (FieldSources & { type: (typeof logFieldTypes)[number] });
export type UrlParser = FieldSources & { type: 'url'; target: string };

export type Processor =
  | GrokProcessor
  | LookupProcessor
  | CategoryProcessor
  | ArrayProcessor
  | ArrayMap
  | CalculatedProcessor
  | FieldRemapper
  | UrlParser
  | { type: 'decoder'; source: string; target: string; format: DecoderFormat }
  | { type: 'exclude_attribute'; source: string }
  | {
      type: 'remapper';
      source: string;
      target?: string | null | undefined;
      format?: PipelineFormat | null | undefined;
      preserveSource?: boolean | undefined;
      overrideTarget?: boolean | undefined;
    };
export type Pipeline = { name: string; query: string; enabled: boolean; processors: Processor[] };
export type PipelinePolicy = { workspace: string; revision: number; pipelines: Pipeline[] };
export type PipelinePreview = {
  workspace: string;
  steps: { name: string; enabled: boolean; matched: number; changed: number }[];
  output: string;
};

export type DraftProcessor = { key: string; value: Processor };
export type DraftPipeline = Omit<Pipeline, 'processors'> & { key: string; processors: DraftProcessor[] };
export type OrderAction = 'up' | 'down' | 'remove';

export function isCalculatedProcessor(value: Processor): value is CalculatedProcessor {
  return value.type === 'arithmetic' || value.type === 'string_builder';
}

export function isFieldRemapper(value: Processor): value is FieldRemapper {
  return logFieldTypes.some(type => type === value.type) || isIdRemapper(value);
}

export function isIdRemapper(value: Processor): value is IdRemapper {
  return value.type === 'span_remapper' || value.type === 'trace_remapper';
}

function changeFieldRemapper(current: Processor, type: FieldRemapper['type'], source: string): FieldRemapper {
  const next: FieldRemapper = { type, source };
  if (isFieldRemapper(current) && current.fallbackSources?.length) next.fallbackSources = current.fallbackSources;
  if (isIdRemapper(current) && isIdRemapper(next) && current.format) next.format = current.format;
  return next;
}

export function changeProcessorType(current: Processor, type: Processor['type']): Processor {
  if (type === 'category') return { type, target: '', categories: [{ name: '', query: '' }] };
  if (type === 'arithmetic') return { type, expression: '', target: '', replaceMissing: false };
  if (type === 'string_builder') return { type, template: '', target: '', replaceMissing: false };
  return changeSourceProcessor(current, type);
}

function changeSourceProcessor(current: Processor, type: Extract<Processor, { source: string }>['type']): Processor {
  const source = 'source' in current ? current.source : '';
  if (type === 'grok') return { type, source: source || 'message', grok: { matchRules: '', supportRules: '' } };
  if (type === 'lookup') return { type, source, target: '', lookup: { csv: '' } };
  if (type === 'array') return arrayOperation('length', source, '');
  if (type === 'array_map')
    return { type, source, target: '', preserveSource: true, processors: [elementStep('remapper')] };
  if (type === 'remapper') return { type, source, target: '' };
  if (type === 'exclude_attribute') return { type, source };
  if (type === 'decoder') return { type, source, target: '', format: 'base64' };
  if (type === 'url') return { type, source: source || 'http.url', target: 'http.url_details' };
  return changeFieldRemapper(current, type, source);
}

export function draftProcessor(value: Processor = { type: 'remapper', source: '', target: '' }): DraftProcessor {
  return { key: crypto.randomUUID(), value };
}

export function draftPipeline(
  pipeline: Pipeline = { name: '', query: '*', enabled: true, processors: [] }
): DraftPipeline {
  return { ...pipeline, key: crypto.randomUUID(), processors: pipeline.processors.map(draftProcessor) };
}

export function pipelineValues(rows: DraftPipeline[]): Pipeline[] {
  return rows.map(({ name, query, enabled, processors }) => ({
    name,
    query,
    enabled,
    processors: processors.map(processor => processor.value)
  }));
}

export function reorder<T>(items: T[], index: number, action: OrderAction) {
  if (action === 'remove') return items.filter((_, i) => i !== index);
  const target = index + (action === 'up' ? -1 : 1);
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) return items;
  const ordered = items.slice();
  [ordered[index], ordered[target]] = [items[target]!, items[index]!];
  return ordered;
}
