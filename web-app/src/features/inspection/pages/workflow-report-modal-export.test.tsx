import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WorkflowReportModal } from './workflow-run-inspector';
import type { WorkflowRun } from '../model/workflow-contract';
const html =
  '<!doctype html><meta charset="utf-8"><title>\u5de1\u68c0\u62a5\u544a</title><p>\u5df2\u5b8c\u6210</p><table><tbody><tr><td>\u8f93\u5165</td></tr><tr><td>\u70b9\u51fb</td></tr><tr><td>\u8f93\u5165</td></tr></tbody></table><img src="data:image/png;base64,YWJj">';
vi.mock('../controller/use-workflow-report', () => ({
  useReadableReport: () => ({ data: html, isPending: false, isError: false })
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('normal modal embeds sandboxed themed report and exports unchanged UTF8-capable HTML Blob', async () => {
  let blob: Blob | undefined;
  const create = vi.fn((b: Blob) => {
    blob = b;
    return 'blob:qa';
  });
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe('inspection-run-view.html');
    expect(this.href).toBe('blob:qa');
  });
  render(
    <WorkflowReportModal run={{ id: 'run', status: 'SUCCEEDED' } as WorkflowRun} receipt={undefined} close={() => {}} />
  );
  const frame = screen.getByTitle('inspection.execution.report');
  expect(frame.getAttribute('sandbox')).toBe('');
  expect(frame.getAttribute('srcdoc')).toContain('\u5de1\u68c0\u62a5\u544a');
  expect(frame.getAttribute('srcdoc')).toContain('charset="utf-8"');
  fireEvent.click(screen.getByRole('button', { name: 'inspection.execution.exportHtml' }));
  expect(click).toHaveBeenCalledOnce();
  expect(blob?.type).toBe('text/html');
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Expected text result'));
    };
    reader.readAsText(blob!, 'UTF-8');
  });
  expect(text).toBe(html);
});
