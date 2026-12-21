import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import { apagarClinicas } from './acesso-owner';

// RLS e grants da outbox de e-mail, direto no banco como praxis_app (e praxis_owner para a limpeza).
if (!process.env.DATABASE_URL_OWNER)
  throw new Error('DATABASE_URL_OWNER ausente');
const url = new URL(process.env.DATABASE_URL!);
url.searchParams.set('connection_limit', '1');
const app = new PrismaClient({ datasources: { db: { url: url.toString() } } });
const owner = new PrismaClient({
  datasources: { db: { url: process.env.DATABASE_URL_OWNER } },
});
const tenant = new TenantPrismaService(app as unknown as PrismaService);
const A = randomUUID();
const B = randomUUID();
const sufixo = randomUUID().slice(0, 8);
const idA = randomUUID();

const dadosLinha = (id: string, clinicaId: string, extra: object = {}) => ({
  id,
  clinicaId,
  origem: 'TESTE',
  destinatarioCifrado: 'v1.falso',
  destinatarioMascara: 'a***@b***.com',
  assuntoCifrado: 'v1.falso',
  corpoCifrado: 'v1.falso',
  ...extra,
});

beforeAll(async () => {
  await tenant.run(A, (tx) =>
    tx.clinica.create({ data: { id: A, nome: `A-${sufixo}` } }),
  );
  await tenant.run(B, (tx) =>
    tx.clinica.create({ data: { id: B, nome: `B-${sufixo}` } }),
  );
  await tenant.run(A, (tx) =>
    tx.mensagemEmail.create({ data: dadosLinha(idA, A) }),
  );
});
afterAll(async () => {
  await apagarClinicas([A, B]);
  await app.$disconnect();
  await owner.$disconnect();
});

const linhasVistasPor = (clinicaId: string) =>
  tenant.run(clinicaId, (tx) =>
    tx.mensagemEmail.findMany({ select: { id: true } }),
  );

describe('MensagemEmail: RLS e grants', () => {
  it('RLS ENABLE + FORCE', async () => {
    const [flags] = await owner.$queryRaw<
      { relrowsecurity: boolean; relforcerowsecurity: boolean }[]
    >`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'MensagemEmail'`;
    expect(flags).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });

  it('a clinica ve a propria linha; outra clinica e sem contexto nao veem nada', async () => {
    expect(await linhasVistasPor(A)).toEqual([{ id: idA }]);
    expect(await linhasVistasPor(B)).toEqual([]);
    expect(await app.$queryRaw`SELECT id FROM "MensagemEmail"`).toEqual([]);
  });

  it('outra clinica nao altera estado nem conteudo da linha (0 linhas afetadas)', async () => {
    const r = await tenant.run(B, (tx) =>
      tx.mensagemEmail.updateMany({
        where: { id: idA },
        data: { estado: 'FALHA', ultimoErro: 'x' },
      }),
    );
    expect(r.count).toBe(0);
    const [linha] = await tenant.run(A, (tx) =>
      tx.mensagemEmail.findMany({ where: { id: idA } }),
    );
    expect(linha).toMatchObject({ estado: 'FILA', ultimoErro: null });
  });

  it('nao insere linha de outra clinica nem ja ENVIADA nem com tentativas', async () => {
    await expect(
      tenant.run(B, (tx) =>
        tx.mensagemEmail.create({ data: dadosLinha(randomUUID(), A) }),
      ),
    ).rejects.toThrow();
    await expect(
      tenant.run(A, (tx) =>
        tx.mensagemEmail.create({
          data: dadosLinha(randomUUID(), A, { estado: 'ENVIADA' }),
        }),
      ),
    ).rejects.toThrow();
    await expect(
      tenant.run(A, (tx) =>
        tx.mensagemEmail.create({
          data: dadosLinha(randomUUID(), A, { tentativas: 3 }),
        }),
      ),
    ).rejects.toThrow();
  });

  it('praxis_app atualiza so a maquina de estados: conteudo, mascara e clinica sao imutaveis; sem DELETE', async () => {
    const atualizar = (data: object) =>
      tenant.run(A, (tx) =>
        tx.mensagemEmail.update({ where: { id: idA }, data }),
      );
    for (const data of [
      { corpoCifrado: 'v1.outro' },
      { assuntoCifrado: 'v1.outro' },
      { destinatarioCifrado: 'v1.outro' },
      { destinatarioMascara: 'x' },
      { clinicaId: B },
    ]) {
      await expect(atualizar(data)).rejects.toThrow();
    }
    await expect(
      tenant.run(A, (tx) => tx.mensagemEmail.delete({ where: { id: idA } })),
    ).rejects.toThrow();
    await expect(
      atualizar({ estado: 'FALHA', tentativas: 1, ultimoErro: 'resend 429' }),
    ).resolves.toMatchObject({ estado: 'FALHA', tentativas: 1 });
  });

  it('estado fora da lista e origem desconhecida sao barrados pelo CHECK', async () => {
    await expect(
      tenant.run(A, (tx) =>
        tx.mensagemEmail.update({
          where: { id: idA },
          data: { estado: 'QUALQUER' },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      tenant.run(A, (tx) =>
        tx.mensagemEmail.create({
          data: dadosLinha(randomUUID(), A, { origem: 'PACIENTE' }),
        }),
      ),
    ).rejects.toThrow();
  });

  it('nenhum privilegio para PUBLIC; praxis_app so SELECT e INSERT na tabela', async () => {
    const concedidos = await owner.$queryRaw<
      { grantee: string; privilege_type: string }[]
    >`SELECT grantee, privilege_type FROM information_schema.role_table_grants WHERE table_name = 'MensagemEmail' AND grantee <> 'praxis_owner' ORDER BY 1, 2`;
    expect(concedidos).toEqual([
      { grantee: 'praxis_app', privilege_type: 'INSERT' },
      { grantee: 'praxis_app', privilege_type: 'SELECT' },
    ]);
  });
});
