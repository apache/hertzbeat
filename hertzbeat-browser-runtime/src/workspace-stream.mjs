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
import { randomUUID } from 'node:crypto';
import { captureInspectionViewport } from './screenshot.mjs';
import { workspaceViewport } from './workspace-frame.mjs';
import { recordingPagePrivacy } from './recording-credential-privacy.mjs';

const frameEvents = ['frameattached', 'framedetached', 'framenavigated'];
const sameSize = (a, b) => a?.width === b.width && a?.height === b.height;
const maxFrameBytes = 300_000;

async function captureFrameImage(page, viewport) {
  const masked = await captureInspectionViewport(page, { type: 'jpeg', quality: 55, scale: 'css', timeout: 2000 });
  const { default: sharp } = await import('sharp');
  const image = sharp(masked, { limitInputPixels: 4096 * 4096 });
  const metadata = await image.metadata();
  if (metadata.format !== 'jpeg' || !sameSize(viewport, metadata)) throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
  if (viewport.width <= 1600 && viewport.height <= 1200 && masked.length <= maxFrameBytes) return masked;
  const fit = { fit: 'inside', withoutEnlargement: true };
  let bytes = await image.clone().resize(1600, 1200, fit).jpeg({ quality: 55 }).toBuffer();
  if (bytes.length > maxFrameBytes) bytes = await image.resize(800, 600, fit).jpeg({ quality: 45 }).toBuffer();
  if (bytes.length > maxFrameBytes) throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
  return bytes;
}

/** Capture the retained page only while a viewer is requesting pixels. */
export class WorkspaceStream {
  #page; #pending; #viewport; #surface = randomUUID(); #sequence = 0; #seen = 0;
  #documentChanged = () => this.invalidate();
  invalidate() { this.#surface = randomUUID(); this.#viewport = undefined; this.#seen = 0; }

  async view(page, { checkpoint = false } = {}) {
    if (this.#page !== page) {
      this.close();
      this.#page = page;
      for (const event of frameEvents) page.on(event, this.#documentChanged);
    }
    if (this.#pending) return this.#pending;
    const surface = this.#surface;
    const request = this.#capture(page).catch(error => {
      // A one-shot checkpoint has no previous viewport or external invalidator. A new
      // surface here means its document or frame tree changed during the masked capture.
      const stale = checkpoint && (surface !== this.#surface || recordingPagePrivacy(page) && error?.message === 'WORKSPACE_STALE_FRAME');
      if (this.#pending === request) this.invalidate();
      throw new Error(stale ? 'WORKSPACE_STALE_FRAME' : 'WORKSPACE_FRAME_UNAVAILABLE');
    });
    this.#pending = request;
    try { return await request; }
    finally { if (this.#pending === request) this.#pending = undefined; }
  }

  async #capture(page) {
    const initialSurface = this.#surface;
    const viewport = await workspaceViewport(page);
    if (initialSurface !== this.#surface) throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
    if (this.#viewport && !sameSize(this.#viewport, viewport)) this.invalidate();
    const id = this.#surface;
    const bytes = await captureFrameImage(page, viewport);
    const current = await workspaceViewport(page);
    if (id !== this.#surface || !sameSize(viewport, current)) {
      throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
    }
    this.#viewport = viewport;
    this.#seen = Date.now();
    return { image: bytes.toString('base64'), sequence: ++this.#sequence, ...viewport, id, buttons: [], inputs: [], interactive: true };
  }

  async currentViewport(page, id) {
    if (page !== this.#page || id !== this.#surface || !this.#viewport) throw new Error('WORKSPACE_STALE_FRAME');
    const current = await workspaceViewport(page).catch(() => undefined);
    if (id !== this.#surface) throw new Error('WORKSPACE_STALE_FRAME');
    if (!current || !sameSize(this.#viewport, current) || Date.now() - this.#seen > 15000) {
      this.invalidate();
      throw new Error('WORKSPACE_STALE_FRAME');
    }
    return current;
  }

  close() {
    if (this.#page) for (const event of frameEvents) this.#page.off(event, this.#documentChanged);
    this.#page = undefined;
    this.#pending = undefined;
    this.invalidate();
  }
}

/** An explicit recording checkpoint must not issue an input lease or refresh an operator's live frame. */
export async function captureWorkspaceCheckpoint(page) {
  const stream = new WorkspaceStream();
  try {
    const { id, image, width, height, buttons, inputs } = await stream.view(page, { checkpoint: true });
    return { id, image, width, height, buttons, inputs };
  } finally { stream.close(); }
}
