import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { ServiceUnavailableException } from '@nestjs/common';
import { AppController } from './app.controller';

describe('GET /health', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('is ok when the database answers', async () => {
    await expect(new AppController({ query: async () => [] as never }).health()).resolves.toEqual({ status: 'ok' });
  });

  it('is unavailable when the database fails', async () => {
    const query = () => Promise.reject(new Error('down'));
    await expect(new AppController({ query }).health()).rejects.toThrow(ServiceUnavailableException);
  });

  it('is unavailable when the database does not answer', async () => {
    jest.useFakeTimers();
    const health = new AppController({ query: () => new Promise(() => undefined) }).health();
    const result = expect(health).rejects.toThrow(ServiceUnavailableException);
    await jest.advanceTimersByTimeAsync(3000);
    await result;
  });
});
