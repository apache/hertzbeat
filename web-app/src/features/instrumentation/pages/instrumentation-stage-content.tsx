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

import { ArrowRightOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useState } from 'react';
import { selectSource } from '../model/instrumentation-flow';
import { metadataAllowsConfiguration } from '../model/instrumentation-initialization';
import type { DirectoryFilter } from '../components/instrumentation-source-directory';
import { useTranslation } from 'react-i18next';

import { ServerIntakeSetup } from '@/features/settings';

import { InstrumentationConfigureStep } from '../components/instrumentation-configure-step';
import { InstrumentationGuideWorkspace } from '../components/instrumentation-guide-workspace';
import { InstrumentationSelection } from '../components/instrumentation-selection';
import { InstrumentationSourceStep } from '../components/instrumentation-source-step';
import styles from '../components/instrumentation-onboarding.module.css';
import type { useInstrumentationPageController } from '../controller/use-instrumentation-page-controller';
import type { InstrumentationConfigurePhase } from '../model/instrumentation-guided-flow';
import { CollectorForwardingToken } from './collector-forwarding-token';

type PageController = ReturnType<typeof useInstrumentationPageController>;
type InputStep = Exclude<InstrumentationConfigurePhase, 'guide'>;
type StageProps = {
  page: PageController;
  configurePhase: InputStep;
  onConfigurePhase: (phase: InputStep) => void;
};

export function InstrumentationStageContent(props: StageProps) {
  const { t } = useTranslation();
  const { page, configurePhase } = props;
  const { catalog } = page;
  const [filter, setFilter] = useState<DirectoryFilter>({ query: '' });
  if (!catalog) return null;
  if (page.stage !== 'source') {
    if (!page.profiles) return null;
    if (page.guide) return <GuideStage {...props} />;
    return (
      <>
        <InstrumentationSelection draft={page.draft} catalog={catalog} destination={configurePhase === 'destination'} />
        <ConfigureFormStage {...props} />
      </>
    );
  }
  const proceed = () => {
    props.onConfigurePhase('service');
    page.setStage('configure');
  };
  const choose = (id: string) => {
    page.chooseSource(id);
    if (selectSource(catalog, id).recipeId && metadataAllowsConfiguration(page.profilesState)) proceed();
  };
  return (
    <div className={styles.sourceStage}>
      <InstrumentationSourceStep
        catalog={catalog}
        agentlessTarget={page.agentlessTarget}
        canCreateMonitor={page.canCreateMonitor}
        filter={filter}
        onFilter={setFilter}
        draft={page.draft}
        onSource={choose}
        onApplicationAnswer={page.answerApplication}
      />
      {page.draft.sourceId && (
        <Button
          className={styles.sourceContinue!}
          type="primary"
          icon={<ArrowRightOutlined aria-hidden />}
          iconPosition="end"
          disabled={!page.canContinueSource}
          onClick={proceed}
        >
          {t('instrumentation.action.continue')}
        </Button>
      )}
    </div>
  );
}

function GuideStage({ page, onConfigurePhase }: StageProps) {
  if (!page.catalog || !page.guide) return null;
  return (
    <InstrumentationGuideWorkspace
      catalog={page.catalog}
      draft={page.draft}
      guide={page.guide}
      token={page.token}
      tokenAcknowledgementRequired={page.tokenAcknowledgementRequired}
      onCopy={page.copyBlock}
      detecting={page.detecting}
      detectionError={page.detectionError}
      {...(page.detection ? { detection: page.detection } : {})}
      {...(page.receiptActions ? { receiptActions: page.receiptActions } : {})}
      onEdit={() => {
        if (page.leaveGuide()) onConfigurePhase('service');
      }}
      onDetect={() => void page.detect()}
      onNewCheck={() => void page.startNewDetection()}
      metric={page.metric}
      onAcknowledgeToken={page.acknowledgeGeneratedToken}
    />
  );
}

function ConfigureFormStage({ page, configurePhase, onConfigurePhase }: StageProps) {
  if (!page.profiles) return null;
  const previous = () => {
    if (page.tokenAcknowledgementRequired || page.rendering || page.tokenGenerating) return;
    if (configurePhase === 'service') page.goBack();
    else onConfigurePhase('service');
  };
  return (
    <InstrumentationConfigureStep
      {...page.draft}
      phase={configurePhase}
      application={page.draft.sourceKind === 'application'}
      profiles={page.profiles}
      profileId={page.draft.intakeProfileId}
      refreshing={page.refreshingDestinations}
      refreshFailed={page.refreshFailed}
      serverSetup={<ServerIntakeSetup onSaved={() => void page.refreshDestinations(true)} />}
      collectorSetup={
        <CollectorForwardingToken
          profile={page.profiles.profiles.find(item => item.id === page.draft.intakeProfileId)}
        />
      }
      onRefresh={() => void page.refreshDestinations()}
      platformOptions={page.platformOptions}
      canRender={page.canRender}
      rendering={page.rendering}
      renderError={page.renderError}
      token={page.token}
      tokenDraft={page.tokenDraft}
      tokenGenerating={page.tokenGenerating}
      tokenError={page.tokenError}
      tokenAcknowledgementRequired={page.tokenAcknowledgementRequired}
      requiresToken={page.requiresToken}
      canGenerateToken={page.canGenerateToken}
      onParameters={parameters => page.patchDraft({ parameters })}
      onTransport={transport => page.patchDraft({ transport })}
      onProfile={intakeProfileId => page.patchDraft({ intakeProfileId })}
      onService={page.patchService}
      onPlatform={platform => page.patchDraft({ platform })}
      onToken={page.setToken}
      onRender={() => void page.renderGuide()}
      onPrevious={previous}
      onNext={() => onConfigurePhase('destination')}
      onOpenToken={page.openTokenGenerator}
      onCloseToken={page.closeTokenGenerator}
      onTokenDraft={page.updateTokenDraft}
      onGenerateToken={() => void page.generateToken()}
      onAcknowledgeToken={page.acknowledgeGeneratedToken}
    />
  );
}
