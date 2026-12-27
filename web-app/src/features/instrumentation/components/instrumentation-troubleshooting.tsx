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

import { Button, Radio, Space, Typography } from 'antd';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { launchAdvice } from '../model/instrumentation-launch';
import { instructionKey } from '../model/instrumentation-instructions';
import { ScopeSummary } from './instrumentation-selection';
import {
  causes,
  pendingSignals,
  relatedIssue,
  signalHint,
  sourceHint,
  type Cause
} from '../model/instrumentation-troubleshooting';
import type { DetectionResponse, RenderResponse } from '../model/instrumentation-v2-contract';
import styles from './instrumentation-instructions.module.css';

type HelpProps = {
  guide: RenderResponse;
  response?: DetectionResponse | undefined;
  error: boolean;
  launch?: ReturnType<typeof launchAdvice>;
};

export function InstrumentationTroubleshooting(props: HelpProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const id = useId();
  if (props.response?.polling.decision === 'complete' && !props.error) return null;
  return (
    <div className={styles.diagnostics}>
      <Button block aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {t('instrumentation.help.title')}
      </Button>
      <div id={id} hidden={!open}>
        {open && <Diagnosis {...props} />}
      </div>
    </div>
  );
}

// Scroll on mount only. A new detector response must not move the operator's reading position.
function revealDiagnosis(node: HTMLElement | null) {
  node?.scrollIntoView?.({ block: 'nearest' });
}

function Diagnosis(props: HelpProps) {
  const { t } = useTranslation();
  const [selected, choose] = useState<Cause>();
  const cause = selected ?? relatedIssue(props.response, props.error);
  const key = instructionKey(props.guide);
  const pending = pendingSignals(props.guide, props.response);
  const advice = props.error && cause === 'storage' ? 'request' : cause;
  return (
    <section
      ref={revealDiagnosis}
      className={styles.diagnostics}
      aria-label={t('instrumentation.help.title')}
      data-help-topic={cause}
    >
      <Typography.Text strong>{t('instrumentation.help.question')}</Typography.Text>
      <Radio.Group value={cause} aria-label={t('instrumentation.help.question')}>
        <Space direction="vertical" size="small">
          {causes.map(item => (
            <Radio key={item} value={item} onChange={() => choose(item)}>
              {t(`instrumentation.help.choice.${item}`)}
            </Radio>
          ))}
        </Space>
      </Radio.Group>
      <ol className={styles.remedy} data-remedy={cause}>
        <li>{t(`instrumentation.help.step.${advice}`)}</li>
        {cause === 'scope' && (
          <li data-check-scope>
            <ScopeSummary service={props.guide.service} />
          </li>
        )}
        {cause === 'producer' && (
          <li data-source-check={key}>
            {t(`instrumentation.help.source.${sourceHint(key, props.launch?.mode)}`, { target: props.launch?.target })}
            {props.launch && (
              <div data-check-launch={props.launch.mode}>
                {t(`instrumentation.launch.check.${props.launch.check}`, { target: props.launch.target })}
              </div>
            )}
          </li>
        )}
        {cause === 'producer' &&
          pending.map(signal => (
            <li key={signal} data-check-signal={signal}>
              <strong>{t(`instrumentation.signal.${signal}`)} </strong>
              {t(`instrumentation.help.signal.${signalHint(props.guide.recipeId, signal, props.launch?.mode)}`)}
            </li>
          ))}
        <li>{t(`instrumentation.help.recover.${advice}`)}</li>
      </ol>
    </section>
  );
}
