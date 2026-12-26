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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EndpointDisclosure } from './endpoint-request-details';

afterEach(cleanup);

it('commits a keyboard-equivalent collapse before a sibling can navigate and ignores late toggle events', () => {
  const change = vi.fn();
  render(
    <EndpointDisclosure title="Map" expanded onExpandedChange={change}>
      Content
    </EndpointDisclosure>
  );
  const summary = screen.getByText('Map');
  const container = summary.closest('details')!;
  fireEvent.click(summary);
  expect(change).toHaveBeenCalledWith(false);
  fireEvent(container, new Event('toggle'));
  expect(change).toHaveBeenCalledTimes(1);
});

it('opens a local disclosure and unmounts its chart when closed', () => {
  render(<EndpointDisclosure title="Latency">Chart</EndpointDisclosure>);
  fireEvent.click(screen.getByText('Latency'));
  expect(screen.getByText('Chart')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Latency'));
  expect(screen.queryByText('Chart')).not.toBeInTheDocument();
});
