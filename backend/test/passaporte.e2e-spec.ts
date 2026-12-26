import { randomUUID } from 'node:crypto';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { hashToken } from '../src/convite-consentimento/convite.token';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import {
  apagarClinicas,
  corpoClinica,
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
