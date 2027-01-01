import { beforeEach, describe, expect, it } from '@jest/globals';
import type { HttpException } from '@nestjs/common';
import { ReservationState } from '../../domain/stay-state-machine';
import { FakeReservations } from '../testing/fake-reservations';
import { MovementsService } from './movements.service';
import type { NewMovement } from './movements.service';

const admin = { id: '1', role: 'administrador' as const };
const reception = { id: '2', role: 'recepcionista' as const };
const payment: NewMovement = {
  type: 'pago_parcial',
  amountUsd: '80',
  method: 'efectivo',
  reference: null,
  reason: null,
};
const refund: NewMovement = { ...payment, type: 'reembolso', amountUsd: '30', reason: 'Salida anticipada' };

describe('MovementsService', () => {
  let store: FakeReservations;
  let service: MovementsService;

  beforeEach(() => {
    store = new FakeReservations();
    store.reservations = [
      {
        id: '1',
        arrival: '2027-05-10',
        departure: '2027-05-12',
        guests: 2,
        guest: { fullName: 'Ana Vera', identityDocument: '0912345678', phone: null, email: null, notes: null },
        roomTypeId: '1',
        roomId: '10',
        status: ReservationState.Confirmed,
        baseAmountUsd: '180.00',
        totalUsd: '200.00',
        cancellationReason: null,
        checkedInAt: null,
        checkedOutAt: null,
      },
    ];
    service = new MovementsService(store);
  });

  async function expectRejection(operation: Promise<unknown>, status: number): Promise<void> {
    const before = [...store.movements];
    const error = await operation.then(
      () => undefined,
      (reason: unknown) => reason as HttpException,
    );
    expect(error?.getStatus()).toBe(status);
    expect(store.movements).toEqual(before);
  }

  it('registers a payment and returns the resulting balance (CA-050 to CA-052)', async () => {
    await expect(service.register(reception, '1', payment)).resolves.toEqual({
      movement: {
        ...payment,
        id: '1',
        reservationId: '1',
        amountUsd: '80.00',
        recordedBy: '2',
        recordedAt: expect.any(String),
      },
      balance: {
        totalUsd: '200.00',
        paidUsd: '80.00',
        refundedUsd: '0.00',
        netPaidUsd: '80.00',
        pendingUsd: '120.00',
        creditUsd: '0.00',
      },
    });
    await expectRejection(service.register(reception, '1', { ...payment, type: 'pago_completo' }), 409);
    await expect(
      service.register(reception, '1', { ...payment, type: 'pago_completo', amountUsd: '120' }),
    ).resolves.toMatchObject({ balance: { pendingUsd: '0.00' } });
    await expectRejection(service.register(reception, '1', { ...payment, amountUsd: '0.01' }), 409);
  });

  it('lets only an administrator register a refund, with a reason (CA-053, CA-085)', async () => {
    await service.register(reception, '1', payment);
    await expectRejection(service.register(reception, '1', refund), 403);
    await expectRejection(service.register(admin, '1', { ...refund, reason: null }), 422);
    await expectRejection(service.register(admin, '1', { ...refund, amountUsd: '80.01' }), 409);
    await expect(service.register(admin, '1', refund)).resolves.toMatchObject({
      balance: { netPaidUsd: '50.00', pendingUsd: '150.00' },
    });
  });

  it('rejects a zero amount and an unknown reservation', async () => {
    await expectRejection(service.register(reception, '1', { ...payment, amountUsd: '0.00' }), 422);
    await expectRejection(service.register(reception, '9', payment), 404);
    await expectRejection(service.list('9', { limit: 25 }), 404);
    await expectRejection(service.get('1', '9'), 404);
  });

  it.each([
    ['4111 1111 1111 1111', 422],
    ['tarjeta 4111-1111-1111-1111', 422],
    ['Lote 12, autorizacion 004512', undefined],
    ['4111111111111112', undefined],
  ])('never stores a card number: %s', async (reference, status) => {
    const operation = service.register(reception, '1', { ...payment, method: 'tarjeta', reference });
    if (status === undefined) await expect(operation).resolves.toMatchObject({ movement: { reference } });
    else await expectRejection(operation, status);
  });
});
