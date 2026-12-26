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

import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from './browser';
import { existingSender, line, markerSample } from './existing-sender';
import { mergeTarget } from './merge-guide';
import { send } from './otlp';
import { scratch, write } from './program';
import { signals, type Session } from './wizard';

const collector =
  `receivers:
  otlp:
    protocols:
      http:
        endpoint: 127.0.0.1:4318
      grpc:
        endpoint: 127.0.0.1:4317
exporters:
  debug/original:
    verbosity: detailed
service:
  pipelines:
` +
  signals
    .map(name => '    ' + name + ':\n      receivers: [otlp]\n      exporters:\n        - debug/original\n')
    .join('');

export function existingContrib(s: Session, bin: string, wire: 'http' | 'grpc') {
  const cwd = scratch(mergeTarget(s).tag);
  const file = 'existing.yaml';
  return existingSender(s, cwd, {
    cwd,
    bin,
    file,
    args: ['--config', file],
    before: collector,
    merge: ({ blocks }) => {
      const name = 'otlp_' + wire + '/hertzbeat';
      expect(blocks.merge_pipeline).toBe('- ' + name);
      expect(blocks.merge_source).toContain('exporters:\n  ' + name + ':\n');
      // Insert only the new exporter in the existing map, then append its copied list item to all three pipelines.
      const exporter = blocks.merge_source.slice('exporters:\n'.length);
      return collector
        .replace('\nservice:', '\n' + exporter.trimEnd() + '\nservice:')
        .replaceAll('        - debug/original\n', '        - debug/original\n        ' + blocks.merge_pipeline + '\n');
    },
    ready: child => child.ready(/Everything is ready|begin running and processing data/),
    async send(_child, session, updated) {
      return (await send(session, wire, updated ? 'forwarded' : 'previous')).samples;
    }
  });
}

const vector = `data_dir: ./state
sources:
  checkout:
    type: file
    include: [./orders.log]
    read_from: beginning
    fingerprint:
      strategy: device_and_inode
sinks:
  original:
    type: console
    inputs: [checkout]
    encoding:
      codec: json
`;

export function existingVector(s: Session, bin: string) {
  const cwd = scratch(mergeTarget(s).tag);
  const file = 'existing.yaml';
  const log = join(cwd, 'orders.log');
  mkdirSync(join(cwd, 'state'), { mode: 0o700 });
  write(cwd, 'orders.log', '');
  return existingSender(s, cwd, {
    cwd,
    bin,
    file,
    args: ['--config', file],
    before: vector,
    merge: ({ blocks }) => {
      const fragment = blocks.merge_source;
      expect(fragment).toContain("inputs: ['checkout']");
      const i = vector.indexOf('sinks:\n');
      return vector.slice(0, i) + fragment.replace('sinks:\n', vector.slice(i));
    },
    ready: child => child.ready(/Vector has started|Starting file server/),
    send(_child, session, updated) {
      appendFileSync(log, line(session, updated) + '\n');
      return markerSample(session, updated);
    },
    checkpoint: () => {
      const file = join(cwd, 'state/checkout/checkpoints.json');
      const data = JSON.parse(readFileSync(file, 'utf8')) as { checkpoints: { position: number }[] };
      expect(data.checkpoints.map(item => item.position)).toEqual([statSync(log).size]);
    }
  });
}
