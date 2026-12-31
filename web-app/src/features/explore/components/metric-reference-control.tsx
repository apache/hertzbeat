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

import { Button, Modal } from 'antd';
import { useState, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { MetricQueryRow } from '@/platform/perses';

type RowProps = { row: MetricQueryRow; update: (patch: Partial<MetricQueryRow>) => void };
export type ReferenceDialogProps = RowProps & { close: () => void };

export function MetricReferenceControl({
  row,
  update,
  dialog: Dialog
}: RowProps & { dialog: ComponentType<ReferenceDialogProps> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!row.groupBy?.trim() && !row.referenceJoin) return null;
  return (
    <>
      <Button size="small" onClick={() => setOpen(true)}>
        {t('explore.referenceTables.join')}
      </Button>
      {open && <Dialog row={row} update={update} close={() => setOpen(false)} />}
    </>
  );
}

export function MetricReferenceModal({
  importing,
  busy,
  apply,
  close,
  children
}: {
  importing: boolean;
  busy: boolean;
  apply: (() => void) | undefined;
  close: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      open
      footer={importing ? null : undefined}
      title={t('explore.referenceTables.join')}
      onCancel={() => {
        if (!busy) close();
      }}
      closable={!busy}
      maskClosable={!busy}
      keyboard={!busy}
      okText={t('explore.referenceTables.apply')}
      cancelButtonProps={{ disabled: busy }}
      okButtonProps={{ disabled: !apply }}
      onOk={() => apply?.()}
    >
      {children}
    </Modal>
  );
}
