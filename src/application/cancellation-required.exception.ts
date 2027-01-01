import { ConflictException } from '@nestjs/common';

/** RF-034 and RF-035: without a room, the change would cancel the reservation and nobody has authorised it. */
export class CancellationRequiredException extends ConflictException {
  constructor() {
    super('No hay disponibilidad: el cambio cancelaria la reserva y debe autorizarse expresamente.');
  }
}
