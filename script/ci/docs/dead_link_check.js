/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

'use strict';

// Keeps DNS lookup parallelism at the old 8 processes x 4 libuv threads.
process.env.UV_THREADPOOL_SIZE = process.env.UV_THREADPOOL_SIZE || '16';

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const [packageDir, configFile, listFile] = process.argv.slice(2);
const FILE_CONCURRENCY = 8;

const packageIndex = path.join(fs.realpathSync(packageDir), 'index.js');
const packageRequire = createRequire(packageIndex);
const chalk = packageRequire('chalk');
const linkCheck = packageRequire('link-check');
const extractorPath = packageRequire.resolve('markdown-link-extractor');

const checks = new Map();
const failFileByOpts = new WeakMap();

function copyResult(result) {
  return result && Object.assign(Object.create(Object.getPrototypeOf(result)), result);
}

function dedupedLinkCheck(link, opts, callback) {
  // Relative links resolve against the file's directory, so only absolute http(s) links are shared.
  const key = /^https?:\/\//i.test(link) ? link : `${opts.baseUrl}\n${link}`;
  if (!checks.has(key)) {
    const started = Date.now();
    checks.set(key, new Promise((resolve) => linkCheck(link, opts, (err, result) => {
      if (Date.now() - started > 60000) {
        console.error(`SLOW ${Math.round((Date.now() - started) / 1000)}s ${link}`);
      }
      resolve({ err, result });
    })));
  }
  // A throw inside link-check crashed the whole per-file CLI process, so it fails every file waiting on this link.
  checks.get(key)
    .then(({ err, result }) => callback(err, copyResult(result)))
    .catch(failFileByOpts.get(opts));
}
dedupedLinkCheck.LinkCheckResult = linkCheck.LinkCheckResult;
require.cache[packageRequire.resolve('link-check')].exports = dedupedLinkCheck;

const { marked } = createRequire(extractorPath)('marked');
const markdownLinkCheck = packageRequire(packageIndex);

function readLikeCli(file) {
  return new Promise((resolve, reject) => {
    let markdown = '';
    fs.createReadStream(file)
      .on('data', (chunk) => { markdown += chunk.toString(); })
      .on('error', reject)
      .on('end', () => resolve(markdown));
  });
}

function optsFor(file) {
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  return {
    baseUrl: 'file://' + path.dirname(path.resolve(file)),
    showProgressBar: false,
    quiet: true,
    verbose: false,
    projectBaseUrl: `file://${process.cwd()}`,
    ignorePatterns: config.ignorePatterns,
    replacementPatterns: config.replacementPatterns,
    httpHeaders: config.httpHeaders,
    timeout: config.timeout,
    ignoreDisable: config.ignoreDisable,
    retryOn429: config.retryOn429,
    retryCount: config.retryCount,
    fallbackRetryDelay: config.fallbackRetryDelay,
    aliveStatusCodes: config.aliveStatusCodes,
  };
}

function checkMarkdown(markdown, opts) {
  return new Promise((resolve, reject) => {
    failFileByOpts.set(opts, reject);
    // markdown-link-extractor calls marked.use() per call; without a reset its hooks chain up and extraction slows quadratically.
    marked.setOptions(marked.getDefaults());
    try {
      markdownLinkCheck(markdown, opts, (err, results) => (err ? reject(err) : resolve(results)));
    } catch (error) {
      reject(error);
    }
  });
}

const files = fs.readFileSync(listFile, 'utf8').split('\n').filter((line) => line !== '');
const outcomes = new Map();
let deadLinksFound = false;
let finished = false;

function printResults(file, results) {
  const dead = results.filter((result) => result.status === 'dead');
  const lines = [chalk.cyan('\nFILE: ' + file)];
  dead.forEach((result) => lines.push(`[${chalk.red('✖')}] ${result.link}`));
  lines.push(`\n${results.length} links checked.`);
  console.log(lines.join('\n'));
  if (dead.length > 0) {
    deadLinksFound = true;
    console.error(chalk.red(`\nERROR: ${dead.length} dead links found!`));
    console.log(dead.map((result) => `[${chalk.red('✖')}] ${result.link} → Status: ${result.statusCode}`).join('\n'));
  }
}

async function worker(queue) {
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    try {
      const results = await checkMarkdown(await readLikeCli(file), optsFor(file));
      outcomes.set(file, { state: 'done', results });
      printResults(file, results);
    } catch (error) {
      outcomes.set(file, { state: 'failed', error });
      console.error(chalk.red(`\nERROR: checking ${file} failed!`));
      console.error(error && error.stack ? error.stack : error);
    }
  }
}

function unfinishedFiles() {
  return files.filter((file) => !outcomes.has(file));
}

function failedFiles() {
  return files.filter((file) => outcomes.has(file) && outcomes.get(file).state === 'failed');
}

function abortRun(error) {
  console.error(chalk.red('\nERROR: unexpected error outside any file, the run is invalid!'));
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
}
process.on('uncaughtException', abortRun);
process.on('unhandledRejection', abortRun);

process.on('exit', () => {
  if (!finished) {
    const unfinished = unfinishedFiles();
    console.error(chalk.red(`\nERROR: the run stopped early, ${unfinished.length} files never finished checking:\n${unfinished.join('\n')}`));
    process.exitCode = 1;
  }
});

const queue = [...files];
Promise.all(Array.from({ length: FILE_CONCURRENCY }, () => worker(queue))).then(() => {
  finished = true;
  const failed = failedFiles();
  const unfinished = unfinishedFiles();
  if (failed.length > 0) {
    console.error(chalk.red(`\nERROR: ${failed.length} files failed to check:\n${failed.join('\n')}`));
  }
  if (unfinished.length > 0) {
    console.error(chalk.red(`\nERROR: ${unfinished.length} files never finished checking:\n${unfinished.join('\n')}`));
  }
  console.log(`\n${files.length} files: ${outcomes.size - failed.length} checked, ${failed.length} failed, ${unfinished.length} unfinished; ${checks.size} distinct link checks.`);
  // Failed files can leave retries and sockets behind, which would otherwise keep the process alive.
  process.exit(deadLinksFound || failed.length > 0 || unfinished.length > 0 ? 1 : 0);
});
