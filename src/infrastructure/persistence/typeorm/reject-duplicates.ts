import { ConflictException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

/** Reports a violated unique index as a conflict; any other failure is rethrown. */
export async function rejectDuplicates<T>(write: Promise<T>, message: string): Promise<T> {
  try {
    return await write;
  } catch (error: unknown) {
    if (error instanceof QueryFailedError && error.driverError.code === 'ER_DUP_ENTRY') {
      throw new ConflictException(message);
    }
    throw error;
  }
}
