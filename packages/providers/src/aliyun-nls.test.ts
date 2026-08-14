import { describe, expect, it, vi } from 'vitest';

import {
  AliyunNlsPopTokenTransport,
  AliyunNlsSpeechProvider,
  AliyunNlsTokenProvider,
  MAX_TRANSCRIPT_CHARACTERS,
  MAX_SHORT_SPEECH_BYTES,
  type AliyunNlsHttpClient,
  type AliyunNlsTokenSource,
  type AliyunNlsTokenTransport,
  type SpeechRequest,
} from './index.js';

const WAV_AUDIO = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);

const speechRequest: SpeechRequest = {
  audio: WAV_AUDIO,
  durationMs: 1_500,
  format: 'wav',
  sampleRate: 16_000,
  classification: 'synthetic',
  correlationId: 'cor_speech_1',
  timeoutMs: 100,
};

function tokenSource(value = 'fixture-token'): AliyunNlsTokenSource {
  return {
    getToken: vi.fn(async () => ({ value, expiresAtEpochSeconds: 2_000_000_000 })),
    invalidate: vi.fn(),
  };
}

function speechProvider(
  httpClient: AliyunNlsHttpClient,
  options: Readonly<{
    tokenProvider?: AliyunNlsTokenSource;
    approvedForSensitiveData?: boolean;
  }> = {},
): AliyunNlsSpeechProvider {
  return new AliyunNlsSpeechProvider({
    appKey: 'fixture-app-key',
    region: 'cn-shanghai',
    retention: 'zero-retention-contract',
    approvedForSensitiveData: options.approvedForSensitiveData ?? true,
    tokenProvider: options.tokenProvider ?? tokenSource(),
    httpClient,
    now: () => 1_000,
  });
}

describe('Aliyun NLS speech provider', () => {
  it('posts binary audio and validates the successful response', async () => {
    const httpClient = vi.fn<AliyunNlsHttpClient>(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        status: 20_000_000,
        message: 'SUCCESS',
        result: '宝宝今天精神很好',
        task_id: 'nls-request-1',
      }),
    }));

    await expect(speechProvider(httpClient).transcribe(speechRequest)).resolves.toEqual({
      transcript: '宝宝今天精神很好',
      metadata: {
        provider: 'aliyun-nls',
        model: 'nls-short-sentence',
        version: 'stream-v1',
        region: 'cn-shanghai',
        retention: 'zero-retention-contract',
        latencyMs: 0,
        inputUnits: WAV_AUDIO.byteLength,
        correlationId: 'cor_speech_1',
        upstreamRequestId: 'nls-request-1',
      },
    });

    const [url, init] = httpClient.mock.calls[0] ?? [];
    expect(url).toContain('nls-gateway-cn-shanghai.aliyuncs.com/stream/v1/asr');
    expect(url).toContain('sample_rate=16000');
    expect(init?.body).toBe(speechRequest.audio);
    expect(init?.headers).toMatchObject({
      'content-type': 'application/octet-stream',
      'x-nls-token': 'fixture-token',
    });
  });

  it('fails closed before token or HTTP access when sensitive use is unapproved', async () => {
    const source = tokenSource();
    const httpClient = vi.fn<AliyunNlsHttpClient>();
    const provider = speechProvider(httpClient, {
      tokenProvider: source,
      approvedForSensitiveData: false,
    });

    await expect(
      provider.transcribe({ ...speechRequest, classification: 'family_sensitive' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_REGION_NOT_APPROVED', retryable: false });
    expect(source.getToken).not.toHaveBeenCalled();
    expect(httpClient).not.toHaveBeenCalled();
  });

  it('rejects size and duration limits before cloud access', async () => {
    const source = tokenSource();
    const httpClient = vi.fn<AliyunNlsHttpClient>();
    const provider = speechProvider(httpClient, { tokenProvider: source });

    await expect(
      provider.transcribe({
        ...speechRequest,
        audio: new Uint8Array(MAX_SHORT_SPEECH_BYTES + 1),
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_PAYLOAD_TOO_LARGE', retryable: false });
    await expect(
      provider.transcribe({ ...speechRequest, durationMs: 60_001 }),
    ).rejects.toMatchObject({ code: 'PROVIDER_DURATION_EXCEEDED', retryable: false });
    expect(source.getToken).not.toHaveBeenCalled();
    expect(httpClient).not.toHaveBeenCalled();
  });

  it('refreshes a 40000001-rejected NLS token exactly once', async () => {
    const source: AliyunNlsTokenSource = {
      getToken: vi
        .fn()
        .mockResolvedValueOnce({ value: 'expired-token', expiresAtEpochSeconds: 2_000_000_000 })
        .mockResolvedValueOnce({ value: 'fresh-token', expiresAtEpochSeconds: 2_000_000_100 }),
      invalidate: vi.fn(),
    };
    const httpClient = vi
      .fn<AliyunNlsHttpClient>()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 40_000_001, message: 'token rejected' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 20_000_000, result: '已刷新' }),
      });

    await expect(
      speechProvider(httpClient, { tokenProvider: source }).transcribe(speechRequest),
    ).resolves.toMatchObject({ transcript: '已刷新' });
    expect(source.invalidate).toHaveBeenCalledWith('expired-token');
    expect(source.getToken).toHaveBeenCalledTimes(2);
    expect(httpClient.mock.calls[1]?.[1].headers['x-nls-token']).toBe('fresh-token');
  });

  it('also refreshes an envelope status 403 exactly once', async () => {
    const source: AliyunNlsTokenSource = {
      getToken: vi
        .fn()
        .mockResolvedValueOnce({ value: 'rejected-token', expiresAtEpochSeconds: 2_000_000_000 })
        .mockResolvedValueOnce({ value: 'fresh-token', expiresAtEpochSeconds: 2_000_000_100 }),
      invalidate: vi.fn(),
    };
    const httpClient = vi
      .fn<AliyunNlsHttpClient>()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 403 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 20_000_000, result: '已刷新' }),
      });

    await expect(
      speechProvider(httpClient, { tokenProvider: source }).transcribe(speechRequest),
    ).resolves.toMatchObject({ transcript: '已刷新' });
    expect(source.invalidate).toHaveBeenCalledWith('rejected-token');
    expect(source.getToken).toHaveBeenCalledTimes(2);
    expect(httpClient).toHaveBeenCalledTimes(2);
  });

  it.each([40_000_002, 40_000_003, 40_000_009, 40_000_010])(
    'treats NLS status %i as a permanent rejection without retransmission',
    async (status) => {
      const source = tokenSource();
      const httpClient = vi.fn<AliyunNlsHttpClient>(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status, message: 'private rejected content' }),
      }));

      const error = await speechProvider(httpClient, { tokenProvider: source })
        .transcribe(speechRequest)
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'PROVIDER_UPSTREAM_REJECTED', retryable: false });
      expect(source.invalidate).not.toHaveBeenCalled();
      expect(source.getToken).toHaveBeenCalledOnce();
      expect(httpClient).toHaveBeenCalledOnce();
      expect(String(error)).not.toContain('private rejected content');
    },
  );

  it.each([
    [40_000_005, 'PROVIDER_RATE_LIMITED'],
    [50_000_000, 'PROVIDER_UPSTREAM_UNAVAILABLE'],
  ] as const)('classifies NLS status %i as retryable %s', async (status, code) => {
    const source = tokenSource();
    const httpClient = vi.fn<AliyunNlsHttpClient>(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status }),
    }));

    await expect(
      speechProvider(httpClient, { tokenProvider: source }).transcribe(speechRequest),
    ).rejects.toMatchObject({ code, retryable: true });
    expect(source.invalidate).not.toHaveBeenCalled();
    expect(httpClient).toHaveBeenCalledOnce();
  });

  it('refreshes at most once when NLS continues to return 40000001', async () => {
    const source: AliyunNlsTokenSource = {
      getToken: vi
        .fn()
        .mockResolvedValueOnce({ value: 'old-token', expiresAtEpochSeconds: 2_000_000_000 })
        .mockResolvedValueOnce({ value: 'new-token', expiresAtEpochSeconds: 2_000_000_100 }),
      invalidate: vi.fn(),
    };
    const httpClient = vi.fn<AliyunNlsHttpClient>(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 40_000_001 }),
    }));

    await expect(
      speechProvider(httpClient, { tokenProvider: source }).transcribe(speechRequest),
    ).rejects.toMatchObject({ code: 'PROVIDER_AUTHENTICATION_FAILED', retryable: false });
    expect(source.getToken).toHaveBeenCalledTimes(2);
    expect(httpClient).toHaveBeenCalledTimes(2);
    expect(source.invalidate).toHaveBeenCalledOnce();
  });

  it('refreshes at most once for HTTP authentication failures', async () => {
    const source: AliyunNlsTokenSource = {
      getToken: vi
        .fn()
        .mockResolvedValueOnce({ value: 'old-token', expiresAtEpochSeconds: 2_000_000_000 })
        .mockResolvedValueOnce({ value: 'new-token', expiresAtEpochSeconds: 2_000_000_100 }),
      invalidate: vi.fn(),
    };
    const httpClient = vi.fn<AliyunNlsHttpClient>(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ status: 401 }),
    }));

    await expect(
      speechProvider(httpClient, { tokenProvider: source }).transcribe(speechRequest),
    ).rejects.toMatchObject({ code: 'PROVIDER_AUTHENTICATION_FAILED', retryable: false });
    expect(source.getToken).toHaveBeenCalledTimes(2);
    expect(httpClient).toHaveBeenCalledTimes(2);
  });

  it('aborts a timed-out HTTP operation without exposing payloads', async () => {
    let observedSignal: AbortSignal | undefined;
    const httpClient = vi.fn<AliyunNlsHttpClient>(
      async (_url, init) =>
        new Promise((_resolve, reject) => {
          observedSignal = init.signal;
          init.signal.addEventListener('abort', () => reject(new Error('secret transcript')), {
            once: true,
          });
        }),
    );

    const error = await speechProvider(httpClient)
      .transcribe({ ...speechRequest, timeoutMs: 5 })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_TIMEOUT', retryable: true });
    expect(String(error)).not.toContain('secret transcript');
    expect(observedSignal?.aborted).toBe(true);
  });

  it('classifies rate limiting as retryable even with a non-JSON body', async () => {
    const httpClient = vi.fn<AliyunNlsHttpClient>(async () => ({
      ok: false,
      status: 429,
      json: async () => {
        throw new Error('private upstream response');
      },
    }));
    const error = await speechProvider(httpClient)
      .transcribe(speechRequest)
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'PROVIDER_RATE_LIMITED', retryable: true });
    expect(String(error)).not.toContain('private upstream response');
    expect(String(error)).not.toContain('fixture-token');
  });

  it('rejects malformed successful output as retryable', async () => {
    const httpClient = vi.fn<AliyunNlsHttpClient>(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 20_000_000, result: 42 }),
    }));

    await expect(speechProvider(httpClient).transcribe(speechRequest)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
  });

  it('rejects oversized transcripts without echoing their content', async () => {
    const privateTranscript = `private-${'语'.repeat(MAX_TRANSCRIPT_CHARACTERS)}`;
    const httpClient = vi.fn<AliyunNlsHttpClient>(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 20_000_000, result: privateTranscript }),
    }));

    const error = await speechProvider(httpClient)
      .transcribe(speechRequest)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(String(error)).not.toContain('private-');
  });

  it('validates WAV and MP3 magic bytes while allowing raw PCM', async () => {
    const source = tokenSource();
    const httpClient = vi.fn<AliyunNlsHttpClient>(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 20_000_000, result: 'ok' }),
    }));
    const provider = speechProvider(httpClient, { tokenProvider: source });

    await expect(
      provider.transcribe({ ...speechRequest, audio: new Uint8Array([1, 2, 3]) }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID', retryable: false });
    await expect(
      provider.transcribe({
        ...speechRequest,
        audio: new Uint8Array([1, 2, 3]),
        format: 'mp3',
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID', retryable: false });
    await expect(
      provider.transcribe({
        ...speechRequest,
        audio: new Uint8Array([1, 2, 3]),
        format: 'pcm',
      }),
    ).resolves.toMatchObject({ transcript: 'ok' });
    expect(source.getToken).toHaveBeenCalledOnce();
    expect(httpClient).toHaveBeenCalledOnce();
  });
});

describe('Aliyun NLS token provider', () => {
  it('caches a token and refreshes it inside the expiry window', async () => {
    let now = 1_000_000;
    const transport: AliyunNlsTokenTransport = {
      createToken: vi
        .fn()
        .mockResolvedValueOnce({ Token: { Id: 'token-one', ExpireTime: 2_000 } })
        .mockResolvedValueOnce({ Token: { Id: 'token-two', ExpireTime: 3_000 } }),
    };
    const provider = new AliyunNlsTokenProvider({
      transport,
      refreshBeforeExpirySeconds: 300,
      now: () => now,
    });
    const signal = new AbortController().signal;

    await expect(provider.getToken(signal)).resolves.toMatchObject({ value: 'token-one' });
    now = 1_600_000;
    await expect(provider.getToken(signal)).resolves.toMatchObject({ value: 'token-one' });
    now = 1_700_000;
    await expect(provider.getToken(signal)).resolves.toMatchObject({ value: 'token-two' });
    expect(transport.createToken).toHaveBeenCalledTimes(2);
  });

  it('uses one in-flight CreateToken call for concurrent cache misses', async () => {
    let release: ((value: unknown) => void) | undefined;
    const response = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    const transport: AliyunNlsTokenTransport = {
      createToken: vi.fn(async () => response),
    };
    const provider = new AliyunNlsTokenProvider({
      transport,
      refreshBeforeExpirySeconds: 0,
      now: () => 1_000_000,
    });
    const first = provider.getToken(new AbortController().signal);
    const second = provider.getToken(new AbortController().signal);

    expect(transport.createToken).toHaveBeenCalledOnce();
    release?.({ Token: { Id: 'shared-token', ExpireTime: 2_000 } });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { value: 'shared-token', expiresAtEpochSeconds: 2_000 },
      { value: 'shared-token', expiresAtEpochSeconds: 2_000 },
    ]);
  });

  it('does not let a stale rejection invalidate a newer cached token', async () => {
    const transport: AliyunNlsTokenTransport = {
      createToken: vi
        .fn()
        .mockResolvedValueOnce({ Token: { Id: 'old-token', ExpireTime: 2_000 } })
        .mockResolvedValueOnce({ Token: { Id: 'new-token', ExpireTime: 3_000 } }),
    };
    const provider = new AliyunNlsTokenProvider({
      transport,
      refreshBeforeExpirySeconds: 0,
      now: () => 1_000_000,
    });
    const signal = new AbortController().signal;

    await expect(provider.getToken(signal)).resolves.toMatchObject({ value: 'old-token' });
    provider.invalidate('old-token');
    await expect(provider.getToken(signal)).resolves.toMatchObject({ value: 'new-token' });
    provider.invalidate('old-token');
    await expect(provider.getToken(signal)).resolves.toMatchObject({ value: 'new-token' });
    expect(transport.createToken).toHaveBeenCalledTimes(2);
  });

  it('classifies POP credential errors as permanent and sanitized', async () => {
    const transport: AliyunNlsTokenTransport = {
      createToken: vi.fn(async () => {
        throw Object.assign(new Error('private access key details'), {
          statusCode: 403,
          code: 'InvalidAccessKeyId.NotFound',
        });
      }),
    };
    const provider = new AliyunNlsTokenProvider({ transport });
    const error = await provider
      .getToken(new AbortController().signal)
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'PROVIDER_AUTHENTICATION_FAILED', retryable: false });
    expect(String(error)).not.toContain('private access key details');
  });

  it('uses the CreateToken 2019-02-28 POP action through an injected client', async () => {
    const request = vi.fn(async () => ({ Token: { Id: 'token', ExpireTime: 2_000 } }));
    const transport = new AliyunNlsPopTokenTransport({
      accessKeyId: 'fixture-id',
      accessKeySecret: 'fixture-secret',
      client: { request },
    });

    await expect(transport.createToken(new AbortController().signal)).resolves.toBeDefined();
    expect(request).toHaveBeenCalledWith(
      'CreateToken',
      {},
      {
        method: 'POST',
        connectTimeout: 5_000,
        readTimeout: 5_000,
      },
    );
  });
});
