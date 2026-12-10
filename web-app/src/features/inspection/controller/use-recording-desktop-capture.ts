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
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { BrowserWorkspaceView } from '../model/browser-workspace';
import type { RecordingPageView } from '../model/recording-page-protocol';

export function useRecordingDesktopCapture(
  browser: BrowserWorkspaceView & { page?: RecordingPageView | undefined },
  enabled: () => boolean
) {
  const { desktop, held, authentication } = browser;
  const livePage = browser.page?.status === 'live';
  const poll = useRef(() => {});
  useLayoutEffect(() => {
    poll.current = () => {
      if (!browser.busy && enabled()) void browser.perform('frame');
    };
  });
  useEffect(() => {
    if ((!desktop && !livePage) || !held || authentication) return;
    const timer = setInterval(() => poll.current(), 1000);
    return () => clearInterval(timer);
  }, [desktop, held, authentication, livePage]);
}
