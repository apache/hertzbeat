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
import { makeDnsQuery, makeDnsReply, readDnsQuery, readDnsResponse } from './browser-egress-dns-wire.mjs';

const question = { id: 123, name: 'app.example', type: 1, rd: true };
const wireName = name => Buffer.concat([...name.split('.').flatMap(label => [Buffer.from([label.length]), Buffer.from(label)]), Buffer.from([0])]);
const edges = new Set(['app.example\0cdn.example']);
function record(name, type, data, ttl = 300) {
  const header = Buffer.alloc(10);
  header.writeUInt16BE(type); header.writeUInt16BE(1, 2); header.writeUInt32BE(ttl, 4); header.writeUInt16BE(data.length, 8);
  return Buffer.concat([Buffer.isBuffer(name) ? name : wireName(name), header, data]);
}
function response(records = [], change = () => {}) {
  const bytes = makeDnsQuery(question);
  bytes.writeUInt16BE(0x8180, 2); bytes.writeUInt16BE(records.length, 6);
  const result = Buffer.concat([bytes, ...records]);
  change(result);
  return result;
}
const goodAddress = () => record('app.example', 1, Buffer.from([8, 8, 8, 8]));

test('wire codec accepts backward compressed CNAME/owner names while rebuilding an independent response', () => {
  const query = makeDnsQuery(question);
  const aliasOffset = query.length + 12;
  const aliasData = Buffer.concat([Buffer.from([3]), Buffer.from('cdn'), Buffer.from([0xc0, 16])]);
  const bytes = response([
    record(Buffer.from([0xc0, 12]), 5, aliasData),
    record(Buffer.from([0xc0 | (aliasOffset >> 8), aliasOffset & 255]), 1, Buffer.from([8, 8, 8, 8])),
  ]);
  const parsed = readDnsResponse(bytes, question, edges);
  assert.deepEqual(parsed.records.map(item => item.name), ['app.example', 'cdn.example']);
  assert.equal(parsed.records[0].data, 'cdn.example');
  const reply = makeDnsReply(question, parsed, 17);
  assert.equal(reply.readUInt16BE(8), 0);
  assert.equal(reply.readUInt16BE(10), 0);
  assert(readDnsResponse(reply, question, edges).records.every(item => item.ttl === 17));
});

test('query parser rejects extra counts, invalid flags, pointers, labels, classes and trailing bytes', () => {
  const mutations = [
    bytes => bytes.writeUInt16BE(2, 4), bytes => bytes.writeUInt16BE(1, 6), bytes => bytes.writeUInt16BE(1, 8),
    bytes => bytes.writeUInt16BE(2, 10), bytes => bytes.writeUInt16BE(0x8100, 2), bytes => bytes.writeUInt16BE(0x0300, 2),
    bytes => bytes.writeUInt16BE(255, bytes.length - 4), bytes => bytes.writeUInt16BE(3, bytes.length - 2),
    bytes => { bytes[12] = 0xc0; bytes[13] = 12; }, bytes => { bytes[12] = 64; }, bytes => { bytes[13] = 255; },
  ];
  for (const mutate of mutations) {
    const bytes = makeDnsQuery(question); mutate(bytes);
    assert.throws(() => readDnsQuery(bytes), /BROWSER_DNS_WIRE_INVALID/);
  }
  assert.throws(() => readDnsQuery(Buffer.concat([makeDnsQuery(question), Buffer.from([0])])));
});

test('response correlation and bounds reject ID/question/type/class, counts, lengths, truncation and pointers', () => {
  const mutations = [
    bytes => bytes.writeUInt16BE(124, 0), bytes => { bytes[13] = 98; },
    bytes => bytes.writeUInt16BE(28, makeDnsQuery(question).length - 4), bytes => bytes.writeUInt16BE(3, makeDnsQuery(question).length - 2),
    bytes => bytes.writeUInt16BE(0x8380, 2), bytes => bytes.writeUInt16BE(65, 6), bytes => bytes.writeUInt16BE(2, 4),
    bytes => bytes.writeUInt16BE(5, makeDnsQuery(question).length + wireName('app.example').length + 8),
  ];
  for (const mutate of mutations) {
    const bytes = response([goodAddress()]); mutate(bytes);
    assert.throws(() => readDnsResponse(bytes, question, edges), /BROWSER_DNS_WIRE_INVALID/);
  }
  for (const owner of [Buffer.from([0xc0, 0]), Buffer.from([0xc0, 255]), Buffer.from([0xc0, makeDnsQuery(question).length])]) {
    assert.throws(() => readDnsResponse(response([record(owner, 1, Buffer.from([8, 8, 8, 8]))]), question, edges));
  }
  const bytes = response([goodAddress()]);
  assert.throws(() => readDnsResponse(bytes.subarray(0, -1), question, edges));
  assert.throws(() => readDnsResponse(Buffer.concat([bytes, Buffer.from([0])]), question, edges));
  const dataOffset = makeDnsQuery(question).length + wireName(question.name).length + 10;
  const dataPointer = response([
    record(question.name, 1, Buffer.from([8, 8, 0, 8])),
    record(Buffer.from([0xc0, dataOffset + 2]), 6, Buffer.alloc(0)),
  ], frame => { frame.writeUInt16BE(1, 6); frame.writeUInt16BE(1, 8); });
  assert.throws(() => readDnsResponse(dataPointer, question, edges), /BROWSER_DNS_WIRE_INVALID/);
});

test('CNAME RDATA must consume its exact length and the entire answer must belong to one approved causal chain', () => {
  const alias = record('app.example', 5, wireName('cdn.example'));
  const terminal = record('cdn.example', 1, Buffer.from([8, 8, 8, 8]));
  for (const records of [
    [alias], [alias, goodAddress(), terminal], [alias, alias, terminal], [terminal],
    [alias, terminal, record('elsewhere.example', 1, Buffer.from([8, 8, 8, 8]))],
    [record('app.example', 5, Buffer.concat([wireName('cdn.example'), Buffer.from([0])])), terminal],
    [record('app.example', 5, wireName('unknown.example')), record('unknown.example', 1, Buffer.from([8, 8, 8, 8]))],
  ]) assert.throws(() => readDnsResponse(response(records), question, edges));
  const chain = [], approved = new Set();
  let from = question.name;
  for (let index = 0; index < 9; index++) {
    const to = `cdn${index}.example`;
    approved.add(`${from}\0${to}`); chain.push(record(from, 5, wireName(to))); from = to;
  }
  chain.push(record(from, 1, Buffer.from([8, 8, 8, 8])));
  assert.throws(() => readDnsResponse(response(chain), question, approved));
});

test('negative authority is stripped, TTL overflow is bounded and oversized replies become SERVFAIL without TC', () => {
  const negative = response([record(Buffer.from([0]), 6, Buffer.concat([wireName('ns.example'), wireName('hostmaster.example'), Buffer.alloc(20)]))], bytes => {
    bytes.writeUInt16BE(0x8183, 2); bytes.writeUInt16BE(0, 6); bytes.writeUInt16BE(1, 8);
  });
  const parsed = readDnsResponse(negative, question, new Set());
  assert.deepEqual(parsed, { rcode: 3, records: [] });
  assert.equal(makeDnsReply(question, parsed, 60).readUInt16BE(8), 0);
  const ttl = readDnsResponse(response([record(question.name, 1, Buffer.from([8, 8, 8, 8]), 0xffffffff)]), question, new Set());
  assert.equal(readDnsResponse(makeDnsReply(question, ttl, 60), question, new Set()).records[0].ttl, 60);
  const large = makeDnsReply(question, { rcode: 0, records: Array(40).fill(ttl.records[0]) }, 60);
  assert(large.length <= 512);
  assert.equal(large.readUInt16BE(2) & 15, 2);
  assert.equal(large.readUInt16BE(2) & 0x0200, 0);
  assert.equal(large.readUInt16BE(6), 0);
});

test('bounded malformed wire corpus cannot escape parser limits', () => {
  let state = 17;
  for (let index = 0; index < 256; index++) {
    const bytes = Buffer.alloc(index * 7 % 600);
    for (let at = 0; at < bytes.length; at++) { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; bytes[at] = state & 255; }
    assert.throws(() => readDnsQuery(bytes));
    assert.throws(() => readDnsResponse(bytes, question, edges));
  }
});
