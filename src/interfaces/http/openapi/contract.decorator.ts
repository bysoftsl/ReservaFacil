import { SetMetadata } from '@nestjs/common';
import type { SchemaName } from './schemas';

export const CONTRACT = Symbol('CONTRACT');

/** What cannot be deduced from the code of an operation. Everything else is completed by `buildOpenApiDocument`. */
export interface OperationContract {
  readonly summary: string;
  readonly description?: string;
  /** Schema of each successful status, or `null` when it has no body. */
  readonly returns: Readonly<Record<number, SchemaName | null>>;
  /** Besides the ones that any operation of its kind can answer. */
  readonly errors?: readonly (403 | 404 | 409 | 422 | 503)[];
  /** Only when the body is not a validated class. */
  readonly body?: SchemaName;
}

export const Contract = (
  summary: string,
  returns: OperationContract['returns'],
  rest: Omit<OperationContract, 'summary' | 'returns'> = {},
) => SetMetadata(CONTRACT, { summary, returns, ...rest } satisfies OperationContract);
