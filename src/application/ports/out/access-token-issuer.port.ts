import type { StaffRole } from '../../../domain/stay-state-machine';

export const ACCESS_TOKEN_ISSUER_PORT = Symbol('ACCESS_TOKEN_ISSUER_PORT');

export interface AccessTokenClaims {
  readonly subject: string;
  readonly role: StaffRole;
  /** The token stops working when the account moves to another version. */
  readonly sessionVersion: number;
}

export interface IssuedAccessToken {
  readonly accessToken: string;
  readonly expiresInSeconds: number;
}

export interface AccessTokenIssuerPort {
  issue(claims: AccessTokenClaims): Promise<IssuedAccessToken>;
}
