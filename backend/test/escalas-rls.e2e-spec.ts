import { randomUUID } from 'node:crypto';
import { Papel, Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import { apagarClinicas, comoOwner } from './acesso-owner';

// RLS, privilegios, FK, CHECK e triggers de "EscalaAplicacao" (item 83) no Postgres real. Tudo em
// SQL cru: a superficie nova e testada no nivel do banco (o modulo `escalas/` e as rotas vem na
// Task 2). A imutabilidade do conteudo e provada no GRANT DE COLUNA (permissao negada, nao
// policy): o praxis_app so tem UPDATE de "estado" e "invalidadoEm"; a maquina de estados (so
// VIGENTE -> INVALIDADA, com invalidadoEm) e da trigger escala_aplicacao_transicao. O INSERT ja
// nasce gated VIGENTE na propria WITH CHECK (licao da revisao do item 82, integrada na primeira
// migration -- nao havera 2a migration de policy aqui).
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
let escalaA: string;
let escalaB: string;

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
type Alvo = {
  dono?: U;
  pacienteId: string;
  instrumento?: string;
  conteudo?: string;
  aplicadaEm?: Date;
  estado?: string;
  invalidadoEm?: Date | null;
  id?: string;
};

const inserirEscala = (u: U, alvo: Alvo) =>
  tenant.runComoUsuario(u, (tx) => {
    const dono = alvo.dono ?? u;
    return tx.$executeRaw`INSERT INTO "EscalaAplicacao" ("id", "clinicaId", "psicologoId", "pacienteId", "instrumento", "aplicadaEm", "conteudoCifrado", "estado", "invalidadoEm")
      VALUES (${alvo.id ?? randomUUID()}, ${dono.clinicaId}, ${dono.psicologoId}, ${alvo.pacienteId},
              ${alvo.instrumento ?? 'PHQ9'}, ${alvo.aplicadaEm ?? new Date(Date.UTC(2026, 11, 1))},
              ${alvo.conteudo ?? 'cifra-conteudo-base'}, ${alvo.estado ?? 'VIGENTE'},
              ${alvo.invalidadoEm ?? null})`;
  });

const verEscalas = (u: U) =>
  tenant.runComoUsuario(
    u,
    (tx) =>
      tx.$queryRaw<
        { id: string }[]
      >`SELECT "id" FROM "EscalaAplicacao" ORDER BY "criadoEm" ASC`,
  );

// Estado bruto da linha lido pelo DONO com a flag (vale para qualquer linha da clinica).
const lerEscala = (u: U, id: string) =>
  comoDono(
    u,
    '1',
    (tx) =>
      tx.$queryRaw<
        {
          instrumento: string;
          conteudoCifrado: string;
          estado: string;
          invalidado: boolean;
        }[]
      >`SELECT "instrumento", "conteudoCifrado", "estado", "invalidadoEm" IS NOT NULL AS "invalidado"
        FROM "EscalaAplicacao" WHERE "id" = ${id}`,
  );

const conteudoDe = (u: U, id: string) =>
  tenant.runComoUsuario(
    u,
    (tx) =>
      tx.$queryRaw<
        { conteudoCifrado: string }[]
      >`SELECT "conteudoCifrado" FROM "EscalaAplicacao" WHERE "id" = ${id}`,
  );

// UPDATE das colunas vivas, como o app logado (o que a rota de invalidar vai fazer na Task 2).
const invalidar = (u: U, id: string, comData = true) =>
  tenant.runComoUsuario(
    u,
    (tx) =>
      tx.$executeRaw`UPDATE "EscalaAplicacao" SET "estado" = 'INVALIDADA',
        "invalidadoEm" = ${comData ? new Date() : null} WHERE "id" = ${id}`,
  );

// INSERT em paciente anonimizado: mesmo caminho do app (funcao SECURITY DEFINER, contexto
// do psicologo; sem Documento/GeracaoIa, os tombstones viram mapas vazios).
const anonimizar = (u: U, pacienteId: string) =>
  tenant.runComoUsuario(
    u,
    (tx) =>
      tx.$queryRaw`SELECT anonimizar_paciente(${pacienteId}, '[paciente excluido]', '{}'::jsonb, '{}'::jsonb) AS "excluidoEm"`,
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
  psiA = await criarPsicologo(A, 'escala-psi-a', 'PSICOLOGO');
  psiB = await criarPsicologo(B, 'escala-psi-b', 'PSICOLOGO');

  pacienteA = await novoPaciente(psiA);
  pacienteB = await novoPaciente(psiB);
  escalaA = randomUUID();
  escalaB = randomUUID();
  await inserirEscala(psiA, {
    pacienteId: pacienteA,
    instrumento: 'PHQ9',
    id: escalaA,
  });
  await inserirEscala(psiB, {
    pacienteId: pacienteB,
    instrumento: 'GAD7',
    id: escalaB,
  });
});

afterAll(async () => {
  await apagarClinicas([A, B]);
  await app.$disconnect();
  await owner.$disconnect();
});

describe('EscalaAplicacao: estrutura no banco', () => {
  it('RLS ENABLE + FORCE, policies, triggers, FK RESTRICT, indices e CHECKs como no spec', async () => {
    const t = await owner.$queryRaw<
      { relrowsecurity: boolean; relforcerowsecurity: boolean }[]
    >`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'EscalaAplicacao'`;
    expect(t).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);

    const p = await owner.$queryRaw<{ policyname: string }[]>`
      SELECT policyname FROM pg_policies
      WHERE tablename = 'EscalaAplicacao' ORDER BY policyname`;
    expect(p.map((x) => x.policyname)).toEqual([
      // escala_aplicacao_anonimizar_update (20270103120000): so do dono, so com a flag da
      // funcao irma anonimizar_escala (molde exato de pendencia_anonimizar_update em
      // 20261231120000) — a quarta irma da anonimizacao LGPD.
      'escala_aplicacao_anonimizar_update',
      'escala_aplicacao_dono_delete',
      'escala_aplicacao_dono_select',
      'escala_aplicacao_dono_update',
      'escala_aplicacao_insert_proprio',
      'escala_aplicacao_select_proprio',
      'escala_aplicacao_update_estado_proprio',
    ]);

    // A WITH CHECK da insert ja nasce com o gateio de estado (licao da revisao da Task 1 do
    // item 82, migration 20261230120000, integrada direto aqui): so nasce VIGENTE sem data.
    // Presa pelo SQL armazenado (forma normalizada do pg_get_expr), nao so pelo nome.
    const insPol = await owner.$queryRaw<{ chk: string }[]>`
      SELECT pg_get_expr(polwithcheck, polrelid) AS chk FROM pg_policy
      WHERE polrelid = '"EscalaAplicacao"'::regclass
        AND polname = 'escala_aplicacao_insert_proprio'`;
    expect(insPol[0].chk).toContain(`(estado = 'VIGENTE'::text)`);
    expect(insPol[0].chk).toContain('("invalidadoEm" IS NULL)');

    const trg = await owner.$queryRaw<{ tgname: string }[]>`
      SELECT t.tgname FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relname = 'EscalaAplicacao' AND NOT t.tgisinternal
      ORDER BY t.tgname`;
    expect(trg.map((x) => x.tgname)).toEqual([
      'escala_aplicacao_paciente_excluido',
      'escala_aplicacao_transicao',
    ]);

    const fk = await owner.$queryRaw<
      { conname: string; confdeltype: string }[]
    >`
      SELECT conname, confdeltype FROM pg_constraint
      WHERE conrelid = '"EscalaAplicacao"'::regclass AND contype = 'f'`;
    expect(fk).toEqual([
      {
        conname: 'EscalaAplicacao_pacienteId_psicologoId_clinicaId_fkey',
        confdeltype: 'r',
      },
    ]);

    const idx = await owner.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes
      WHERE indexname = 'EscalaAplicacao_clinicaId_psicologoId_pacienteId_instrument_idx'`;
    expect(idx).toHaveLength(1);
    expect(idx[0].indexdef).toContain(
      '("clinicaId", "psicologoId", "pacienteId", instrumento, "aplicadaEm")',
    );

    const uk = await owner.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes
      WHERE indexname = 'EscalaAplicacao_id_psicologoId_clinicaId_key'`;
    expect(uk).toHaveLength(1);
    expect(uk[0].indexdef).toContain('(id, "psicologoId", "clinicaId")');

    const ck = await owner.$queryRaw<{ conname: string }[]>`
      SELECT conname FROM pg_constraint
      WHERE conrelid = '"EscalaAplicacao"'::regclass AND contype = 'c'
      ORDER BY conname`;
    expect(ck.map((x) => x.conname)).toEqual([
      'EscalaAplicacao_estado_check',
      'EscalaAplicacao_instrumento_check',
      'EscalaAplicacao_invalidadoEm_check',
    ]);

    // Os CHECKs de backstop com o TEXTO congelado (forma normalizada do pg_get_constraintdef):
    // instrumento so PHQ9|GAD7 e coerencia bicondicional estado<=>data dos dois lados.
    const ckDef = await owner.$queryRaw<{ def: string }[]>`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = '"EscalaAplicacao"'::regclass
        AND conname = 'EscalaAplicacao_instrumento_check'`;
    expect(ckDef[0].def).toContain(
      `(instrumento = ANY (ARRAY['PHQ9'::text, 'GAD7'::text]))`,
    );
    const ckCoer = await owner.$queryRaw<{ def: string }[]>`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = '"EscalaAplicacao"'::regclass
        AND conname = 'EscalaAplicacao_invalidadoEm_check'`;
    expect(ckCoer[0].def).toContain(
      `((estado = 'INVALIDADA'::text) = ("invalidadoEm" IS NOT NULL))`,
    );

    const cols = await owner.$queryRaw<
      {
        column_name: string;
        data_type: string;
        is_nullable: string;
        column_default: string | null;
      }[]
    >`
      SELECT column_name, data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_name = 'EscalaAplicacao'
        AND column_name IN ('estado', 'invalidadoEm', 'aplicadaEm')
      ORDER BY column_name`;
    expect(cols).toEqual([
      {
        column_name: 'aplicadaEm',
        data_type: 'timestamp without time zone',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'estado',
        data_type: 'text',
        is_nullable: 'NO',
        column_default: "'VIGENTE'::text",
      },
      {
        column_name: 'invalidadoEm',
        data_type: 'timestamp without time zone',
        is_nullable: 'YES',
        column_default: null,
      },
    ]);
  });

  it('praxis_app: SELECT e INSERT; UPDATE SO nas colunas estado/invalidadoEm; sem DELETE', async () => {
    const [g] = await owner.$queryRaw<Record<string, boolean>[]>`
      SELECT
        has_table_privilege('praxis_app', '"EscalaAplicacao"', 'SELECT') AS sel,
        has_table_privilege('praxis_app', '"EscalaAplicacao"', 'INSERT') AS ins,
        has_table_privilege('praxis_app', '"EscalaAplicacao"', 'UPDATE') AS upd,
        has_table_privilege('praxis_app', '"EscalaAplicacao"', 'DELETE') AS del,
        has_table_privilege('praxis_app', '"EscalaAplicacao"', 'TRUNCATE') AS trunc`;
    // UPDATE de tabela inteira e false: o que existe e UPDATE por coluna (lista abaixo).
    expect(g).toEqual({
      sel: true,
      ins: true,
      upd: false,
      del: false,
      trunc: false,
    });

    const updCols = await owner.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.column_privileges
      WHERE table_name = 'EscalaAplicacao' AND grantee = 'praxis_app'
        AND privilege_type = 'UPDATE'
      ORDER BY column_name`;
    expect(updCols.map((c) => c.column_name)).toEqual([
      'estado',
      'invalidadoEm',
    ]);

    const delCols = await owner.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.column_privileges
      WHERE table_name = 'EscalaAplicacao' AND grantee = 'praxis_app'
        AND privilege_type = 'DELETE'`;
    expect(delCols).toEqual([]);
  });
});

describe('EscalaAplicacao: isolamento por psicologo', () => {
  it('sem contexto (praxis_app sem set_config) a tabela nova da ZERO linhas', async () => {
    expect(await app.$queryRaw`SELECT "id" FROM "EscalaAplicacao"`).toEqual([]);
    // so a clinica, sem psicologo: tambem zero
    expect(
      await tenant.run(
        A,
        (tx) =>
          tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "EscalaAplicacao"`,
      ),
    ).toHaveLength(0);
  });

  it('cada psicologo ve so a propria; B nao ve a linha de A nem apontando o id', async () => {
    expect((await verEscalas(psiA)).map((x) => x.id)).toEqual([escalaA]);
    expect((await verEscalas(psiB)).map((x) => x.id)).toEqual([escalaB]);
    expect(
      await tenant.runComoUsuario(
        psiB,
        (tx) =>
          tx.$queryRaw<
            { id: string }[]
          >`SELECT "id" FROM "EscalaAplicacao" WHERE "id" = ${escalaA}`,
      ),
    ).toEqual([]);
  });

  it('B nao insere no paciente de A: FK barra o psicologoId proprio, policy barra o do dono', async () => {
    await expect(
      inserirEscala(psiB, { pacienteId: pacienteA }),
    ).rejects.toThrow(/Foreign key/i);
    await expect(
      inserirEscala(psiB, { dono: psiA, pacienteId: pacienteA }),
    ).rejects.toThrow(/row-level security/i);
  });

  it('B nao invalida linha de A: UPDATE afeta 0 linhas e a linha segue VIGENTE', async () => {
    expect(await invalidar(psiB, escalaA)).toBe(0);
    expect(await lerEscala(psiA, escalaA)).toEqual([
      {
        instrumento: 'PHQ9',
        conteudoCifrado: 'cifra-conteudo-base',
        estado: 'VIGENTE',
        invalidado: false,
      },
    ]);
  });
});

describe('EscalaAplicacao: conteudo imutavel pelo GRANT DE COLUNA (nao e policy)', () => {
  it('UPDATE em conteudoCifrado e recusado por PERMISSAO DE COLUNA, com contexto valido e na propria linha', async () => {
    // Contexto do DONO da linha (policy passaria) e a recusa ainda vem do grant: erro de
    // permissao no objeto, NUNCA "row-level security". O conteudo fica intacto.
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "EscalaAplicacao" SET "conteudoCifrado" = 'conteudo adulterado' WHERE "id" = ${escalaA}`,
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "EscalaAplicacao" SET "conteudoCifrado" = 'x' WHERE "id" = ${escalaA}`,
      ),
    ).rejects.not.toThrow(/row-level security/i);
    expect(await conteudoDe(psiA, escalaA)).toEqual([
      { conteudoCifrado: 'cifra-conteudo-base' },
    ]);
  });

  it('UPDATE em instrumento, aplicadaEm (e em qualquer outra coluna morta) tem a mesma negativa', async () => {
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "EscalaAplicacao" SET "instrumento" = 'GAD7' WHERE "id" = ${escalaA}`,
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "EscalaAplicacao" SET "aplicadaEm" = now() WHERE "id" = ${escalaA}`,
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "EscalaAplicacao" SET "criadoEm" = now() WHERE "id" = ${escalaA}`,
      ),
    ).rejects.toThrow(/permission denied/i);
    expect(await lerEscala(psiA, escalaA)).toEqual([
      {
        instrumento: 'PHQ9',
        conteudoCifrado: 'cifra-conteudo-base',
        estado: 'VIGENTE',
        invalidado: false,
      },
    ]);
  });

  it('UPDATE valido de estado + invalidadoEm passa pelos grants e invalida a linha (via app logado)', async () => {
    const id = randomUUID();
    await inserirEscala(psiA, { pacienteId: pacienteA, id });
    expect(await invalidar(psiA, id)).toBe(1);
    expect(await lerEscala(psiA, id)).toEqual([
      {
        instrumento: 'PHQ9',
        conteudoCifrado: 'cifra-conteudo-base',
        estado: 'INVALIDADA',
        invalidado: true,
      },
    ]);
    // repetir a invalidacao: policy USING estado='VIGENTE' corta, sem oraculo de "ja invalidada"
    expect(await invalidar(psiA, id)).toBe(0);
  });
});

describe('EscalaAplicacao: maquina de estados (trigger escala_aplicacao_transicao)', () => {
  it('VIGENTE -> INVALIDADA sem invalidadoEm e barrado pela TRIGGER (ela pega antes do CHECK)', async () => {
    const id = randomUUID();
    await inserirEscala(psiA, { pacienteId: pacienteA, id });
    // A BEFORE trigger roda antes das CHECKs: a mensagem e a dela, nao "invalidadoEm_check".
    await expect(invalidar(psiA, id, false)).rejects.toThrow(
      /invalidadoEm e obrigatorio/i,
    );
    expect(await lerEscala(psiA, id)).toEqual([
      {
        instrumento: 'PHQ9',
        conteudoCifrado: 'cifra-conteudo-base',
        estado: 'VIGENTE',
        invalidado: false,
      },
    ]);
  });

  it('invalidadoEm sozinho (sem transicao) nao muda: trigger barra na linha VIGENTE', async () => {
    const id = randomUUID();
    await inserirEscala(psiA, { pacienteId: pacienteA, id });
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "EscalaAplicacao" SET "invalidadoEm" = now() WHERE "id" = ${id}`,
      ),
    ).rejects.toThrow(/invalidadoEm so muda na transicao/i);
  });

  it('INVALIDADA -> VIGENTE: para o app sao 0 linhas (policy); para o dono com flag, a TRIGGER barra', async () => {
    const id = randomUUID();
    await inserirEscala(psiA, { pacienteId: pacienteA, id });
    expect(await invalidar(psiA, id)).toBe(1);

    // App logado: nem chega na trigger (USING estado='VIGENTE' nao casa) -> 0 linhas, sem erro.
    expect(
      await tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "EscalaAplicacao" SET "estado" = 'VIGENTE', "invalidadoEm" = NULL WHERE "id" = ${id}`,
      ),
    ).toBe(0);

    // Dono com a flag: a policy dono_update deixa passar e a trigger e a barreira final.
    await expect(
      comoDono(
        psiA,
        '1',
        (tx) =>
          tx.$executeRaw`UPDATE "EscalaAplicacao" SET "estado" = 'VIGENTE', "invalidadoEm" = NULL WHERE "id" = ${id}`,
      ),
    ).rejects.toThrow(/so vale a transicao/i);
    expect(await lerEscala(psiA, id)).toEqual([
      {
        instrumento: 'PHQ9',
        conteudoCifrado: 'cifra-conteudo-base',
        estado: 'INVALIDADA',
        invalidado: true,
      },
    ]);
  });
});

describe('EscalaAplicacao: INSERT nasce so VIGENTE (policy) com CHECKs de backstop', () => {
  it('instrumento desconhecido (linha coerente) e recusado pelo CHECK de instrumento', async () => {
    await expect(
      inserirEscala(psiA, { pacienteId: pacienteA, instrumento: 'ASRS' }),
    ).rejects.toThrow(/instrumento_check|check constraint/i);
  });

  it('a policy fecha o INSERT em estado: INVALIDADA+data (o buraco da forja), INVALIDADA sem data, estado estranho e VIGENTE com data dao row-level security', async () => {
    // A WITH CHECK da escala_aplicacao_insert_proprio ja nasce com o gateio (licao da revisao
    // do item 82): ela roda ANTES dos CHECKs e da trigger (que e de UPDATE) e recusa ate a
    // INVALIDADA+data coerente, que o CHECK bicondicional deixaria passar. Os CHECKs de
    // estado/invalidadoEm seguem como backstop (nomes e textos presos no teste estrutural);
    // aqui a recusa e SEMPRE por RLS.
    await expect(
      inserirEscala(psiA, {
        pacienteId: pacienteA,
        estado: 'INVALIDADA',
        invalidadoEm: new Date(),
      }),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      inserirEscala(psiA, { pacienteId: pacienteA, estado: 'INVALIDADA' }),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      inserirEscala(psiA, { pacienteId: pacienteA, estado: 'RASCUNHO' }),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      inserirEscala(psiA, {
        pacienteId: pacienteA,
        estado: 'VIGENTE',
        invalidadoEm: new Date(),
      }),
    ).rejects.toThrow(/row-level security/i);
    // regressao: o caminho certo no INSERT (nasce VIGENTE, sem data) segue ok
    const id = randomUUID();
    await inserirEscala(psiA, { pacienteId: pacienteA, id });
    expect(await lerEscala(psiA, id)).toEqual([
      {
        instrumento: 'PHQ9',
        conteudoCifrado: 'cifra-conteudo-base',
        estado: 'VIGENTE',
        invalidado: false,
      },
    ]);
  });
});

describe('EscalaAplicacao: barreira de paciente anonimizado (trigger compartilhada)', () => {
  it('INSERT em paciente com excluidoEm e barrado pelo gatilho da funcao compartilhada', async () => {
    const p = await novoPaciente(psiA);
    await anonimizar(psiA, p);
    await expect(inserirEscala(psiA, { pacienteId: p })).rejects.toThrow(
      /Paciente excluido|check constraint/i,
    );
  });
});

describe('EscalaAplicacao: policies do dono (praxis_owner)', () => {
  it('dono sem a flag nao ve, nao mexe, nao apaga; com a flag antiga "on" tambem nao', async () => {
    for (const flag of [null, 'on']) {
      expect(
        await comoDono(
          psiA,
          flag,
          (tx) => tx.$queryRaw`SELECT "id" FROM "EscalaAplicacao"`,
        ),
      ).toEqual([]);
      expect(
        await comoDono(
          psiA,
          flag,
          (tx) =>
            tx.$executeRaw`UPDATE "EscalaAplicacao" SET "estado" = 'INVALIDADA', "invalidadoEm" = now() WHERE "id" = ${escalaA}`,
        ),
      ).toBe(0);
      expect(
        await comoDono(
          psiA,
          flag,
          (tx) =>
            tx.$executeRaw`DELETE FROM "EscalaAplicacao" WHERE "id" = ${escalaA}`,
        ),
      ).toBe(0);
    }
    expect((await verEscalas(psiA)).map((x) => x.id)).toContain(escalaA);

    // DELETE pelo APP (praxis_app) nem chega na policy: sem privilegio nenhum de DELETE.
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`DELETE FROM "EscalaAplicacao" WHERE "id" = ${escalaA}`,
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  it('dono com app.limpeza_de_teste = 1 ve a clinica, transiciona sob a trigger e apaga; INSERT nao tem policy (RLS)', async () => {
    // Fixture propria: este teste INVALIDA e APAGA a linha, entao nao toca na escalaA
    // (outras leituras do arquivo dependem dela VIGENTE).
    const id = randomUUID();
    await inserirEscala(psiA, { pacienteId: pacienteA, id });
    const vistos = await comoDono(
      psiA,
      '1',
      (tx) =>
        tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "EscalaAplicacao"`,
    );
    expect(vistos.map((x) => x.id)).toContain(id);

    // Nao existe policy de INSERT do dono (o app e quem cria): sem psicologo no contexto,
    // nem insert_proprio casa, e a flag nao abre INSERT -- recusa por RLS.
    await expect(
      comoDono(
        psiA,
        '1',
        (tx) =>
          tx.$executeRaw`INSERT INTO "EscalaAplicacao" ("id", "clinicaId", "psicologoId", "pacienteId", "instrumento", "aplicadaEm", "conteudoCifrado")
          VALUES (${randomUUID()}, ${A}, ${psiA.psicologoId}, ${pacienteA}, 'PHQ9', ${new Date(Date.UTC(2026, 11, 1))}, 'x')`,
      ),
    ).rejects.toThrow(/row-level security/i);

    // Dono com a flag pode invalidar (UPDATE dele passa pela MESMA trigger do app).
    expect(
      await comoDono(
        psiA,
        '1',
        (tx) =>
          tx.$executeRaw`UPDATE "EscalaAplicacao" SET "estado" = 'INVALIDADA', "invalidadoEm" = now() WHERE "id" = ${id}`,
      ),
    ).toBe(1);

    // Limpeza das suites: dono + flag apagam (e e o que o apagarClinicas faz).
    expect(
      await comoDono(
        psiA,
        '1',
        (tx) =>
          tx.$executeRaw`DELETE FROM "EscalaAplicacao" WHERE "id" = ${id}`,
      ),
    ).toBe(1);
    expect((await verEscalas(psiA)).map((x) => x.id)).not.toContain(id);
  });
});
