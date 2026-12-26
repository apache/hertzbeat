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

export const pipelineFormats = ['auto', 'string', 'integer', 'double'] as const;
export type PipelineFormat = (typeof pipelineFormats)[number];

type CalculationOptions = { target: string; replaceMissing: boolean };
export type CalculatedProcessor = CalculationOptions &
  ({ type: 'arithmetic'; expression: string } | { type: 'string_builder'; template: string });
export type GrokProcessor = { type: 'grok'; source: string; grok: { matchRules: string; supportRules: string } };
export type LogCategory = { name: string; query: string };
export type CategoryProcessor = { type: 'category'; target: string; categories: LogCategory[] };
export type LookupReference = { table: string; column: string };
export type LookupMapping = ({ csv: string } | { reference: LookupReference }) & { defaultValue?: string | undefined };
export type LookupProcessor = { type: 'lookup'; source: string; target: string; lookup: LookupMapping };
