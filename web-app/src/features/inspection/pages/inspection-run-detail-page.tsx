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

import { Alert, Button, Descriptions, Spin, Table, Tag, Typography } from 'antd';
import { RouteStateFrame } from '@/shared/route-state/route-state';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { buildInspectionDetailPath } from '@/shared/navigation/app-paths';
import { OperationalPage, OperationalPageHeader } from '@/shared/operational-page';
import { useInspectionRunController } from '../controller/use-inspection-detail-controller';
import { parseInspectionStepResults, type InspectionStepResult } from '../model/inspection-run-results';

export function InspectionRunDetailPage() {
  const { t } = useTranslation();
  const controller = useInspectionRunController();
  if (controller.task.isPending || controller.run.isPending) return <Spin />;
  if (controller.task.isError || controller.run.isError || !controller.task.data || !controller.run.data) {
    return <RouteStateFrame kind="error" title={t('inspection.runDetailFailed')} />;
  }
  return <InspectionRunContent controller={controller} />;
}

function InspectionRunContent({ controller }: { controller: ReturnType<typeof useInspectionRunController> }) {
  const { t } = useTranslation();
  const run = controller.run.data!;
  const task = controller.task.data!;
  return (
    <OperationalPage>
      <OperationalPageHeader
        title={t('inspection.runDetailTitle', { task: task.name })}

        actions={
          <Button>
            <Link to={buildInspectionDetailPath(run.planId)}>{t('inspection.backToTask')}</Link>
          </Button>
        }
      />
      <FixtureNotice mode={run.executionMode} />
      <Descriptions column={1} bordered>
        <Descriptions.Item label={t('inspection.runOutcome')}>
          <Tag>{run.status}</Tag>
        </Descriptions.Item>
        <Descriptions.Item label={t('inspection.planVersion', { defaultValue: 'Plan version' })}>
          v{run.planVersion}
        </Descriptions.Item>
        <Descriptions.Item label={t('inspection.startedAt')}>
          {new Date(run.startedAt).toLocaleString()}
        </Descriptions.Item>
        <Descriptions.Item label={t('inspection.duration')}>
          {run.durationMs == null ? '—' : `${run.durationMs} ms`}
        </Descriptions.Item>
        <Descriptions.Item label={t('inspection.failure')}>{run.failureKind ?? '—'}</Descriptions.Item>
        <Descriptions.Item label={t('inspection.stage')}>{run.stage ?? '—'}</Descriptions.Item>
        <Descriptions.Item label={t('inspection.executionMode')}>{run.executionMode ?? '—'}</Descriptions.Item>
        <Descriptions.Item label={t('inspection.reportStatus')}>
          {run.reportStatus ?? '—'}
          <div>{t('inspection.htmlReportUnavailable')}</div>
        </Descriptions.Item>
        <Descriptions.Item label={t('inspection.artifactStatus')}>{run.artifactStatus ?? '—'}</Descriptions.Item>
        <Descriptions.Item label={t('inspection.cleanupStatus')}>{run.cleanupStatus ?? '—'}</Descriptions.Item>
      </Descriptions>
      <RunEvidence controller={controller} />
    </OperationalPage>
  );
}

function RunEvidence({ controller }: { controller: ReturnType<typeof useInspectionRunController> }) {
  const { t } = useTranslation();
  const run = controller.run.data!;
  return (
    <>
      {run.screenshotRunId && run.artifactStatus === 'COMPLETE' && controller.screenshot.isPending ? (
        <Spin aria-label={t('inspection.screenshotLoading')} />
      ) : null}
      {controller.screenshot.isError ? (
        <Alert type="warning" showIcon message={t('inspection.screenshotUnavailable')} />
      ) : null}
      {controller.screenshot.data ? (
        <RunScreenshot blob={controller.screenshot.data} alt={t('inspection.screenshotAlt')} />
      ) : null}
      {run.stepResultsJson ? <RunSteps value={run.stepResultsJson} /> : null}
    </>
  );
}

function RunScreenshot({ blob, alt }: { blob: Blob; alt: string }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return <img ref={image} alt={alt} style={{ maxWidth: '100%' }} />;
}

function RunSteps({ value }: { value: string }) {
  const { t } = useTranslation();
  const parsed = parseInspectionStepResults(value);
  if (!parsed) return <Alert type="warning" message={t('inspection.stepsResultUnavailable')} />;
  return (
    <>
      <Typography.Title level={4}>{t('inspection.stepsResult')}</Typography.Title>
      <Table<InspectionStepResult>
        rowKey={(row, index) => `${row.nodeId ?? 'step'}-${index}`}
        pagination={false}
        dataSource={parsed}
        columns={[
          {
            title: t('inspection.stepIndex'),
            dataIndex: 'index',
            render: (_index: number, _row: InspectionStepResult, index: number) => index + 1
          },
          { title: t('inspection.nodeId'), dataIndex: 'nodeId', render: (id: string | null) => id ?? '—' },
          { title: t('inspection.stepType'), dataIndex: 'type' },
          { title: t('inspection.runOutcome'), dataIndex: 'status', render: (status: string) => <Tag>{status}</Tag> },
          {
            title: t('inspection.duration'),
            dataIndex: 'durationMs',
            render: (duration: number | null) => (duration == null ? '—' : `${duration} ms`)
          },
          {
            title: t('inspection.failure'),
            dataIndex: 'failureKind',
            render: (failure: string | null) => failure ?? '—'
          }
        ]}
      />
    </>
  );
}

function FixtureNotice({ mode }: { mode: string | null }) {
  const { t } = useTranslation();
  return mode?.includes('DETERMINISTIC') ? (
    <Alert
      type="warning"
      showIcon
      message={t('inspection.internalFixture')}
      description={t('inspection.deterministicTestModeDescription')}
    />
  ) : null;
}
