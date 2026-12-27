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

import { copyBrowserText } from '@/shared/browser-clipboard';
import { CopyOutlined, InfoCircleOutlined } from '@ant-design/icons';
import { Button, Select, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { selectedTransport } from '../model/instrumentation-setup';
import { intakeEndpointEntries, profilesForKind } from '../model/intake-profile';
import type { IntakeProfile, IntakeProfilesResponse, IntakeTransport } from '../model/instrumentation-v2-contract';
import styles from './instrumentation-destination-selector.module.css';

export function CurrentIntake(props: {
  profile: IntakeProfile | undefined;
  locked: boolean;
  transport?: IntakeTransport | undefined;
  recipeId?: string | undefined;
  profiles: IntakeProfilesResponse;
  onProfile: (profileId: string) => void;
}) {
  const { t } = useTranslation();
  const availablePeers = props.profile
    ? profilesForKind(props.profiles, props.profile.kind).filter(item => item.availability === 'available')
    : [];
  return (
    <aside className={styles.currentIntake} aria-label={t('instrumentation.v2.guided.currentIntake')}>
      <Typography.Title level={3}>
        {t(
          props.profile?.availability === 'available'
            ? `instrumentation.v2.profileKind.${props.profile.kind}`
            : 'instrumentation.v2.guided.currentIntake'
        )}
      </Typography.Title>
      {!props.profile || props.profile.availability !== 'available' ? (
        <Typography.Text type="secondary">{t('instrumentation.v2.guided.selectAvailableDestination')}</Typography.Text>
      ) : (
        <>
          <div className={styles.currentIntakeStatus} data-delivery-pending>
            <InfoCircleOutlined aria-hidden="true" />
            <span>{t('instrumentation.v2.guided.deliveryPending')}</span>
          </div>
          {availablePeers.length > 1 && (
            <Select
              aria-label={t('instrumentation.v2.guided.destinationInstance')}
              value={props.profile.id}
              disabled={props.locked}
              options={availablePeers.map(item => ({ value: item.id, label: item.collectorId ?? item.id }))}
              onChange={props.onProfile}
            />
          )}
          {props.profile.collectorId && (
            <span className={styles.currentIntakeMeta}>
              <span>{t('instrumentation.v2.guided.collectorId')}</span>
              <code>{props.profile.collectorId}</code>
            </span>
          )}
          <EndpointSummary
            profile={props.profile}
            protocol={selectedTransport(props.recipeId, props.profile, props.transport)}
          />
        </>
      )}
    </aside>
  );
}

function loopback(url: string) {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
    return (
      host === 'localhost' ||
      host === '[::1]' ||
      /^127(?:\.\d+){3}$/.test(host) ||
      /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]+\]$/.test(host)
    );
  } catch {
    return false;
  }
}

function EndpointSummary({ profile, protocol }: { profile: IntakeProfile; protocol: IntakeTransport | undefined }) {
  const { t } = useTranslation();
  const entries = intakeEndpointEntries(profile).filter(([wire]) => wire === protocol);
  const local = entries
    .filter(([, endpoint]) => loopback(endpoint.url))
    .map(([wire]) => t(`instrumentation.v2.transport.${wire}`));
  return (
    <>
      <dl className={styles.endpointSummary}>
        {entries.map(([transport, endpoint]) => (
          <div key={transport}>
            <dt>
              {t(`instrumentation.v2.transport.${transport}`)}
              <Tag color={endpoint.security === 'plaintext' ? 'warning' : 'success'}>
                {t(`instrumentation.v2.security.${endpoint.security}`)}
              </Tag>
            </dt>
            <dd>
              <code>{endpoint.url}</code>
              <EndpointCopy
                key={endpoint.url}
                value={endpoint.url}
                transport={t(`instrumentation.v2.transport.${transport}`)}
              />
            </dd>
          </div>
        ))}
      </dl>
      {local.length > 0 && (
        <Typography.Text data-local-endpoint type="secondary">
          {t('instrumentation.v2.guided.loopback', { protocols: local.join(', ') })}
        </Typography.Text>
      )}
    </>
  );
}

function EndpointCopy({ value, transport }: { value: string; transport: string }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<'endpointCopied' | 'copyEndpointFailed'>();
  async function copy() {
    setResult(undefined);
    try {
      await copyBrowserText(value);
      setResult('endpointCopied');
    } catch {
      setResult('copyEndpointFailed');
    }
  }
  return (
    <>
      <Button
        type="text"
        size="small"
        icon={<CopyOutlined aria-hidden="true" />}
        aria-label={t('instrumentation.v2.guided.copyEndpoint', { transport })}
        onClick={() => void copy()}
      />
      {result && (
        <span className={styles.copyResult} role="status">
          {t(`instrumentation.v2.guided.${result}`)}
        </span>
      )}
    </>
  );
}
