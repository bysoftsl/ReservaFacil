import { Injectable, Logger } from '@nestjs/common';
import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { NoticesService } from '../../application/use-cases/notices.service';

const INTERVAL_MS = 60_000;

/** Keeps the notices up to date. Every instance of the API runs it; the database prevents duplicates. */
@Injectable()
export class NoticesJob implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(NoticesJob.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(private readonly notices: NoticesService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => this.run(), INTERVAL_MS);
  }

  /** Waits for the current run, which still needs the database connection. */
  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  private run(): void {
    if (this.running !== undefined) return;
    this.running = this.notices
      .refresh()
      .catch((error: unknown) => {
        this.logger.error(
          'The notices could not be updated; the next run will retry.',
          error instanceof Error ? error.stack : String(error),
        );
      })
      .finally(() => {
        this.running = undefined;
      });
  }
}
