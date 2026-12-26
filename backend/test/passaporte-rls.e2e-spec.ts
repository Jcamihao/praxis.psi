import { randomUUID } from 'node:crypto';
import { Papel, Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import {
  gerarToken,
  hashToken,
} from '../src/convite-consentimento/convite.token';
import { apagarClinicas, comoOwner } from './acesso-owner';

// RLS, privilegios, FK, CHECK, trigger e fluxo publico por hash de "PassaporteConvite" e
// "PassaporteResposta" (item 80) no Postgres real.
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
let adminA: U;
let psiA: U;
let psiB: U;
let pacienteBaseA: string;
let pacienteBaseB: string;
let hashBaseA: string;
let conviteBaseA: string;
let conviteBaseB: string;
let respostaBaseA: string;
let respostaBaseB: string;

const MAIS_7_DIAS = () => new Date(Date.now() + 7 * 24 * 3600 * 1000);

// Tokens nunca vao para o banco: so o SHA-256 (hashToken) e persistido.
const novoHash = () => hashToken(gerarToken());

const CIFRADOS = {
  comoEstaCifrado: 'v1.k1.a.b.c',
  sonoCifrado: 'v1.k1.a.b.c',
  apetiteCifrado: 'v1.k1.a.b.c',
  trazerCifrado: 'v1.k1.a.b.c',
  semanaCifrado: 'v1.k1.a.b.c',
};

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

const criarConvite = (
  u: U,
  alvo: {
    dono?: U;
    pacienteId: string;
    tokenHash?: string;
    estado?: string;
    expiraEm?: Date;
    usadoEm?: Date;
  },
) =>
  tenant.runComoUsuario(u, async (tx) => {
    const dono = alvo.dono ?? u;
    const c = await tx.passaporteConvite.create({
      data: {
        clinicaId: dono.clinicaId,
        psicologoId: dono.psicologoId,
        pacienteId: alvo.pacienteId,
        tokenHash: alvo.tokenHash ?? novoHash(),
        expiraEm: alvo.expiraEm ?? MAIS_7_DIAS(),
        ...(alvo.estado ? { estado: alvo.estado } : {}),
        ...(alvo.usadoEm ? { usadoEm: alvo.usadoEm } : {}),
      },
    });
    return c.id;
  });

const verConvites = (u: U) =>
  tenant.runComoUsuario(u, (tx) =>
    tx.passaporteConvite.findMany({ select: { id: true } }),
  );

const verRespostas = (u: U) =>
  tenant.runComoUsuario(u, (tx) =>
    tx.passaporteResposta.findMany({ select: { id: true } }),
  );

const sql = (u: U, texto: string) =>
  tenant.runComoUsuario(u, (tx) => tx.$executeRawUnsafe(texto));

// Como praxis_owner (dono), com o contexto do usuario.
const sqlDono = (u: U, texto: string) =>
  comoOwner(u.clinicaId, (tx) => tx.$executeRawUnsafe(texto), {
    psicologoId: u.psicologoId,
  });

const sqlDonoComFlag = (u: U, flag: string, texto: string) =>
  comoOwner(
    u.clinicaId,
    async (tx) => {
      await tx.$executeRawUnsafe(
        `SELECT set_config('app.limpeza_de_teste', '${flag}', true)`,
      );
      return tx.$executeRawUnsafe(texto);
    },
    { psicologoId: u.psicologoId },
  );

// Fluxo publico: so o hash no contexto (sem clinica nem psicologo).
const comHash = <T>(
  hash: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
) => tenant.runPassaporte(hash, (tx) => fn(tx));

const marcarUsado = (hash: string) =>
  comHash(hash, (tx) =>
    tx.passaporteConvite.updateMany({
      where: { tokenHash: hash },
      data: { estado: 'USADO', usadoEm: new Date() },
    }),
  );

const criarResposta = async (
  u: U,
  pacienteId: string,
  conviteId: string,
  hash: string,
) => {
  const id = randomUUID();
  await tenant.runPassaporte(hash, async (tx, assumirDono) => {
    await assumirDono(u);
    await tx.passaporteResposta.create({
      data: {
        id,
        clinicaId: u.clinicaId,
        psicologoId: u.psicologoId,
        pacienteId,
        conviteId,
        ...CIFRADOS,
        respondidoEm: new Date(),
      },
    });
  });
  return id;
};

// Paciente novo + convite PENDENTE + vira USADO pelo hash (prepara o INSERT da resposta).
const conviteUsado = async (u: U) => {
  const pacienteId = await novoPaciente(u);
  const hash = novoHash();
  const conviteId = await criarConvite(u, { pacienteId, tokenHash: hash });
  await marcarUsado(hash);
  return { pacienteId, conviteId, hash };
};

beforeAll(async () => {
  for (const [id, nome] of [
    [A, 'A'],
    [B, 'B'],
  ]) {
    await tenant.run(id, (tx) =>
      tx.clinica.create({ data: { id, nome: `${nome}-${sufixo}` } }),
    );
  }
  adminA = await criarPsicologo(A, 'pass-admin-a', 'ADMIN');
  psiA = await criarPsicologo(A, 'pass-psi-a', 'PSICOLOGO');
  psiB = await criarPsicologo(B, 'pass-psi-b', 'PSICOLOGO');

  pacienteBaseA = await novoPaciente(psiA);
  pacienteBaseB = await novoPaciente(psiB);
  hashBaseA = novoHash();
  const hashBaseB = novoHash();
  conviteBaseA = await criarConvite(psiA, {
    pacienteId: pacienteBaseA,
    tokenHash: hashBaseA,
  });
  conviteBaseB = await criarConvite(psiB, {
    pacienteId: pacienteBaseB,
    tokenHash: hashBaseB,
  });
  await marcarUsado(hashBaseA);
  await marcarUsado(hashBaseB);
  respostaBaseA = await criarResposta(
    psiA,
    pacienteBaseA,
    conviteBaseA,
    hashBaseA,
  );
  respostaBaseB = await criarResposta(
    psiB,
    pacienteBaseB,
    conviteBaseB,
    hashBaseB,
  );
});

afterAll(async () => {
  await apagarClinicas([A, B]);
  await app.$disconnect();
  await owner.$disconnect();
});

describe('PassaporteConvite/PassaporteResposta: estrutura no banco', () => {
  it('RLS ENABLE + FORCE nas duas tabelas, policies e triggers esperados', async () => {
    const t = await owner.$queryRaw<
      { relname: string; rls: boolean; force: boolean }[]
    >`
      SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS force
      FROM pg_class WHERE relname IN ('PassaporteConvite', 'PassaporteResposta')
      ORDER BY relname`;
    expect(t).toEqual([
      { relname: 'PassaporteConvite', rls: true, force: true },
      { relname: 'PassaporteResposta', rls: true, force: true },
    ]);

    const pc = await owner.$queryRaw<{ policyname: string }[]>`
      SELECT policyname FROM pg_policies
      WHERE tablename = 'PassaporteConvite' ORDER BY policyname`;
    expect(pc.map((x) => x.policyname)).toEqual([
      'passaporte_convite_cancelar_proprio',
      'passaporte_convite_dono_delete',
      'passaporte_convite_dono_insert',
      'passaporte_convite_dono_select',
      'passaporte_convite_dono_update',
      'passaporte_convite_insert_proprio',
      'passaporte_convite_por_token_select',
      'passaporte_convite_por_token_update',
      'passaporte_convite_select_proprio',
    ]);

    const pr = await owner.$queryRaw<
      { policyname: string; permissive: string }[]
    >`
      SELECT policyname, permissive FROM pg_policies
      WHERE tablename = 'PassaporteResposta' ORDER BY policyname`;
    expect(pr).toEqual([
      {
        policyname: 'passaporte_resposta_dono_delete',
        permissive: 'PERMISSIVE',
      },
      {
        policyname: 'passaporte_resposta_dono_select',
        permissive: 'PERMISSIVE',
      },
      {
        policyname: 'passaporte_resposta_dono_update',
        permissive: 'PERMISSIVE',
      },
      {
        policyname: 'passaporte_resposta_origem_paciente',
        permissive: 'RESTRICTIVE',
      },
      { policyname: 'psicologo_proprio', permissive: 'PERMISSIVE' },
    ]);

    const g = await owner.$queryRaw<{ relname: string; tgname: string }[]>`
      SELECT c.relname, t.tgname FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relname IN ('PassaporteConvite', 'PassaporteResposta')
        AND NOT t.tgisinternal
      ORDER BY c.relname, t.tgname`;
    expect(g.map((x) => `${x.relname}:${x.tgname}`)).toEqual([
      'PassaporteConvite:passaporte_convite_barreira',
      'PassaporteResposta:passaporte_resposta_barreira',
      'PassaporteResposta:passaporte_resposta_barreira_truncate',
    ]);

    const fkCascade = await owner.$queryRaw<{ conname: string }[]>`
      SELECT conname FROM pg_constraint
      WHERE conrelid IN ('"PassaporteConvite"'::regclass, '"PassaporteResposta"'::regclass)
        AND contype = 'f' AND confdeltype = 'c'`;
    expect(fkCascade).toEqual([]);
  });

  it('CHECKs, unique parcial e indices existem com os nomes esperados', async () => {
    const k = await owner.$queryRaw<{ relname: string; conname: string }[]>`
      SELECT c.relname, con.conname FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      WHERE c.relname IN ('PassaporteConvite', 'PassaporteResposta')
        AND con.contype = 'c'
      ORDER BY c.relname, con.conname`;
    expect(k.map((x) => `${x.relname}:${x.conname}`)).toEqual([
      'PassaporteConvite:PassaporteConvite_estado_check',
      'PassaporteConvite:PassaporteConvite_tokenHash_check',
      'PassaporteConvite:PassaporteConvite_usadoEm_check',
    ]);

    const u = await owner.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes
      WHERE indexname = 'PassaporteConvite_um_pendente_por_paciente'`;
    expect(u).toHaveLength(1);
    expect(u[0].indexdef).toContain('("pacienteId", "psicologoId")');
    expect(u[0].indexdef).toContain(`'PENDENTE'`);
  });

  it('praxis_app: SELECT e INSERT apenas; convite UPDATE so em estado/usadoEm; sem DELETE', async () => {
    const [g] = await owner.$queryRaw<Record<string, boolean>[]>`
      SELECT
        has_table_privilege('praxis_app', '"PassaporteConvite"', 'SELECT') AS conv_sel,
        has_table_privilege('praxis_app', '"PassaporteConvite"', 'INSERT') AS conv_ins,
        has_table_privilege('praxis_app', '"PassaporteConvite"', 'UPDATE') AS conv_upd,
        has_table_privilege('praxis_app', '"PassaporteConvite"', 'DELETE') AS conv_del,
        has_table_privilege('praxis_app', '"PassaporteConvite"', 'TRUNCATE') AS conv_trunc,
        has_table_privilege('praxis_app', '"PassaporteResposta"', 'SELECT') AS resp_sel,
        has_table_privilege('praxis_app', '"PassaporteResposta"', 'INSERT') AS resp_ins,
        has_table_privilege('praxis_app', '"PassaporteResposta"', 'UPDATE') AS resp_upd,
        has_table_privilege('praxis_app', '"PassaporteResposta"', 'DELETE') AS resp_del,
        has_table_privilege('praxis_app', '"PassaporteResposta"', 'TRUNCATE') AS resp_trunc`;
    expect(g).toEqual({
      conv_sel: true,
      conv_ins: true,
      conv_upd: false,
      conv_del: false,
      conv_trunc: false,
      resp_sel: true,
      resp_ins: true,
      resp_upd: false,
      resp_del: false,
      resp_trunc: false,
    });
    const cols = await owner.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.column_privileges
      WHERE table_name = 'PassaporteConvite' AND grantee = 'praxis_app'
        AND privilege_type = 'UPDATE'
      ORDER BY column_name`;
    expect(cols.map((c) => c.column_name)).toEqual(['estado', 'usadoEm']);
    const respCols = await owner.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.column_privileges
      WHERE table_name = 'PassaporteResposta' AND grantee = 'praxis_app'
        AND privilege_type = 'UPDATE'
      ORDER BY column_name`;
    expect(respCols).toEqual([]);
  });
});

describe('PassaporteConvite/PassaporteResposta: isolamento por psicologo', () => {
  it('sem contexto (praxis_app sem set_config) as duas tabelas dao ZERO linhas', async () => {
    expect(await app.$queryRaw`SELECT id FROM "PassaporteConvite"`).toEqual([]);
    expect(await app.$queryRaw`SELECT id FROM "PassaporteResposta"`).toEqual(
      [],
    );
    // so a clinica, sem psicologo: tambem zero
    expect(
      await tenant.run(A, async (tx) => ({
        convites: (
          await tx.passaporteConvite.findMany({ select: { id: true } })
        ).length,
        respostas: (
          await tx.passaporteResposta.findMany({ select: { id: true } })
        ).length,
      })),
    ).toEqual({ convites: 0, respostas: 0 });
  });

  it('cada psicologo ve so o proprio; B nao ve convite nem resposta de A; ADMIN nao ve do colega', async () => {
    expect((await verConvites(psiA)).map((c) => c.id)).toEqual([conviteBaseA]);
    expect((await verRespostas(psiA)).map((r) => r.id)).toEqual([
      respostaBaseA,
    ]);
    expect((await verConvites(psiB)).map((c) => c.id)).toEqual([conviteBaseB]);
    expect((await verRespostas(psiB)).map((r) => r.id)).toEqual([
      respostaBaseB,
    ]);
    // mesmo apontando o id alheio no where: RLS devolve zero, nao erro
    expect(
      await tenant.runComoUsuario(psiB, (tx) =>
        tx.passaporteConvite.findMany({ where: { id: conviteBaseA } }),
      ),
    ).toEqual([]);
    expect(
      await tenant.runComoUsuario(psiB, (tx) =>
        tx.passaporteResposta.findMany({ where: { id: respostaBaseA } }),
      ),
    ).toEqual([]);
    // ADMIN da mesma clinica tambem nao ve as respostas do colega
    expect(await verRespostas(adminA)).toEqual([]);
  });

  it('INSERT de B apontando para paciente de A falha (policy/FK)', async () => {
    await expect(
      criarConvite(psiB, { pacienteId: pacienteBaseA }),
    ).rejects.toThrow(/Foreign key/i);
    await expect(
      criarConvite(psiB, {
        dono: psiA,
        pacienteId: pacienteBaseA,
      }),
    ).rejects.toThrow(/row-level security/i);
  });

  it('o psicologo logado NAO tem policy de INSERT em PassaporteResposta', async () => {
    await expect(
      tenant.runComoUsuario(psiA, (tx) =>
        tx.passaporteResposta.create({
          data: {
            id: randomUUID(),
            clinicaId: psiA.clinicaId,
            psicologoId: psiA.psicologoId,
            pacienteId: pacienteBaseA,
            conviteId: conviteBaseA,
            ...CIFRADOS,
            respondidoEm: new Date(),
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);
  });
});

describe('PassaporteConvite: entradas e CHECKs', () => {
  it('INSERT ja USADO e recusado (nasce PENDENTE)', async () => {
    const p = await novoPaciente(psiA);
    await expect(
      criarConvite(psiA, { pacienteId: p, estado: 'USADO' }),
    ).rejects.toThrow(/row-level security|check/i);
  });

  it('CHECK: PENDENTE com usadoEm preenchido e recusado; tokenHash nao-hex e recusado', async () => {
    const p = await novoPaciente(psiA);
    await expect(
      criarConvite(psiA, { pacienteId: p, usadoEm: new Date() }),
    ).rejects.toThrow(/usadoEm_check|check constraint/i);
    await expect(
      criarConvite(psiA, { pacienteId: p, tokenHash: gerarToken() }),
    ).rejects.toThrow(/tokenHash_check|check constraint/i);
  });

  it('2o convite PENDENTE do mesmo paciente falha com P2002 (unique parcial)', async () => {
    const p = await novoPaciente(psiA);
    const primeiro = await criarConvite(psiA, { pacienteId: p });
    let erro: unknown;
    try {
      await criarConvite(psiA, { pacienteId: p });
    } catch (e) {
      erro = e;
    }
    expect(erro).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((erro as Prisma.PrismaClientKnownRequestError).code).toBe('P2002');
    // depois de cancelar o 1o, outro PENDENTE entra
    await tenant.runComoUsuario(psiA, (tx) =>
      tx.passaporteConvite.updateMany({
        where: { id: primeiro },
        data: { estado: 'CANCELADO', usadoEm: new Date() },
      }),
    );
    await expect(criarConvite(psiA, { pacienteId: p })).resolves.toBeDefined();
  });

  it('cancelar pelo psicologo: PENDENTE -> CANCELADO ok; colega afeta 0; psicologo nao marca USADO', async () => {
    const p = await novoPaciente(psiA);
    const id = await criarConvite(psiA, { pacienteId: p });
    const agora = new Date();
    const upd = (u: U, estado: string) =>
      tenant.runComoUsuario(u, (tx) =>
        tx.passaporteConvite.updateMany({
          where: { id },
          data: { estado, usadoEm: agora },
        }),
      );
    expect((await upd(psiB, 'CANCELADO')).count).toBe(0);
    await expect(upd(psiA, 'USADO')).rejects.toThrow(/row-level security/i);
    expect((await upd(psiA, 'CANCELADO')).count).toBe(1);
    expect((await upd(psiA, 'CANCELADO')).count).toBe(0);
  });
});

describe('PassaporteConvite: fluxo publico por hash (runPassaporte)', () => {
  it('runPassaporte(hash) enxerga exatamente o convite daquele hash', async () => {
    const r = await comHash(hashBaseA, (tx) =>
      tx.passaporteConvite.findMany({ select: { id: true } }),
    );
    expect(r).toEqual([{ id: conviteBaseA }]);
  });

  it('hash errado ou ausente = 0 linhas; o hash nao abre outras tabelas', async () => {
    expect(
      await comHash(novoHash(), (tx) =>
        tx.passaporteConvite.findMany({ select: { id: true } }),
      ),
    ).toEqual([]);
    const r = await comHash(hashBaseA, async (tx) => ({
      pacientes: await tx.paciente.count(),
      respostas: await tx.passaporteResposta.count(),
    }));
    expect(r).toEqual({ pacientes: 0, respostas: 0 });
  });

  it('hash fora do formato ^[0-9a-f]{64}$ e rejeitado sem tocar o banco', async () => {
    const $transaction = jest.fn();
    const falso = new TenantPrismaService({
      $transaction,
    } as unknown as PrismaService);
    for (const hash of ['', 'nao-e-hash', 'A'.repeat(64), 'a'.repeat(63)]) {
      await expect(
        falso.runPassaporte(hash, () => Promise.resolve(1)),
      ).rejects.toThrow('tokenHash invalido');
    }
    expect($transaction).not.toHaveBeenCalled();
    await expect(
      tenant.runPassaporte('g'.repeat(64), () => Promise.resolve(1)),
    ).rejects.toThrow('tokenHash invalido');
  });

  it('hash so muda PENDENTE -> USADO com usadoEm; CANCELADO/PENDENTE e hash errado sao barrados', async () => {
    const p = await novoPaciente(psiA);
    const hash = novoHash();
    const id = await criarConvite(psiA, { pacienteId: p, tokenHash: hash });
    const mudar = (h: string, estado: string, quando?: Date) =>
      comHash(h, (tx) =>
        tx.passaporteConvite.updateMany({
          where: { id },
          data: { estado, ...(quando ? { usadoEm: quando } : {}) },
        }),
      );
    await expect(mudar(hash, 'CANCELADO', new Date())).rejects.toThrow(
      /row-level security/i,
    );
    await expect(mudar(hash, 'PENDENTE', new Date())).rejects.toThrow(
      /row-level security|barrado|invalida/i,
    );
    await expect(mudar(hash, 'USADO')).rejects.toThrow(
      /usadoEm e obrigatorio/i,
    );
    expect((await mudar(novoHash(), 'USADO', new Date())).count).toBe(0);
    expect((await mudar(hash, 'USADO', new Date())).count).toBe(1);
    expect((await mudar(hash, 'USADO', new Date())).count).toBe(0);
    const l = await tenant.runComoUsuario(psiA, (tx) =>
      tx.passaporteConvite.findUniqueOrThrow({ where: { id } }),
    );
    expect(l.estado).toBe('USADO');
    expect(l.usadoEm).not.toBeNull();
  });

  it('hash nao autoriza INSERT em PassaporteConvite', async () => {
    const p = await novoPaciente(psiA);
    await expect(
      comHash(novoHash(), (tx) =>
        tx.passaporteConvite.create({
          data: {
            clinicaId: A,
            psicologoId: psiA.psicologoId,
            pacienteId: p,
            tokenHash: novoHash(),
            expiraEm: MAIS_7_DIAS(),
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it('resposta so nasce pelo fluxo publico com o convite USADO (policy restritiva)', async () => {
    const p = await novoPaciente(psiA);
    const hash = novoHash();
    const conviteId = await criarConvite(psiA, {
      pacienteId: p,
      tokenHash: hash,
    });
    const inserir = () =>
      tenant.runPassaporte(hash, async (tx, assumirDono) => {
        await assumirDono(psiA);
        return tx.passaporteResposta.create({
          data: {
            id: randomUUID(),
            clinicaId: psiA.clinicaId,
            psicologoId: psiA.psicologoId,
            pacienteId: p,
            conviteId,
            ...CIFRADOS,
            respondidoEm: new Date(),
          },
        });
      });
    // convite ainda PENDENTE: recusado pela restritiva
    await expect(inserir()).rejects.toThrow(/row-level security/i);
    await marcarUsado(hash);
    const r = await inserir();
    expect(r).toMatchObject({ conviteId, pacienteId: p });
    // segunda resposta para o mesmo convite colide no unique
    await expect(inserir()).rejects.toThrow(/Unique constraint/i);
  });

  it('psicologo logado com contexto de clinica/psicologo nao insere resposta (sem hash)', async () => {
    const { pacienteId, conviteId } = await conviteUsado(psiA);
    await expect(
      tenant.runComoUsuario(psiA, (tx) =>
        tx.passaporteResposta.create({
          data: {
            id: randomUUID(),
            clinicaId: psiA.clinicaId,
            psicologoId: psiA.psicologoId,
            pacienteId,
            conviteId,
            ...CIFRADOS,
            respondidoEm: new Date(),
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);
  });
});

describe('PassaporteResposta: trigger barra UPDATE/DELETE (inclusive dono)', () => {
  let pacienteId: string;
  let conviteId: string;
  let hash: string;
  let respostaId: string;

  beforeAll(async () => {
    const c = await conviteUsado(psiA);
    pacienteId = c.pacienteId;
    conviteId = c.conviteId;
    hash = c.hash;
    respostaId = await criarResposta(psiA, pacienteId, conviteId, hash);
  });

  it('praxis_app nao atualiza nem apaga (sem privilegio), nem com a flag ligada', async () => {
    await expect(
      sql(
        psiA,
        `UPDATE "PassaporteResposta" SET "sonoCifrado" = 'x' WHERE id = '${respostaId}'`,
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(sql(psiA, `DELETE FROM "PassaporteResposta"`)).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      tenant.runComoUsuario(psiA, async (tx) => {
        await tx.$executeRawUnsafe(
          `SELECT set_config('app.limpeza_de_teste', 'on', true)`,
        );
        await tx.$executeRawUnsafe(`DELETE FROM "PassaporteResposta"`);
      }),
    ).rejects.toThrow(/permission denied/i);
    await expect(sql(psiA, `TRUNCATE "PassaporteResposta"`)).rejects.toThrow(
      /permission denied/i,
    );
  });

  it('praxis_owner sem a flag nao atualiza nem apaga (trigger)', async () => {
    await expect(
      sqlDono(
        psiA,
        `UPDATE "PassaporteResposta" SET "sonoCifrado" = 'x' WHERE id = '${respostaId}'`,
      ),
    ).rejects.toThrow(/PassaporteResposta e imutavel \(UPDATE barrado\)/);
    await expect(
      sqlDono(
        psiA,
        `DELETE FROM "PassaporteResposta" WHERE id = '${respostaId}'`,
      ),
    ).rejects.toThrow(/PassaporteResposta e imutavel \(DELETE barrado\)/);
  });

  it('praxis_owner com a flag ainda nao atualiza; DELETE com a flag passa', async () => {
    await expect(
      sqlDonoComFlag(
        psiA,
        'on',
        `UPDATE "PassaporteResposta" SET "sonoCifrado" = 'x' WHERE id = '${respostaId}'`,
      ),
    ).rejects.toThrow(/PassaporteResposta e imutavel \(UPDATE barrado\)/);

    const r = await comoOwner(
      A,
      async (tx) => {
        await tx.$executeRawUnsafe(
          `SELECT set_config('app.limpeza_de_teste', 'on', true)`,
        );
        return tx.passaporteResposta.deleteMany({
          where: { id: respostaId },
        });
      },
      { psicologoId: psiA.psicologoId },
    );
    expect(r.count).toBe(1);
    expect(
      await tenant.runComoUsuario(psiA, (tx) =>
        tx.passaporteResposta.findUnique({ where: { id: respostaId } }),
      ),
    ).toBeNull();
  });

  it('dono nao insere resposta (nem com clinica/psicologo e flag no contexto)', async () => {
    const c = await conviteUsado(psiA);
    await expect(
      comoOwner(
        A,
        async (tx) => {
          await tx.$executeRawUnsafe(
            `SELECT set_config('app.limpeza_de_teste', 'on', true)`,
          );
          return tx.passaporteResposta.create({
            data: {
              id: randomUUID(),
              clinicaId: psiA.clinicaId,
              psicologoId: psiA.psicologoId,
              pacienteId: c.pacienteId,
              conviteId: c.conviteId,
              ...CIFRADOS,
              respondidoEm: new Date(),
            },
          });
        },
        { psicologoId: psiA.psicologoId },
      ),
    ).rejects.toThrow(/row-level security/i);
  });
});

describe('PassaporteConvite: policies do dono (praxis_owner)', () => {
  it('dono ve a clinica pelo contexto; sem clinica no contexto ve zero', async () => {
    const vistos = await comoOwner(A, (tx) =>
      tx.passaporteConvite.findMany({ select: { id: true } }),
    );
    expect(vistos.map((c) => c.id)).toContain(conviteBaseA);
    expect(await owner.$queryRaw`SELECT id FROM "PassaporteConvite"`).toEqual(
      [],
    );
  });

  it('dono so insere convite com app.limpeza_de_teste = on; com a flag insere linha ja vencida', async () => {
    const p = await novoPaciente(psiA);
    const dados = () => ({
      clinicaId: psiA.clinicaId,
      psicologoId: psiA.psicologoId,
      pacienteId: p,
      tokenHash: novoHash(),
      expiraEm: new Date(Date.now() - 3600 * 1000),
    });
    // sem o psicologo no contexto a policy insert_proprio nao casa; sem a flag, nem o dono entra.
    await expect(
      comoOwner(A, (tx) => tx.passaporteConvite.create({ data: dados() })),
    ).rejects.toThrow(/row-level security/i);

    const criado = await comoOwner(A, async (tx) => {
      await tx.$executeRawUnsafe(
        `SELECT set_config('app.limpeza_de_teste', 'on', true)`,
      );
      return tx.passaporteConvite.create({ data: dados() });
    });
    expect(criado.estado).toBe('PENDENTE');
    expect(criado.expiraEm.getTime()).toBeLessThan(Date.now());
  });
});
