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

import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { capture, evidence, expect, test } from './browser';
import { checkFileMerge } from './file-merge';
import { addToHybrid } from './hybrid-merge';
import { startLogCheck } from './log-readiness';
import { edge, privateLogs } from './managed';
import { binary, execute, launch, sampleFile, write } from './program';
import { prove, query, read } from './readback';
import { observe, startCheck, withGuide, type Session } from './wizard';

async function assertIdle(s: Session) {
  const d = await observe(s, [], Date.now() + 2500);
  await read(s, s.tag + '-idle', d, { signal: 'logs' }, true);
}

test(
  'Hybrid • file tail ignores old lines and resumes exactly once across JVM restart',
  { tag: '@file' },
  async ({ page, tag }) => {
    test.setTimeout(400_000);
    await withGuide(page, tag, { id: 'hertzbeat_file_logs', supported: ['logs'] }, async s => {
      const collector = edge(s);
      const dir = join(privateLogs(), tag);
      mkdirSync(dir, { mode: 0o700 });
      // Put historical content in a sibling so the wizard starts with a genuinely empty sample file.
      write(dir, 'before.log', 'skip-' + tag + 'x'.repeat(1200) + '\n');
      const sample = join(dir, 'hertzbeat-sample.log');
      expect(existsSync(sample)).toBe(false);
      sampleFile(dir, s.blocks.create_sample, undefined, true);
      const initialSize = statSync(sample).size;
      expect(initialSize).toBe(0);
      const append = (line: string) => appendFileSync(sample, line + '\n');
      try {
        const { start, confirmResume, excludeReplay } = await startLogCheck(s, collector);
        await test.step('Exclude preexisting file contents', () => assertIdle(s));
        const one = tag + '-initial',
          two = tag + '-offline',
          three = tag + '-resumed';
        expect(statSync(sample).size).toBe(0);
        sampleFile(dir, s.blocks.append_sample, one, true);
        const sampleBytes = statSync(sample).size;
        expect(sampleBytes).toBe(Buffer.byteLength(one + '\n'));
        await prove(s, await observe(s, ['logs']), [{ signal: 'logs', marker: one, exclude: 'skip-' + tag }]);
        await excludeReplay();
        await collector.stop();
        await startCheck(s);
        append(two);
        await collector.start();
        await confirmResume();
        await prove(s, await observe(s, ['logs']), [{ signal: 'logs', marker: two, exclude: one }], 'resumed');
        await test.step('Read back records written before, during and after restart', async () => {
          append(three);
          const list = async () => {
            const range = { start, end: Date.now() };
            return { range, ...(await query(s.service, range, { signal: 'logs' })) };
          };
          await expect
            .poll(async () => (await list()).rows.map(row => row.body).sort())
            .toEqual([one, two, three].sort());
          evidence(tag + '-file-positions', { initialSize, sampleBytes, ...(await list()) });
        });
        await collector.stop();
        await checkFileMerge(s, collector, sample, start);
      } finally {
        await collector.stop();
      }
    });
  }
);

test(
  'Hybrid • denied log file stays unread while a readable sibling is delivered',
  { tag: '@permission' },
  async ({ page, tag }) => {
    test.setTimeout(195_000);
    await withGuide(page, tag, { id: 'hertzbeat_file_logs', supported: ['logs'] }, async s => {
      const collector = edge(s);
      const dir = join(privateLogs(), tag);
      const denied = join(dir, 'denied.log');
      const blocked = tag + '-no-read';
      const control = tag + '-readable';
      mkdirSync(dir, { mode: 0o700 });
      write(dir, 'allow.log', 'previous-' + 'a'.repeat(1200) + '\n');
      write(dir, 'denied.log', 'previous-' + 'b'.repeat(1200) + '\n');
      chmodSync(denied, 0o200);
      chmodSync(dir, 0o500);
      try {
        await test.step('Choose application traffic on a readable directory without create permission', async () => {
          const option = page.getByRole('checkbox', { name: /^Use application logs/ });
          await expect(option).not.toBeChecked();
          await expect(page.locator('[data-preflight]')).toContainText('OK (read only)');
          await option.check();
          await expect(
            page.locator('[data-guide-block="create_sample"],[data-guide-block="append_sample"]')
          ).toHaveCount(0);
          await expect(page.locator('[data-guide-traffic]')).toContainText('have the application append');
          await expect(page.locator('[data-guide-block="configure_source"]')).toHaveCount(1);
          await expect(page.locator('[data-guide-block="start_collector"]')).toHaveCount(1);
          await page.locator('[data-preflight]').scrollIntoViewIfNeeded();
          await capture(page, tag + '-read-only');
          expect(() => write(dir, 'new.log', 'unwritable')).toThrow(/EACCES/);
        });
        const { start, excludeReplay } = await startLogCheck(s, collector);
        await test.step('Require a real EACCES for the private path and no receipt', async () => {
          expect(() => readFileSync(denied)).toThrow(/EACCES/);
          appendFileSync(denied, blocked + '\n');
          const deniedAttempt = new RegExp('denied\\.log[^\\n]*permission denied', 'i');
          await expect.poll(() => collector.failure(deniedAttempt)).toBe(true);
          await assertIdle(s);
        });
        await test.step('The same runtime must still pick up the readable sibling exactly once', async () => {
          appendFileSync(join(dir, 'allow.log'), control + '\n');
          const receipt = await observe(s, ['logs']);
          await prove(s, receipt, [{ signal: 'logs', marker: control, exclude: blocked }]);
          await excludeReplay();
          const range = { start, end: Date.now() };
          const result = await query(s.service, range, { signal: 'logs' });
          expect(result.rows.map(r => r.body)).toEqual([control]);
          expect(statSync(denied).mode & 0o777).toBe(0o200);
          const directoryMode = '0' + (statSync(dir).mode & 0o777).toString(8);
          const sampleExists = existsSync(join(dir, 'hertzbeat-sample.log'));
          expect(directoryMode).toBe('0500');
          expect(sampleExists).toBe(false);
          evidence(tag + '-permission', {
            mode: '0200',
            directoryMode,
            sampleExists,
            reason: 'EACCES',
            denied: blocked,
            control,
            range,
            ...result
          });
        });
      } finally {
        try {
          await collector.stop();
        } finally {
          chmodSync(dir, 0o700);
          chmodSync(denied, 0o600);
        }
      }
    });
  }
);

function startNginx(dir: string) {
  const conf = `daemon off;
master_process off;
error_log stderr notice;
pid nginx.pid;
events { worker_connections 32; }
http {
  access_log /var/log/nginx/access.log combined;
  client_body_temp_path client-body;
  proxy_temp_path proxy;
  fastcgi_temp_path fastcgi;
  uwsgi_temp_path uwsgi;
  scgi_temp_path scgi;
  server { listen 127.0.0.1:19503; location / { return 204; } }
}
`;
  write(dir, 'nginx.conf', conf);
  return launch(dir, binary('NGINX'), ['-p', dir + '/', '-c', 'nginx.conf', '-e', 'stderr']);
}

test('Hybrid • NGINX collects a real access line and excludes error.log', { tag: '@nginx' }, async ({ page, tag }) => {
  test.setTimeout(385_000);
  await withGuide(page, tag, { id: 'nginx', supported: ['logs'] }, async s => {
    const collector = edge(s);
    const dir = join(privateLogs(), 'nginx');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const log = join(dir, 'access.log');
    if (!existsSync(log)) write(dir, 'access.log', '');
    const nginx = startNginx(collector.dir);
    const send = async (marker: string, target = s) => {
      const url = 'http://127.0.0.1:19503/' + marker;
      if (marker === target.service.name + '-access') {
        expect(target.blocks.send_nginx).toBe(
          `curl --silent --show-error --output /dev/null --write-out 'HTTP %{http_code}\\n' '${url}'`
        );
        expect(execute(collector.dir, '/bin/bash', ['-e'], {}, target.blocks.send_nginx)).toBe('HTTP 204');
      } else {
        const r = await fetch(url, { redirect: 'error' });
        expect(r.status).toBe(204);
      }
      // NGINX can finish the response before its access-log phase has run.
      const request = '"GET /' + marker + ' HTTP/1.1" 204 ';
      const lines = () =>
        readFileSync(log, 'utf8')
          .split('\n')
          .filter(line => line.includes(request));
      await expect.poll(lines, { timeout: 5000, intervals: [25, 50, 100, 200] }).toHaveLength(1);
      return lines()[0];
    };
    try {
      const before = await test.step('Verify the web server by sending a real request before tailing', async () => {
        await nginx.ready(/nginx\/1\.24\.0/);
        expect(nginx.identity('nginx', tag, s.token)).toBe('nginx');
        return send(tag + '-before');
      });
      const { excludeReplay } = await startLogCheck(s, collector);
      await test.step('An error.log write must not trigger an access log receipt', async () => {
        appendFileSync(join(dir, 'error.log'), tag + '-error\n');
        await assertIdle(s);
      });
      const access = await test.step('Request a unique URL after the receiver starts', () => send(tag + '-access'));
      evidence(tag + '-requests', { before, access });
      const d = await observe(s, ['logs']);
      await prove(s, d, [{ signal: 'logs', marker: tag + '-access', exclude: tag + '-before' }]);
      await excludeReplay();
      const { rows } = await query(s.service, { start: d.context.startedAt, end: Date.now() }, { signal: 'logs' });
      expect(rows).toHaveLength(1);
      expect(rows[0].body).toBe(access);
      await collector.stop();
      await addToHybrid(s, async added => {
        await assertIdle(added);
        const marker = added.service.name + '-access';
        const next = await send(marker, added);
        evidence(added.tag + '-request', { next });
        await prove(added, await observe(added, ['logs']), [{ signal: 'logs', marker, exclude: tag + '-access' }]);
      });
    } finally {
      try {
        await nginx.stop();
      } finally {
        await collector.stop();
      }
    }
  });
});
