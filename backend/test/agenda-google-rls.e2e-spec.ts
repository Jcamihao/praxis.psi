import { randomUUID } from 'node:crypto';
import { Papel, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import { apagarClinicas } from './acesso-owner';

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
type U = { clinicaId: string; psicologoId: string };
let adminA: U;
let psiA: U;
let psiB: U;
let pacienteA: string;
let pacienteColega: string;

async function psicologo(
  clinicaId: string,
  nome: string,
  papel: Papel,
): Promise<U> {
  const p = await tenant.run(clinicaId, (tx) =>
    tx.psicologo.create({
      data: {
        clinicaId,
        nome,
        papel,
        email: `${nome}-${sufixo}@teste.local`,
        senhaHash: 'x',
        abordagemPadrao: 'TCC',
        senhaProvisoria: papel === 'PSICOLOGO',
      },
    }),
  );
  return { clinicaId, psicologoId: p.id };
}
async function paciente(u: U) {
  const id = randomUUID();
  await tenant.runComoUsuario(u, (tx) =>
    tx.paciente.create({
      data: {
        id,
        clinicaId: u.clinicaId,
        psicologoId: u.psicologoId,
        nomeCifrado: 'falso',
      },
    }),
  );
  return id;
}

beforeAll(async () => {
  await tenant.run(A, (tx) =>
    tx.clinica.create({ data: { id: A, nome: `A-${sufixo}` } }),
  );
  await tenant.run(B, (tx) =>
    tx.clinica.create({ data: { id: B, nome: `B-${sufixo}` } }),
  );
  adminA = await psicologo(A, 'admin-agenda', 'ADMIN');
  psiA = await psicologo(A, 'psi-agenda', 'PSICOLOGO');
  psiB = await psicologo(B, 'psi-agenda-b', 'PSICOLOGO');
  pacienteA = await paciente(psiA);
  pacienteColega = await paciente(adminA);
});
afterAll(async () => {
  await apagarClinicas([A, B]);
  await app.$disconnect();
  await owner.$disconnect();
});

const google = (u: U) =>
  tenant.runComoUsuario(u, (tx) =>
    tx.integracaoGoogle.findMany({ select: { id: true } }),
  );
const compromissos = (u: U) =>
  tenant.runComoUsuario(u, (tx) =>
    tx.compromisso.findMany({ select: { id: true } }),
  );

describe('agenda Google: isolamento e grants', () => {
  let integrationId: string;
  let compromissoId: string;
  beforeAll(async () => {
    integrationId = randomUUID();
    compromissoId = randomUUID();
    await tenant.runComoUsuario(psiA, async (tx) => {
      await tx.integracaoGoogle.create({
        data: {
          id: integrationId,
          clinicaId: A,
          psicologoId: psiA.psicologoId,
          tipoConta: 'PESSOAL',
          refreshTokenCifrado: 'v1.k1.falso.falso.falso',
          conectadoEm: new Date(),
        },
      });
      await tx.compromisso.create({
        data: {
          id: compromissoId,
          clinicaId: A,
          psicologoId: psiA.psicologoId,
          pacienteId: pacienteA,
          integracaoId: integrationId,
          inicio: new Date('2027-01-01T10:00:00Z'),
          fim: new Date('2027-01-01T10:50:00Z'),
          modalidade: 'REMOTA',
          googleEventId: 'eventoid',
          sincronizacao: 'PENDENTE',
          atualizadoEm: new Date(),
        },
      });
      await tx.compromisso.update({
        where: { id: compromissoId },
        data: { sincronizacao: 'SINCRONIZADO' },
      });
    });
  });

  it('ambas tabelas têm RLS ENABLE + FORCE e políticas do app filtram o psicólogo', async () => {
    for (const table of ['IntegracaoGoogle', 'Compromisso']) {
      const [flags] = await owner.$queryRaw<
        { relrowsecurity: boolean; relforcerowsecurity: boolean }[]
      >`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = ${table}`;
      expect(flags).toEqual({
        relrowsecurity: true,
        relforcerowsecurity: true,
      });
    }
    expect(await google(psiA)).toEqual([{ id: integrationId }]);
    expect(await google(adminA)).toEqual([]);
    expect(await google(psiB)).toEqual([]);
    expect(await compromissos(psiA)).toEqual([{ id: compromissoId }]);
    expect(await compromissos(adminA)).toEqual([]);
    expect(await compromissos(psiB)).toEqual([]);
    expect(await app.$queryRaw`SELECT id FROM "IntegracaoGoogle"`).toEqual([]);
    expect(await app.$queryRaw`SELECT id FROM "Compromisso"`).toEqual([]);
  });

  it('praxis_app não altera token cifrado, não apaga e não insere dono cruzado', async () => {
    await expect(
      tenant.runComoUsuario(psiA, (tx) =>
        tx.integracaoGoogle.update({
          where: { id: integrationId },
          data: { refreshTokenCifrado: 'alterado' },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      tenant.runComoUsuario(psiA, (tx) =>
        tx.integracaoGoogle.delete({ where: { id: integrationId } }),
      ),
    ).rejects.toThrow();
    await expect(
      tenant.runComoUsuario(psiA, (tx) =>
        tx.compromisso.create({
          data: {
            id: randomUUID(),
            clinicaId: A,
            psicologoId: psiA.psicologoId,
            pacienteId: pacienteColega,
            inicio: new Date('2027-02-01T10:00:00Z'),
            fim: new Date('2027-02-01T11:00:00Z'),
            modalidade: 'PRESENCIAL',
            atualizadoEm: new Date(),
          },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      tenant.runComoUsuario(psiA, (tx) =>
        tx.compromisso.delete({ where: { id: compromissoId } }),
      ),
    ).rejects.toThrow();
  });

  it('grants barram troca de integração e RLS barra alteração de compromisso alheio', async () => {
    await expect(
      tenant.runComoUsuario(psiA, (tx) =>
        tx.compromisso.update({
          where: { id: compromissoId },
          data: { integracaoId: randomUUID() },
        }),
      ),
    ).rejects.toThrow();
    const alteradas = await tenant.runComoUsuario(adminA, (tx) =>
      tx.compromisso.updateMany({
        where: {
          id: compromissoId,
          clinicaId: A,
          psicologoId: adminA.psicologoId,
        },
        data: { inicio: new Date('2027-01-01T09:00:00Z') },
      }),
    );
    expect(alteradas.count).toBe(0);
    const [linha] = await tenant.runComoUsuario(psiA, (tx) =>
      tx.compromisso.findMany({ where: { id: compromissoId } }),
    );
    expect(linha.inicio.toISOString()).toBe('2027-01-01T10:00:00.000Z');
  });
});
