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

import { MenuOutlined } from '@ant-design/icons';
import { Drawer } from 'antd';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './hertzbeat-shell.module.css';

export function MobileNavigation({ children }: { children: (close: () => void) => ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);
  const label = t('menu.primary');
  return (
    <>
      <button
        ref={trigger}
        className={styles.collapseButton}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <MenuOutlined aria-hidden />
      </button>
      <Drawer
        placement="left"
        width="min(320px, 92vw)"
        title={label}
        aria-label={label}
        open={open}
        onClose={() => {
          close();
          // Dismissal can precede the first animation frame, before the drawer records its trigger.
          trigger.current?.focus({ preventScroll: true });
        }}
        destroyOnHidden
      >
        <nav aria-label={label} className={styles.mobileNavigation}>
          {children(close)}
        </nav>
      </Drawer>
    </>
  );
}
