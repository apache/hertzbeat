/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { browserLaunchOptions } from './browser-launch.mjs';
import { FlowWorkspace } from './flow-workspace.mjs';
import { captureWorkspaceCheckpoint } from './workspace-stream.mjs';
import { replaySemanticStep } from './semantic-replay.mjs';

const origin = 'http://127.0.0.1:18765';
const fixtureHtml = `<!doctype html><style>body{font:16px sans-serif}label{display:block;margin:12px}input,select,button{min-height:32px}
#scroll{height:80px;overflow:auto;margin:20px}#scroll>div{height:500px}</style>
<label>Search<input id="query"></label><label>Region<select id="region" aria-label="Region"><option value="east">East</option><option value="west">West</option></select></label>
<label><input id="enabled" type="checkbox">Enabled</label><button id="apply" onclick="document.querySelector('output').textContent=document.querySelector('#query').value+' '+document.querySelector('#region').value+' '+document.querySelector('#enabled').checked">Apply</button><output></output>
<iframe id="embedded" src="/frame" style="display:block;height:110px"></iframe><div id="scroll"><div>Scroll region</div></div>`;

async function fixture(action, viewport = { width: 1120, height: 720 }) {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
      new URL(route.request().url()).pathname === '/frame' ? '<label>Embedded note<input id="note"></label>' : fixtureHtml }));
    const page = await context.newPage();
    page.setDefaultTimeout(3000);
    await page.goto(origin + '/main');
    const flow = { browser, context, page, url: origin + '/main', ready: true };
    const workspace = new FlowWorkspace(flow, { environment: {} });
    const trace = name => { if (process.env.HERTZBEAT_INTERACTION_DEBUG === '1') console.error('fixture-stage:' + name); };
    await workspace.command({ action: 'take' });
    trace('taken');
    let sequence = 0;
    const interact = async (interaction, previousFrame) => {
      trace('before-' + interaction.type);
      const frame = previousFrame ?? (await workspace.command({ action: 'view' })).frame;
      const reply = await workspace.command({ action: 'interact', id: `input-${++sequence}`, frameId: frame.id,
        interaction: { ...interaction, sequence, leaseId: frame.leaseId } });
      trace('after-' + interaction.type);
      return reply;
    };
    const point = async locator => {
      const box = await locator.boundingBox();
      assert.ok(box);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const click = async locator => {
      const position = await point(locator);
      await interact({ type: 'pointerDown', ...position });
      return interact({ type: 'pointerUp', ...position });
    };
    trace('before-scenario');
    await action({ browser, context, page, flow, workspace, interact, click, point });
    trace('after-scenario');
  } finally { await browser.close(); }
}

test('server page frames and mixed-case input work with the native Chromium viewport', async () => {
  await fixture(async ({ browser, page, workspace, interact, click }) => {
    assert.equal(page.viewportSize(), null);
    const [{ frame }, duplicate] = await Promise.all([workspace.command({ action: 'view' }), workspace.command({ action: 'view' })]);
    assert.equal(duplicate.frame.sequence, frame.sequence);
    assert.deepEqual([frame.width, frame.height], await page.evaluate(() => [innerWidth, innerHeight]));
    await workspace.command({ action: 'record' });
    await click(page.getByLabel('Search'));
    await interact({ type: 'text', text: 'HbMix42' });
    await click(page.getByRole('button', { name: 'Apply' }));
    assert.equal(await page.locator('output').innerText(), 'HbMix42 east false');
    const { steps, error } = await workspace.command({ action: 'stop' });
    assert.equal(error, undefined);
    assert.deepEqual(steps.map(step => step.type), ['input', 'tap']);
    assert.equal(steps[0].value, 'HbMix42');
    await workspace.command({ action: 'release' });

    const fresh = await browser.newContext({ viewport: null, serviceWorkers: 'block' });
    try {
      await fresh.route('**/*', route => route.fulfill({ contentType: 'text/html',
        body: route.request().url().endsWith('/frame') ? '<main></main>' : fixtureHtml }));
      const playback = await fresh.newPage();
      await playback.goto(origin + '/main');
      for (const step of [{ ...steps[0], value: 'RePlay9' }, steps[1]]) {
        await replaySemanticStep(playback, step, origin + '/main', 3000);
      }
      assert.equal(await playback.locator('output').innerText(), 'RePlay9 east false');
    } finally { await fresh.close(); }
  }, null);
});

test('reconnecting reads the accepted input sequence and the current frame lease without repeating input', async () => {
  await fixture(async ({ page, workspace }) => {
    await page.getByLabel('Search').focus();
    const initial = await workspace.command({ action: 'view' });
    assert.equal(initial.inputSequence, 0);
    const send = (id, frame, sequence, text) => workspace.command({ action: 'interact', id, frameId: frame.id,
      interaction: { type: 'text', leaseId: frame.leaseId, sequence, text } });
    await send('first', initial.frame, 1, 'a');
    await send('first', initial.frame, 1, 'a');
    const resumed = await workspace.command({ action: 'view' });
    assert.equal(resumed.frame.leaseId, initial.frame.leaseId);
    assert.ok(resumed.frame.sequence > initial.frame.sequence);
    assert.equal(resumed.inputSequence, 1);
    await assert.rejects(send('stale', { ...resumed.frame, id: 'stale-frame' }, 2, 'x'), /WORKSPACE_STALE_FRAME/);
    const afterRejection = await workspace.command({ action: 'view' });
    assert.equal(afterRejection.inputSequence, 1);
    await send('second', afterRejection.frame, afterRejection.inputSequence + 1, 'b');
    assert.equal(await page.getByLabel('Search').inputValue(), 'ab');
    await workspace.command({ action: 'take' });
    const retaken = await workspace.command({ action: 'view' });
    assert.equal(retaken.inputSequence, 0);
    assert.notEqual(retaken.frame.leaseId, resumed.frame.leaseId);
    await assert.rejects(send('old-lease', resumed.frame, 1, 'x'), /WORKSPACE_STALE_FRAME/);
  });
});

test('a stopped recorder picks a visible assertion without clicking and discards it on navigation', async () => {
  await fixture(async ({ page, workspace, click, point }) => {
    const button = page.getByRole('button', { name: 'Apply' });
    await workspace.command({ action: 'record' });
    await click(button);
    assert.equal((await workspace.command({ action: 'stop' })).steps.length, 1);
    const { frame, inputSequence } = await workspace.command({ action: 'view' });
    const command = { id: 'pick', action: 'interact', frameId: frame.id, interaction: {
      type: 'pickAssertion', ...await point(button), leaseId: frame.leaseId, sequence: inputSequence + 1 } };
    await page.locator('output').evaluate(node => { node.textContent = 'Unchanged'; });
    const reply = await workspace.command(command);
    assert.equal(reply.assertionTarget.selector, '#apply');
    assert.equal(reply.assertionTarget.text, 'Apply');
    assert.deepEqual((await workspace.command(command)).assertionTarget, reply.assertionTarget);
    assert.equal(await page.locator('output').innerText(), 'Unchanged');
    await page.goto(origin + '/next');
    await assert.rejects(workspace.command(command), /WORKSPACE_STALE_FRAME/);
  });
});

test('picking excludes masked controls, editable text and child documents', async () => {
  await fixture(async ({ page, workspace, click, point, interact }) => {
    await workspace.command({ action: 'record' });
    const button = page.getByRole('button', { name: 'Apply' });
    const { frame } = await workspace.command({ action: 'view' });
    await assert.rejects(workspace.command({ id: 'too-early', action: 'interact', frameId: frame.id, interaction: {
      type: 'pickAssertion', ...await point(button), leaseId: frame.leaseId, sequence: 1 } }), /INVALID_WORKSPACE_COMMAND/);
    await click(button);
    await workspace.command({ action: 'stop' });
    await page.locator('#query').evaluate(input => {
      input.type = 'password';
      input.value = 'fixture-only';
      const editable = document.createElement('div');
      editable.contentEditable = 'true';
      editable.innerHTML = '<span>Editing fixture</span>';
      document.body.prepend(editable);
      const cover = document.createElement('span');
      const rect = input.getBoundingClientRect();
      Object.assign(cover.style, { position: 'fixed', left: rect.left + 'px', top: rect.top + 'px', zIndex: 2,
        width: rect.width + 'px', height: rect.height + 'px' });
      cover.id = 'covered';
      cover.textContent = 'Masked text';
      document.body.append(cover);
    });
    for (const locator of [page.locator('#covered'), page.locator('[contenteditable] span'), page.locator('iframe')]) {
      const reply = await interact({ type: 'pickAssertion', ...await point(locator) });
      assert.equal(reply.assertionTarget, null);
    }
  });
});

test('navigation retires select metadata from both the live view and a repeated input receipt', async () => {
  await fixture(async ({ page, workspace, point }) => {
    const initial = await workspace.command({ action: 'view' });
    const command = { action: 'interact', id: 'open-select', frameId: initial.frame.id, interaction: {
      sequence: 1, leaseId: initial.frame.leaseId, type: 'pointerDown', ...await point(page.getByLabel('Region')) } };
    const { selection } = await workspace.command(command);
    assert.ok(selection.options.some(option => option.value === 'east'));
    await page.goto(origin + '/next');
    const view = await workspace.command({ action: 'view' });
    assert.equal(view.selection, null);
    assert.equal((await workspace.command(command)).selection, null);
    await assert.rejects(workspace.command({ action: 'interact', id: 'old-option', frameId: view.frame.id, interaction: {
      sequence: 2, leaseId: view.frame.leaseId, type: 'select', token: selection.token, value: 'east' } }), /WORKSPACE_STALE_FRAME/);
  });
});

test('live frames and recording checkpoints conceal a verification code and a revealed credential inside a child frame', async () => {
  await fixture(async ({ page, workspace }) => {
    const embedded = page.frame({ url: origin + '/frame' });
    await embedded.setContent('<style>input{width:120px;height:32px;background:white}</style>'
      + '<input autocomplete="one-time-code" value="246802"><input type="text" autocomplete="current-password" value="fixture">');
    const { frame } = await workspace.command({ action: 'view' });
    const checkpoint = await captureWorkspaceCheckpoint(page);
    assert.notEqual(checkpoint.id, frame.id);
    assert.deepEqual(Object.keys(checkpoint).sort(), ['buttons', 'height', 'id', 'image', 'inputs', 'width']);
    const points = [];
    for (const input of await embedded.locator('input').all()) {
      const box = await input.boundingBox();
      points.push([Math.floor(box.x + box.width - 10), Math.floor(box.y + box.height / 2)]);
    }
    assert.equal(points.length, 2);
    const sample = image => page.evaluate(async ({ image, points }) => {
      const bitmap = new Image();
      bitmap.src = 'data:image/jpeg;base64,' + image;
      await bitmap.decode();
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      return points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3));
    }, { image, points });
    for (const image of [frame.image, checkpoint.image]) {
      for (const pixel of await sample(image)) assert.ok([17, 24, 39].every((channel, i) => Math.abs(pixel[i] - channel) < 8),
        'both captures must apply the credential mask');
    }
  });
});

test('a failed live capture retires its previous input frame', async t => {
  await fixture(async ({ page, workspace, interact }) => {
    const { frame } = await workspace.command({ action: 'view' });
    const screenshot = t.mock.method(page, 'screenshot', async () => { throw new Error('fixture capture failed'); });
    await assert.rejects(workspace.command({ action: 'view' }), /WORKSPACE_FRAME_UNAVAILABLE/);
    screenshot.mock.restore();
    await assert.rejects(interact({ type: 'pointerDown', x: 10, y: 10 }, frame), /WORKSPACE_STALE_FRAME/);
  });
});

test('bounded JPEGs keep desktop input coordinates and reject captures with different geometry', async t => {
  const { default: sharp } = await import('sharp');
  await fixture(async ({ page, workspace, click, interact }) => {
    await page.setContent('<button style="position:absolute;right:10px;bottom:10px" onclick="this.textContent=\'Saved\'">Save</button>');
    const { frame } = await workspace.command({ action: 'view' });
    assert.deepEqual([frame.width, frame.height], [2400, 1350]);
    const jpeg = Buffer.from(frame.image, 'base64');
    const dimensions = await sharp(jpeg).metadata();
    assert.deepEqual([dimensions.width, dimensions.height], [1600, 900]);
    assert.ok(jpeg.length <= 300_000);
    await click(page.getByRole('button', { name: 'Save' }));
    assert.equal(await page.getByRole('button').textContent(), 'Saved');
    const capture = t.mock.method(page, 'screenshot', async () => jpeg);
    await assert.rejects(workspace.command({ action: 'view' }), /WORKSPACE_FRAME_UNAVAILABLE/);
    capture.mock.restore();
    await assert.rejects(interact({ type: 'pointerDown', x: 10, y: 10 }, frame), /WORKSPACE_STALE_FRAME/);
  }, { width: 2400, height: 1350 });
});

test('direct control records editable select/check/iframe/wheel actions and replays in the same page', { timeout: 15000 }, async () => {
  await fixture(async ({ context, page, workspace, interact, click, point }) => {
    const before = await workspace.command({ action: 'view' });
    assert.ok(before.frame.image.length > 100);
    assert.equal(before.frame.interactive, true);
    await page.evaluate(() => sessionStorage.setItem('inspection-session-proof', 'retained'));
    await workspace.command({ action: 'record' });
    await click(page.getByLabel('Search', { exact: true }));
    await interact({ type: 'text', text: 'first' });
    await interact({ type: 'text', text: String.fromCodePoint(0x5de1, 0x68c0) });
    await click(page.getByLabel('Region', { exact: true }));
    const widget = (await workspace.command({ action: 'view' })).selection;
    assert.ok(widget.options.some(option => option.value === 'west'));
    await interact({ type: 'select', token: widget.token, value: 'west' });
    await click(page.getByLabel('Enabled', { exact: true }));
    await click(page.getByRole('button', { name: 'Apply', exact: true }));
    const child = page.frame({ url: origin + '/frame' });
    await click(child.getByLabel('Embedded note', { exact: true }));
    await interact({ type: 'text', text: 'embedded-value' });
    await interact({ type: 'wheel', ...await point(page.locator('#scroll')), deltaY: 120 });
    await page.waitForFunction(() => document.querySelector('#scroll').scrollTop > 0);
    const stopped = await workspace.command({ action: 'stop' });
    assert.equal(stopped.error, undefined);
    assert.deepEqual(stopped.steps.map(step => step.type), ['input', 'select', 'check', 'tap', 'input', 'scroll']);
    assert.equal(stopped.steps[2].checked, true);
    assert.deepEqual(stopped.steps[4].locator.frames, [{ kind: 'id', name: 'embedded' }]);
    assert.equal(stopped.steps[5].y, await page.locator('#scroll').evaluate(el => el.scrollTop));
    assert.equal(page.isClosed(), false);
    assert.equal(context.pages().length, 1);
    const count = stopped.steps.length;
    await click(page.getByLabel('Search', { exact: true }));
    await interact({ type: 'text', text: 'after-stop' });
    assert.equal((await workspace.command({ action: 'stop' })).steps.length, count);
    await workspace.command({ action: 'release' });
    const edited = structuredClone(stopped.steps);
    edited[0].value = 'reviewed';
    await page.goto(origin + '/main');
    for (const step of edited) {
      if (process.env.HERTZBEAT_INTERACTION_DEBUG === '1') console.error('replay-stage:' + step.type + ':'
        + JSON.stringify({ locator: step.locator, frames: page.frames().map(frame => frame.url()) }));
      await workspace.execute(() => replaySemanticStep(page, step, origin + '/main', 3000));
    }
    assert.equal(await page.locator('output').textContent(), 'reviewed west true');
    assert.equal(await page.frame({ url: origin + '/frame' }).getByLabel('Embedded note').inputValue(), 'embedded-value');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('inspection-session-proof')), 'retained');
  });
});

test('composition commits once and stale pointer releases input without executing the stale target', { timeout: 15000 }, async () => {
  await fixture(async ({ page, workspace, interact, click }) => {
    await workspace.command({ action: 'record' });
    await click(page.getByLabel('Search', { exact: true }));
    await interact({ type: 'compose', text: 'candidate' });
    const text = String.fromCodePoint(0x5de1, 0x68c0);
    await interact({ type: 'text', text });
    const stopped = await workspace.command({ action: 'stop' });
    assert.deepEqual(stopped.steps.map(step => [step.type, step.value]), [['input', text]]);
    const { frame } = await workspace.command({ action: 'view' });
    await page.goto(origin + '/different');
    await assert.rejects(interact({ type: 'pointerUp', x: 10, y: 10 }, frame), /WORKSPACE_STALE_FRAME/);
    await workspace.command({ action: 'release' });
    assert.equal(page.isClosed(), false);
  });
});
