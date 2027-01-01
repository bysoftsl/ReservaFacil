import { ConflictException } from '@nestjs/common';
import type { RateProblem } from '../domain/pricing/base-amount';

/** RF-074: the amount cannot be calculated. It is not a lack of rooms, so it never leads to the waiting list. */
export class RateProblemException extends ConflictException {
  constructor(
    readonly roomTypeId: string,
    readonly rateProblems: readonly RateProblem[],
  ) {
    super('Faltan tarifas o hay tarifas solapadas para alguna noche de la estancia.');
  }
}
