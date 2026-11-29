import { describe, expect, it } from 'vitest';
import { parseSidecarEndpoints } from './sidecar-endpoints.js';

describe('deployment sidecar origins', () => {
  it('applies independent loopback overrides and keeps the existing defaults', () => {
    expect(parseSidecarEndpoints({ PA_DOCLING_ORIGIN: 'http://[::1]:6100' })).toEqual({
      docling: 'http://[::1]:6100',
      anythingllm: 'http://127.0.0.1:3001',
      ragflow: 'http://127.0.0.1:9380',
    });
  });

  it('rejects untrusted, ambiguous or non-origin values without echoing the input', () => {
    for (const address of [
      '',
      'http://localhost:6100',
      'http://0.0.0.0:6100',
      'http://10.0.0.8:6100',
      'http://127.1:6100',
      'http://[::ffff:7f00:1]:6100',
      'https://127.0.0.1:6100',
      'http://127.0.0.1:0',
      'http://127.0.0.1:65536',
      'http://user:secret@127.0.0.1:6100',
      'http://127.0.0.1:6100/',
      'http://127.0.0.1:6100/api',
      'http://127.0.0.1:6100?key=secret',
      'http://127.0.0.1:6100#secret',
      'http://127.0.0.1:6100\n',
    ]) {
      expect(() => parseSidecarEndpoints({ PA_ANYTHINGLLM_ORIGIN: address })).toThrow(
        /^Invalid deployment setting PA_ANYTHINGLLM_ORIGIN$/,
      );
    }
  });
});
