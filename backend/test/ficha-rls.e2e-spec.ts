import { randomUUID } from 'node:crypto';
import { Papel, Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import { apagarClinicas, comoOwner } from './acesso-owner';

// RLS, privilegios, FK, CHECK e triggers de "Pendencia" (item 82) no Postgres real. Tudo em
// SQL cru: a superficie nova e testada no nivel do banco (o modulo `ficha/` e as rotas vem na
// Task 2). A imutabilidade do texto e provada no GRANT DE COLUNA (permissao negada, nao policy):
// o praxis_app so tem UPDATE de "estado" e "concluidoEm"; a maquina de estados (so
// ABERTO -> CONCLUIDO, com concluidoEm) e da trigger pendencia_estado_transicao.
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
let pendenciaA: string;
let pendenciaB: string;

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
  tipo?: string;
  texto?: string;
  dataAlvo?: Date | null;
  estado?: string;
  concluidoEm?: Date | null;
  id?: string;
};

const inserirPendencia = (u: U, alvo: Alvo) =>
  tenant.runComoUsuario(u, (tx) => {
    const dono = alvo.dono ?? u;
    return tx.$executeRaw`INSERT INTO "Pendencia" ("id", "clinicaId", "psicologoId", "pacienteId", "tipo", "textoCifrado", "dataAlvo", "estado", "concluidoEm")
      VALUES (${alvo.id ?? randomUUID()}, ${dono.clinicaId}, ${dono.psicologoId}, ${alvo.pacienteId},
              ${alvo.tipo ?? 'COMBINADO'}, ${alvo.texto ?? 'texto-cifrado-base'},
              ${alvo.dataAlvo ?? null}, ${alvo.estado ?? 'ABERTO'}, ${alvo.concluidoEm ?? null})`;
  });

const verPendencias = (u: U) =>
  tenant.runComoUsuario(
    u,
    (tx) =>
      tx.$queryRaw<
        { id: string }[]
      >`SELECT "id" FROM "Pendencia" ORDER BY "criadoEm" ASC`,
  );

// Estado bruto da linha lido pelo DONO com a flag (vale para qualquer linha da clinica).
const lerPendencia = (u: U, id: string) =>
  comoDono(
    u,
    '1',
    (tx) =>
      tx.$queryRaw<
        {
          tipo: string;
          textoCifrado: string;
          estado: string;
          concluido: boolean;
        }[]
      >`SELECT "tipo", "textoCifrado", "estado", "concluidoEm" IS NOT NULL AS "concluido"
        FROM "Pendencia" WHERE "id" = ${id}`,
  );

const textoDe = (u: U, id: string) =>
  tenant.runComoUsuario(
    u,
    (tx) =>
      tx.$queryRaw<
        { textoCifrado: string }[]
      >`SELECT "textoCifrado" FROM "Pendencia" WHERE "id" = ${id}`,
  );

// UPDATE das colunas vivas, como o app logado (o que a rota de concluir vai fazer na Task 2).
const concluir = (u: U, id: string, comData = true) =>
  tenant.runComoUsuario(
    u,
    (tx) =>
      tx.$executeRaw`UPDATE "Pendencia" SET "estado" = 'CONCLUIDO',
        "concluidoEm" = ${comData ? new Date() : null} WHERE "id" = ${id}`,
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
  psiA = await criarPsicologo(A, 'ficha-psi-a', 'PSICOLOGO');
  psiB = await criarPsicologo(B, 'ficha-psi-b', 'PSICOLOGO');

  pacienteA = await novoPaciente(psiA);
  pacienteB = await novoPaciente(psiB);
  pendenciaA = randomUUID();
  pendenciaB = randomUUID();
  await inserirPendencia(psiA, {
    pacienteId: pacienteA,
    tipo: 'COMBINADO',
    id: pendenciaA,
  });
  await inserirPendencia(psiB, {
    pacienteId: pacienteB,
    tipo: 'PENDENCIA',
    dataAlvo: new Date(Date.UTC(2026, 11, 31)),
    id: pendenciaB,
  });
});

afterAll(async () => {
  await apagarClinicas([A, B]);
  await app.$disconnect();
  await owner.$disconnect();
});

describe('Pendencia: estrutura no banco', () => {
  it('RLS ENABLE + FORCE, policies, triggers, FK RESTRICT, indices e CHECKs como no spec', async () => {
    const t = await owner.$queryRaw<
      { relrowsecurity: boolean; relforcerowsecurity: boolean }[]
    >`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'Pendencia'`;
    expect(t).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);

    const p = await owner.$queryRaw<{ policyname: string }[]>`
      SELECT policyname FROM pg_policies
      WHERE tablename = 'Pendencia' ORDER BY policyname`;
    expect(p.map((x) => x.policyname)).toEqual([
      // pendencia_anonimizar_update (20261231120000): so do dono, so com a flag da funcao
      // de anonimizacao ligada dentro dela (LGPD, item 82).
      'pendencia_anonimizar_update',
      'pendencia_dono_delete',
      'pendencia_dono_select',
      'pendencia_dono_update',
      'pendencia_insert_proprio',
      'pendencia_select_proprio',
      'pendencia_update_estado_proprio',
    ]);

    // A WITH CHECK da insert (revisao da Task 1, migration 20261230120000): so nasce ABERTO
    // sem data. Presa pelo SQL armazenado (forma normalizada do pg_get_expr), nao so pelo nome.
    const insPol = await owner.$queryRaw<{ chk: string }[]>`
      SELECT pg_get_expr(polwithcheck, polrelid) AS chk FROM pg_policy
      WHERE polrelid = '"Pendencia"'::regclass
        AND polname = 'pendencia_insert_proprio'`;
    expect(insPol[0].chk).toContain(`(estado = 'ABERTO'::text)`);
    expect(insPol[0].chk).toContain('("concluidoEm" IS NULL)');

    const trg = await owner.$queryRaw<{ tgname: string }[]>`
      SELECT t.tgname FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relname = 'Pendencia' AND NOT t.tgisinternal
      ORDER BY t.tgname`;
    expect(trg.map((x) => x.tgname)).toEqual([
      'pendencia_estado_transicao',
      'pendencia_paciente_excluido',
    ]);

    const fk = await owner.$queryRaw<
      { conname: string; confdeltype: string }[]
    >`
      SELECT conname, confdeltype FROM pg_constraint
      WHERE conrelid = '"Pendencia"'::regclass AND contype = 'f'`;
    expect(fk).toEqual([
      {
        conname: 'Pendencia_pacienteId_psicologoId_clinicaId_fkey',
        confdeltype: 'r',
      },
    ]);

    const idx = await owner.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes
      WHERE indexname = 'Pendencia_clinicaId_psicologoId_pacienteId_estado_criadoEm_idx'`;
    expect(idx).toHaveLength(1);
    expect(idx[0].indexdef).toContain(
      '("clinicaId", "psicologoId", "pacienteId", estado, "criadoEm")',
    );

    const uk = await owner.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes
      WHERE indexname = 'Pendencia_id_psicologoId_clinicaId_key'`;
    expect(uk).toHaveLength(1);
    expect(uk[0].indexdef).toContain('(id, "psicologoId", "clinicaId")');

    const ck = await owner.$queryRaw<{ conname: string }[]>`
      SELECT conname FROM pg_constraint
      WHERE conrelid = '"Pendencia"'::regclass AND contype = 'c'
      ORDER BY conname`;
    expect(ck.map((x) => x.conname)).toEqual([
      'Pendencia_concluidoEm_check',
      'Pendencia_estado_check',
      'Pendencia_tipo_check',
    ]);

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
      WHERE table_name = 'Pendencia'
        AND column_name IN ('estado', 'dataAlvo', 'concluidoEm')
      ORDER BY column_name`;
    expect(cols).toEqual([
      {
        column_name: 'concluidoEm',
        data_type: 'timestamp without time zone',
        is_nullable: 'YES',
        column_default: null,
      },
      {
        column_name: 'dataAlvo',
        data_type: 'timestamp without time zone',
        is_nullable: 'YES',
        column_default: null,
      },
      {
        column_name: 'estado',
        data_type: 'text',
        is_nullable: 'NO',
        column_default: "'ABERTO'::text",
      },
    ]);
  });

  it('praxis_app: SELECT e INSERT; UPDATE SO nas colunas estado/concluidoEm; sem DELETE', async () => {
    const [g] = await owner.$queryRaw<Record<string, boolean>[]>`
      SELECT
        has_table_privilege('praxis_app', '"Pendencia"', 'SELECT') AS sel,
        has_table_privilege('praxis_app', '"Pendencia"', 'INSERT') AS ins,
        has_table_privilege('praxis_app', '"Pendencia"', 'UPDATE') AS upd,
        has_table_privilege('praxis_app', '"Pendencia"', 'DELETE') AS del,
        has_table_privilege('praxis_app', '"Pendencia"', 'TRUNCATE') AS trunc`;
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
      WHERE table_name = 'Pendencia' AND grantee = 'praxis_app'
        AND privilege_type = 'UPDATE'
      ORDER BY column_name`;
    expect(updCols.map((c) => c.column_name)).toEqual([
      'concluidoEm',
      'estado',
    ]);

    const delCols = await owner.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.column_privileges
      WHERE table_name = 'Pendencia' AND grantee = 'praxis_app'
        AND privilege_type = 'DELETE'`;
    expect(delCols).toEqual([]);
  });
});

describe('Pendencia: isolamento por psicologo', () => {
  it('sem contexto (praxis_app sem set_config) a tabela nova da ZERO linhas', async () => {
    expect(await app.$queryRaw`SELECT "id" FROM "Pendencia"`).toEqual([]);
    // so a clinica, sem psicologo: tambem zero
    expect(
      await tenant.run(
        A,
        (tx) => tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Pendencia"`,
      ),
    ).toHaveLength(0);
  });

  it('cada psicologo ve so a propria; B nao ve a linha de A nem apontando o id', async () => {
    expect((await verPendencias(psiA)).map((x) => x.id)).toEqual([pendenciaA]);
    expect((await verPendencias(psiB)).map((x) => x.id)).toEqual([pendenciaB]);
    expect(
      await tenant.runComoUsuario(
        psiB,
        (tx) =>
          tx.$queryRaw<
            { id: string }[]
          >`SELECT "id" FROM "Pendencia" WHERE "id" = ${pendenciaA}`,
      ),
    ).toEqual([]);
  });

  it('B nao insere no paciente de A: FK barra o psicologoId proprio, policy barra o do dono', async () => {
    await expect(
      inserirPendencia(psiB, { pacienteId: pacienteA }),
    ).rejects.toThrow(/Foreign key/i);
    await expect(
      inserirPendencia(psiB, { dono: psiA, pacienteId: pacienteA }),
    ).rejects.toThrow(/row-level security/i);
  });

  it('B nao conclui linha de A: UPDATE afeta 0 linhas e a linha segue ABERTO', async () => {
    expect(await concluir(psiB, pendenciaA)).toBe(0);
    expect(await lerPendencia(psiA, pendenciaA)).toEqual([
      {
        tipo: 'COMBINADO',
        textoCifrado: 'texto-cifrado-base',
        estado: 'ABERTO',
        concluido: false,
      },
    ]);
  });
});

describe('Pendencia: texto imutavel pelo GRANT DE COLUNA (nao e policy)', () => {
  it('UPDATE em textoCifrado e recusado por PERMISSAO DE COLUNA, com contexto valido e na propria linha', async () => {
    // Contexto do DONO da linha (policy passaria) e a recusa ainda vem do grant: erro de
    // permissao no objeto, NUNCA "row-level security". O texto fica intacto.
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "Pendencia" SET "textoCifrado" = 'texto adulterado' WHERE "id" = ${pendenciaA}`,
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "Pendencia" SET "textoCifrado" = 'x' WHERE "id" = ${pendenciaA}`,
      ),
    ).rejects.not.toThrow(/row-level security/i);
    expect(await textoDe(psiA, pendenciaA)).toEqual([
      { textoCifrado: 'texto-cifrado-base' },
    ]);
  });

  it('UPDATE em tipo (e em qualquer outra coluna morta) tem a mesma negativa', async () => {
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "Pendencia" SET "tipo" = 'PENDENCIA' WHERE "id" = ${pendenciaA}`,
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "Pendencia" SET "dataAlvo" = now() WHERE "id" = ${pendenciaA}`,
      ),
    ).rejects.toThrow(/permission denied/i);
    expect(await lerPendencia(psiA, pendenciaA)).toEqual([
      {
        tipo: 'COMBINADO',
        textoCifrado: 'texto-cifrado-base',
        estado: 'ABERTO',
        concluido: false,
      },
    ]);
  });

  it('UPDATE valido de estado + concluidoEm passa pelos grants e conclui a linha (via app logado)', async () => {
    const id = randomUUID();
    await inserirPendencia(psiA, { pacienteId: pacienteA, id });
    expect(await concluir(psiA, id)).toBe(1);
    expect(await lerPendencia(psiA, id)).toEqual([
      {
        tipo: 'COMBINADO',
        textoCifrado: 'texto-cifrado-base',
        estado: 'CONCLUIDO',
        concluido: true,
      },
    ]);
    // repetir a conclusao: policy USING estado='ABERTO' corta, sem oraculo de "ja concluida"
    expect(await concluir(psiA, id)).toBe(0);
  });
});

describe('Pendencia: maquina de estados (trigger pendencia_estado_transicao)', () => {
  it('ABERTO -> CONCLUIDO sem concluidoEm e barrado pela TRIGGER (ela pega antes do CHECK)', async () => {
    const id = randomUUID();
    await inserirPendencia(psiA, { pacienteId: pacienteA, id });
    // A BEFORE trigger roda antes das CHECKs: a mensagem e a dela, nao "concluidoEm_check".
    await expect(concluir(psiA, id, false)).rejects.toThrow(
      /concluidoEm e obrigatorio/i,
    );
    expect(await lerPendencia(psiA, id)).toEqual([
      {
        tipo: 'COMBINADO',
        textoCifrado: 'texto-cifrado-base',
        estado: 'ABERTO',
        concluido: false,
      },
    ]);
  });

  it('concluidoEm sozinho (sem transicao) nao muda: trigger barra na linha ABERTO', async () => {
    const id = randomUUID();
    await inserirPendencia(psiA, { pacienteId: pacienteA, id });
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "Pendencia" SET "concluidoEm" = now() WHERE "id" = ${id}`,
      ),
    ).rejects.toThrow(/concluidoEm so muda na transicao/i);
  });

  it('CONCLUIDO -> ABERTO: para o app sao 0 linhas (policy); para o dono com flag, a TRIGGER barra', async () => {
    const id = randomUUID();
    await inserirPendencia(psiA, { pacienteId: pacienteA, id });
    expect(await concluir(psiA, id)).toBe(1);

    // App logado: nem chega na trigger (USING estado='ABERTO' nao casa) -> 0 linhas, sem erro.
    expect(
      await tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`UPDATE "Pendencia" SET "estado" = 'ABERTO', "concluidoEm" = NULL WHERE "id" = ${id}`,
      ),
    ).toBe(0);

    // Dono com a flag: a policy dono_update deixa passar e a trigger e a barreira final.
    await expect(
      comoDono(
        psiA,
        '1',
        (tx) =>
          tx.$executeRaw`UPDATE "Pendencia" SET "estado" = 'ABERTO', "concluidoEm" = NULL WHERE "id" = ${id}`,
      ),
    ).rejects.toThrow(/so vale a transicao/i);
    expect(await lerPendencia(psiA, id)).toEqual([
      {
        tipo: 'COMBINADO',
        textoCifrado: 'texto-cifrado-base',
        estado: 'CONCLUIDO',
        concluido: true,
      },
    ]);
  });
});

describe('Pendencia: INSERT nasce so ABERTO (policy) com CHECKs de backstop', () => {
  it('tipo desconhecido (linha coerente) e recusado pelo CHECK de tipo', async () => {
    await expect(
      inserirPendencia(psiA, { pacienteId: pacienteA, tipo: 'FOFOCA' }),
    ).rejects.toThrow(/tipo_check|check constraint/i);
  });

  it('a policy fecha o INSERT em estado: CONCLUIDO+data (o buraco da revisao), CONCLUIDO sem data, estado estranho e ABERTO com data dao row-level security', async () => {
    // A WITH CHECK da pendencia_insert_proprio (migration 20261230120000) roda ANTES dos
    // CHECKs e da trigger (que e de UPDATE): recusa ate o CONCLUIDO+data coerente, que o
    // CHECK bicondicional deixaria passar. Os CHECKs de estado/concluidoEm seguem como
    // backstop (nomes presos no teste estrutural); aqui a recusa e SEMPRE por RLS.
    await expect(
      inserirPendencia(psiA, {
        pacienteId: pacienteA,
        estado: 'CONCLUIDO',
        concluidoEm: new Date(),
      }),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      inserirPendencia(psiA, { pacienteId: pacienteA, estado: 'CONCLUIDO' }),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      inserirPendencia(psiA, { pacienteId: pacienteA, estado: 'PAUSADO' }),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      inserirPendencia(psiA, {
        pacienteId: pacienteA,
        estado: 'ABERTO',
        concluidoEm: new Date(),
      }),
    ).rejects.toThrow(/row-level security/i);
    // regressao: o caminho certo no INSERT (nasce ABERTO, sem data) segue ok
    const id = randomUUID();
    await inserirPendencia(psiA, { pacienteId: pacienteA, id });
    expect(await lerPendencia(psiA, id)).toEqual([
      {
        tipo: 'COMBINADO',
        textoCifrado: 'texto-cifrado-base',
        estado: 'ABERTO',
        concluido: false,
      },
    ]);
  });
});

describe('Pendencia: barreira de paciente anonimizado (trigger compartilhada)', () => {
  it('INSERT em paciente com excluidoEm e barrado pelo gatilho da funcao compartilhada', async () => {
    const p = await novoPaciente(psiA);
    await anonimizar(psiA, p);
    await expect(inserirPendencia(psiA, { pacienteId: p })).rejects.toThrow(
      /Paciente excluido|check constraint/i,
    );
  });
});

describe('Pendencia: policies do dono (praxis_owner)', () => {
  it('dono sem a flag nao ve, nao mexe, nao apaga; com a flag antiga "on" tambem nao', async () => {
    for (const flag of [null, 'on']) {
      expect(
        await comoDono(
          psiA,
          flag,
          (tx) => tx.$queryRaw`SELECT "id" FROM "Pendencia"`,
        ),
      ).toEqual([]);
      expect(
        await comoDono(
          psiA,
          flag,
          (tx) =>
            tx.$executeRaw`UPDATE "Pendencia" SET "estado" = 'CONCLUIDO', "concluidoEm" = now() WHERE "id" = ${pendenciaA}`,
        ),
      ).toBe(0);
      expect(
        await comoDono(
          psiA,
          flag,
          (tx) =>
            tx.$executeRaw`DELETE FROM "Pendencia" WHERE "id" = ${pendenciaA}`,
        ),
      ).toBe(0);
    }
    expect((await verPendencias(psiA)).map((x) => x.id)).toContain(pendenciaA);

    // DELETE pelo APP (praxis_app) nem chega na policy: sem privilegio nenhum de DELETE.
    await expect(
      tenant.runComoUsuario(
        psiA,
        (tx) =>
          tx.$executeRaw`DELETE FROM "Pendencia" WHERE "id" = ${pendenciaA}`,
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  it('dono com app.limpeza_de_teste = 1 ve a clinica, transiciona sob a trigger e apaga; INSERT nao tem policy (RLS)', async () => {
    // Fixture propria: este teste CONCLUI e APAGA a linha, entao nao toca na pendenciaA
    // (outras leituras do arquivo dependem dela ABERTA).
    const id = randomUUID();
    await inserirPendencia(psiA, { pacienteId: pacienteA, id });
    const vistos = await comoDono(
      psiA,
      '1',
      (tx) => tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Pendencia"`,
    );
    expect(vistos.map((x) => x.id)).toContain(id);

    // Nao existe policy de INSERT do dono (o app e quem cria): sem psicologo no contexto,
    // nem insert_proprio casa, e a flag nao abre INSERT -- recusa por RLS.
    await expect(
      comoDono(
        psiA,
        '1',
        (tx) =>
          tx.$executeRaw`INSERT INTO "Pendencia" ("id", "clinicaId", "psicologoId", "pacienteId", "tipo", "textoCifrado")
          VALUES (${randomUUID()}, ${A}, ${psiA.psicologoId}, ${pacienteA}, 'COMBINADO', 'x')`,
      ),
    ).rejects.toThrow(/row-level security/i);

    // Dono com a flag pode concluir (UPDATE dele passa pela MESMA trigger do app).
    expect(
      await comoDono(
        psiA,
        '1',
        (tx) =>
          tx.$executeRaw`UPDATE "Pendencia" SET "estado" = 'CONCLUIDO', "concluidoEm" = now() WHERE "id" = ${id}`,
      ),
    ).toBe(1);

    // Limpeza das suites: dono + flag apagam (e e o que o apagarClinicas faz).
    expect(
      await comoDono(
        psiA,
        '1',
        (tx) => tx.$executeRaw`DELETE FROM "Pendencia" WHERE "id" = ${id}`,
      ),
    ).toBe(1);
    expect((await verPendencias(psiA)).map((x) => x.id)).not.toContain(id);
  });
});
