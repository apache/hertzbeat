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
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { NekoViewer as Viewer } from './neko-viewer';

type Props = ComponentProps<typeof Viewer>;

export function NekoViewer(props: Omit<Props, 'labels'> & { labels?: Props['labels'] }) {
  const { t } = useTranslation();
  return (
    <Viewer
      diagnosticTimelineLabel={t('inspection.browser.neko.timeline')}
      diagnosticText={value =>
        t('inspection.browser.neko.diagnosticFacts', {
          stage: t('inspection.browser.neko.stage.' + value.stage),
          reason: t('inspection.browser.neko.reason.' + value.reason),
          authenticated: String(value.authenticated),
          session: String(value.sessionConnected),
          offer: String(value.offerReceived),
          transport: value.transport,
          playable: String(value.videoPlayable),
          playing: String(value.videoPlaying)
        })
      }
      labels={{
        desktop: t('inspection.browser.neko.desktop'),
        connecting: t('inspection.browser.neko.connecting'),
        occupied: t('inspection.browser.neko.occupied'),
        readOnly: t('inspection.browser.neko.readOnly'),
        disconnected: t('inspection.browser.neko.disconnected'),
        authenticationFailed: t('inspection.browser.neko.authenticationFailed'),
        unavailable: t('inspection.browser.neko.unavailable'),
        retry: t('inspection.browser.neko.retry')
      }}
      {...props}
    />
  );
}
