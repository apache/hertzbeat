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
import { isAbsolute } from 'node:path';
import { browserEgressMode, egressFailure, preparedEgressOptions } from './browser-egress.mjs';

const ENVIRONMENT_KEYS = [
  'PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
  'SystemRoot', 'WINDIR', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA',
  'DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'XDG_CACHE_HOME', 'DBUS_SESSION_BUS_ADDRESS',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
];

/** Keep browser OS/proxy settings, not Node options, model keys or platform credentials. */
export function browserEnvironment(environment = process.env) {
  return Object.fromEntries(ENVIRONMENT_KEYS.filter(key => typeof environment[key] === 'string')
    .map(key => [key, environment[key]]));
}

export function browserLaunchOptions(environment = process.env, desktop, egress) {
  const executablePath = environment.HERTZBEAT_BROWSER_EXECUTABLE_PATH;
  if (executablePath && !isAbsolute(executablePath)) throw new Error('INVALID_BROWSER_EXECUTABLE');
  if (desktop && (!/^:[0-9]{1,5}$/.test(desktop.display) || !isAbsolute(desktop.xauthority ?? ''))) {
    throw new Error('INVALID_WORKSPACE_DESKTOP');
  }
  const env = browserEnvironment(environment);
  if (desktop) Object.assign(env, { DISPLAY: desktop.display, XAUTHORITY: desktop.xauthority });
  const mode = browserEgressMode(environment);
  if (mode === 'chromium-proxy') throw egressFailure('BROWSER_EGRESS_REQUIRED');
  const isolated = mode === 'namespace' ? preparedEgressOptions(egress) : undefined;
  const args = [...(desktop ? ['--kiosk', '--window-position=0,0', '--window-size=1280,720', '--mute-audio'] : []),
    ...(isolated ? ['--disable-http2', '--disable-quic'] : [])];
  return {
    headless: !desktop,
    chromiumSandbox: true,
    env: { ...env, ...isolated?.env },
    ...(isolated ? { ignoreDefaultArgs: ['--disable-extensions', '--disable-default-apps'] } : {}),
    ...(isolated ? { executablePath: isolated.executablePath } : executablePath ? { executablePath }
      : !desktop ? { channel: 'chromium' } : {}),
    ...(args.length ? { args } : {}),
  };
}
