import { Inject, Injectable } from '@nestjs/common';
import { ACCESS_TOKEN_ISSUER_PORT } from '../ports/out/access-token-issuer.port';
import type { AccessTokenIssuerPort } from '../ports/out/access-token-issuer.port';
import { AUDIT_PORT } from '../ports/out/audit.port';
import type { AuditOutcome, AuditPort } from '../ports/out/audit.port';
import { PASSWORD_HASHER_PORT } from '../ports/out/password-hasher.port';
import type { PasswordHasherPort } from '../ports/out/password-hasher.port';
import { STAFF_CREDENTIALS_PORT } from '../ports/out/staff-credentials.port';
import type { StaffCredentialsPort } from '../ports/out/staff-credentials.port';

export interface LoginCommand {
  readonly username: string;
  readonly password: string;
}

export type LoginResult =
  | { readonly ok: true; readonly accessToken: string; readonly expiresInSeconds: number }
  | { readonly ok: false; readonly reason: 'invalid_credentials' };

@Injectable()
export class LoginUseCase {
  constructor(
    @Inject(STAFF_CREDENTIALS_PORT) private readonly staffCredentials: StaffCredentialsPort,
    @Inject(PASSWORD_HASHER_PORT) private readonly passwordHasher: Pick<PasswordHasherPort, 'verify'>,
    @Inject(ACCESS_TOKEN_ISSUER_PORT) private readonly accessTokenIssuer: AccessTokenIssuerPort,
    @Inject(AUDIT_PORT) private readonly audit: Pick<AuditPort, 'record'>,
  ) {}

  async execute({ username, password }: LoginCommand): Promise<LoginResult> {
    const staff = await this.staffCredentials.findByUsername(username);
    // Always verified, so an unknown or inactive account takes as long as a wrong password (docs/spec.md, RF-001).
    const passwordMatches = await this.passwordHasher.verify(password, staff?.passwordHash);

    if (!staff || !staff.active || !passwordMatches) {
      await this.recordAccess('fallido', staff?.id ?? null);
      return { ok: false, reason: 'invalid_credentials' };
    }

    const { accessToken, expiresInSeconds } = await this.accessTokenIssuer.issue({
      subject: staff.id,
      role: staff.role,
      sessionVersion: staff.sessionVersion,
    });

    await this.recordAccess('exitoso', staff.id);
    return { ok: true, accessToken, expiresInSeconds };
  }

  /**
   * RF-060. An unknown username is not recorded, because somebody may have typed a password there. The access is not
   * granted if it cannot be recorded.
   */
  private recordAccess(outcome: AuditOutcome, accountId: string | null): Promise<void> {
    return this.audit.record([
      {
        action: 'iniciar_sesion',
        outcome,
        accountId,
        resourceType: 'usuario',
        resourceId: accountId,
        recordCount: null,
        fields: [],
      },
    ]);
  }
}
