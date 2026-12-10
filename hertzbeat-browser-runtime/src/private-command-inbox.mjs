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
/** One pipe reader dispatches control RPCs even while an execution or login exchange is paused. */
export class PrivateCommandInbox {
  #iterator; #control; #onDisconnect; #maxBytes; #maxQueued; #queued = []; #dispatchQueue = [];
  #dispatching = false; #reader; #ended = false; #error;
  constructor(iterator, { control, onDisconnect = () => {}, maxBytes = 600_000, maxQueued = 4 }) {
    this.#iterator = iterator; this.#control = control; this.#onDisconnect = onDisconnect;
    this.#maxBytes = maxBytes; this.#maxQueued = maxQueued;
    void this.#pump();
  }
  async #pump() {
    try {
      while (true) {
        const next = await this.#iterator.next(); if (next.done) break;
        if (typeof next.value !== 'string' || Buffer.byteLength(next.value) > this.#maxBytes) throw new Error('FRAME_LIMIT');
        const value = JSON.parse(next.value);
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_COMMAND');
        // Closing the pipe must not wait for a native policy ACK.
        if (value.type === 'close') break;
        if (this.#queued.length + this.#dispatchQueue.length >= this.#maxQueued) throw new Error('FRAME_QUEUE_LIMIT');
        this.#dispatchQueue.push(value);
        void this.#dispatch();
      }
    } catch (error) { this.#finish(error); }
    finally { this.#finish(); }
  }
  async #dispatch() {
    if (this.#dispatching || this.#ended) return;
    this.#dispatching = true;
    try {
      while (!this.#ended && this.#dispatchQueue.length) {
        const value = this.#dispatchQueue.shift();
        const controlled = await this.#control(value);
        if (this.#ended) break;
        if (controlled) continue;
        if (this.#reader) { const { resolve } = this.#reader; this.#reader = undefined; resolve(value); }
        else {
          if (this.#queued.length >= this.#maxQueued) throw new Error('FRAME_QUEUE_LIMIT');
          this.#queued.push(value);
        }
      }
    } catch (error) { this.#finish(error); }
    finally { this.#dispatching = false; }
  }
  #finish(error) {
    if (this.#ended) return;
    this.#ended = true; this.#error = error; this.#queued = []; this.#dispatchQueue = [];
    if (this.#reader) {
      const { resolve, reject } = this.#reader; this.#reader = undefined;
      if (error) reject(error); else resolve(undefined);
    }
    this.#onDisconnect(error);
  }
  async read() {
    if (this.#error) throw this.#error;
    if (this.#queued.length) return this.#queued.shift();
    if (this.#ended) return undefined;
    if (this.#reader) throw new Error('PRIVATE_READER_BUSY');
    return new Promise((resolve, reject) => { this.#reader = { resolve, reject }; });
  }
  get connected() { return !this.#ended; }
}
