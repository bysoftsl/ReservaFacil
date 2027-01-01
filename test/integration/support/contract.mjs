import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

/** Compares real requests and responses with docs/openapi.json. */
const document = JSON.parse(readFileSync(new URL('../../../docs/openapi.json', import.meta.url), 'utf8'));
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats.default(ajv);
ajv.addSchema({ $id: 'contract', components: document.components });
const validators = new Map();
function check(schema, value, context) {
  if (!validators.has(schema)) {
    const local = JSON.parse(JSON.stringify(schema).replaceAll('"#/components', '"contract#/components'));
    validators.set(schema, ajv.compile(local));
  }
  const validate = validators.get(schema);
  assert.ok(validate(value), `${context}: ${ajv.errorsText(validate.errors)}`);
}

const routes = Object.entries(document.paths)
  .map(([template, operations]) => ({
    operations,
    fixed: !template.includes('{'),
    pattern: new RegExp(`^${template.replace(/\{\w+\}/g, '[^/]+')}$`),
  }))
  .sort((a, b) => Number(b.fixed) - Number(a.fixed));

/** `path` starts at the root of the server; `headers` is a `Headers`; `text`, the body without parsing. */
export function assertContract({ method, path, requestBody, status, headers, text }) {
  const { pathname, searchParams } = new URL(path, 'http://localhost');
  const operation = routes.find(({ pattern }) => pattern.test(pathname))?.operations[method.toLowerCase()];
  const context = `${method} ${path} -> ${status}`;
  assert.match(headers.get('x-request-id') ?? '', UUID_V4, context);
  if (operation === undefined) {
    assert.equal(status, 404, `${context}: the operation is not in the contract`);
    return;
  }

  const declared = operation.responses[status];
  const expected = declared?.$ref ? document.components.responses[declared.$ref.split('/').at(-1)] : declared;
  assert.ok(expected, `${context}: the status is not in the contract: ${text}`);
  for (const [name, { required }] of Object.entries(expected.headers)) {
    if (required) assert.ok(headers.get(name), `${context}: ${name} is missing`);
  }
  const [media, content] = Object.entries(expected.content ?? {})[0] ?? [];
  if (media === undefined) {
    assert.equal(text, '', context);
  } else {
    assert.equal(headers.get('content-type')?.split(';')[0], media, context);
    const body = JSON.parse(text);
    check(content.schema, body, context);
    if (status >= 400) {
      assert.equal(body.status, status, context);
      assert.equal(body.instance, `urn:uuid:${headers.get('x-request-id')}`, context);
    }
  }
  if (status >= 400) return;

  // An accepted request has to be valid for the contract too, or its limits would be wrong.
  const body = operation.requestBody;
  if (body && (requestBody !== undefined || body.required)) {
    check(body.content['application/json'].schema, requestBody, `${context} (request)`);
  }
  const query = operation.parameters.filter((parameter) => parameter.in === 'query');
  for (const name of searchParams.keys()) {
    assert.ok(
      query.some((parameter) => parameter.name === name),
      `${context}: ${name} is not in the contract`,
    );
  }
  for (const { name, required, schema } of query) {
    const value = searchParams.get(name);
    if (value === null) assert.ok(!required, `${context}: ${name} is required`);
    else check(schema, schema.type === 'integer' ? Number(value) : value, `${context} (${name})`);
  }
}
