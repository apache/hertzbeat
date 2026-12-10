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
export const dnsWireLimits = Object.freeze({ queryBytes: 512, responseBytes: 16384, replyBytes: 512, records: 64, cnameDepth: 8, pointerJumps: 32 });
const invalid = () => { throw new Error('BROWSER_DNS_WIRE_INVALID'); };

export function canonicalDnsName(value) {
  if (typeof value !== 'string' || value.length > 254) invalid();
  const name = value.toLowerCase().replace(/\.$/, '');
  if (!name || name.length > 253 || !name.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) invalid();
  return name;
}

function nameBytes(name) {
  return Buffer.concat([...canonicalDnsName(name).split('.').flatMap(label => [Buffer.from([label.length]), Buffer.from(label, 'ascii')]), Buffer.from([0])]);
}

function readName(bytes, start, compressed = true, allowRoot = false, nameOffsets = new Set()) {
  let at = start, end, jumps = 0, length = 0;
  const labels = [], visited = new Set();
  while (true) {
    if (at >= bytes.length || visited.has(at)) invalid();
    visited.add(at);
    const labelOffset = at;
    const size = bytes[at++];
    if ((size & 0xc0) === 0xc0) {
      if (!compressed || at >= bytes.length || ++jumps > dnsWireLimits.pointerJumps) invalid();
      const pointer = ((size & 0x3f) << 8) | bytes[at++];
      if (pointer < 12 || pointer >= at - 2 || !nameOffsets.has(pointer)) invalid();
      nameOffsets.add(labelOffset);
      end ??= at;
      at = pointer;
    } else if (size === 0) {
      nameOffsets.add(labelOffset);
      end ??= at;
      break;
    } else {
      if (size > 63 || at + size > bytes.length || labels.length >= 127) invalid();
      nameOffsets.add(labelOffset);
      const label = bytes.subarray(at, at + size);
      if (label.some(byte => byte > 0x7f)) invalid();
      labels.push(label.toString('ascii'));
      length += size + 1;
      if (length > 254) invalid();
      at += size;
    }
  }
  return { name: !labels.length && allowRoot ? '.' : canonicalDnsName(labels.join('.')), end };
}

function readQuestion(bytes, compressed, nameOffsets = new Set()) {
  const question = readName(bytes, 12, compressed, false, nameOffsets);
  if (question.end + 4 > bytes.length) invalid();
  const type = bytes.readUInt16BE(question.end), qclass = bytes.readUInt16BE(question.end + 2);
  if (![1, 28].includes(type) || qclass !== 1) invalid();
  return { name: question.name, type, end: question.end + 4, id: bytes.readUInt16BE(0) };
}

export function readDnsQuery(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 17 || bytes.length > dnsWireLimits.queryBytes) invalid();
  const flags = bytes.readUInt16BE(2), additional = bytes.readUInt16BE(10);
  if ((flags & ~0x0120) !== 0 || bytes.readUInt16BE(4) !== 1 || bytes.readUInt16BE(6) !== 0 || bytes.readUInt16BE(8) !== 0 || additional > 1) invalid();
  const question = readQuestion(bytes, false);
  let end = question.end;
  // Go's resolver sends one empty EDNS0 OPT; no options (including ECS) cross this boundary.
  if (additional === 1) {
    if (end + 11 !== bytes.length || bytes[end] !== 0 || bytes.readUInt16BE(end + 1) !== 41 || bytes.readUInt16BE(end + 3) < 512 || bytes.readUInt32BE(end + 5) !== 0 || bytes.readUInt16BE(end + 9) !== 0) invalid();
    end += 11;
  }
  if (end !== bytes.length) invalid();
  return { id: question.id, name: question.name, type: question.type, rd: !!(flags & 0x0100) };
}

export function makeDnsQuery(question, id = question.id) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(id, 0);
  header.writeUInt16BE(0x0100, 2);
  header.writeUInt16BE(1, 4);
  const tail = Buffer.alloc(4);
  tail.writeUInt16BE(question.type, 0);
  tail.writeUInt16BE(1, 2);
  return Buffer.concat([header, nameBytes(question.name), tail]);
}

function readRecord(bytes, offset, nameOffsets) {
  const owner = readName(bytes, offset, true, true, nameOffsets);
  let at = owner.end;
  if (at + 10 > bytes.length) invalid();
  const type = bytes.readUInt16BE(at), rclass = bytes.readUInt16BE(at + 2), ttl = bytes.readUInt32BE(at + 4), size = bytes.readUInt16BE(at + 8);
  at += 10;
  if (at + size > bytes.length) invalid();
  let data = bytes.subarray(at, at + size);
  if (type === 5) {
    const alias = readName(bytes, at, true, false, nameOffsets);
    if (alias.end !== at + size) invalid();
    data = alias.name;
  } else if ((type === 1 && size !== 4) || (type === 28 && size !== 16)) invalid();
  return { record: { name: owner.name, type, rclass, ttl, data }, end: at + size };
}

export function readDnsResponse(bytes, expected, approvedEdges, publicDiscoveryReserved) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 17 || bytes.length > dnsWireLimits.responseBytes) invalid();
  const flags = bytes.readUInt16BE(2), rcode = flags & 15;
  if (!(flags & 0x8000) || (flags & 0x7a40) || bytes.readUInt16BE(4) !== 1 || ![0, 3].includes(rcode)) invalid();
  const nameOffsets = new Set();
  const question = readQuestion(bytes, false, nameOffsets);
  if (question.id !== expected.id || question.name !== expected.name || question.type !== expected.type) invalid();
  const counts = [6, 8, 10].map(at => bytes.readUInt16BE(at));
  if (counts.reduce((sum, count) => sum + count, 0) > dnsWireLimits.records) invalid();
  let at = question.end;
  const answers = [];
  for (let section = 0; section < counts.length; section++) {
    for (let index = 0; index < counts[section]; index++) {
      const parsed = readRecord(bytes, at, nameOffsets);
      at = parsed.end;
      if (section === 0) answers.push(parsed.record);
    }
  }
  if (at !== bytes.length || (rcode !== 0 && answers.length)) invalid();
  if (!answers.length) return { rcode, records: [] };
  if (answers.some(record => record.rclass !== 1 || ![5, expected.type].includes(record.type))) invalid();
  const aliases = new Map(), addresses = new Map();
  for (const record of answers) {
    if (record.type === 5) {
      if (aliases.has(record.name) || (publicDiscoveryReserved === undefined
          ? !approvedEdges.has(`${record.name}\0${record.data}`)
          : publicDiscoveryReserved.has(record.name) || publicDiscoveryReserved.has(record.data))) invalid();
      aliases.set(record.name, record);
    } else {
      const group = addresses.get(record.name) ?? [];
      group.push(record);
      addresses.set(record.name, group);
    }
  }
  let name = expected.name;
  const records = [], visited = new Set();
  while (aliases.has(name)) {
    if (visited.has(name) || records.length >= dnsWireLimits.cnameDepth || addresses.has(name)) invalid();
    visited.add(name);
    const alias = aliases.get(name);
    records.push(alias);
    name = alias.data;
  }
  if (visited.has(name) || !addresses.has(name)) invalid();
  records.push(...addresses.get(name));
  if (records.length !== answers.length) invalid();
  return { rcode, records };
}

export function makeDnsReply(question, result = { rcode: 2, records: [] }, maxTtl = 0) {
  const base = makeDnsQuery(question);
  base.writeUInt16BE(0x8080 | (question.rd ? 0x0100 : 0) | result.rcode, 2);
  // RFC 1035 backward-only suffix pointers keep bounded CNAME replies under UDP's limit.
  const offsets = new Map();
  let offset = 12;
  const labels = canonicalDnsName(question.name).split('.');
  for (let i = 0; i < labels.length; i++) {
    offsets.set(labels.slice(i).join('.'), offset);
    offset += 1 + Buffer.byteLength(labels[i]);
  }
  offset = base.length;
  const encodeName = name => {
    const parts = canonicalDnsName(name).split('.'), chunks = [];
    for (let i = 0; i < parts.length; i++) {
      const suffix = parts.slice(i).join('.');
      if (offsets.has(suffix)) {
        const pointer = Buffer.alloc(2);
        pointer.writeUInt16BE(0xc000 | offsets.get(suffix));
        chunks.push(pointer); offset += 2;
        return Buffer.concat(chunks);
      }
      offsets.set(suffix, offset);
      const label = Buffer.from(parts[i], 'ascii');
      chunks.push(Buffer.from([label.length]), label); offset += label.length + 1;
    }
    chunks.push(Buffer.from([0])); offset++;
    return Buffer.concat(chunks);
  };
  const records = result.records.map(record => {
    const owner = encodeName(record.name);
    const header = Buffer.alloc(10);
    offset += header.length;
    const data = record.type === 5 ? encodeName(record.data) : record.data;
    if (record.type !== 5) offset += data.length;
    header.writeUInt16BE(record.type, 0);
    header.writeUInt16BE(1, 2);
    header.writeUInt32BE(Math.min(record.ttl, Math.max(0, Math.floor(maxTtl))), 4);
    header.writeUInt16BE(data.length, 8);
    return Buffer.concat([owner, header, data]);
  });
  base.writeUInt16BE(records.length, 6);
  const reply = Buffer.concat([base, ...records]);
  return reply.length <= dnsWireLimits.replyBytes ? reply : makeDnsReply(question);
}
