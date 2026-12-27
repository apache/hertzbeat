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

import type { CalculatedProcessor, CategoryProcessor, PipelineFormat } from './log-processor-types';

export const arrayOperations = ['select', 'length', 'append', 'key-value'] as const;
export type ArrayOperation = (typeof arrayOperations)[number];
export const elementTypes = ['remapper', 'string_builder', 'arithmetic', 'category'] as const;
export const elementLabels = {
  remapper: 'logPipelines.remap',
  arithmetic: 'logPipelines.arithmetic',
  string_builder: 'logPipelines.stringBuilder',
  category: 'logPipelines.category'
} as const;
type ArrayRemap = {
  type: 'remapper';
  source: string;
  fallbackSources?: string[] | undefined;
  target: string;
  format?: PipelineFormat | undefined;
  preserveSource?: boolean | undefined;
  overrideTarget?: boolean | undefined;
};
export type ArrayMapStep = CalculatedProcessor | ArrayRemap | CategoryProcessor;
export type ArrayMap = {
  type: 'array_map';
  source: string;
  target: string;
  preserveSource: boolean;
  processors: ArrayMapStep[];
};
export type ArrayProcessor = { type: 'array'; source: string } & (
  | { operation: 'select'; target: string; filter: string; valueToExtract: string }
  | { operation: 'length'; target: string }
  | { operation: 'append'; target: string; preserveSource: boolean }
  | {
      operation: 'key-value';
      target?: string | undefined;
      keyToExtract: string;
      valueToExtract: string;
      overrideTarget: boolean;
    }
);

export function arrayOperation(operation: ArrayOperation, source: string, target: string): ArrayProcessor {
  const type = 'array';
  switch (operation) {
    case 'select':
      return { type, operation, source, target, filter: '', valueToExtract: '' };
    case 'length':
      return { type, operation, source, target };
    case 'append':
      return { type, operation, source, target, preserveSource: false };
    case 'key-value':
      return {
        type,
        operation,
        source,
        target: target || undefined,
        keyToExtract: '',
        valueToExtract: '',
        overrideTarget: false
      };
  }
}

export function elementStep(type: ArrayMapStep['type']): ArrayMapStep {
  const target = '$targetElem';
  switch (type) {
    case 'remapper':
      return { type, source: '$sourceElem', target };
    case 'arithmetic':
      return { type, expression: '', target, replaceMissing: false };
    case 'string_builder':
      return { type, template: '', target, replaceMissing: false };
    case 'category':
      return { type, target, categories: [{ name: '', query: '*' }] };
  }
}
