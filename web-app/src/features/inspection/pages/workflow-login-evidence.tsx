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
import { useTranslation } from 'react-i18next';
import type { LoginNetworkEvidence as NetworkEvidence, TrajectoryEntry } from '../model/workflow-trajectory-contract';
import { executionDuration, executionTime, executionStepState } from '../model/workflow-presentation';
import { RunScreenshot } from './workflow-screenshot';
import { TrajectoryFields } from './workflow-trajectory-fields';

export function LoginTrajectoryEvidence({
  runId,
  steps
}: {
  runId: string;
  steps: NonNullable<TrajectoryEntry['steps']>;
}) {
  const { t, i18n } = useTranslation();
  return steps
    .filter(step => step.evidence)
    .map(step => {
      const evidence = step.evidence!;
      return (
        <details
          className="inspection-trace__content"
          key={step.index}
          open={step.status !== 'PASSED' || step.type === 'login-controls'}
        >
          <summary>
            <strong>
              {t(`inspection.execution.step.${step.type}`, { defaultValue: t('inspection.execution.step.unknown') })}
            </strong>
          </summary>
          <TrajectoryFields
            items={[
              [t('inspection.loginEvidence.status'), executionStepState(t, step.type, step.status)],
              [t('inspection.loginEvidence.started'), executionTime(i18n.language, evidence.startedAt)],
              [t('inspection.loginEvidence.duration'), executionDuration(i18n.language, step.durationMs)],
              ...(evidence.captureDurationMs !== undefined
                ? [
                    [
                      t('inspection.loginEvidence.captureDuration'),
                      executionDuration(i18n.language, evidence.captureDurationMs)
                    ] as [string, string]
                  ]
                : []),
              [t('inspection.loginEvidence.error'), step.errorCode],
              [t('inspection.loginEvidence.challenge'), t(`inspection.loginEvidence.challenge.${evidence.challenge}`)]
            ]}
          />
          {evidence.network && <LoginNetworkEvidence network={evidence.network} />}
          {evidence.controls.map(control => (
            <p key={`${control.role}/${control.ref}`}>
              <strong>{t(`inspection.loginEvidence.control.${control.role}`)}</strong>{' '}
              <code>
                {control.ref} {control.type}
              </code>
              {control.rect && <span> · {t('inspection.loginEvidence.bounds', control.rect)}</span>}
            </p>
          ))}
          {evidence.screenshotRef ? (
            <RunScreenshot runId={runId} file={evidence.screenshotRef} />
          ) : (
            <p role="status">{t(`inspection.loginEvidence.screenshot.${evidence.screenshotStatus}`)}</p>
          )}
        </details>
      );
    });
}

function LoginNetworkEvidence({ network }: { network: NetworkEvidence }) {
  const { t, i18n } = useTranslation();
  const missing = t('inspection.loginEvidence.network.notRecorded');
  return (
    <TrajectoryFields
      items={[
        [t('inspection.loginEvidence.network.request'), `${network.method} · ${network.resourceType}`],
        [t('inspection.loginEvidence.network.result'), t(`inspection.loginEvidence.network.${network.outcome}`)],
        [t('inspection.loginEvidence.network.origin'), network.origin ?? missing],
        [
          t('inspection.loginEvidence.network.navigation'),
          network.navigation === undefined
            ? missing
            : t(`inspection.loginEvidence.network.navigation.${network.navigation ? 'yes' : 'no'}`)
        ],
        [
          t('inspection.loginEvidence.network.firstBlockedAt'),
          network.firstBlockedAt === undefined ? missing : executionTime(i18n.language, network.firstBlockedAt)
        ],
        [
          t('inspection.loginEvidence.network.phase'),
          network.phase ? t(`inspection.execution.step.${network.phase}`) : missing
        ],
        [t('inspection.loginEvidence.error'), network.reason]
      ]}
    />
  );
}
