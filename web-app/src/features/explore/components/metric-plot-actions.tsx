/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { CheckOutlined, CompressOutlined, ExpandOutlined, LinkOutlined } from '@ant-design/icons';
import { Button, Tooltip } from 'antd';
import { useTranslation } from 'react-i18next';
import { useEvidenceCopy } from './explore-evidence-copy';

export function MetricPlotActions({
  expanded,
  toggle,
  chartPath,
  panelId
}: {
  expanded: boolean;
  toggle: () => void;
  chartPath?: string | undefined;
  panelId: string;
}) {
  const { t } = useTranslation();
  const label = t(expanded ? 'explore.metricChart.restore' : 'explore.metricChart.expand');
  return (
    <>
      {chartPath && <MetricChartLink path={chartPath} />}
      <Button
        data-metric-expand
        aria-label={label}
        title={label}
        aria-controls={panelId}
        aria-expanded={expanded}
        icon={expanded ? <CompressOutlined aria-hidden /> : <ExpandOutlined aria-hidden />}
        onClick={toggle}
      />
    </>
  );
}

function MetricChartLink({ path }: { path: string }) {
  const { t } = useTranslation();
  const { copy, status } = useEvidenceCopy(new URL(path, window.location.origin).href);
  const label = t('explore.metricChart.copyLink');
  return (
    <Tooltip
      open={status !== 'idle'}
      destroyOnHidden
      title={
        status !== 'idle' && (
          <span role="status">{t(status === 'copied' ? 'explore.share.success' : 'explore.share.failure')}</span>
        )
      }
    >
      <Button
        aria-label={label}
        title={label}
        onClick={() => void copy()}
        icon={status === 'copied' ? <CheckOutlined aria-hidden /> : <LinkOutlined aria-hidden />}
      />
    </Tooltip>
  );
}
