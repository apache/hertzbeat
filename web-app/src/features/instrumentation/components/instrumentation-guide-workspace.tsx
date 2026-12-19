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

import { Button, Space, Typography } from 'antd';
import { useRef, type Ref } from 'react';
import { useTranslation } from 'react-i18next';

import type { InstrumentationDraft } from '../model/instrumentation-flow';
import { intakeEndpointEntries, profileRequiresToken } from '../model/intake-profile';
import type {
  CatalogResponse,
  DetectionResponse,
  GuideBlock,
  RenderResponse
} from '../model/instrumentation-v2-contract';
import type { ReceiptCatalogActionsView } from '../model/receipt-catalog-actions-model';
import { InstrumentationDetectionPanel } from './instrumentation-detection-panel';
import { selectedTransport } from '../model/instrumentation-setup';
import { launchAdvice } from '../model/instrumentation-launch';
import { instructionKey } from '../model/instrumentation-instructions';
import { InstrumentationTroubleshooting } from './instrumentation-troubleshooting';
import { InstrumentationGuideBlocks } from './instrumentation-guide-blocks';
import { InstrumentationSelection } from './instrumentation-selection';
import { CopyIssuedToken } from './issued-token';
import styles from './instrumentation-guide.module.css';

export function InstrumentationGuideWorkspace(props: {
  catalog: CatalogResponse;
  draft: InstrumentationDraft;
  guide: RenderResponse;
  token: string;
  tokenAcknowledgementRequired?: boolean;
  detection?: DetectionResponse;
  detecting: boolean;
  detectionError: boolean;
  receiptActions?: ReceiptCatalogActionsView;
  onCopy: (block: GuideBlock) => Promise<void>;
  onEdit: () => void;
  onDetect: () => void;
  onNewCheck: () => void;
  metric?: { name?: string | undefined; loading: boolean } | undefined;
  onAcknowledgeToken?: () => void;
}) {
  const check = useRef<HTMLElement>(null);
  const showCheck = () => {
    check.current?.scrollIntoView({ block: 'start' });
    check.current?.focus({ preventScroll: true });
  };
  return (
    <div className={styles.workspace}>
      <InstrumentationSelection
        catalog={props.catalog}
        draft={props.draft}
        edit={{ disabled: Boolean(props.tokenAcknowledgementRequired), onClick: props.onEdit }}
      />
      <div className={styles.workspaceBody}>
        <InstrumentationGuideBlocks
          guide={props.guide}
          token={props.token}
          onCopy={props.onCopy}
          parameters={props.draft.parameters}
          transport={selectedTransport(props.guide.recipeId, props.guide.intakeProfile, props.draft.transport)}
          hostPlatform={props.draft.environment === 'vm' ? props.draft.platform : undefined}
          onCheck={showCheck}
          onBegin={props.onDetect}
          environment={props.draft.environment}
          locked={props.tokenAcknowledgementRequired}
          active={props.detecting}
          failed={props.detectionError}
          response={props.detection}
        />
        <DestinationRail
          {...props}
          focusRef={check}
          onAcknowledgeToken={() => {
            props.onAcknowledgeToken?.();
            showCheck();
          }}
        />
      </div>
    </div>
  );
}

function TokenAcknowledgement(props: { token: string; onAcknowledge: (() => void) | undefined }) {
  const { t } = useTranslation();
  return (
    <div role="note" className={styles.saveToken}>
      <Typography.Text>{t('instrumentation.token.guideAcknowledgementRequired')}</Typography.Text>
      <Space size="small" wrap>
        <CopyIssuedToken token={props.token} />
        <Button onClick={() => props.onAcknowledge?.()}>{t('instrumentation.token.acknowledge')}</Button>
      </Space>
    </div>
  );
}

function DestinationRail({
  focusRef,
  ...props
}: Parameters<typeof InstrumentationGuideWorkspace>[0] & { focusRef: Ref<HTMLElement> }) {
  const { t } = useTranslation();
  const profile = props.guide.intakeProfile;
  const chosen = selectedTransport(props.guide.recipeId, profile, props.draft.transport);
  const endpoints = intakeEndpointEntries(profile).filter(([id]) => id === chosen);
  return (
    <aside ref={focusRef} tabIndex={-1} className={styles.statusRail} aria-label={t('instrumentation.v2.destination')}>
      <Typography.Title level={3}>{t('instrumentation.v2.destination')}</Typography.Title>
      <Typography.Text>{t(`instrumentation.v2.profileKind.${props.guide.intakeProfile.kind}`)}</Typography.Text>
      {endpoints.map(([transport, endpoint]) => (
        <div key={transport} className={styles.endpoint}>
          <Typography.Text type="secondary">{t(`instrumentation.v2.transport.${transport}`)}</Typography.Text>
          <Typography.Text type={endpoint.security === 'plaintext' ? 'danger' : 'success'}>
            {t(`instrumentation.v2.security.${endpoint.security}`)}
          </Typography.Text>
          <code>{endpoint.url}</code>
        </div>
      ))}
      {profileRequiresToken(props.guide.intakeProfile) && (
        <Typography.Text type={props.token ? 'success' : 'secondary'}>
          {t(props.token ? 'instrumentation.token.ready' : 'instrumentation.token.notGenerated')}
        </Typography.Text>
      )}
      {props.tokenAcknowledgementRequired && (
        <TokenAcknowledgement token={props.token} onAcknowledge={props.onAcknowledgeToken} />
      )}
      <InstrumentationDetectionPanel
        parameters={props.draft.parameters}
        signals={props.guide.signals}
        navigationDisabled={Boolean(props.tokenAcknowledgementRequired)}
        {...(props.detection ? { response: props.detection } : {})}
        {...(props.receiptActions ? { receiptActions: props.receiptActions } : {})}
        detecting={props.detecting}
        error={props.detectionError}
        onRetry={props.onDetect}
        onNewCheck={props.onNewCheck}
        metric={props.metric}
      />
      <InstrumentationTroubleshooting
        launch={launchAdvice(
          props.guide.recipeId,
          instructionKey(props.guide),
          props.draft.parameters,
          props.draft.environment
        )}
        guide={props.guide}
        response={props.detection}
        error={props.detectionError}
      />
    </aside>
  );
}
