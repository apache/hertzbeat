import { describe, expect, it } from 'vitest';
import { directRecordingOrigin } from './direct-recording-rules';
describe('direct recording review origin', () => {
  it('removes secret path, query and fragment, preserving exact port and scheme', () => {
    expect(directRecordingOrigin('https://Example.com/private?token=secret#fragment')).toBe('https://example.com:443');
    expect(directRecordingOrigin('http://example.com:8080/a')).toBe('http://example.com:8080');
  });
  it('rejects credentials and non-web targets', () => {
    for (const value of ['https://user:secret@example.com', 'file:///tmp/a', 'invalid'])
      expect(directRecordingOrigin(value)).toBeUndefined();
  });
});
