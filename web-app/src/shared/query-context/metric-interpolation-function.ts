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

export type MetricInterpolation = {
  operation: 'fill' | 'default_zero';
  method: 'auto' | 'linear' | 'last' | 'zero' | 'null';
  seconds: number;
};

const call = /^fill\s*\(\s*([a-z])\s*,\s*(["']?)(linear|last|zero|null)\2\s*(?:,\s*(0|[1-9]\d{0,2})\s*)?\)/u;
const modifier = /^([a-z])\s*\.\s*fill\s*\(\s*(["']?)(linear|last|zero|null)\2\s*(?:,\s*(0|[1-9]\d{0,2})\s*)?\)/u;

function interpolationOperand(text: string, allowReference: boolean) {
  const fill = call.exec(text) ?? modifier.exec(text);
  if (fill) {
    const seconds = Number(fill[4] ?? 300);
    if (seconds > 600) return undefined;
    return { name: fill[1]!, length: fill[0].length, seconds, method: fill[3] as MetricInterpolation['method'] };
  }
  const ref = allowReference && /^([a-z])/u.exec(text);
  return ref ? { name: ref[1]!, length: ref[0].length, seconds: 300, method: 'auto' as const } : undefined;
}

export function interpolationExpression(text: string) {
  const wrapper = /^default_zero\s*\(\s*/u.exec(text)?.[0] ?? '';
  const operand = interpolationOperand(text.slice(wrapper.length), Boolean(wrapper));
  if (!operand) return undefined;
  let length = wrapper.length + operand.length;
  if (wrapper) {
    const close = /^\s*\)/u.exec(text.slice(length));
    if (!close) return undefined;
    length += close[0].length;
  }
  const interpolation: MetricInterpolation = {
    operation: wrapper ? 'default_zero' : 'fill',
    method: operand.method,
    seconds: operand.seconds
  };
  return { name: operand.name, length, interpolation };
}

export function interpolationControl(spec: MetricInterpolation, temporal = 'raw') {
  return ('rollup_interpolation_v1:' +
    [spec.operation, spec.method, spec.seconds, temporal].join(':')) as `rollup_interpolation_v1:${string}`;
}

export function interpolationTemporal(value: string) {
  const match =
    /^rollup_interpolation_v1:(fill|default_zero):(auto|linear|last|zero|null):(0|[1-9]\d{0,2}):(.+)$/u.exec(value);
  if (!match || Number(match[3]) > 600 || (match[1] === 'fill' && match[2] === 'auto')) return undefined;
  return match[4];
}
