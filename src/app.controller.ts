import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { Public } from './infrastructure/auth/auth.decorators';
import { Contract } from './interfaces/http/openapi/contract.decorator';

const DATABASE_TIMEOUT_MS = 3000;

@Controller()
export class AppController {
  constructor(@InjectDataSource() private readonly dataSource: Pick<DataSource, 'query'>) {}

  /** Without its database the API cannot do anything, so then it is not available. */
  @Get('health')
  @Contract('Comprueba que la API y su base de datos responden', { 200: 'Salud' }, { errors: [503] })
  @Public()
  async health(): Promise<{ status: 'ok' }> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The database did not answer in time.')), DATABASE_TIMEOUT_MS);
    });
    try {
      await Promise.race([this.dataSource.query('SELECT 1'), timeout]);
    } catch (error: unknown) {
      throw new ServiceUnavailableException(undefined, { cause: error });
    } finally {
      clearTimeout(timer);
    }
    return { status: 'ok' };
  }
}
