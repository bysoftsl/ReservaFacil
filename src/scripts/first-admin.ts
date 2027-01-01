import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { validate } from 'class-validator';
import type { DataSource } from 'typeorm';
import { insertEvents } from '../infrastructure/persistence/typeorm/audit-change';
import { StaffUser } from '../infrastructure/persistence/typeorm/entities/staff-user.entity';
import { rejectDuplicates } from '../infrastructure/persistence/typeorm/reject-duplicates';
import { BcryptPasswordHasher } from '../infrastructure/security/bcrypt-password-hasher.adapter';
import { CreateStaffAccountDto } from '../interfaces/http/staff/staff-account.dto';

export interface Credentials {
  readonly username: string;
  readonly password: string;
}

/** A reason that can be shown as it is to whoever runs the command. */
export class FirstAdminError extends Error {}

const ALREADY_EXISTS =
  'Ya existe un administrador activo. Usa su cuenta para crear otras con POST /api/v1/usuarios; no se hicieron cambios.';

export async function hasActiveAdmin(dataSource: DataSource): Promise<boolean> {
  return dataSource.getRepository(StaffUser).existsBy({ role: 'administrador', active: true });
}

/** Asks for the account. The password is never shown, and has to be written twice. */
export async function askCredentials(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
): Promise<Credentials> {
  let hidden = false;
  const visibleOutput = new Writable({
    write(chunk: Buffer, _encoding, done) {
      if (!hidden) output.write(chunk);
      done();
    },
  });
  const terminal = createInterface({ input, output: visibleOutput, terminal: true, historySize: 0 });
  const closed = new Promise<never>((_resolve, reject) => {
    terminal.once('close', () => reject(new FirstAdminError('Cancelado; no se hicieron cambios.')));
  });
  const ask = (question: string) => Promise.race([terminal.question(question), closed]);
  const askHidden = async (question: string) => {
    output.write(question);
    hidden = true;
    try {
      return await ask('');
    } finally {
      hidden = false;
      output.write('\n');
    }
  };
  try {
    const username = (await ask('Nombre de usuario: ')).trim();
    const password = await askHidden('Contraseña (mínimo 12 caracteres, no se muestra): ');
    if (password !== (await askHidden('Repite la contraseña: '))) {
      throw new FirstAdminError('Las contraseñas no coinciden; no se hicieron cambios.');
    }
    return { username, password };
  } finally {
    closed.catch(() => undefined);
    terminal.close();
  }
}

/** Creates the account with the rules of the API, only while there is no active administrator. */
export async function createFirstAdmin(dataSource: DataSource, { username, password }: Credentials): Promise<string> {
  const account = Object.assign(new CreateStaffAccountDto(), { username, password, role: 'administrador' as const });
  const errors = await validate(account);
  if (errors.some(({ property }) => property === 'username')) {
    throw new FirstAdminError('El nombre de usuario debe tener entre 1 y 100 caracteres.');
  }
  if (errors.length > 0) {
    throw new FirstAdminError('La contraseña debe tener al menos 12 caracteres y como máximo 72 bytes.');
  }

  const passwordHash = await new BcryptPasswordHasher().hash(password);
  return dataSource.transaction('SERIALIZABLE', async (manager) => {
    const users = manager.getRepository(StaffUser);
    // The locks also cover the rows that do not exist yet, so two simultaneous runs cannot create two accounts.
    const admins = await users.find({
      select: { id: true },
      where: { role: 'administrador', active: true },
      lock: { mode: 'pessimistic_write' },
    });
    if (admins.length > 0) throw new FirstAdminError(ALREADY_EXISTS);
    const { id } = await rejectDuplicates(
      users.save(users.create({ username, passwordHash, role: 'administrador' })),
      'Ya existe una cuenta con ese nombre de usuario; elige otro.',
    );
    await insertEvents(manager, [
      {
        action: 'crear_usuario',
        outcome: 'exitoso',
        // Nobody has signed in yet.
        accountId: null,
        resourceType: 'usuario',
        resourceId: id,
        recordCount: null,
        fields: [],
      },
    ]);
    return id;
  });
}

export async function run(dataSource: DataSource): Promise<void> {
  const { stdin, stdout } = process;
  if (process.argv.length > 2) {
    throw new FirstAdminError('Este comando no admite argumentos: los datos se piden al ejecutarlo.');
  }
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new FirstAdminError('Ejecuta este comando en una terminal interactiva.');
  }
  await dataSource.initialize();
  try {
    if (await hasActiveAdmin(dataSource)) throw new FirstAdminError(ALREADY_EXISTS);
    const { database, host } = dataSource.options as { database: string; host: string };
    stdout.write(`Se creará el primer administrador en la base '${database}' de ${host}.\n`);
    const credentials = await askCredentials(stdin, stdout);
    const id = await createFirstAdmin(dataSource, credentials);
    stdout.write(`Administrador '${credentials.username}' creado (id=${id}). Ya puede iniciar sesión.\n`);
  } finally {
    await dataSource.destroy();
  }
}
