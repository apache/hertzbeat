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

import { Alert, Button, Typography } from 'antd';
import { useState } from 'react';
import { selectedTransport } from '../model/instrumentation-setup';
import { useTranslation } from 'react-i18next';

import { validIntakeToken } from '../model/intake-profile';
import { InstrumentationAccessTokenModal } from './instrumentation-access-token-modal';
import { InstrumentationTokenField } from './instrumentation-configuration-fields';
import type { ConfigureStepProps } from './instrumentation-configure-step-props';
import { IssuedToken } from './issued-token';
import styles from './instrumentation-guide-configuration.module.css';

export function InstrumentationGuideConfiguration(props: ConfigureStepProps) {
  const { t } = useTranslation();
  const [usingExistingToken, setUsingExistingToken] = useState(!props.canGenerateToken);
  if (!props.requiresToken && !props.tokenAcknowledgementRequired) {
    return <Typography.Text type="secondary">{t('instrumentation.v2.guided.noToken')}</Typography.Text>;
  }
  return (
    <TokenConfiguration
      {...props}
      usingExistingToken={usingExistingToken}
      onUseExistingToken={() => setUsingExistingToken(true)}
      onCancelExistingToken={() => setUsingExistingToken(false)}
    />
  );
}

function TokenConfiguration(
  props: ConfigureStepProps & {
    usingExistingToken: boolean;
    onUseExistingToken: () => void;
    onCancelExistingToken: () => void;
  }
) {
  const { t } = useTranslation();
  const profile = props.profiles.profiles.find(item => item.id === props.profileId);
  return (
    <div className={styles.tokenSetup}>
      {props.requiresToken && selectedPlaintext(props, profile) && (
        <Alert type="warning" showIcon message={t('instrumentation.token.plaintextBearerWarning')} />
      )}
      {props.requiresToken && <TokenSetupPrompt {...props} kind={profile?.kind} />}
      {props.tokenAcknowledgementRequired && (
        <IssuedToken token={props.token} onAcknowledged={props.onAcknowledgeToken} />
      )}
      {props.requiresToken && !props.tokenAcknowledgementRequired && tokenFieldVisible(props) && (
        <InstrumentationTokenField
          token={props.token}
          disabled={props.tokenAcknowledgementRequired}
          onToken={props.onToken}
        />
      )}
      {canCancelExistingToken(props) && (
        <Button className={styles.cancelExistingToken!} onClick={props.onCancelExistingToken}>
          {t('instrumentation.token.cancelExisting')}
        </Button>
      )}
    </div>
  );
}

function selectedPlaintext(
  props: ConfigureStepProps,
  profile: ConfigureStepProps['profiles']['profiles'][number] | undefined
) {
  const transport = selectedTransport(props.recipeId, profile, props.transport);
  return transport && profile?.endpoints[transport]?.security === 'plaintext';
}

function canCancelExistingToken(props: ConfigureStepProps & { usingExistingToken: boolean }) {
  return props.requiresToken && props.usingExistingToken && props.canGenerateToken && !props.token;
}

function TokenSetupPrompt(
  props: Pick<
    ConfigureStepProps,
    'token' | 'canGenerateToken' | 'onOpenToken' | 'onToken' | 'tokenAcknowledgementRequired'
  > & {
    kind: ConfigureStepProps['profiles']['profiles'][number]['kind'] | undefined;
    usingExistingToken: boolean;
    onUseExistingToken: () => void;
  }
) {
  const { t } = useTranslation();
  const copyKey = tokenSetupCopyKey(props);
  const description = copyKey === 'existing' && props.kind && props.kind !== 'server' ? props.kind : copyKey;
  const canChoose = !props.tokenAcknowledgementRequired && !tokenFieldVisible(props);
  return (
    <div className={styles.tokenSetupPrompt}>
      <span className={styles.tokenSetupCopy}>
        <Typography.Text strong>{t(`instrumentation.token.${copyKey}Title`)}</Typography.Text>
        <Typography.Text type="secondary">{t(`instrumentation.token.${description}Description`)}</Typography.Text>
      </span>
      {canChoose && props.token && (
        <Button onClick={() => props.onToken('')}>{t('instrumentation.token.change')}</Button>
      )}
      {canChoose && !props.token && (
        <span className={styles.tokenSetupActions}>
          <Button type="primary" onClick={props.onOpenToken}>
            {t('instrumentation.token.create')}
          </Button>
          <Button onClick={props.onUseExistingToken}>{t('instrumentation.token.useExisting')}</Button>
        </span>
      )}
    </div>
  );
}

function tokenSetupCopyKey(props: { token: string; usingExistingToken: boolean; canGenerateToken: boolean }) {
  if (validIntakeToken(props.token)) return 'ready';
  if (props.usingExistingToken || !props.canGenerateToken) return 'existing';
  return 'setup';
}

function tokenFieldVisible(props: { usingExistingToken: boolean; canGenerateToken: boolean }) {
  return props.usingExistingToken || !props.canGenerateToken;
}

export function InstrumentationTokenModal(props: ConfigureStepProps) {
  if (!props.canGenerateToken || !props.tokenDraft) return null;
  return (
    <InstrumentationAccessTokenModal
      draft={props.tokenDraft}
      tokenGenerating={props.tokenGenerating}
      tokenError={props.tokenError}
      onClose={props.onCloseToken}
      onDraft={props.onTokenDraft}
      onGenerate={props.onGenerateToken}
    />
  );
}
