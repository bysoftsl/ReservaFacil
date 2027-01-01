import { describe, expect, it } from '@jest/globals';
import { areApiDocsEnabled } from './api-docs';

describe('areApiDocsEnabled', () => {
  it.each([
    [{}, true],
    [{ NODE_ENV: 'test' }, true],
    [{ NODE_ENV: 'production' }, false],
    [{ NODE_ENV: 'production', API_DOCS: '' }, false],
    [{ NODE_ENV: 'production', API_DOCS: 'yes' }, false],
    [{ NODE_ENV: 'production', API_DOCS: 'true' }, true],
    [{ API_DOCS: 'false' }, false],
  ])('%j: %s', (env, enabled) => {
    expect(areApiDocsEnabled(env)).toBe(enabled);
  });
});
