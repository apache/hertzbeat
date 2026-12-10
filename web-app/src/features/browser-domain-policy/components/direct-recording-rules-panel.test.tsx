import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DirectRecordingRulesPanel } from './direct-recording-rules-panel';
import type { DirectRecordingRulesView } from '../model/direct-recording-rules';
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key })
}));
const entry = {
  ruleId: 'a'.repeat(64),
  origin: 'https://login.example:443',
  kind: 'DOCUMENT' as const,
  decision: 'DENY' as const,
  addresses: [],
  executorZone: 'main-default-collector',
  policyRevision: '7',
  environmentId: 'b'.repeat(64)
};
function view(extra: Partial<DirectRecordingRulesView> = {}): DirectRecordingRulesView {
  return {
    origin: 'https://app.example:443',
    opened: true,
    open: vi.fn(),
    refresh: vi.fn(),
    kind: 'ready',
    entries: [entry],
    busy: false,
    error: undefined,
    revoke: vi.fn(),
    ...extra
  };
}
it('shows precise remembered denial and permits removal without an active browser', () => {
  const state = view();
  render(<DirectRecordingRulesPanel state={state} />);
  expect(screen.getByText(entry.origin)).toBeTruthy();
  expect(screen.getByText('browserDomain.directRules.deny')).toBeTruthy();
  fireEvent.click(screen.getByText('browserDomain.directRules.revoke'));
  expect(state.revoke).toHaveBeenCalledWith(entry);
});
it('does not display old decisions during new-scope loading and disables concurrent revocation', () => {
  const { rerender } = render(<DirectRecordingRulesPanel state={view({ kind: 'loading', entries: [] })} />);
  expect(screen.queryByText(entry.origin)).toBeNull();
  rerender(<DirectRecordingRulesPanel state={view({ busy: true })} />);
  expect(screen.getByText('browserDomain.directRules.revoke').closest('button')).toBeDisabled();
});
afterEach(cleanup);
