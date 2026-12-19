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

import { RightOutlined } from '@ant-design/icons';
import { Collapse, ConfigProvider } from 'antd';
import type { PropsWithChildren } from 'react';

// Keep a focused field in view when multiple disclosure heights change together.
const disclosureTheme = { token: { motion: false } };

type Props = PropsWithChildren<{
  label: string;
  disabled?: boolean;
  forceRender?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>;

export function OperationalFormDetails({ label, children, disabled, forceRender = false, open, onOpenChange }: Props) {
  return (
    <ConfigProvider theme={disclosureTheme}>
      <Collapse
        ghost
        expandIcon={({ isActive }) => <RightOutlined aria-hidden rotate={isActive ? 90 : 0} />}
        destroyOnHidden={!forceRender}
        {...(disabled && { collapsible: 'disabled' })}
        {...(open !== undefined && { activeKey: open ? ['details'] : [] })}
        onChange={keys => onOpenChange?.(keys.includes('details'))}
        items={[
          {
            key: 'details',
            forceRender,
            label,
            styles: {
              header: { padding: 'var(--hb-space-2) 0', fontWeight: 'var(--hb-font-weight-medium)' },
              body: { padding: 'var(--hb-space-3) 0 0' }
            },
            children
          }
        ]}
      />
    </ConfigProvider>
  );
}
