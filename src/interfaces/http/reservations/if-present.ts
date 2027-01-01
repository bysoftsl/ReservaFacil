import { ValidateIf } from 'class-validator';

/** Optional, but unlike `IsOptional` it does not accept `null`. */
export const IfPresent = () => ValidateIf((_object, value: unknown) => value !== undefined);
