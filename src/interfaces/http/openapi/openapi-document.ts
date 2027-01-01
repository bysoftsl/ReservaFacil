import { RequestMethod } from '@nestjs/common';
import type { INestApplication, Type } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { ModulesContainer, Reflector } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { OpenAPIObject } from '@nestjs/swagger';
import type { StaffRole } from '../../../domain/stay-state-machine';
import { PUBLIC_ROUTE, ROUTE_ROLES } from '../../../infrastructure/auth/auth.decorators';
import { CONTRACT } from './contract.decorator';
import type { OperationContract } from './contract.decorator';
import { schemas } from './schemas';
import { schemaOf } from './validation-schema';

type Operation = NonNullable<OpenAPIObject['paths'][string]['get']>;
interface Handler {
  readonly controller: Type;
  readonly name: string;
}

const errorDescriptions = {
  400: 'Solicitud mal formada o con datos inválidos.',
  401: 'Falta un token válido.',
  403: 'La cuenta no tiene permiso para esta operación.',
  404: 'El recurso no existe.',
  409: 'El estado actual no permite la operación.',
  422: 'La solicitud incumple una regla de negocio.',
  500: 'Error interno, sin detalles.',
  503: 'La API no puede usar su base de datos.',
} as const;

const requestIdHeader = {
  'X-Request-Id': {
    description: 'Identificador de la solicitud, generado por la API.',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  },
};

/** The paths come from Nest and the requests from their validation, so only the responses are written by hand. */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const handlers = findHandlers(app);
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('ReservaFácil')
      .setDescription('API de reservas para el personal de un hotel boutique.')
      .setVersion('1')
      .setOpenAPIVersion('3.1.0')
      .addBearerAuth()
      .build(),
    { operationIdFactory, autoTagControllers: false },
  );
  for (const path of Object.values(document.paths)) {
    for (const operation of Object.values(path) as Operation[]) {
      const handler = handlers.get(operation.operationId ?? '');
      if (handler === undefined) throw new Error(`The operation ${operation.operationId} has no handler.`);
      Object.assign(operation, describe(handler));
    }
  }
  // Nest looks for decorators of its own in the classes and leaves their schemas empty.
  document.components = { ...document.components, schemas: schemas as never, responses: errorResponses() };
  return document;
}

function errorResponses() {
  return Object.fromEntries(
    Object.entries(errorDescriptions).map(([status, description]) => [
      `Error${status}`,
      {
        description,
        headers: {
          ...requestIdHeader,
          ...(status === '401' && { 'WWW-Authenticate': { required: true, schema: { type: 'string' } } }),
        },
        content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } },
      },
    ]),
  );
}

function operationIdFactory(controller: string, method: string): string {
  return `${controller.replace(/Controller$/, '')}.${method}`;
}

function findHandlers(app: INestApplication): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  for (const { controllers } of app.get(ModulesContainer).values()) {
    for (const { metatype } of controllers.values()) {
      const controller = metatype as Type;
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = (controller.prototype as Record<string, object>)[name];
        if (Reflect.hasMetadata(METHOD_METADATA, handler)) {
          handlers.set(operationIdFactory(controller.name, name), { controller, name });
        }
      }
    }
  }
  return handlers;
}

function describe({ controller, name }: Handler): Partial<Operation> {
  const handler = (controller.prototype as Record<string, () => unknown>)[name];
  const reflector = new Reflector();
  const contract = reflector.get<OperationContract | undefined>(CONTRACT, handler);
  if (contract === undefined) throw new Error(`${controller.name}.${name} needs @Contract.`);

  const defaultStatus =
    (Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number | undefined) ??
    (Reflect.getMetadata(METHOD_METADATA, handler) === RequestMethod.POST ? 201 : 200);
  if (!(defaultStatus in contract.returns)) throw new Error(`${controller.name}.${name} answers ${defaultStatus}.`);

  const isPublic = reflector.getAllAndOverride<boolean | undefined>(PUBLIC_ROUTE, [handler, controller]) === true;
  const roles = reflector.getAllAndOverride<StaffRole[] | undefined>(ROUTE_ROLES, [handler, controller]) ?? [];
  const params = argumentOf(controller, name, RouteParamtypes.PARAM);
  const query = argumentOf(controller, name, RouteParamtypes.QUERY);
  const body = argumentOf(controller, name, RouteParamtypes.BODY);
  const bodySchema = contract.body ? { $ref: `#/components/schemas/${contract.body}` } : body && schemaOf(body);

  const errors = new Set<keyof typeof errorDescriptions>([...(contract.errors ?? []), 500]);
  if (params || query || bodySchema) errors.add(400);
  if (!isPublic) errors.add(401);
  if (!isPublic && roles.length < 2) errors.add(403);
  if (params) errors.add(404);

  const audience = isPublic ? 'Público.' : `Roles: ${roles.join(' y ')}.`;
  return {
    summary: contract.summary,
    description: [audience, contract.description].filter(Boolean).join(' '),
    security: isPublic ? [] : [{ bearer: [] }],
    parameters: [...(params ? parameters(params, 'path') : []), ...(query ? parameters(query, 'query') : [])] as never,
    ...(bodySchema && {
      requestBody: {
        required: contract.body !== undefined || 'required' in bodySchema,
        content: { 'application/json': { schema: bodySchema as never } },
      },
    }),
    responses: {
      ...Object.fromEntries(
        Object.entries(contract.returns).map(([status, schema]) => [
          status,
          {
            description: contract.summary,
            headers: {
              ...requestIdHeader,
              ...(status === '201' && {
                Location: { description: 'Recurso creado.', required: true, schema: { type: 'string' } },
              }),
            },
            ...(schema !== null && {
              content: { 'application/json': { schema: { $ref: `#/components/schemas/${schema}` } } },
            }),
          },
        ]),
      ),
      ...Object.fromEntries(
        [...errors].sort().map((status) => [status, { $ref: `#/components/responses/Error${status}` }]),
      ),
    },
  };
}

/** The class of the `@Param()`, `@Query()` or `@Body()` of a handler, if it has one. */
function argumentOf(controller: Type, name: string, kind: RouteParamtypes): Type | undefined {
  const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, name) ?? {}) as Record<string, { index: number }>;
  const key = Object.keys(args).find((argument) => argument.startsWith(`${kind}:`));
  if (key === undefined) return undefined;
  const types = Reflect.getMetadata('design:paramtypes', controller.prototype as object, name) as Type[];
  const type = types[args[key].index];
  return (type as unknown) === Object ? undefined : type;
}

function parameters(dto: Type, location: 'path' | 'query') {
  const { properties, required = [] } = schemaOf(dto);
  return Object.entries(properties).map(([name, schema]) => ({
    name,
    in: location,
    required: required.includes(name),
    schema,
  }));
}
