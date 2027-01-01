import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { NoticesService } from '../../application/use-cases/notices.service';
import { NoticesJob } from './notices.job';

const refresh = jest.fn<() => Promise<void>>();
let job: NoticesJob;

beforeEach(() => {
  jest.useFakeTimers();
  refresh.mockReset().mockResolvedValue(undefined);
  job = new NoticesJob({ refresh } as unknown as NoticesService);
  job.onApplicationBootstrap();
});

afterEach(async () => {
  await job.onModuleDestroy();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('runs every minute and stops with the application', async () => {
  await jest.advanceTimersByTimeAsync(59_999);
  expect(refresh).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(60_001);
  expect(refresh).toHaveBeenCalledTimes(2);
  await job.onModuleDestroy();
  await jest.advanceTimersByTimeAsync(120_000);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it('logs a failure and tries again', async () => {
  const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  refresh.mockRejectedValueOnce(new Error('no database'));
  await jest.advanceTimersByTimeAsync(120_000);
  expect(log).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it('does not overlap a slow run, and waits for it before closing', async () => {
  let finish: () => void = () => undefined;
  refresh.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  await jest.advanceTimersByTimeAsync(180_000);
  expect(refresh).toHaveBeenCalledTimes(1);
  let closed = false;
  const closing = job.onModuleDestroy().then(() => {
    closed = true;
  });
  await jest.advanceTimersByTimeAsync(0);
  expect(closed).toBe(false);
  finish();
  await closing;
  expect(closed).toBe(true);
});
