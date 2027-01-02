import { ConflictException } from '@nestjs/common';

/** RF-045: some nights already have a rate, and nobody has authorised replacing it. */
export class RatesExistException extends ConflictException {
  constructor(count: number, firstNight: string) {
    super(`Ya hay tarifa para ${count} noche(s) del tipo; la primera es ${firstNight}.`);
  }
}
