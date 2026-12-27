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

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { evidence, expect } from './browser';
import { line, markerSample, type Existing } from './existing-sender';
import { privateLogs } from './managed';
import { binary, execute, write } from './program';

const bit = `pipeline:
  inputs:
    - name: tail
      tag: orders.api
      path: ./orders.log
      db: ./existing.db
      read_from_head: true
      refresh_interval: 1
  outputs:
    - name: stdout
      match: "*"
`;

const fluentd = `<source>
  @type tail
  path ./orders.log
  pos_file ./existing.pos
  tag orders.api
  read_from_head true
  <parse>
    @type none
  </parse>
</source>
<match orders.api>
  @type copy
  <store>
    @type stdout
  </store>
</match>
`;

export function existingForward(cwd: string, id: 'fluent_bit' | 'fluentd'): Existing {
  const isBit = id === 'fluent_bit';
  const file = isBit ? 'existing.yaml' : 'existing.conf';
  const log = join(cwd, 'orders.log');
  write(cwd, 'orders.log', '');
  const position = join(cwd, isBit ? 'existing.db' : 'existing.pos');
  return {
    cwd,
    file,
    bin: binary(id.toUpperCase()),
    args: isBit ? ['-c', file] : ['--no-supervisor', '-c', file],
    before: isBit ? bit : fluentd,
    merge: ({ blocks }) => {
      if (!isBit) {
        expect(blocks.merge_fluentd).toContain('<store>');
        expect(blocks.merge_fluentd).toContain('<buffer>\n    flush_interval 1s\n  </buffer>');
        expect(blocks.merge_fluentd).not.toContain('path ');
        return fluentd.replace('</match>', blocks.merge_fluentd + '</match>');
      }
      expect(blocks.merge_fluent_bit).toContain("match: 'orders.api'");
      return (
        bit +
        blocks.merge_fluent_bit
          .trimEnd()
          .split('\n')
          .map(row => '    ' + row + '\n')
          .join('')
      );
    },
    async ready(child) {
      // A retained cursor already exists while the launcher's shell is still running.
      await expect
        .poll(() => child.live() && existsSync(position) && basename(readlinkSync('/proc/' + child.child.pid + '/exe')))
        .toBe(isBit ? 'fluent-bit' : 'ruby');
    },
    send(_child, s, updated) {
      appendFileSync(log, line(s, updated) + '\n');
      return markerSample(s, updated);
    },
    checkpoint: () => expect(statSync(position).size).toBeGreaterThan(0)
  };
}

export function existingLogstash(home: string): Existing {
  const cwd = join(home, 'logstash');
  const file = 'existing.conf';
  const before = 'input { stdin {} }\noutput { stdout { codec => json_lines } }\n';
  return {
    cwd,
    file,
    bin: join(cwd, 'bin/logstash'),
    args: ['-f', file],
    before,
    merge: ({ blocks }) => {
      expect(blocks.merge_logstash).toContain('codec => json_lines');
      return before + blocks.merge_logstash;
    },
    ready: child => child.ready(/Pipelines running/, 75000),
    send(child, s, updated) {
      child.child.stdin.write(line(s, updated) + '\n');
      return markerSample(s, updated);
    }
  };
}

function privateJournal() {
  const mount = '/run/systemd/journal';
  const privateRoot = privateLogs();
  const mounted = statSync(mount);
  const owned = readdirSync(privateRoot, { withFileTypes: true }).filter(
    entry => entry.isDirectory() && /^\.syslog-[a-zA-Z0-9]{6}$/.test(entry.name)
  );
  const approved = owned.find(entry => {
    const folder = statSync(join(privateRoot, entry.name));
    return mounted.dev === folder.dev && mounted.ino === folder.ino && folder.uid === process.getuid!();
  });
  if (
    !approved ||
    readlinkSync('/dev/log') !== mount + '/dev-log' ||
    !readFileSync('/proc/self/mountinfo', 'utf8').includes(' ' + mount + ' ')
  ) {
    throw new Error('The host journal must be hidden by a dedicated mount before running logger');
  }
  return join(privateRoot, approved.name, 'dev-log');
}

export function existingSyslog(tag: string): Existing {
  if (!/^hb-[a-z0-9-]+$/.test(tag)) throw new Error('Invalid private syslog tag');
  const socket = privateJournal();
  // The Ubuntu rsyslogd profile permits /var/log. Both paths refer to the same private journal mount.
  const cwd = join(privateLogs(), tag);
  mkdirSync(cwd, { mode: 0o700 });
  expect(existsSync('/dev/log')).toBe(false);
  const bin = '/usr/sbin/rsyslogd',
    file = 'existing.conf';
  const original = join(cwd, 'original.log');
  const before = `module(load="imuxsock" SysSock.Use="off")
input(type="imuxsock" Socket="${socket}")
*.* action(type="omfile" file="${original}")
`;
  return {
    cwd,
    bin,
    file,
    before,
    args: ['-n', '-iNONE', '-f', file],
    merge: ({ blocks }) => {
      expect(blocks.merge_syslog).toContain("$programname == 'orders'");
      return before + blocks.merge_syslog;
    },
    validate: () => execute(cwd, bin, ['-N1', '-f', file]),
    async ready(child) {
      await expect.poll(() => child.live() && existsSync('/dev/log')).toBe(true);
    },
    send(_child, s, updated) {
      expect(privateJournal()).toBe(socket);
      const actual = statSync('/dev/log'),
        expected = statSync(socket);
      expect(actual.isSocket() && actual.dev === expected.dev && actual.ino === expected.ino).toBe(true);
      if (!updated) {
        execute(cwd, 'logger', ['--tag', 'orders', '--', line(s, false)]);
        return markerSample(s, false);
      }
      const marker = s.service.name + '-rfc5424';
      expect(s.blocks.send_syslog).toBe("logger --tag orders -- '" + marker + "'");
      const rejected = marker + '-unmatched';
      execute(cwd, 'logger', ['--tag', 'other', '--', rejected]);
      execute(cwd, '/bin/bash', ['-e'], {}, s.blocks.send_syslog);
      evidence(s.tag + '-journal', { private: true, logger: execute(cwd, 'logger', ['--version']), rejected });
      return [{ signal: 'logs', marker, exclude: rejected }];
    },
    async preserved(_child, marker) {
      await expect
        .poll(() => (existsSync(original) ? readFileSync(original, 'utf8') : ''))
        .toMatch(new RegExp(marker + '(\\s|$)'));
    }
  };
}
