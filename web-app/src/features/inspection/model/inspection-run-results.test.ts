import { describe, expect, it } from 'vitest';

import { parseInspectionStepResults } from './inspection-run-results';

describe('inspection run step result parsing', () => {
  it('accepts Gson records with omitted nullable fields', () => {
    expect(parseInspectionStepResults('[{"index":0,"type":"assert","status":"FAILED","durationMs":3}]')).toEqual([
      { index: 0, nodeId: null, type: 'assert', status: 'FAILED', durationMs: 3, failureKind: null }
    ]);
  });

  it('rejects malformed step results instead of hiding contract errors', () => {
    expect(parseInspectionStepResults('[{"index":0,"type":"assert"}]')).toBeNull();
    expect(parseInspectionStepResults('{')).toBeNull();
  });
});
