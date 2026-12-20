/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { useRef, useState, type ComponentRef } from 'react';
import { BellOutlined, FlagOutlined, MoreOutlined } from '@ant-design/icons';
import { Button, Flex, Grid, Popover } from 'antd';
import { useTranslation } from 'react-i18next';

type Commands = {
  onDeclare?: (() => void) | undefined;
  onAlert?: (() => void) | undefined;
};

export function MetricChartActions({ onDeclare, onAlert }: Commands) {
  const { t } = useTranslation();
  const narrow = Grid.useBreakpoint().xs;
  const [open, setOpen] = useState(false);
  const trigger = useRef<ComponentRef<typeof Button>>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <Popover
      trigger="click"
      placement={narrow ? 'bottom' : 'bottomRight'}
      open={open}
      onOpenChange={setOpen}
      destroyOnHidden
      afterOpenChange={visible => {
        if (visible) panel.current?.querySelector('button')?.focus();
      }}
      content={
        <Flex
          vertical
          gap="small"
          ref={panel}
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              dismiss();
            }
          }}
          role="group"
          aria-label={t('explore.metricComposition.chartActions')}
        >
          <MetricCommands onAlert={onAlert} onDeclare={onDeclare} dismiss={dismiss} />
        </Flex>
      }
    >
      <Button
        ref={trigger}
        data-hb-action="toolbar"
        icon={<MoreOutlined />}
        aria-expanded={open}
        aria-label={t('explore.metricComposition.chartActions')}
        title={t('explore.metricComposition.chartActions')}
      />
    </Popover>
  );
}

function MetricCommands({ onDeclare, onAlert, dismiss }: Commands & { dismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      {onAlert && (
        <Button
          type="text"
          icon={<BellOutlined aria-hidden="true" />}
          onClick={() => {
            dismiss();
            onAlert();
          }}
        >
          {t('explore.metricAlert.create')}
        </Button>
      )}
      {onDeclare && (
        <Button
          type="text"
          icon={<FlagOutlined aria-hidden="true" />}
          onClick={() => {
            dismiss();
            onDeclare();
          }}
        >
          {t('incident.declare')}
        </Button>
      )}
    </>
  );
}
