import { randomUUID } from 'node:crypto';
import { Papel, Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import { apagarClinicas, comoOwner } from './acesso-owner';

// RLS, privilegios, FK, CHECK e trigger de "SessaoManual" e do campo
// "Psicologo"."retornoDias" (item 81) no Postgres real. Tudo em SQL cru: a superficie nova
// e testada no nivel do banco (o modulo `retornos/` e as rotas vem na Task 2).
if (!process.env.DATABASE_URL_OWNER) {
  throw new Error(
    'DATABASE_URL_OWNER ausente: teste de acesso exige o papel praxis_owner (ver backend/README.md)',
  );
}

// connection_limit=1: toda consulta reusa a MESMA conexao (prova vazamento de contexto).
const url = new URL(process.env.DATABASE_URL!);
url.searchParams.set('connection_limit', '1');
const app = new PrismaClient({ datasources: { db: { url: url.toString() } } });
const owner = new PrismaClient({
  datasources: { db: { url: process.env.DATABASE_URL_OWNER } },
});
const tenant = new TenantPrismaService(app as unknown as PrismaService);

const sufixo = randomUUID().slice(0, 8);
const A = randomUUID();
const B = randomUUID();
type U = { clinicaId: string; psicologoId: string };
let psiA: U;
let psiB: U;
let pacienteA: string;
let pacienteB: string;
let sessaoA: string;
let sessaoB: string;

async function criarPsicologo(clinicaId: string, nome: string, papel: Papel) {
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

const novoPaciente = (u: U) =>
  tenant.runComoUsuario(u, async (tx) => {
    const id = randomUUID();
    await tx.paciente.create({
      data: {
        id,
        clinicaId: u.clinicaId,
        psicologoId: u.psicologoId,
        nomeCifrado: 'x',
      },
    });
    return id;
  });

// INSERT cru como praxis_app, com o contexto do usuario logado. `dono` permite apontar a
// linha para o paciente de outro (o teste espera recusa por FK ou policy).
const inserirSessao = (
  u: U,
  alvo: { dono?: U; pacienteId: string; realizadaEm?: Date; id?: string },
) =>
  tenant.runComoUsuario(u, (tx) => {
    const dono = alvo.dono ?? u;
    return tx.$executeRaw`INSERT INTO "SessaoManual" ("id", "clinicaId", "psicologoId", "pacienteId", "realizadaEm")
      VALUES (${alvo.id ?? randomUUID()}, ${dono.clinicaId}, ${dono.psicologoId}, ${alvo.pacienteId},
              ${alvo.realizadaEm ?? new Date()})`;
  });

const verSessoes = (u: U) =>
  tenant.runComoUsuario(
    u,
    (tx) =>
      tx.$queryRaw<
        { id: string }[]
      >`SELECT "id" FROM "SessaoManual" ORDER BY "realizadaEm" DESC`,
  );

const apagarSessao = (u: U, id: string) =>
  tenant.runComoUsuario(
    u,
    (tx) => tx.$executeRaw`DELETE FROM "SessaoManual" WHERE "id" = ${id}`,
  );

// INSERT em paciente anonimizado: mesmo caminho do app (funcao SECURITY DEFINER, contexto
// do psicologo; sem Documento/GeracaoIa, os tombstones viram mapas vazios).
const anonimizar = (u: U, pacienteId: string) =>
  tenant.runComoUsuario(
    u,
    (tx) =>
      tx.$queryRaw`SELECT anonimizar_paciente(${pacienteId}, '[paciente excluido]', '{}'::jsonb, '{}'::jsonb) AS "excluidoEm"`,
  );

const lerRetornoDias = (u: U) =>
  tenant.runComoUsuario(
    u,
    (tx) =>
      tx.$queryRaw<
        { retornoDias: number }[]
      >`SELECT "retornoDias" FROM "Psicologo" WHERE "id" = ${u.psicologoId}`,
  );

const mudarRetornoDias = (u: U, alvo: { psicologoId: string; dias: number }) =>
  tenant.runComoUsuario(
    u,
    (tx) =>
      tx.$executeRaw`UPDATE "Psicologo" SET "retornoDias" = ${alvo.dias} WHERE "id" = ${alvo.psicologoId}`,
  );

// praxis_owner (dono da tabela) SO no contexto da clinica, com a flag de limpeza opcional.
// Sem psicologoId no contexto: as policies *_proprio (de todos os papeis) nao podem casar, e
// so o que as policies *_dono (flag '1') permitem e que aparece aqui.
const comoDono = <T>(
  u: U,
  flag: string | null,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
) =>
  comoOwner(u.clinicaId, async (tx) => {
    if (flag !== null) {
      await tx.$executeRawUnsafe(
        `SELECT set_config('app.limpeza_de_teste', '${flag}', true)`,
      );
    }
    return fn(tx);
  });

beforeAll(async () => {
  for (const [id, nome] of [
    [A, 'A'],
    [B, 'B'],
  ]) {
    await tenant.run(id, (tx) =>
      tx.clinica.create({ data: { id, nome: `${nome}-${sufixo}` } }),
    );
  }
  psiA = await criarPsicologo(A, 'retorno-psi-a', 'PSICOLOGO');
  psiB = await criarPsicologo(B, 'retorno-psi-b', 'PSICOLOGO');

  pacienteA = await novoPaciente(psiA);
  pacienteB = await novoPaciente(psiB);
  sessaoA = randomUUID();
  sessaoB = randomUUID();
  await inserirSessao(psiA, {
    pacienteId: pacienteA,
    realizadaEm: new Date(Date.now() - 24 * 3600 * 1000),
    id: sessaoA,
  });
  await inserirSessao(psiB, {
    pacienteId: pacienteB,
    realizadaEm: new Date(Date.now() - 24 * 3600 * 1000),
    id: sessaoB,
  });
});

afterAll(async () => {
  await apagarClinicas([A, B]);
  await app.$disconnect();
  await owner.$disconnect();
});

describe('SessaoManual/retornoDias: estrutura no banco', () => {
  it('RLS ENABLE + FORCE, policies, trigger e FK RESTRICT exatamente como no spec', async () => {
    const t = await owner.$queryRaw<
      { relrowsecurity: boolean; relforcerowsecurity: boolean }[]
    >`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'SessaoManual'`;
    expect(t).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);

    const p = await owner.$queryRaw<{ policyname: string }[]>`
      SELECT policyname FROM pg_policies
      WHERE tablename = 'SessaoManual' ORDER BY policyname`;
    expect(p.map((x) => x.policyname)).toEqual([
      'sessao_manual_delete_proprio',
      'sessao_manual_dono_delete',
      'sessao_manual_dono_select',
      'sessao_manual_insert_proprio',
      'sessao_manual_select_proprio',
    ]);

    const trg = await owner.$queryRaw<{ tgname: string }[]>`
      SELECT t.tgname FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relname = 'SessaoManual' AND NOT t.tgisinternal`;
    expect(trg.map((x) => x.tgname)).toEqual([
      'sessao_manual_paciente_excluido',
    ]);

    const fk = await owner.$queryRaw<
      { conname: string; confdeltype: string }[]
    >`
      SELECT conname, confdeltype FROM pg_constraint
      WHERE conrelid = '"SessaoManual"'::regclass AND contype = 'f'`;
    expect(fk).toEqual([
      {
        conname: 'SessaoManual_pacienteId_psicologoId_clinicaId_fkey',
        confdeltype: 'r',
      },
    ]);

    const idx = await owner.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes
      WHERE indexname = 'SessaoManual_clinicaId_psicologoId_pacienteId_realizadaEm_idx'`;
    expect(idx).toHaveLength(1);
    expect(idx[0].indexdef).toContain(
      '("clinicaId", "psicologoId", "pacienteId", "realizadaEm" DESC)',
    );
  });

  it('praxis_app: SELECT, INSERT e DELETE apenas; sem UPDATE nem TRUNCATE', async () => {
    const [g] = await owner.$queryRaw<Record<string, boolean>[]>`
      SELECT
        has_table_privilege('praxis_app', '"SessaoManual"', 'SELECT') AS sel,
        has_table_privilege('praxis_app', '"SessaoManual"', 'INSERT') AS ins,
        has_table_privilege('praxis_app', '"SessaoManual"', 'DELETE') AS del,
        has_table_privilege('praxis_app', '"SessaoManual"', 'UPDATE') AS upd,
        has_table_privilege('praxis_app', '"SessaoManual"', 'TRUNCATE') AS trunc`;
    expect(g).toEqual({
      sel: true,
      ins: true,
      del: true,
      upd: false,
      trunc: false,
    });
    const cols = await owner.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.column_privileges
      WHERE table_name = 'SessaoManual' AND grantee = 'praxis_app'
        AND privilege_type = 'UPDATE'`;
    expect(cols).toEqual([]);
  });

  it('retornoDias: integer NOT NULL default 30, CHECK 7-365 e UPDATE de coluna so para retornoDias', async () => {
    const col = await owner.$queryRaw<
      { column_default: string; is_nullable: string; data_type: string }[]
    >`
      SELECT column_default, is_nullable, data_type FROM information_schema.columns
      WHERE table_name = 'Psicologo' AND column_name = 'retornoDias'`;
    expect(col).toEqual([
      { column_default: '30', is_nullable: 'NO', data_type: 'integer' },
    ]);

    const ck = await owner.$queryRaw<{ conname: string }[]>`
      SELECT conname FROM pg_constraint
      WHERE conrelid = '"Psicologo"'::regclass
        AND conname = 'Psicologo_retornoDias_check'`;
    expect(ck).toEqual([{ conname: 'Psicologo_retornoDias_check' }]);

    // A grant de UPDATE por coluna em Psicologo (lista atual + retornoDias, nada a mais).
    const grants = await owner.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.column_privileges
      WHERE table_name = 'Psicologo' AND grantee = 'praxis_app'
        AND privilege_type = 'UPDATE'
      ORDER BY column_name`;
    expect(grants.map((c) => c.column_name)).toEqual([
      'abordagemPadrao',
      'ativo',
      'desativadoEm',
      'nome',
      'retornoDias',
      'senhaHash',
      'senhaProvisoria',
      'tokenVersao',
    ]);
  });
});

describe('SessaoManual: isolamento por psicologo', () => {
  it('sem contexto (praxis_app sem set_config) as superficies novas dao ZERO linhas; Compromisso segue igual', async () => {
    expect(await app.$queryRaw`SELECT "id" FROM "SessaoManual"`).toEqual([]);
    expect(await app.$queryRaw`SELECT "retornoDias" FROM "Psicologo"`).toEqual(
      [],
    );
    // leitura sem contexto nas tabelas vizinhas nao mudou
    expect(await app.$queryRaw`SELECT "id" FROM "Compromisso"`).toEqual([]);
    // so a clinica, sem psicologo: tambem zero
    expect(await tenant.run(A, verSessoesCtx)).toHaveLength(0);
  });

  it('cada psicologo ve so as proprias sessoes; B nao ve a linha de A nem apontando o id', async () => {
    expect((await verSessoes(psiA)).map((s) => s.id)).toEqual([sessaoA]);
    expect((await verSessoes(psiB)).map((s) => s.id)).toEqual([sessaoB]);
    expect(
      await tenant.runComoUsuario(
        psiB,
        (tx) =>
          tx.$queryRaw<
            { id: string }[]
          >`SELECT "id" FROM "SessaoManual" WHERE "id" = ${sessaoA}`,
      ),
    ).toEqual([]);
  });

  it('B nao insere no paciente de A: FK barra o psicologoId proprio, policy barra o do dono', async () => {
    await expect(
      inserirSessao(psiB, { pacienteId: pacienteA }),
    ).rejects.toThrow(/Foreign key/i);
    await expect(
      inserirSessao(psiB, { dono: psiA, pacienteId: pacienteA }),
    ).rejects.toThrow(/row-level security/i);
  });

  it('B nao apaga linha de A (0 linhas); A apaga a propria e a linha some', async () => {
    expect(await apagarSessao(psiB, sessaoA)).toBe(0);
    expect((await verSessoes(psiA)).map((s) => s.id)).toContain(sessaoA);
    const extra = randomUUID();
    await inserirSessao(psiA, { pacienteId: pacienteA, id: extra });
    expect(await apagarSessao(psiA, extra)).toBe(1);
    expect((await verSessoes(psiA)).map((s) => s.id)).not.toContain(extra);
  });

  it('UPDATE nao existe para o praxis_app (sem privilegio, registro se refaz)', async () => {
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "SessaoManual" SET "realizadaEm" = now() WHERE "id" = ${sessaoA}`,
      ),
    ).rejects.toThrow(/permission denied/i);
  });
});

describe('SessaoManual: barreira de paciente anonimizado (trigger compartilhada)', () => {
  it('INSERT em paciente com excluidoEm e barrado pelo gatilho da funcao compartilhada', async () => {
    const p = await novoPaciente(psiA);
    await anonimizar(psiA, p);
    await expect(inserirSessao(psiA, { pacienteId: p })).rejects.toThrow(
      /Paciente excluido|check constraint/i,
    );
  });
});

describe('Psicologo.retornoDias: default, dono da linha e CHECK', () => {
  it('psicologo novo nasce com 30', async () => {
    expect(await lerRetornoDias(psiA)).toEqual([{ retornoDias: 30 }]);
  });

  it('o proprio muda; colega afeta 0 linhas (policy psicologo_update_proprio)', async () => {
    expect(
      await mudarRetornoDias(psiA, { psicologoId: psiA.psicologoId, dias: 45 }),
    ).toBe(1);
    expect(await lerRetornoDias(psiA)).toEqual([{ retornoDias: 45 }]);
    expect(
      await mudarRetornoDias(psiA, { psicologoId: psiB.psicologoId, dias: 15 }),
    ).toBe(0);
    expect(await lerRetornoDias(psiB)).toEqual([{ retornoDias: 30 }]);
  });

  it('CHECK recusa 6 e 366; aceita os bordos 7 e 365', async () => {
    for (const dias of [6, 366]) {
      await expect(
        mudarRetornoDias(psiA, { psicologoId: psiA.psicologoId, dias }),
      ).rejects.toThrow(/retornoDias_check|check constraint/i);
    }
    for (const dias of [7, 365]) {
      expect(
        await mudarRetornoDias(psiA, { psicologoId: psiA.psicologoId, dias }),
      ).toBe(1);
      expect(await lerRetornoDias(psiA)).toEqual([{ retornoDias: dias }]);
    }
  });
});

describe('SessaoManual: policies do dono (praxis_owner)', () => {
  it('dono sem a flag nao ve nem apaga; com a flag antiga "on" tambem nao', async () => {
    for (const flag of [null, 'on']) {
      expect(
        await comoDono(
          psiA,
          flag,
          (tx) => tx.$queryRaw`SELECT "id" FROM "SessaoManual"`,
        ),
      ).toEqual([]);
      expect(
        await comoDono(
          psiA,
          flag,
          (tx) =>
            tx.$executeRaw`DELETE FROM "SessaoManual" WHERE "id" = ${sessaoA}`,
        ),
      ).toBe(0);
    }
    expect((await verSessoes(psiA)).map((s) => s.id)).toContain(sessaoA);
  });

  it('dono com app.limpeza_de_teste = 1 ve a clinica e apaga; sem dono_insert propria, INSERT e recusado', async () => {
    const vistos = await comoDono(
      psiA,
      '1',
      (tx) => tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "SessaoManual"`,
    );
    expect(vistos.map((s) => s.id)).toContain(sessaoA);

    // Nao existe policy de INSERT do dono (o app e quem cria): sem psicologo no contexto,
    // nem insert_proprio casa, e a flag nao abre INSERT -- recusa por RLS.
    await expect(
      comoDono(
        psiA,
        '1',
        (tx) =>
          tx.$executeRaw`INSERT INTO "SessaoManual" ("id", "clinicaId", "psicologoId", "pacienteId", "realizadaEm")
          VALUES (${randomUUID()}, ${A}, ${psiA.psicologoId}, ${pacienteA}, now())`,
      ),
    ).rejects.toThrow(/row-level security/i);

    expect(
      await comoDono(
        psiA,
        '1',
        (tx) =>
          tx.$executeRaw`DELETE FROM "SessaoManual" WHERE "id" = ${sessaoA}`,
      ),
    ).toBe(1);
    expect((await verSessoes(psiA)).map((s) => s.id)).not.toContain(sessaoA);
  });
});

// leitura so com clinica no contexto (sem psicologo): as policies proprias nao casam.
async function verSessoesCtx(tx: Prisma.TransactionClient) {
  return tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "SessaoManual"`;
}
