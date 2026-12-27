import { randomUUID } from 'node:crypto';
import { LoggerService } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { relogio } from '../src/comum/relogio';
import {
  gerarToken,
  hashToken,
  LINK_INVALIDO,
} from '../src/convite-consentimento/convite.token';
import {
  aadDe,
  CriptografiaService,
} from '../src/criptografia/criptografia.service';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import { comoOwner } from './acesso-owner';
import {
  apagarClinicas,
  corpoClinica,
  criarApp,
  criarAppSemLimite,
} from './criar-app-sem-limite';
import { CLIENTE_API } from './cliente-api';

// Item 80, Task 2: rotas do psicologo para criar e cancelar o convite de passaporte
// (POST /pacientes/:id/passaportes e POST .../:id/cancelar). Postgres real, RLS real.
const sufixo = randomUUID().slice(0, 8);
const SENHA = 'senha-forte-123';
const APP_URL = 'https://app.teste.local';
// PRAXIS_APP_URL desta suite e a origem aceita no CSRF do login e do cadastro.
const CLIENTE = { ...CLIENTE_API, Origin: APP_URL };
const NOME_PACIENTE = `Paciente Secreto ${sufixo}`;
type Usuario = {
  clinicaId: string;
  psicologoId: string;
  token: string;
  email: string;
};
type Criado = { id: string; link: string; expiraEm: string };

let app: NestExpressApplication;
const criadas: string[] = [];
let n = 0;

const http = () => request(app.getHttpServer());
const com = (u: { token: string } | undefined, r: request.Test) =>
  u ? r.set('Authorization', `Bearer ${u.token}`) : r;

async function login(email: string) {
  const res = await http()
    .post('/auth/login')
    .set(CLIENTE)
    .send({ email, senha: SENHA })
    .expect(200);
  return (res.body as { token: string }).token;
}

async function novoUsuario(): Promise<Usuario> {
  const email = `pass-${++n}-${sufixo}@teste.local`;
  const res = await http()
    .post('/clinicas')
    .set(CLIENTE)
    .send(corpoClinica(email, { senha: SENHA }))
    .expect(201);
  const { clinicaId, psicologoId } = res.body as {
    clinicaId: string;
    psicologoId: string;
  };
  criadas.push(clinicaId);
  return { clinicaId, psicologoId, email, token: await login(email) };
}

async function novoPaciente(u: Usuario, nome = NOME_PACIENTE) {
  const res = await com(u, http().post('/pacientes'))
    .send({ nome })
    .expect(201);
  return (res.body as { id: string }).id;
}

const criarPassaporte = (u: Usuario | undefined, pacienteId: string) =>
  com(u, http().post(`/pacientes/${pacienteId}/passaportes`));
const cancelarPassaporte = (
  u: Usuario | undefined,
  pacienteId: string,
  id: string,
) => com(u, http().post(`/pacientes/${pacienteId}/passaportes/${id}/cancelar`));
const criarConvite = (u: Usuario, pacienteId: string) =>
  com(u, http().post(`/pacientes/${pacienteId}/convites-consentimento`));
const listarConvites = (u: Usuario, pacienteId: string) =>
  com(u, http().get(`/pacientes/${pacienteId}/convites-consentimento`));

const tokenDe = (link: string) => link.slice(`${APP_URL}/passaporte/`.length);

async function novoPassaporte(u: Usuario, pacienteId: string) {
  const res = await criarPassaporte(u, pacienteId).expect(201);
  const c = res.body as Criado;
  return {
    id: c.id,
    token: tokenDe(c.link),
    link: c.link,
    expiraEm: c.expiraEm,
  };
}

const passaportesNoBanco = (u: Usuario) =>
  app
    .get(TenantPrismaService)
    .runComoUsuario(u, (tx) =>
      tx.passaporteConvite.findMany({ orderBy: { criadoEm: 'asc' } }),
    );
const convitesNoBanco = (u: Usuario) =>
  app
    .get(TenantPrismaService)
    .runComoUsuario(u, (tx) => tx.conviteConsentimento.findMany());
const trilha = (u: Usuario) =>
  app.get(TenantPrismaService).runComoUsuario(u, (tx) =>
    tx.auditoria.findMany({
      select: { psicologoId: true, acao: true, recurso: true, recursoId: true },
      orderBy: { criadoEm: 'asc' },
    }),
  );

// Rotas publicas do paciente (sem login).
const abrirPassaporte = (token: string) =>
  http().get(`/publico/passaporte/${token}`);
const responderPassaporte = (token: string, corpo: object) =>
  http().post(`/publico/passaporte/${token}`).send(corpo);
const CORPO_PUBLICO = { comoEsta: 7, sono: 3, apetite: 9 };
const CORPO_404 = {
  statusCode: 404,
  message: LINK_INVALIDO,
  error: 'Not Found',
};

const respostasNoBanco = (u: Usuario) =>
  app
    .get(TenantPrismaService)
    .runComoUsuario(u, (tx) =>
      tx.passaporteResposta.findMany({ orderBy: { respondidoEm: 'asc' } }),
    );
const passaporteNoBanco = (u: Usuario, id: string) =>
  app
    .get(TenantPrismaService)
    .runComoUsuario(u, (tx) =>
      tx.passaporteConvite.findFirstOrThrow({ where: { id } }),
    );

// Linha ja vencida gravada direto como praxis_owner (o trigger barra UPDATE de expiraEm).
// Prova tambem que a policy de INSERT do dono usa a flag unificada `app.limpeza_de_teste = '1'`.
async function inserirConviteVencido(
  u: Usuario,
  pacienteId: string,
  token: string,
) {
  const expiraEm = new Date(Date.now() - 3600 * 1000);
  await comoOwner(
    u.clinicaId,
    async (tx) => {
      await tx.$executeRawUnsafe(
        `SELECT set_config('app.limpeza_de_teste', '1', true)`,
      );
      return tx.passaporteConvite.create({
        data: {
          clinicaId: u.clinicaId,
          psicologoId: u.psicologoId,
          pacienteId,
          tokenHash: hashToken(token),
          expiraEm,
        },
      });
    },
    { psicologoId: u.psicologoId },
  );
  return expiraEm;
}

beforeAll(async () => {
  process.env.PRAXIS_APP_URL = APP_URL;
  app = await criarAppSemLimite();
});

afterAll(async () => {
  await apagarClinicas(app, criadas);
  await app.close();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('POST /pacientes/:id/passaportes', () => {
  it('201 {id, link, expiraEm}: link com token de 43 chars e validade de 7 dias; no banco so o hash; nunca tokenHash na resposta', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const antes = Date.now();
    const res = await criarPassaporte(u, p).expect(201);
    const c = res.body as Criado;
    expect(Object.keys(c).sort()).toEqual(['expiraEm', 'id', 'link']);
    expect(JSON.stringify(res.body)).not.toMatch(/tokenHash|token/i);
    expect(c.link).toMatch(
      new RegExp(
        `^${APP_URL.replace(/\./g, '\\.')}/passaporte/[A-Za-z0-9_-]{43}$`,
      ),
    );
    const sete = 7 * 24 * 3600 * 1000;
    const exp = Date.parse(c.expiraEm);
    expect(exp).toBeGreaterThanOrEqual(antes + sete - 1000);
    expect(exp).toBeLessThanOrEqual(Date.now() + sete + 1000);

    const token = tokenDe(c.link);
    const [linha] = await passaportesNoBanco(u);
    expect(linha).toMatchObject({
      id: c.id,
      pacienteId: p,
      clinicaId: u.clinicaId,
      psicologoId: u.psicologoId,
      estado: 'PENDENTE',
      usadoEm: null,
      tokenHash: hashToken(token),
    });
    // o token cru nao aparece em NENHUMA coluna do convite nem da trilha
    expect(JSON.stringify(linha)).not.toContain(token);
    expect(JSON.stringify(await trilha(u))).not.toContain(token);
  });

  it('cada passaporte tem um token diferente', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const a = await novoPassaporte(u, p);
    const b = await novoPassaporte(u, p);
    expect(a.token).not.toBe(b.token);
  });

  it('passaporte novo substitui o PENDENTE: o antigo vira CANCELADO com usadoEm e audita CANCELOU_PASSAPORTE + ENVIOU_PASSAPORTE', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const velho = await novoPassaporte(u, p);
    const novo = await novoPassaporte(u, p);
    const linhas = await passaportesNoBanco(u);
    expect(linhas.map((c) => [c.id, c.estado])).toEqual([
      [velho.id, 'CANCELADO'],
      [novo.id, 'PENDENTE'],
    ]);
    expect(linhas[0].usadoEm).not.toBeNull();
    expect(linhas[1].usadoEm).toBeNull();

    const t = (await trilha(u)).filter((x) => x.recurso === 'Passaporte');
    expect(t).toEqual([
      {
        psicologoId: u.psicologoId,
        acao: 'ENVIOU_PASSAPORTE',
        recurso: 'Passaporte',
        recursoId: velho.id,
      },
      {
        psicologoId: u.psicologoId,
        acao: 'CANCELOU_PASSAPORTE',
        recurso: 'Passaporte',
        recursoId: velho.id,
      },
      {
        psicologoId: u.psicologoId,
        acao: 'ENVIOU_PASSAPORTE',
        recurso: 'Passaporte',
        recursoId: novo.id,
      },
    ]);
  });

  it('nao afeta GET/POST /pacientes/:id/convites-consentimento (tabelas independentes)', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const pass = await novoPassaporte(u, p);
    expect((await listarConvites(u, p).expect(200)).body).toEqual([]);

    const convite = await criarConvite(u, p).expect(201);
    await novoPassaporte(u, p);
    const lista = (await listarConvites(u, p).expect(200)).body as {
      id: string;
      estado: string;
    }[];
    expect(lista.map((c) => [c.id, c.estado])).toEqual([
      [(convite.body as { id: string }).id, 'PENDENTE'],
    ]);
    const passEstados = (await passaportesNoBanco(u)).map((c) => [
      c.id,
      c.estado,
    ]);
    expect(passEstados).toContainEqual([pass.id, 'CANCELADO']);
    expect(passEstados.filter(([, e]) => e === 'PENDENTE')).toHaveLength(1);
    expect(await convitesNoBanco(u)).toMatchObject([{ estado: 'PENDENTE' }]);
  });

  it('paciente de outra clinica e inexistente: 404 IDENTICO; nada criado nem auditado; 400 e 401', async () => {
    const dono = await novoUsuario();
    const intruso = await novoUsuario();
    const p = await novoPaciente(dono);
    const a = await criarPassaporte(intruso, p).expect(404);
    const b = await criarPassaporte(intruso, randomUUID()).expect(404);
    expect(a.body).toEqual(b.body);
    expect(await passaportesNoBanco(dono)).toEqual([]);
    expect(await trilha(intruso)).toEqual([]);
    await criarPassaporte(dono, 'nao-e-uuid').expect(400);
    await criarPassaporte(undefined, p).expect(401);
  });

  it('colega da MESMA clinica: 403 com senha provisoria; depois de trocar a senha, 404 (nao cria para paciente do ADMIN)', async () => {
    const admin = await novoUsuario();
    const p = await novoPaciente(admin);
    const email = `colega-pass-${sufixo}-${++n}@teste.local`;
    await com(admin, http().post('/psicologos'))
      .send({ nome: 'Colega', email, senha: SENHA, abordagemPadrao: 'TCC' })
      .expect(201);
    const colega = { token: await login(email) } as Usuario;
    await criarPassaporte(colega, p).expect(403);
    const nova = await com(
      colega,
      http().post('/auth/trocar-senha').set(CLIENTE),
    )
      .send({ senhaAtual: SENHA, novaSenha: 'outra-senha-456' })
      .expect(200);
    const livre = { token: (nova.body as { token: string }).token } as Usuario;
    await criarPassaporte(livre, p).expect(404);
    await cancelarPassaporte(livre, p, randomUUID()).expect(404);
    expect(await passaportesNoBanco(admin)).toEqual([]);
  });
});

describe('POST /pacientes/:id/passaportes/:id/cancelar', () => {
  it('200 {id, estado:CANCELADO} e audita; cancelar de novo = MESMO 404; inexistente = 404; 400 e 401', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const c = await novoPassaporte(u, p);
    const r = await cancelarPassaporte(u, p, c.id).expect(200);
    expect(r.body).toEqual({ id: c.id, estado: 'CANCELADO' });
    expect(Object.keys(r.body as object).sort()).toEqual(['estado', 'id']);
    expect(JSON.stringify(r.body)).not.toMatch(/tokenHash|token/i);
    const [linha] = await passaportesNoBanco(u);
    expect(linha).toMatchObject({ id: c.id, estado: 'CANCELADO' });
    expect(linha.usadoEm).not.toBeNull();

    const a = await cancelarPassaporte(u, p, c.id).expect(404);
    const b = await cancelarPassaporte(u, p, randomUUID()).expect(404);
    expect(a.body).toEqual(b.body);
    await cancelarPassaporte(u, p, 'nao-e-uuid').expect(400);
    await cancelarPassaporte(undefined, p, c.id).expect(401);

    const t = (await trilha(u)).filter((x) => x.recurso === 'Passaporte');
    expect(t.map((x) => [x.acao, x.recursoId])).toEqual([
      ['ENVIOU_PASSAPORTE', c.id],
      ['CANCELOU_PASSAPORTE', c.id],
    ]);
    // o link nunca aparece na trilha nem na resposta
    expect(JSON.stringify(await trilha(u))).not.toContain(c.token);
    expect(JSON.stringify(await trilha(u))).not.toContain(hashToken(c.token));
  });

  it('cancelar passaporte de outro psicologo (paciente certo ou errado na URL) = 404 e o passaporte segue PENDENTE', async () => {
    const dono = await novoUsuario();
    const intruso = await novoUsuario();
    const p = await novoPaciente(dono);
    const outroPaciente = await novoPaciente(dono);
    const c = await novoPassaporte(dono, p);
    await cancelarPassaporte(intruso, p, c.id).expect(404);
    await cancelarPassaporte(dono, outroPaciente, c.id).expect(404);
    await cancelarPassaporte(dono, randomUUID(), c.id).expect(404);
    expect((await passaportesNoBanco(dono))[0].estado).toBe('PENDENTE');
    expect(
      (await trilha(intruso)).filter((x) => x.recurso === 'Passaporte'),
    ).toEqual([]);
  });

  it('passaporte de paciente alheio: 404 identico ao de paciente inexistente', async () => {
    const dono = await novoUsuario();
    const intruso = await novoUsuario();
    const p = await novoPaciente(dono);
    const c = await novoPassaporte(dono, p);
    const a = await cancelarPassaporte(intruso, p, c.id).expect(404);
    const b = await cancelarPassaporte(intruso, randomUUID(), c.id).expect(404);
    expect(a.body).toEqual(b.body);
    expect((await passaportesNoBanco(dono))[0].estado).toBe('PENDENTE');
  });
});

describe('auditoria e trilha', () => {
  it('substituir grava CANCELOU_PASSAPORTE do antigo e ENVIOU_PASSAPORTE do novo, sem token, hash nem nome do paciente', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const velho = await novoPassaporte(u, p);
    const novo = await novoPassaporte(u, p);
    const t = (await trilha(u)).filter((x) => x.recurso === 'Passaporte');
    expect(t.map((x) => [x.acao, x.recursoId])).toEqual([
      ['ENVIOU_PASSAPORTE', velho.id],
      ['CANCELOU_PASSAPORTE', velho.id],
      ['ENVIOU_PASSAPORTE', novo.id],
    ]);
    const texto = JSON.stringify(await trilha(u));
    for (const proibido of [velho.token, novo.token, NOME_PACIENTE]) {
      expect(texto).not.toContain(proibido);
    }
    expect(texto).not.toContain(hashToken(velho.token));
    expect(texto).not.toContain(hashToken(novo.token));
  });

  it('404 (paciente alheio/inexistente) nao grava trilha de Passaporte', async () => {
    const dono = await novoUsuario();
    const intruso = await novoUsuario();
    const p = await novoPaciente(dono);
    await criarPassaporte(intruso, p).expect(404);
    await cancelarPassaporte(intruso, randomUUID(), randomUUID()).expect(404);
    expect(
      (await trilha(intruso)).filter((x) => x.recurso === 'Passaporte'),
    ).toEqual([]);
  });
});

describe('rotas publicas: GET /publico/passaporte/:token', () => {
  it('200 {clinica, psicologo, expiraEm} sem login, sem dado do paciente, nao consome o link; cabecalhos privados', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const c = await novoPassaporte(u, p);
    const res = await abrirPassaporte(c.token).expect(200);
    expect(res.body).toEqual({
      clinica: 'Clinica Teste',
      psicologo: 'Ana Teste',
      expiraEm: c.expiraEm,
    });
    expect(Object.keys(res.body as object).sort()).toEqual([
      'clinica',
      'expiraEm',
      'psicologo',
    ]);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    const texto = JSON.stringify(res.body);
    expect(texto).not.toContain(NOME_PACIENTE);
    expect(texto).not.toContain(p);
    expect(texto).not.toContain(u.psicologoId);
    expect(texto).not.toContain(u.clinicaId);
    expect(texto).not.toContain(c.token);
    expect(texto).not.toContain(hashToken(c.token));
    expect((await passaporteNoBanco(u, c.id)).estado).toBe('PENDENTE');
    const t = (await trilha(u)).filter((x) => x.recurso === 'Passaporte');
    expect(t.map((x) => x.acao)).toEqual(['ENVIOU_PASSAPORTE']);
  });

  it('desconhecido, malformado, cancelado, usado e vencido = MESMO 404 LINK_INVALIDO; nada gravado', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const corpos: unknown[] = [];
    const guardar = (r: request.Response) => {
      expect(r.status).toBe(404);
      expect(r.body).toEqual(CORPO_404);
      corpos.push(r.body);
    };
    guardar(await abrirPassaporte(gerarToken()));
    for (const token of ['abc', 'a'.repeat(42), 'a'.repeat(44)]) {
      guardar(await abrirPassaporte(token));
      guardar(await responderPassaporte(token, CORPO_PUBLICO));
    }

    // cancelado pelo psicologo
    const cancelado = await novoPassaporte(u, p);
    await cancelarPassaporte(u, p, cancelado.id).expect(200);
    guardar(await abrirPassaporte(cancelado.token));
    guardar(await responderPassaporte(cancelado.token, CORPO_PUBLICO));

    // usado (respondido)
    const usado = await novoPassaporte(u, p);
    await responderPassaporte(usado.token, CORPO_PUBLICO).expect(201);
    guardar(await abrirPassaporte(usado.token));
    guardar(await responderPassaporte(usado.token, CORPO_PUBLICO));

    // vencido (linha criada direto como dono com a flag '1')
    const tokenVencido = gerarToken();
    await inserirConviteVencido(u, p, tokenVencido);
    guardar(await abrirPassaporte(tokenVencido));
    guardar(await responderPassaporte(tokenVencido, CORPO_PUBLICO));

    expect(corpos).toHaveLength(13);
    expect(new Set(corpos.map((c) => JSON.stringify(c))).size).toBe(1);
    expect(await respostasNoBanco(u)).toHaveLength(1);
    const vencido = (await passaportesNoBanco(u)).find(
      (l) => l.tokenHash === hashToken(tokenVencido),
    );
    expect(vencido).toMatchObject({ estado: 'PENDENTE', usadoEm: null });
    const auditados = (await trilha(u)).filter(
      (x) => x.acao === 'PACIENTE_RESPONDEU_PASSAPORTE',
    );
    expect(auditados).toHaveLength(1);
  });

  it('psicologo desativado: GET e POST dao o MESMO 404 e o convite segue PENDENTE', async () => {
    const admin = await novoUsuario();
    const email = `colega-pass-pub-${sufixo}-${++n}@teste.local`;
    const criado = await com(admin, http().post('/psicologos'))
      .send({ nome: 'Colega', email, senha: SENHA, abordagemPadrao: 'TCC' })
      .expect(201);
    const colegaId = (criado.body as { psicologoId: string }).psicologoId;
    const t1 = await login(email);
    const nova = await com(
      { token: t1 },
      http().post('/auth/trocar-senha').set(CLIENTE),
    )
      .send({ senhaAtual: SENHA, novaSenha: 'outra-senha-456' })
      .expect(200);
    const colega: Usuario = {
      clinicaId: admin.clinicaId,
      psicologoId: colegaId,
      email,
      token: (nova.body as { token: string }).token,
    };
    const p = await novoPaciente(colega);
    const c = await novoPassaporte(colega, p);
    await abrirPassaporte(c.token).expect(200);
    await com(admin, http().post(`/psicologos/${colegaId}/desativar`)).expect(
      200,
    );
    const a = await abrirPassaporte(c.token).expect(404);
    const b = await responderPassaporte(c.token, CORPO_PUBLICO).expect(404);
    expect(a.body).toEqual(CORPO_404);
    expect(b.body).toEqual(CORPO_404);
    expect((await passaporteNoBanco(colega, c.id)).estado).toBe('PENDENTE');
    expect(await respostasNoBanco(colega)).toEqual([]);
  });

  it('cabecalhos: Cache-Control no-store e Referrer-Policy no-referrer em 200, 201, 400 e 404 (GET e POST)', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const c = await novoPassaporte(u, p);
    const respostas = [
      await abrirPassaporte(c.token).expect(200),
      await responderPassaporte(c.token, {
        ...CORPO_PUBLICO,
        comoEsta: 11,
      }).expect(400),
      await responderPassaporte(c.token, CORPO_PUBLICO).expect(201),
      await abrirPassaporte(c.token).expect(404),
      await abrirPassaporte('abc').expect(404),
      await responderPassaporte(c.token, CORPO_PUBLICO).expect(404),
      await responderPassaporte('abc', CORPO_PUBLICO).expect(404),
    ];
    for (const r of respostas) {
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers['referrer-policy']).toBe('no-referrer');
    }
  });

  it('Review Focus 2: token fora do formato = mesmo 404 sem tocar no banco (runPassaporte nunca chamado)', async () => {
    const tenant = app.get(TenantPrismaService);
    const espiao = jest.spyOn(tenant, 'runPassaporte');
    for (const token of [
      'abc',
      'a'.repeat(42),
      'a'.repeat(44),
      `${'a'.repeat(41)}..`,
    ]) {
      const g = await abrirPassaporte(token).expect(404);
      expect(g.body).toEqual(CORPO_404);
      const r = await responderPassaporte(token, CORPO_PUBLICO).expect(404);
      expect(r.body).toEqual(CORPO_404);
    }
    expect(espiao).not.toHaveBeenCalled();
  });
});

describe('rotas publicas: POST /publico/passaporte/:token', () => {
  it('fluxo feliz: 201 {ok:true}, 5 campos cifrados (AAD por coluna), convite USADO, GET vira 404, segundo POST = mesmo 404', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const c = await novoPassaporte(u, p);
    const TEXTO_TRAZER = `SEGREDO-TRAZER-${sufixo} ansiedade`;
    const TEXTO_SEMANA = `SEGREDO-SEMANA-${sufixo} dormi`;
    const corpo = {
      comoEsta: 7,
      sono: 3,
      apetite: 9,
      trazer: TEXTO_TRAZER,
      semana: TEXTO_SEMANA,
    };
    await abrirPassaporte(c.token).expect(200);
    const res = await responderPassaporte(c.token, corpo).expect(201);
    expect(res.body).toEqual({ ok: true });
    const corpoResposta = JSON.stringify(res.body);
    expect(corpoResposta).not.toContain(TEXTO_TRAZER);
    expect(corpoResposta).not.toContain(TEXTO_SEMANA);
    expect(corpoResposta).not.toContain(NOME_PACIENTE);

    const convite = await passaporteNoBanco(u, c.id);
    expect(convite.estado).toBe('USADO');
    expect(convite.usadoEm).not.toBeNull();

    const linhas = await respostasNoBanco(u);
    expect(linhas).toHaveLength(1);
    const l = linhas[0];
    expect(l).toMatchObject({
      clinicaId: u.clinicaId,
      psicologoId: u.psicologoId,
      pacienteId: p,
      conviteId: c.id,
    });
    expect(l.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(JSON.stringify(l)).not.toContain(TEXTO_TRAZER);
    expect(JSON.stringify(l)).not.toContain(TEXTO_SEMANA);
    const cifrados = [
      l.comoEstaCifrado,
      l.sonoCifrado,
      l.apetiteCifrado,
      l.trazerCifrado,
      l.semanaCifrado,
    ];
    for (const v of cifrados) {
      expect(v).toMatch(
        /^v1\.k1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
      );
    }
    const cripto = app.get(CriptografiaService);
    const decifrar = (coluna: string, valor: string) =>
      cripto.decifrar(
        u.clinicaId,
        valor,
        aadDe('PassaporteResposta', coluna, l.id, u.psicologoId),
      );
    expect(decifrar('comoEstaCifrado', l.comoEstaCifrado)).toBe('7');
    expect(decifrar('sonoCifrado', l.sonoCifrado)).toBe('3');
    expect(decifrar('apetiteCifrado', l.apetiteCifrado)).toBe('9');
    expect(decifrar('trazerCifrado', l.trazerCifrado)).toBe(TEXTO_TRAZER);
    expect(decifrar('semanaCifrado', l.semanaCifrado)).toBe(TEXTO_SEMANA);
    // AAD por coluna: o cifrado de uma coluna nao decifra com o AAD de outra
    expect(() =>
      cripto.decifrar(
        u.clinicaId,
        l.comoEstaCifrado,
        aadDe('PassaporteResposta', 'sonoCifrado', l.id, u.psicologoId),
      ),
    ).toThrow('falha ao decifrar');

    const t = (await trilha(u)).filter((x) => x.recurso === 'Passaporte');
    expect(t).toEqual([
      {
        psicologoId: u.psicologoId,
        acao: 'ENVIOU_PASSAPORTE',
        recurso: 'Passaporte',
        recursoId: c.id,
      },
      {
        psicologoId: u.psicologoId,
        acao: 'PACIENTE_RESPONDEU_PASSAPORTE',
        recurso: 'Passaporte',
        recursoId: p,
      },
    ]);
    const trilhaTexto = JSON.stringify(await trilha(u));
    expect(trilhaTexto).not.toContain(TEXTO_TRAZER);
    expect(trilhaTexto).not.toContain(TEXTO_SEMANA);
    expect(trilhaTexto).not.toContain(NOME_PACIENTE);
    expect(trilhaTexto).not.toContain(c.token);
    expect(trilhaTexto).not.toContain(hashToken(c.token));

    const depois = await abrirPassaporte(c.token).expect(404);
    expect(depois.body).toEqual(CORPO_404);
    const segundo = await responderPassaporte(c.token, corpo).expect(404);
    expect(segundo.body).toEqual(CORPO_404);
    expect(await respostasNoBanco(u)).toHaveLength(1);
    expect(
      (await trilha(u)).filter(
        (x) => x.acao === 'PACIENTE_RESPONDEU_PASSAPORTE',
      ),
    ).toHaveLength(1);
  });

  it('trazer e semana ausentes sao opcionais e cifram string vazia; notas 0 e 10 aceitas', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const c = await novoPassaporte(u, p);
    await responderPassaporte(c.token, {
      comoEsta: 0,
      sono: 10,
      apetite: 5,
    }).expect(201);
    const [l] = await respostasNoBanco(u);
    const cripto = app.get(CriptografiaService);
    const decifrar = (coluna: string, valor: string) =>
      cripto.decifrar(
        u.clinicaId,
        valor,
        aadDe('PassaporteResposta', coluna, l.id, u.psicologoId),
      );
    expect(decifrar('comoEstaCifrado', l.comoEstaCifrado)).toBe('0');
    expect(decifrar('sonoCifrado', l.sonoCifrado)).toBe('10');
    expect(decifrar('apetiteCifrado', l.apetiteCifrado)).toBe('5');
    expect(decifrar('trazerCifrado', l.trazerCifrado)).toBe('');
    expect(decifrar('semanaCifrado', l.semanaCifrado)).toBe('');
  });

  it('Review Focus 1: dois POSTs simultaneos no mesmo token = um 201, outro 404 e UMA resposta gravada', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const c = await novoPassaporte(u, p);
    const [a, b] = await Promise.all([
      responderPassaporte(c.token, {
        comoEsta: 1,
        sono: 2,
        apetite: 3,
        trazer: `A-${sufixo}`,
      }),
      responderPassaporte(c.token, {
        comoEsta: 4,
        sono: 5,
        apetite: 6,
        trazer: `B-${sufixo}`,
      }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 404]);
    const vencedor = a.status === 201 ? a : b;
    const perdedor = a.status === 404 ? a : b;
    expect(vencedor.body).toEqual({ ok: true });
    expect(perdedor.body).toEqual(CORPO_404);
    expect(await respostasNoBanco(u)).toHaveLength(1);
    expect(
      (await trilha(u)).filter(
        (x) => x.acao === 'PACIENTE_RESPONDEU_PASSAPORTE',
      ),
    ).toHaveLength(1);
    expect((await passaporteNoBanco(u, c.id)).estado).toBe('USADO');
  });

  it('Review Focus 5: convite PENDENTE vencido (linha do dono com flag 1) = GET/POST 404 sem gravar', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const token = gerarToken();
    const expiraEm = await inserirConviteVencido(u, p, token);
    expect(expiraEm.getTime()).toBeLessThan(Date.now());
    const g = await abrirPassaporte(token).expect(404);
    const r = await responderPassaporte(token, CORPO_PUBLICO).expect(404);
    expect(g.body).toEqual(CORPO_404);
    expect(r.body).toEqual(CORPO_404);
    const linha = (await passaportesNoBanco(u)).find(
      (l) => l.tokenHash === hashToken(token),
    );
    expect(linha).toMatchObject({ estado: 'PENDENTE', usadoEm: null });
    expect(await respostasNoBanco(u)).toEqual([]);
    expect(
      (await trilha(u)).filter(
        (x) => x.acao === 'PACIENTE_RESPONDEU_PASSAPORTE',
      ),
    ).toEqual([]);
  });

  it('Review Focus 3: notas fora de 0..10, nao inteiras, texto > 2000 ou campo extra = 400 sem ecoar texto; link segue valido', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const c = await novoPassaporte(u, p);
    const TEXTO_LONGO = `SEGREDO-NAO-ECOAR-${sufixo}-${'x'.repeat(2001)}`;
    const invalidos = [
      { ...CORPO_PUBLICO, comoEsta: 11 },
      { ...CORPO_PUBLICO, comoEsta: -1 },
      { ...CORPO_PUBLICO, comoEsta: 1.5 },
      { ...CORPO_PUBLICO, comoEsta: 'abc' },
      { ...CORPO_PUBLICO, sono: 11 },
      { ...CORPO_PUBLICO, sono: -1 },
      { ...CORPO_PUBLICO, apetite: 1.5 },
      { ...CORPO_PUBLICO, apetite: 'abc' },
      { ...CORPO_PUBLICO, trazer: TEXTO_LONGO },
      { ...CORPO_PUBLICO, semana: TEXTO_LONGO },
      { ...CORPO_PUBLICO, trazer: 123 },
      { ...CORPO_PUBLICO, extra: TEXTO_LONGO },
    ];
    for (const corpo of invalidos) {
      const r = await responderPassaporte(c.token, corpo).expect(400);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers['referrer-policy']).toBe('no-referrer');
      expect(JSON.stringify(r.body)).not.toContain('SEGREDO-NAO-ECOAR');
    }
    await responderPassaporte(c.token, {}).expect(400);
    await responderPassaporte(c.token, {
      comoEsta: 'abc',
      sono: 5,
      apetite: 5,
    }).expect(400);
    expect(await respostasNoBanco(u)).toEqual([]);
    expect(
      (await trilha(u)).filter(
        (x) => x.acao === 'PACIENTE_RESPONDEU_PASSAPORTE',
      ),
    ).toEqual([]);
    await abrirPassaporte(c.token).expect(200);
    await responderPassaporte(c.token, CORPO_PUBLICO).expect(201);
  });
});

describe('log publico', () => {
  it('nenhum log nem saida do processo contem token, hash, nome do paciente nem texto do formulario', async () => {
    const linhas: string[] = [];
    const guardar = (...args: unknown[]) => {
      linhas.push(
        args
          .map((x) =>
            x instanceof Error ? `${x.message} ${x.stack}` : JSON.stringify(x),
          )
          .join(' '),
      );
    };
    const logger: LoggerService = {
      log: guardar,
      error: guardar,
      warn: guardar,
      debug: guardar,
      verbose: guardar,
      fatal: guardar,
    };
    const saida = [
      jest.spyOn(process.stdout, 'write'),
      jest.spyOn(process.stderr, 'write'),
    ];
    const appLog = await criarAppSemLimite({ logger });
    const mesmo = app;
    app = appLog; // os helpers usam `app`
    const tokens: string[] = [];
    const TEXTO_LOG = `SEGREDO-LOG-${sufixo}`;
    try {
      const u = await novoUsuario();
      const p = await novoPaciente(u);
      const c = await novoPassaporte(u, p);
      tokens.push(c.token);
      await abrirPassaporte(c.token).expect(200);
      await abrirPassaporte(gerarToken()).expect(404);
      await responderPassaporte(c.token, {
        ...CORPO_PUBLICO,
        trazer: `${TEXTO_LOG}-${'x'.repeat(2001)}`,
      }).expect(400);
      await responderPassaporte(c.token, {
        ...CORPO_PUBLICO,
        trazer: TEXTO_LOG,
        semana: TEXTO_LOG,
      }).expect(201);
      await responderPassaporte(c.token, CORPO_PUBLICO).expect(404);
    } finally {
      app = mesmo;
      saida.forEach((s) => s.mockRestore());
      await appLog.close();
    }
    const tudo =
      linhas.join('\n') +
      saida.map((s) => JSON.stringify(s.mock.calls)).join('\n');
    expect(linhas.length).toBeGreaterThan(0);
    for (const t of tokens) {
      expect(tudo).not.toContain(t);
      expect(tudo).not.toContain(hashToken(t));
    }
    expect(tudo).not.toContain(TEXTO_LOG);
    expect(tudo).not.toContain(NOME_PACIENTE);
  });
});

describe('throttler publico do passaporte (app COM limites)', () => {
  it('20 por minuto por IP; o 21o e 429 com Retry-After, corpo generico e os cabecalhos privados', async () => {
    const comLimite = await criarApp();
    try {
      for (let i = 0; i < 20; i++) {
        await request(comLimite.getHttpServer())
          .get(`/publico/passaporte/${gerarToken()}`)
          .expect(404);
      }
      const res = await request(comLimite.getHttpServer())
        .get(`/publico/passaporte/${gerarToken()}`)
        .expect(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(JSON.stringify(res.body)).toContain('Muitas tentativas');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      // cada rota tem o proprio contador por IP (chave do throttler = rota + IP)
      for (let i = 0; i < 20; i++) {
        await request(comLimite.getHttpServer())
          .post(`/publico/passaporte/${gerarToken()}`)
          .send(CORPO_PUBLICO)
          .expect(404);
      }
      const r2 = await request(comLimite.getHttpServer())
        .post(`/publico/passaporte/${gerarToken()}`)
        .send(CORPO_PUBLICO)
        .expect(429);
      expect(r2.headers['cache-control']).toBe('no-store');
      expect(r2.headers['referrer-policy']).toBe('no-referrer');
      // o resto da API nao e afetado
      await request(comLimite.getHttpServer()).get('/saude').expect(200);
    } finally {
      await comLimite.close();
    }
  });
});

describe('GET /pacientes/:pacienteId/passaportes (ficha)', () => {
  const listarPassaportes = (u: Usuario | undefined, pacienteId: string) =>
    com(u, http().get(`/pacientes/${pacienteId}/passaportes`));

  it('200 [] enquanto nao houver resposta (sem convite, PENDENTE ou CANCELADO)', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    expect((await listarPassaportes(u, p).expect(200)).body).toEqual([]);
    await novoPassaporte(u, p);
    expect((await listarPassaportes(u, p).expect(200)).body).toEqual([]);
    const c = await novoPassaporte(u, p);
    await cancelarPassaporte(u, p, c.id).expect(200);
    expect((await listarPassaportes(u, p).expect(200)).body).toEqual([]);
  });

  it('200 resposta decifrada no formato exato da ficha: notas numericas, respondidoEm ISO, zero chaves Cifrado e zero envelope', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const c = await novoPassaporte(u, p);
    await abrirPassaporte(c.token).expect(200);
    await responderPassaporte(c.token, {
      comoEsta: 4,
      sono: 2,
      apetite: 3,
      trazer: 'levar o exame novo',
      semana: 'Semana de 15 a 21',
    }).expect(201);
    const res = await listarPassaportes(u, p).expect(200);
    expect(res.body).toHaveLength(1);
    const [r] = res.body as Record<string, unknown>[];
    expect(Object.keys(r).sort()).toEqual([
      'apetite',
      'comoEsta',
      'id',
      'respondidoEm',
      'semana',
      'sono',
      'trazer',
    ]);
    expect(r).toMatchObject({
      comoEsta: 4,
      sono: 2,
      apetite: 3,
      trazer: 'levar o exame novo',
      semana: 'Semana de 15 a 21',
    });
    expect(typeof r.comoEsta).toBe('number');
    expect(typeof r.sono).toBe('number');
    expect(typeof r.apetite).toBe('number');
    expect(new Date(r.respondidoEm as string).toISOString()).toBe(
      r.respondidoEm,
    );
    const bruto = JSON.stringify(res.body);
    expect(bruto).not.toMatch(/Cifrado/i);
    expect(bruto).not.toContain('v1.k1.');
    expect(bruto).not.toContain(c.token);
  });

  it('resposta sem trazer nem semana: GET devolve as duas como string vazia', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const c = await novoPassaporte(u, p);
    await abrirPassaporte(c.token).expect(200);
    await responderPassaporte(c.token, CORPO_PUBLICO).expect(201);
    const res = await listarPassaportes(u, p).expect(200);
    expect(res.body).toHaveLength(1);
    const [r] = res.body as Record<string, unknown>[];
    expect(r).toMatchObject({ trazer: '', semana: '' });
  });

  it('forasteiro e ADMIN da MESMA clinica recebem o MESMO 404 do paciente inexistente; senha provisoria 403; sem token 401; sem uuid 400', async () => {
    const admin = await novoUsuario();
    const email = `colega-lista-${sufixo}-${++n}@teste.local`;
    await com(admin, http().post('/psicologos'))
      .send({ nome: 'Colega', email, senha: SENHA, abordagemPadrao: 'TCC' })
      .expect(201);
    const colega = { token: await login(email) } as Usuario;
    await listarPassaportes(colega, randomUUID()).expect(403);
    const nova = await com(
      colega,
      http().post('/auth/trocar-senha').set(CLIENTE),
    )
      .send({ senhaAtual: SENHA, novaSenha: 'outra-senha-456' })
      .expect(200);
    const a = { token: (nova.body as { token: string }).token } as Usuario;
    const p = await novoPaciente(a);
    const c = await novoPassaporte(a, p);
    await abrirPassaporte(c.token).expect(200);
    await responderPassaporte(c.token, CORPO_PUBLICO).expect(201);
    expect((await listarPassaportes(a, p).expect(200)).body).toHaveLength(1);

    const naoExiste = await listarPassaportes(a, randomUUID()).expect(404);
    expect((await listarPassaportes(admin, p).expect(404)).body).toEqual(
      naoExiste.body,
    );
    const b = await novoUsuario();
    expect((await listarPassaportes(b, p).expect(404)).body).toEqual(
      naoExiste.body,
    );
    await listarPassaportes(undefined, p).expect(401);
    await listarPassaportes(a, 'nao-e-uuid').expect(400);
  });

  it('historico mais recente primeiro com teto de 20; PENDENTE e CANCELADO ficam fora', async () => {
    const u = await novoUsuario();
    const p = await novoPaciente(u);
    const base = Date.now();
    const spy = jest.spyOn(relogio, 'agora');
    try {
      for (let i = 0; i < 21; i++) {
        const c = await novoPassaporte(u, p);
        await abrirPassaporte(c.token).expect(200);
        spy.mockReturnValue(new Date(base + (i + 1) * 3_600_000));
        await responderPassaporte(c.token, {
          ...CORPO_PUBLICO,
          trazer: `resposta ${i}`,
        }).expect(201);
      }
    } finally {
      spy.mockRestore();
    }
    const pendente = await novoPassaporte(u, p);
    const cancelado = await novoPassaporte(u, p);
    await cancelarPassaporte(u, p, cancelado.id).expect(200);

    const res = await listarPassaportes(u, p).expect(200);
    const linhas = res.body as {
      id: string;
      trazer: string;
      respondidoEm: string;
    }[];
    expect(linhas).toHaveLength(20);
    expect(linhas.map((l) => l.trazer)).toEqual(
      Array.from({ length: 20 }, (_, k) => `resposta ${20 - k}`),
    );
    // PENDENTE e CANCELADO ficam FORA porque nunca tem resposta: a policy RESTRICTIVE de
    // INSERT so deixa nascer resposta com o convite ja USADO, e o trigger barra sair de
    // estado final ate para o dono (sem desvio por flag) — resposta de convite fora de USADO
    // e impossivel no banco, entao a API nao consegue exercitar o filtro `convite.estado =
    // USADO` do service (cintura extra). O que da para conferir na fonte: nenhuma resposta
    // do banco aponta para os convites sem resposta, e o que a lista mostra existe no banco.
    const respostas = await respostasNoBanco(u);
    expect(respostas).toHaveLength(21);
    const convitesComResposta = respostas.map((r) => r.conviteId);
    expect(convitesComResposta).not.toContain(pendente.id);
    expect(convitesComResposta).not.toContain(cancelado.id);
    const idsNoBanco = respostas.map((r) => r.id);
    for (const l of linhas) expect(idsNoBanco).toContain(l.id);
    const ts = linhas.map((l) => Date.parse(l.respondidoEm));
    for (let i = 1; i < ts.length; i++) expect(ts[i]).toBeLessThan(ts[i - 1]);
  });
});
