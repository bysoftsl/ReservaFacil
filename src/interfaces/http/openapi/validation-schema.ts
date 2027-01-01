import type { Type } from '@nestjs/common';
import { getMetadataStorage } from 'class-validator';
import type { JsonSchema } from './schemas';

type Validation = ReturnType<ReturnType<typeof getMetadataStorage>['getTargetValidationMetadatas']>[number];

/**
 * JSON Schema of a request, read from the same class-validator decorators that check it, so that the contract cannot
 * say something different. A decorator without an equivalent here is an error, never an omission.
 */
export function schemaOf(dto: Type): JsonSchema & { properties: Record<string, JsonSchema> } {
  const validations = getMetadataStorage().getTargetValidationMetadatas(dto, '', false, false);
  const defaults = new dto() as Record<string, unknown>;
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];

  for (const name of new Set(validations.map(({ propertyName }) => propertyName))) {
    const own = validations.filter(({ propertyName }) => propertyName === name);
    // Conditions say when the other decorators are skipped: that is what makes a property optional or nullable.
    const conditions = own.filter(({ type }) => type === 'conditionalValidation');
    const accepts = (value: null | undefined) =>
      conditions.some(({ constraints }) => !(constraints[0] as Condition)({ [name]: value }, value));
    const rules = own.filter((validation) => !conditions.includes(validation));
    let schema = Object.assign({}, ...rules.map((rule) => ruleSchema(rule, dto))) as JsonSchema;
    if (accepts(null)) {
      if (typeof schema.type !== 'string' || schema.enum) throw new Error(`${dto.name}.${name} cannot be nullable.`);
      schema = { ...schema, type: [schema.type, 'null'] };
    }
    if (defaults[name] !== undefined) schema.default = defaults[name];
    else if (!accepts(undefined)) required.push(name);
    properties[name] = schema;
  }
  return { type: 'object', additionalProperties: false, properties, ...(required.length > 0 ? { required } : {}) };
}

type Condition = (object: object, value: unknown) => boolean;

function ruleSchema({ name, type, constraints, propertyName }: Validation, dto: Type): JsonSchema {
  if (type === 'nestedValidation') {
    return schemaOf(Reflect.getMetadata('design:type', dto.prototype as object, propertyName) as Type);
  }
  const [value] = (constraints ?? []) as unknown[];
  switch (name) {
    case 'isString':
      return { type: 'string' };
    case 'isInt':
      return { type: 'integer' };
    case 'isBoolean':
      return { type: 'boolean' };
    case 'isObject':
      return {};
    case 'min':
      return { minimum: value as number };
    case 'max':
      return { maximum: value as number };
    case 'minLength':
      return { minLength: value as number };
    case 'maxLength':
      return { maxLength: value as number };
    case 'matches':
      return { pattern: (value as RegExp).source };
    case 'isIn':
    case 'isEnum':
      return { type: 'string', enum: Object.values(value as object) as string[] };
    case 'isEmail':
      return { type: 'string', format: 'email' };
    case 'isDateString':
      return { type: 'string', format: 'date' };
    case 'isResourceId':
      return { type: 'string', pattern: '^[1-9]\\d{0,19}$' };
    case 'fitsInBcrypt':
      return { maxLength: 72, description: 'Máximo 72 bytes en UTF-8.' };
    default:
      throw new Error(`The decorator ${name ?? type} of ${dto.name}.${propertyName} has no JSON Schema equivalent.`);
  }
}
