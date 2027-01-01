import { describe, expect, it } from '@jest/globals';
import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { askCredentials } from './first-admin';

/** Types each answer when its question appears, as a person would. */
async function typeAnswers(answers: string[]) {
  const input = new PassThrough();
  const output = new PassThrough();
  const pending = [...answers];
  let shown = '';
  output.on('data', (chunk: Buffer) => {
    shown += chunk.toString();
    if (stripVTControlCharacters(shown).endsWith(': ') && pending.length > 0) {
      const answer = pending.shift();
      setImmediate(() => input.write(answer));
    }
  });
  const result = await askCredentials(input, output).catch((error: unknown) => error);
  return { result, shown };
}

describe('askCredentials', () => {
  it('returns the account without showing the password', async () => {
    const { result, shown } = await typeAnswers(['gerencia\r', 'una clave secreta\r', 'una clave secreta\r']);
    expect(result).toEqual({ username: 'gerencia', password: 'una clave secreta' });
    expect(shown).toContain('Contraseña');
    expect(shown).not.toMatch(/secreta|clave/);
  });

  it('rejects two different passwords without showing them', async () => {
    const { result, shown } = await typeAnswers(['gerencia\r', 'una clave secreta\r', 'otra clave secreta\r']);
    expect(result).toMatchObject({ message: expect.stringContaining('no coinciden') });
    expect(shown).not.toMatch(/secreta/);
  });

  it('stops when it is cancelled with Ctrl+C', async () => {
    const { result } = await typeAnswers(['gerencia\r', 'una clave\x03']);
    expect(result).toMatchObject({ message: expect.stringContaining('Cancelado') });
  });
});
