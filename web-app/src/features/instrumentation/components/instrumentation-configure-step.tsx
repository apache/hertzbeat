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

import { Alert, Button, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';

import { OperationalFormActions, OperationalStatePanel } from '@/shared/operational-page';

import { intakeIssue } from '../model/intake-profile';
import { serviceConfigurationReady } from '../model/instrumentation-guided-flow';
import { forwardingCollector, hasRouteFilter, setupReady } from '../model/instrumentation-setup';
import { SenderSettings, RequiredInputs } from './instrumentation-sender-settings';
import { TransportChoice } from './instrumentation-configuration-fields';
import styles from './instrumentation-configure.module.css';
import type { ConfigureStepProps } from './instrumentation-configure-step-props';
import { CurrentIntake } from './instrumentation-current-intake';
import { InstrumentationDestinationSelector } from './instrumentation-destination-selector';
import { intakeSender } from './instrumentation-i18n';
import { InstrumentationGuideConfiguration, InstrumentationTokenModal } from './instrumentation-guide-configuration';
import { InstrumentationServiceIdentityFields } from './instrumentation-service-identity-fields';

export function InstrumentationConfigureStep(props: ConfigureStepProps) {
  const { t } = useTranslation();
  if (props.phase === 'service') return <ServiceStep {...props} />;
  const intro = forwardingCollector(props.recipeId) ? 'forwarding' : 'destination';
  const headingKey = `instrumentation.v2.guided.${intro}Title`;
  const descriptionKey = `instrumentation.v2.guided.${intro}Description`;
  return (
    <section className={styles.section} aria-labelledby="instrumentation-configure-title">
      <div className={styles.configureIntro}>
        <Typography.Title id="instrumentation-configure-title" level={2}>
          {t(headingKey)}
        </Typography.Title>
        <Typography.Text type="secondary">{t(descriptionKey)}</Typography.Text>
      </div>
      {!props.refreshing && props.profiles.status !== 'available' && (
        <Alert
          type={props.profiles.status === 'unavailable' ? 'error' : 'warning'}
          showIcon
          message={t(`instrumentation.v2.profile.${props.profiles.status}`)}
        />
      )}
      <DestinationStep {...props} />
      <InstrumentationTokenModal {...props} />
    </section>
  );
}

function ServiceStep(props: ConfigureStepProps) {
  const { t } = useTranslation();
  const ready = serviceConfigurationReady(
    props.service,
    props.platform,
    props.platformOptions,
    props.application,
    props.recipeId
  );
  return (
    <section className={styles.section} aria-labelledby="instrumentation-service-title">
      <div className={styles.columns}>
        <div className={styles.group}>
          <div className={styles.configureIntro}>
            <Typography.Title id="instrumentation-service-title" level={2}>
              {t('instrumentation.v2.guided.serviceTitle')}
            </Typography.Title>
            <Typography.Text type="secondary">{t('instrumentation.v2.guided.serviceDescription')}</Typography.Text>
          </div>
          <InstrumentationServiceIdentityFields
            application={Boolean(props.application)}
            recipeId={props.recipeId}
            showEndpoint={hasRouteFilter(props.recipeId, props.parameters, props.environment)}
            service={props.service}
            onService={props.onService}
          />
        </div>
        <SenderSettings {...props} />
      </div>
      <StepActions onPrevious={props.onPrevious}>
        <Button
          type="primary"
          disabled={!ready || !setupReady(props.recipeId, props.parameters, props.environment)}
          onClick={props.onNext}
        >
          {t('instrumentation.action.next')}
        </Button>
        <RequiredInputs {...props} />
      </StepActions>
    </section>
  );
}

function DestinationStep(props: ConfigureStepProps) {
  const { t } = useTranslation();
  const profile = props.profiles.profiles.find(item => item.id === props.profileId);
  const available = profile?.availability === 'available';
  const issue = intakeIssue(props.recipeId, profile);
  if (props.refreshing)
    return (
      <OperationalStatePanel kind="loading" presentation="quiet" title={t('instrumentation.v2.guided.refreshing')} />
    );
  const locked = props.tokenAcknowledgementRequired || props.rendering || props.tokenGenerating;
  const usable = available && !issue;
  return (
    <>
      <div className={styles.columns}>
        <fieldset className={styles.routes} disabled={locked}>
          <InstrumentationDestinationSelector
            recipeId={props.recipeId}
            sender={intakeSender(t, props.sourceId, props.recipeId)}
            profiles={props.profiles}
            profileId={props.profileId}
            onProfile={props.onProfile}
          />
          <TransportChoice {...props} locked={locked} />
          <Space wrap>
            {props.serverSetup}
            {props.collectorSetup}
            {props.onRefresh && <Button onClick={() => props.onRefresh?.()}>{t('common.refresh')}</Button>}
          </Space>
        </fieldset>
        <div className={styles.group}>
          <CurrentIntake {...props} profile={profile} locked={locked} />
          {(usable || props.tokenAcknowledgementRequired) && (
            <InstrumentationGuideConfiguration key={props.profileId} {...props} />
          )}
          <DestinationErrors {...props} issue={issue} />
        </div>
      </div>
      <StepActions onPrevious={props.onPrevious} locked={locked}>
        <Button
          type="primary"
          disabled={!usable || !props.canRender || props.tokenGenerating}
          loading={props.rendering}
          onClick={props.onRender}
        >
          {t('instrumentation.action.generateGuide')}
        </Button>
      </StepActions>
    </>
  );
}

function DestinationErrors(props: ConfigureStepProps & { issue: ReturnType<typeof intakeIssue> }) {
  const { t } = useTranslation();
  if (props.issue) return <Alert type="warning" showIcon message={t(`instrumentation.v2.${props.issue}`)} />;
  if (props.refreshFailed)
    return <Alert type="warning" showIcon message={t('instrumentation.v2.guided.refreshFailed')} />;
  if (props.renderError)
    return (
      <Alert
        type="error"
        showIcon
        message={t('instrumentation.v2.renderError')}
        description={t('instrumentation.v2.guided.renderRecovery')}
      />
    );
  return null;
}

function StepActions(props: { locked?: boolean; onPrevious: () => void; children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <OperationalFormActions>
      <Button onClick={props.onPrevious} disabled={Boolean(props.locked)}>
        {t('instrumentation.action.previous')}
      </Button>
      {props.children}
    </OperationalFormActions>
  );
}
