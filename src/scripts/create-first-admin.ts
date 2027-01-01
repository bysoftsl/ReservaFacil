import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import dataSource from '../infrastructure/persistence/typeorm/ormconfig';
import { FirstAdminError, run } from './first-admin';

run(dataSource).catch((error: unknown) => {
  // The message of any other error could repeat what was typed.
  const { code } = ((error as { driverError?: unknown }).driverError ?? error) as { code?: unknown };
  console.error(
    error instanceof FirstAdminError || error instanceof HttpException
      ? error.message
      : `No se pudo crear la cuenta (${typeof code === 'string' ? code : 'error inesperado'}). Comprueba la conexión a la base y que se haya ejecutado npm run migration:run.`,
  );
  process.exitCode = 1;
});
