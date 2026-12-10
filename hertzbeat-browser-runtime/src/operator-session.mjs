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
import { chromium, errors } from 'playwright';
import { browserLaunchOptions } from './browser-launch.mjs';
import { configuredOrigin } from './target-scope.mjs';
import { authenticated, scopedStorage } from './auth-session.mjs';
import { browserEgressMode } from './browser-egress.mjs';
import { openOwnedBrowser } from './owned-browser.mjs';

function pageOrigin(page) {
  try { return configuredOrigin(page.url()); }
  catch { return undefined; }
}

/** Finite human-control surface. No model, trace, video, disk state, arbitrary script or remote debugging port. */
export class OperatorSession {
  #closed = false; #closing; #navigation; #navigationError; #desktopIssued = false;
  async open(config, domainBootstrap) {
    this.config = config;
    this.origins = new Set([configuredOrigin(config.loginUrl), ...(config.authOrigins ?? []).map(configuredOrigin)]);
    let domainReply;
    if (domainBootstrap || browserEgressMode(process.env) !== 'disabled') {
      this.deadline = domainBootstrap?.binding?.deadline;
      const owned = await openOwnedBrowser({ url: config.loginUrl, deadline: this.deadline, domainBootstrap, purpose: 'operator',
        viewport: { width: 1120, height: 720 }, register: value => Object.assign(this, value), cancelled: () => this.#closed,
        onFailure: () => { this.failure = 'DOMAIN_UNVERIFIED'; } });
      Object.assign(this, owned); domainReply = owned.domainReply;
    } else {
      this.browser = await chromium.launch(browserLaunchOptions());
      this.context = await this.browser.newContext({ viewport: { width: 1120, height: 720 }, acceptDownloads: false,
        serviceWorkers: 'block' });
    }
    if (!this.originPolicy) await this.context.route('**/*', async route => {
      const request = route.request();
      try {
        if (request.isNavigationRequest() && !this.origins.has(configuredOrigin(request.url()))) await route.abort();
        else await route.continue();
      } catch { await route.abort().catch(() => {}); }
    });
    const select = page => {
      this.page = page; page.setDefaultTimeout(3000);
      page.on('framenavigated', frame => { if (frame === page.mainFrame()) this.#navigationError = undefined; });
    };
    this.context.on('page', select);
    if (this.page) select(this.page);
    this.page ??= await this.context.newPage();
    if (this.originPolicy) {
      this.#navigation = this.page.goto(config.loginUrl, { waitUntil: 'domcontentloaded', timeout: 15000 })
        .catch(error => {
          if (!this.#closed && !/net::ERR_BLOCKED_BY_ADMINISTRATOR\b/.test(error?.message ?? '')) {
            this.#navigationError = this.originPolicy.failure ?? 'OPERATOR_NAVIGATION_FAILED';
          }
        });
    } else await this.page.goto(config.loginUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
    return domainReply;
  }
  async domainCommand(value) {
    if (!this.originPolicy || this.#closed || this.failure) throw new Error('DOMAIN_UNVERIFIED');
    if (value.type === 'domainPending') return this.originPolicy.pending(value.binding);
    if (value.type === 'domainApply') return this.originPolicy.apply(value);
    if (value.type === 'domainReset') return this.originPolicy.reset(value);
    throw new Error('DOMAIN_INVALID');
  }
  async command(value) {
    if (this.page?.isClosed()) this.page = this.context.pages().filter(page => !page.isClosed()).at(-1);
    const page = this.page;
    if (!page || page.isClosed()) throw new Error('OPERATOR_CLOSED');
    if (this.#desktopIssued && !['desktop', 'finish'].includes(value.type)) throw new Error('INVALID_OPERATOR_INPUT');
    switch (value.type) {
      case 'desktop': {
        const verified = () => !this.#closed && !this.failure && Date.now() < this.deadline && this.desktop
          && this.originPolicy?.capability.status === 'VERIFIED' && this.egress?.capability.status === 'VERIFIED';
        if (!verified()) throw new Error('OPERATOR_UNAVAILABLE');
        if (this.#navigationError) throw new Error(this.#navigationError);
        const desktop = await this.desktop.take();
        if (!verified()) throw new Error('OPERATOR_UNAVAILABLE');
        this.#desktopIssued = true;
        return { desktop };
      }
      case 'frame': {
        if (this.#navigationError) throw new Error(this.#navigationError);
        const origin = pageOrigin(page);
        if (!origin) return {};
        let image;
        try {
          image = await page.screenshot({ type: 'jpeg', quality: 65, timeout: 3000 });
        } catch (error) {
          // Rendering may still be settling after sign-in. The viewer bounds its wait for a fresh frame.
          if (error instanceof errors.TimeoutError && !this.#closed && !this.failure && !this.#navigationError && !page.isClosed()) return {};
          throw error;
        }
        if (this.page !== page || page.isClosed() || pageOrigin(page) !== origin) return {};
        return { image: image.toString('base64'), width: 1120, height: 720, origin };
      }
      case 'click':
        if (![value.x, value.y].every(Number.isFinite) || value.x < 0 || value.x > 1120 || value.y < 0 || value.y > 720) throw new Error('INVALID_OPERATOR_INPUT');
        await page.mouse.click(value.x, value.y); break;
      case 'text':
        if (typeof value.text !== 'string' || value.text.length > 2048) throw new Error('INVALID_OPERATOR_INPUT');
        await page.keyboard.insertText(value.text); break;
      case 'key':
        if (!['Tab', 'Shift+Tab', 'Enter', 'Backspace', 'Delete', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'ControlOrMeta+A'].includes(value.key)) throw new Error('INVALID_OPERATOR_INPUT');
        await page.keyboard.press(value.key === 'ControlOrMeta+A' ? 'ControlOrMeta+A' : value.key); break;
      case 'scroll':
        if (!Number.isFinite(value.delta) || Math.abs(value.delta) > 1440) throw new Error('INVALID_OPERATOR_INPUT');
        await page.mouse.wheel(0, value.delta); break;
      case 'finish': {
        const authority = this.egress?.targetAuthority ? JSON.stringify(this.egress.targetAuthority) : undefined;
        const verify = () => {
          if (this.#closed || this.failure || this.originPolicy && (Date.now() >= this.deadline
              || this.originPolicy.capability.status !== 'VERIFIED' || this.originPolicy.waiting
              || !this.originPolicy.allows(this.config.loginUrl) || this.egress.capability.status !== 'VERIFIED'
              || JSON.stringify(this.egress.targetAuthority) !== authority)) throw new Error('AUTH_SUCCESS_NOT_CONFIRMED');
        };
        verify();
        let confirmed = false;
        for (const candidate of this.context.pages()) {
          if (await authenticated(candidate, this.config)) { confirmed = true; break; }
        }
        if (!confirmed) throw new Error('AUTH_SUCCESS_NOT_CONFIRMED');
        const state = scopedStorage(await this.context.storageState({ indexedDB: true }), this.config.loginUrl);
        if (JSON.stringify(state).length > 262144) throw new Error('SESSION_STATE_LIMIT');
        verify();
        return { storageState: state };
      }
      default: throw new Error('INVALID_OPERATOR_INPUT');
    }
    return {};
  }
  close() {
    if (this.#closing) return this.#closing;
    this.#closed = true;
    const closeBrowser = async () => {
      await this.context?.close().catch(() => {});
      await this.browser?.close().catch(() => {});
      await this.#navigation?.catch(() => {});
      if (this.browser?.isConnected()) throw new Error('OPERATOR_CLEANUP_PARTIAL');
    };
    this.#closing = Promise.allSettled([this.originPolicy?.close(), closeBrowser(),
      this.egress?.close(), this.policyStore?.close(), this.desktop?.close()]).then(results => {
      if (results.some(value => value.status === 'rejected')) throw new Error('OPERATOR_CLEANUP_PARTIAL');
    });
    return this.#closing;
  }
}
