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
import { Button, Modal } from 'antd';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { PublicAccessConfigSection } from '../components/public-access-config-section';
import { usePublicAccessConfigController } from '../controller/use-public-access-config-controller';
import { useSystemConfigActionCapabilities } from '../controller/use-system-config-action-capabilities';

export function ServerIntakeSetup({ onSaved }: { onSaved: () => void }) {
  const { t } = useTranslation();
  const { canConfigure } = useSystemConfigActionCapabilities();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  if (!canConfigure) return null;
  return (
    <>
      <Button ref={trigger} onClick={() => setOpen(true)}>
        {t('systemConfig.publicAccess.configureServer')}
      </Button>
      {open && <IntakeDialog onClose={close} onSaved={onSaved} />}
    </>
  );
}

function IntakeDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const { state, actions } = usePublicAccessConfigController(true, () => {
    onClose();
    onSaved();
  });
  const saving = state.kind === 'ready' && state.saving;
  return (
    <Modal
      title={t('systemConfig.publicAccess.configureServer')}
      open
      onCancel={() => {
        if (!saving) onClose();
      }}
      closable={!saving}
      maskClosable={false}
      footer={null}
    >
      <p>{t('systemConfig.publicAccess.intakeHelp')}</p>
      <PublicAccessConfigSection canConfigure intakeOnly state={state} actions={actions} />
    </Modal>
  );
}
