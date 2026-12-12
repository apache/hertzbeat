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

import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
const { default: Keyboard } = await import(new URL('./keyboard/guacamole.js', import.meta.resolve('@m1k1o/neko')));
const SHIFT = 0xffe1;
function fixture(t) {
  const dom = new JSDOM('<input>');
  const saved = Object.fromEntries(
    ['window', 'navigator'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  );
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
  const keyboard = new Keyboard();
  const events = [];
  keyboard.onkeydown = key => {
    events.push(['down', key]);
    return true;
  };
  keyboard.onkeyup = key => {
    events.push(['up', key]);
  };
  t.after(() => {
    keyboard.onkeydown = keyboard.onkeyup = null;
    keyboard.reset();
    dom.window.close();
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { keyboard, events, dom };
}
test('real SDK type Aa! shifts only uppercase ASCII and leaves no keys pressed', t => {
  const { keyboard, events } = fixture(t);
  keyboard.type('Aa!');
  assert.deepEqual(events, [
    ['down', SHIFT],
    ['down', 65],
    ['up', 65],
    ['up', SHIFT],
    ['down', 97],
    ['up', 97],
    ['down', 33],
    ['up', 33]
  ]);
  assert.deepEqual(keyboard.pressed, {});
});
test('empty text and lowercase symbols do not synthesize Shift', t => {
  const { keyboard, events } = fixture(t);
  keyboard.type('');
  assert.deepEqual(events, []);
  keyboard.type('az!');
  assert.deepEqual(
    events,
    [97, 122, 33].flatMap(key => [
      ['down', key],
      ['up', key]
    ])
  );
  keyboard.reset();
  assert.deepEqual(keyboard.pressed, {});
});
test('held left/right modifiers retain original shortcut events and ownership', t => {
  const { keyboard, events } = fixture(t);
  for (const modifier of [0xfe03, ...Array.from({ length: 14 }, (_, i) => 0xffe1 + i)]) {
    keyboard.press(modifier);
    events.length = 0;
    keyboard.type('A');
    assert.deepEqual(events, [
      ['down', 65],
      ['up', 65]
    ]);
    assert.equal(keyboard.pressed[modifier], true);
    keyboard.release(modifier);
    assert.deepEqual(keyboard.pressed, {});
  }
});
test('type does not release a character held before the call', t => {
  const { keyboard, events } = fixture(t);
  keyboard.press(65);
  events.length = 0;
  keyboard.type('A');
  assert.deepEqual(events, []);
  assert.equal(keyboard.pressed[65], true);
  keyboard.reset();
  assert.deepEqual(events, [['up', 65]]);
  assert.deepEqual(keyboard.pressed, {});
});
for (const failingKey of [SHIFT, 65])
  test(`keydown failure for ${failingKey} releases only owned keys`, t => {
    const { keyboard, events } = fixture(t);
    keyboard.onkeydown = key => {
      events.push(['down', key]);
      if (key === failingKey) throw new Error('synthetic');
      return true;
    };
    assert.throws(() => keyboard.type('A'), /synthetic/);
    assert.deepEqual(keyboard.pressed, {});
    assert.deepEqual(events.at(-1), ['up', SHIFT]);
  });
test('character keyup failure cannot retain synthetic Shift', t => {
  const { keyboard, events } = fixture(t);
  keyboard.onkeyup = key => {
    events.push(['up', key]);
    if (key === 65) throw new Error('synthetic');
  };
  assert.throws(() => keyboard.type('A'), /synthetic/);
  assert.deepEqual(keyboard.pressed, {});
  assert.deepEqual(events.at(-1), ['up', SHIFT]);
});
test('physical press and release paths remain unchanged', t => {
  const { keyboard, events } = fixture(t);
  keyboard.press(65);
  keyboard.release(65);
  assert.deepEqual(events, [
    ['down', 65],
    ['up', 65]
  ]);
});

test('real DOM input events use the same uppercase text path', t => {
  const { keyboard, events, dom } = fixture(t);
  const input = dom.window.document.querySelector('input');
  keyboard.listenTo(input);
  input.dispatchEvent(new dom.window.InputEvent('input', { data: 'Aa!', inputType: 'insertText', bubbles: true }));
  assert.deepEqual(events, [
    ['down', SHIFT],
    ['down', 65],
    ['up', 65],
    ['up', SHIFT],
    ['down', 97],
    ['up', 97],
    ['down', 33],
    ['up', 33]
  ]);
  assert.deepEqual(keyboard.pressed, {});
});

function domKey(f, key, type, options = {}) {
  const event = new f.dom.window.KeyboardEvent(type, {
    key,
    code: 'KeyA',
    keyCode: type === 'keypress' ? key.charCodeAt(0) : 65,
    which: type === 'keypress' ? key.charCodeAt(0) : 65,
    charCode: type === 'keypress' ? key.charCodeAt(0) : 0,
    bubbles: true,
    cancelable: true,
    ...options
  });
  if (options.caps === 'missing') Object.defineProperty(event, 'getModifierState', { value: undefined });
  else if (options.caps === 'unknown')
    Object.defineProperty(event, 'getModifierState', { value: name => (name === 'CapsLock' ? undefined : false) });
  else if (options.caps === true)
    Object.defineProperty(event, 'getModifierState', { value: name => name === 'CapsLock' });
  f.dom.window.document.querySelector('input').dispatchEvent(event);
}
function domFixture(t) {
  const f = fixture(t);
  f.keyboard.listenTo(f.dom.window.document.querySelector('input'));
  return f;
}
const pulse = [
  ['down', SHIFT],
  ['down', 65],
  ['up', 65],
  ['up', SHIFT]
];
test('DOM uppercase without modifiers is an owned text pulse and keyup is inert', t => {
  const f = domFixture(t);
  domKey(f, 'A', 'keydown');
  domKey(f, 'A', 'keypress');
  assert.deepEqual(f.events, pulse);
  assert.deepEqual(f.keyboard.pressed, {});
  domKey(f, 'A', 'keyup');
  f.keyboard.reset();
  assert.deepEqual(f.events, pulse);
});
test('DOM repeat emits one pulse per event without an SDK hold timer', t => {
  const f = domFixture(t);
  const timers = new Map();
  let id = 0;
  f.dom.window.setTimeout = fn => {
    timers.set(++id, fn);
    return id;
  };
  f.dom.window.clearTimeout = timer => timers.delete(timer);
  for (const repeat of [false, true]) {
    domKey(f, 'A', 'keydown', { repeat });
    domKey(f, 'A', 'keypress', { repeat });
  }
  assert.deepEqual(f.events, [...pulse, ...pulse]);
  assert.equal(timers.size, 0);
  assert.deepEqual(f.keyboard.pressed, {});
});
test('DOM Caps on or unknown and real shortcuts retain the original path', async t => {
  for (const options of [
    { caps: true },
    { caps: 'unknown' },
    { caps: 'missing' },
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { shiftKey: true }
  ]) {
    await t.test(JSON.stringify(options), t => {
      const f = domFixture(t);
      domKey(f, 'A', 'keydown', options);
      domKey(f, 'A', 'keypress', options);
      if (!options.metaKey) assert.equal(f.keyboard.pressed[65], true);
      if (!options.shiftKey)
        assert.equal(
          f.events.some(([kind, key]) => kind === 'down' && key === SHIFT),
          false
        );
      domKey(f, 'A', 'keyup', options);
    });
  }
});
test('DOM pulse does not release preheld character or modifier', async t => {
  for (const held of [65, SHIFT, 0xffe2, 0xffe3, 0xffe9, 0xfe03, 0xffe7, 0xffeb]) {
    await t.test(String(held), t => {
      const f = domFixture(t);
      f.keyboard.press(held);
      f.events.length = 0;
      domKey(f, 'A', 'keydown');
      domKey(f, 'A', 'keypress');
      assert.equal(
        f.events.some(([kind, key]) => kind === 'up' && key === held),
        false
      );
      assert.equal(
        f.events.some(([kind, key]) => kind === 'up' && key === 65),
        false
      );
    });
  }
});
for (const [kind, failKey] of [
  ['down', SHIFT],
  ['down', 65],
  ['up', 65],
  ['up', SHIFT]
])
  test(`DOM pulse cleans owned state after ${kind} ${failKey} callback error`, t => {
    const f = domFixture(t);
    f.dom.window.addEventListener('error', e => e.preventDefault());
    f.keyboard.onkeydown = key => {
      f.events.push(['down', key]);
      if (kind === 'down' && key === failKey) throw new Error('synthetic');
      return true;
    };
    f.keyboard.onkeyup = key => {
      f.events.push(['up', key]);
      if (kind === 'up' && key === failKey) throw new Error('synthetic');
    };
    domKey(f, 'A', 'keydown');
    domKey(f, 'A', 'keypress');
    assert.deepEqual(f.keyboard.pressed, {});
    f.keyboard.reset();
  });

test('DOM text pulses do not shift following lowercase input', t => {
  const f = domFixture(t);
  for (const key of ['A', 'a', '!']) {
    domKey(f, key, 'keydown');
    domKey(f, key, 'keypress');
    domKey(f, key, 'keyup');
  }
  assert.deepEqual(f.events, [...pulse, ['down', 97], ['up', 97], ['down', 33], ['up', 33]]);
  assert.deepEqual(f.keyboard.pressed, {});
});

test('DOM uppercase fallback without keypress emits one pulse', t => {
  const f = domFixture(t);
  domKey(f, 'A', 'keydown');
  domKey(f, 'A', 'keyup');
  assert.deepEqual(f.events, pulse);
  assert.deepEqual(f.keyboard.pressed, {});
});

test('DOM keyboard preserves physical and synthesized ASCII sequences', t => {
  const f = domFixture(t);
  function stroke(key, code, keyCode, shifted) {
    if (shifted) domKey(f, 'Shift', 'keydown', { code: 'ShiftLeft', keyCode: 16, location: 1, shiftKey: true });
    for (const type of ['keydown', 'keypress', 'keyup']) {
      const which = type === 'keypress' ? key.charCodeAt(0) : keyCode;
      domKey(f, key, type, { code, keyCode: which, which, shiftKey: shifted });
    }
    if (shifted) domKey(f, 'Shift', 'keyup', { code: 'ShiftLeft', keyCode: 16, location: 1 });
    const symbol = key.charCodeAt(0);
    const expected = [
      ['down', symbol],
      ['up', symbol]
    ];
    if (shifted || /[A-Z]/.test(key)) {
      expected.unshift(['down', SHIFT]);
      expected.push(['up', SHIFT]);
    }
    assert.deepEqual(f.events.splice(0), expected, key);
    assert.deepEqual(f.keyboard.pressed, {});
  }
  for (const upper of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    stroke(upper, 'Key' + upper, upper.charCodeAt(0), true);
    stroke(upper, 'Key' + upper, upper.charCodeAt(0), false);
    stroke(upper.toLowerCase(), 'Key' + upper, upper.charCodeAt(0), false);
  }
  for (const digit of '0123456789') stroke(digit, 'Digit' + digit, digit.charCodeAt(0), false);
  for (const [key, code, keyCode] of [
    ['!', 'Digit1', 49],
    ['@', 'Digit2', 50],
    ['#', 'Digit3', 51],
    ['_', 'Minus', 189]
  ]) {
    stroke(key, code, keyCode, true);
    stroke(key, code, keyCode, false);
  }
});
