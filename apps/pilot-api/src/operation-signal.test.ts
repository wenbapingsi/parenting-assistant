import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { connect } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  LOCAL_PILOT_MAX_OPERATION_TIMEOUT_MS,
  LOCAL_PILOT_OPERATION_TIMEOUT_MS,
  LocalPilotOperationCancelledError,
  beginLocalPilotOperation,
} from './operation-signal.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('local pilot operation cancellation', () => {
  it('uses one fixed host-owned deadline and removes its listener on dispose', () => {
    vi.useFakeTimers();
    const request = new EventEmitter();
    const response = new EventEmitter();
    const scope = beginLocalPilotOperation(request, response);

    vi.advanceTimersByTime(LOCAL_PILOT_OPERATION_TIMEOUT_MS - 1);
    expect(scope.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(scope.signal.aborted).toBe(true);
    expect(scope.signal.reason).toEqual(new LocalPilotOperationCancelledError());

    scope.dispose();
    scope.dispose();
    expect(request.listenerCount('aborted')).toBe(0);
    expect(response.listenerCount('close')).toBe(0);
  });

  it('allows a bounded host-owned deadline for an explicitly long document operation', () => {
    vi.useFakeTimers();
    const request = new EventEmitter();
    const response = new EventEmitter();
    const documentTimeoutMs = 125_000;
    const scope = beginLocalPilotOperation(request, response, documentTimeoutMs);

    vi.advanceTimersByTime(LOCAL_PILOT_OPERATION_TIMEOUT_MS);
    expect(scope.signal.aborted).toBe(false);
    vi.advanceTimersByTime(documentTimeoutMs - LOCAL_PILOT_OPERATION_TIMEOUT_MS);
    expect(scope.signal.aborted).toBe(true);
    expect(scope.signal.reason).toEqual(new LocalPilotOperationCancelledError());

    scope.dispose();
  });

  it('rejects operation deadlines outside the fixed service bound', () => {
    const request = new EventEmitter();
    const response = new EventEmitter();

    expect(() => beginLocalPilotOperation(request, response, 0)).toThrow(RangeError);
    expect(() =>
      beginLocalPilotOperation(request, response, LOCAL_PILOT_MAX_OPERATION_TIMEOUT_MS + 1),
    ).toThrow(RangeError);
    expect(request.listenerCount('aborted')).toBe(0);
    expect(response.listenerCount('close')).toBe(0);
  });

  it('propagates client abort without accepting an external reason', () => {
    vi.useFakeTimers();
    const request = new EventEmitter();
    const response = new EventEmitter();
    const scope = beginLocalPilotOperation(request, response);

    request.emit('aborted', new Error('attacker controlled'));
    expect(scope.signal.aborted).toBe(true);
    expect(scope.signal.reason).toEqual(new LocalPilotOperationCancelledError());
    expect(String(scope.signal.reason)).not.toContain('attacker controlled');

    scope.dispose();
    vi.advanceTimersByTime(LOCAL_PILOT_OPERATION_TIMEOUT_MS);
    expect(request.listenerCount('aborted')).toBe(0);
    expect(response.listenerCount('close')).toBe(0);
  });

  it('propagates response/socket close while the handler is active', () => {
    vi.useFakeTimers();
    const request = new EventEmitter();
    const response = new EventEmitter();
    const scope = beginLocalPilotOperation(request, response);

    response.emit('close');
    expect(scope.signal.aborted).toBe(true);
    expect(scope.signal.reason).toEqual(new LocalPilotOperationCancelledError());

    scope.dispose();
    expect(request.listenerCount('aborted')).toBe(0);
    expect(response.listenerCount('close')).toBe(0);
  });

  it('does not abort a completed operation later', () => {
    vi.useFakeTimers();
    const request = new EventEmitter();
    const response = new EventEmitter();
    const scope = beginLocalPilotOperation(request, response);
    scope.dispose();

    vi.advanceTimersByTime(LOCAL_PILOT_OPERATION_TIMEOUT_MS);
    request.emit('aborted');
    response.emit('close');
    expect(scope.signal.aborted).toBe(false);
  });

  it('observes a real response close after a fully received request', async () => {
    let requestAborted = 0;
    let responseClosed = 0;
    let resolveObserved: (() => void) | undefined;
    const observed = new Promise<void>((resolve) => {
      resolveObserved = resolve;
    });
    let resolveRequestCompleted: (() => void) | undefined;
    const requestCompleted = new Promise<void>((resolve) => {
      resolveRequestCompleted = resolve;
    });
    const server = createServer((request, response) => {
      request.on('aborted', () => {
        requestAborted += 1;
      });
      response.on('close', () => {
        responseClosed += 1;
      });
      request.once('end', () => resolveRequestCompleted?.());
      request.resume();
      const scope = beginLocalPilotOperation(request, response);
      scope.signal.addEventListener(
        'abort',
        () => {
          expect(scope.signal.reason).toEqual(new LocalPilotOperationCancelledError());
          scope.dispose();
          resolveObserved?.();
        },
        { once: true },
      );
    });

    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('Expected TCP address');
      const socket = connect(address.port, '127.0.0.1');
      await new Promise<void>((resolve, reject) => {
        socket.once('error', reject);
        socket.once('connect', () => {
          socket.write(
            'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n',
            (error) => {
              if (error === undefined || error === null) resolve();
              else reject(error);
            },
          );
        });
      });
      await requestCompleted;
      socket.destroy();
      await Promise.race([
        observed,
        new Promise<never>((_resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('Timed out waiting for response close')),
            2_000,
          );
          timer.unref();
        }),
      ]);
      expect(requestAborted).toBe(0);
      expect(responseClosed).toBe(1);
    } finally {
      server.closeAllConnections();
      if (server.listening) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  });
});
