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

import { ArrowLeftOutlined } from '@ant-design/icons';
import { Button, Space } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { applicationRoutePaths } from '@/shared/navigation/app-paths';
import { OperationalPageHeading } from '@/shared/operational-page';
import operationalLayout from '@/shared/operational-page/operational-layout.module.css';
import { InstrumentationInitializationEvidence } from '../components/instrumentation-initialization-evidence';
import { InstrumentationProgress } from '../components/instrumentation-progress';
import styles from '../components/instrumentation-onboarding.module.css';
import { useInstrumentationPageController } from '../controller/use-instrumentation-page-controller';
import type { InstrumentationConfigurePhase } from '../model/instrumentation-guided-flow';
import { InstrumentationStageContent } from './instrumentation-stage-content';

export function InstrumentationPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const page = useInstrumentationPageController();
  const [inputStep, setConfigurePhase] = useState<Exclude<InstrumentationConfigurePhase, 'guide'>>('service');
  const configurePhase = page.guide ? 'guide' : inputStep;
  const { hasBack, goBack, reset } = configureNavigation(page, configurePhase, setConfigurePhase);
  return (
    <div className={styles.page}>
      <header className={styles.onboardingHeader}>
        <Button
          className={styles.backAction!}
          icon={<ArrowLeftOutlined aria-hidden="true" />}
          disabled={page.tokenAcknowledgementRequired}
          onClick={() =>
            hasBack ? goBack() : void navigate(page.catalogReturnPath ?? applicationRoutePaths.dashboard)
          }
        >
          {t(hasBack ? 'common.back' : page.catalogReturnPath ? 'catalogIntake.back' : 'instrumentation.action.exit')}
        </Button>
        <div className={styles.brand}>
          <img src="/assets/logo.svg" alt="HertzBeat" width={24} height={23} />
          <strong>HertzBeat</strong>
        </div>
        <Space wrap className={styles.headerActions ?? ''}>
          {page.catalogReturnPath && hasBack && (
            <Button disabled={page.tokenAcknowledgementRequired} onClick={() => void navigate(page.catalogReturnPath!)}>
              {t('catalogIntake.back')}
            </Button>
          )}
          <Button disabled={page.tokenAcknowledgementRequired} onClick={reset}>
            {t('instrumentation.v2.startOver')}
          </Button>
        </Space>
      </header>
      <div className={styles.onboardingBody} data-stage={page.stage === 'source' ? 'source' : configurePhase}>
        <aside className={styles.flowRail} aria-label={t('instrumentation.progress')}>
          <InstrumentationProgress stage={page.stage} configurePhase={configurePhase} />
        </aside>
        <main className={`${styles.onboardingContent} ${operationalLayout.aligned}`}>
          <OperationalPageHeading level={1}>{t('instrumentation.v2.title')}</OperationalPageHeading>
          <InstrumentationInitializationEvidence
            catalogState={page.catalogState}
            profilesState={page.profilesState}
            retrying={page.initializationRetrying}
            onRetry={() => void page.retryInitialization()}
          />
          <InstrumentationStageContent
            key={page.sourceDirectoryRevision}
            page={page}
            configurePhase={inputStep}
            onConfigurePhase={setConfigurePhase}
          />
        </main>
      </div>
    </div>
  );
}

function configureNavigation(
  page: ReturnType<typeof useInstrumentationPageController>,
  configurePhase: InstrumentationConfigurePhase,
  setConfigurePhase: (phase: Exclude<InstrumentationConfigurePhase, 'guide'>) => void
) {
  const hasLocalBack = page.stage === 'configure' && configurePhase !== 'service';
  const hasBack = page.hasFlowBack || hasLocalBack;
  const goBack = () => {
    if (page.tokenAcknowledgementRequired || page.rendering || page.tokenGenerating) return;
    if (page.stage !== 'configure' || configurePhase === 'service') {
      page.goBack();
      return;
    }
    if (configurePhase === 'guide' && page.guide && !page.leaveGuide()) return;
    setConfigurePhase(configurePhase === 'guide' ? 'destination' : 'service');
  };
  const reset = () => {
    setConfigurePhase('service');
    page.reset();
  };
  return { hasBack, goBack, reset };
}
