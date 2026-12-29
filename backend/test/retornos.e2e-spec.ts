import { randomUUID } from 'node:crypto';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import {
  apagarClinicas,
  corpoClinica,
  criarAppSemLimite,
} from './criar-app-sem-limite';
import { CLIENTE_API } from './cliente-api';

// Item 81 (Task 2) ponta a ponta: registro manual de sessao (POST/DELETE) e ajuste do prazo de
// retorno (PATCH /eu/retorno-dias). Identidade de 404 (alheio == inexistente), senha provisoria
// 403, limites do DTO e auditoria na mesma transacao sem nenhum conteudo.
const sufixo = randomUUID().slice(0, 8);
const SENHA = 'senha-forte-123';
type U = { clinicaId: string; psicologoId: string; token: string };

let app: NestExpressApplication;
const criadas: string[] = [];
let n = 0;

const http = () => request(app.getHttpServer());
const com = (t: string | undefined, r: request.Test) =>
  t ? r.set('Authorization', `Bearer ${t}`) : r;

// Datas SEMPRE calculadas a partir de hoje (UTC), nunca hardcode: a janela de 2 anos caducaria
// em dez/2028 e a suite viraria bomba-relógio.
const diaUtc = (d: Date) => d.toISOString().slice(0, 10);
const hoje = () => diaUtc(new Date());
const diasAtras = (n: number) => diaUtc(new Date(Date.now() - n * 86_400_000));
const amanha = () => diaUtc(new Date(Date.now() + 86_400_000));

async function novaClinica(): Promise<U> {
  const email = `ret-${++n}-${sufixo}@teste.local`;
  const res = await http()
    .post('/clinicas')
    .set(CLIENTE_API)
    .send(corpoClinica(email, { senha: SENHA }))
    .expect(201);
  const { clinicaId, psicologoId } = res.body as {
    clinicaId: string;
    psicologoId: string;
  };
  criadas.push(clinicaId);
  const login = await http()
    .post('/auth/login')
    .set(CLIENTE_API)
    .send({ email, senha: SENHA })
    .expect(200);
  return {
    clinicaId,
    psicologoId,
    token: (login.body as { token: string }).token,
  };
}

const novoPaciente = async (u: U): Promise<string> => {
  const res = await com(
    u.token,
    http()
      .post('/pacientes')
      .send({ nome: `Ana ${sufixo}-${n}` }),
  ).expect(201);
  return (res.body as { id: string }).id;
};

const registrar = (u: U | undefined, pacienteId: string, corpo: object) =>
  com(
    u?.token,
    http().post(`/pacientes/${pacienteId}/sessoes-manuais`).send(corpo),
  );
const apagar = (u: U | undefined, pacienteId: string, id: string) =>
  com(
    u?.token,
    http().delete(`/pacientes/${pacienteId}/sessoes-manuais/${id}`),
  );
const ajustar = (t: string | undefined, corpo: object) =>
  com(t, http().patch('/eu/retorno-dias').send(corpo));

const linha = (u: U, id: string) =>
  app.get(TenantPrismaService).runComoUsuario(u, (tx) =>
    tx.sessaoManual.findFirst({
      where: { id },
      select: { id: true, pacienteId: true, realizadaEm: true },
    }),
  );

const trilha = (u: U) =>
  app.get(TenantPrismaService).runComoUsuario(u, (tx) =>
    tx.auditoria.findMany({
      select: { acao: true, recurso: true, recursoId: true },
      orderBy: { criadoEm: 'asc' },
    }),
  ) as Promise<{ acao: string; recurso: string; recursoId: string | null }[]>;

const prazoNoBanco = (u: U) =>
  app.get(TenantPrismaService).runComoUsuario(u, (tx) =>
    tx.psicologo.findFirstOrThrow({
      where: { id: u.psicologoId },
      select: { retornoDias: true },
    }),
  ) as Promise<{ retornoDias: number }>;

let a: U;
let b: U;
let pa: string;
let pb: string;

beforeAll(async () => {
  app = await criarAppSemLimite();
  a = await novaClinica();
  b = await novaClinica();
  pa = await novoPaciente(a);
  pb = await novoPaciente(b);
});

afterAll(async () => {
  await apagarClinicas(app, criadas);
  await app.close();
});

describe('POST /pacientes/:id/sessoes-manuais', () => {
  it('registra a data de hoje (pura), grava a linha com o dono do token e audita sem conteudo', async () => {
    const res = await registrar(a, pa, { realizadaEm: hoje() }).expect(201);
    const corpo = res.body as { id: string; realizadaEm: string };
    const { id, realizadaEm } = corpo;
    expect(Object.keys(corpo).sort()).toEqual(['id', 'realizadaEm']);
    expect(realizadaEm).toBe(`${hoje()}T00:00:00.000Z`);
    const l = await linha(a, id);
    expect(l).toEqual({
      id,
      pacienteId: pa,
      realizadaEm: new Date(`${hoje()}T00:00:00.000Z`),
    });
    const tr = await trilha(a);
    expect(tr).toContainEqual({
      acao: 'REGISTROU_SESSAO_MANUAL',
      recurso: 'Retornos',
      recursoId: id,
    });
    // A trilha nao carrega dado do paciente: nome nunca aparece na trilha.
    expect(JSON.stringify(tr)).not.toContain(`Ana ${sufixo}`);
  });

  it('aceita data pura (YYYY-MM-DD) e mais de uma sessao para o mesmo paciente', async () => {
    const r1 = await registrar(a, pa, { realizadaEm: diasAtras(28) }).expect(
      201,
    );
    const r2 = await registrar(a, pa, { realizadaEm: diasAtras(27) }).expect(
      201,
    );
    expect((r1.body as { id: string }).id).not.toBe(
      (r2.body as { id: string }).id,
    );
  });

  it('data futura, +2 anos, data-hora ou formato errado = 400 sem ecoar a data, sem gravar nada', async () => {
    const antes = (await trilha(a)).filter(
      (l) => l.acao === 'REGISTROU_SESSAO_MANUAL',
    ).length;
    for (const realizadaEm of [
      amanha(),
      '2020-01-01',
      new Date().toISOString(), // data-hora: o DTO so aceita AAAA-MM-DD
      '27/12/2026',
      ' Ontem ',
    ]) {
      const res = await registrar(a, pa, { realizadaEm }).expect(400);
      expect(JSON.stringify(res.body)).not.toContain(String(realizadaEm));
    }
    const depois = (await trilha(a)).filter(
      (l) => l.acao === 'REGISTROU_SESSAO_MANUAL',
    ).length;
    expect(depois).toBe(antes);
  });

  it('paciente de outra clinica = MESMO 404 do inexistente, sem gravar', async () => {
    const inexistente = await registrar(a, randomUUID(), {
      realizadaEm: hoje(),
    }).expect(404);
    const alheio = await registrar(b, pa, { realizadaEm: hoje() }).expect(404);
    expect(alheio.body).toEqual(inexistente.body);
    expect(JSON.stringify(alheio.body)).toBe(JSON.stringify(inexistente.body));
    expect((alheio.body as { message: string }).message).toBe(
      'Paciente nao encontrado',
    );
  });

  it('paciente anonimizado (spec 9): POST = 404 Paciente nao encontrado e zero INSERT', async () => {
    // O exigirPaciente (excluidoEm: null) do service barra primeiro, antes ate do trigger; a
    // barreira REAL e de banco: o trigger compartilhado da Task 1 nega INSERT do praxis_app em
    // paciente anonimizado mesmo que o codigo falhe. Aqui se prova o caminho da rota.
    const p = await novoPaciente(a);
    await com(
      a.token,
      http().post(`/pacientes/${p}/excluir`).send({ confirmacao: 'EXCLUIR' }),
    ).expect(200);
    const res = await registrar(a, p, { realizadaEm: hoje() }).expect(404);
    expect((res.body as { message: string }).message).toBe(
      'Paciente nao encontrado',
    );
    const qtd = await app
      .get(TenantPrismaService)
      .runComoUsuario(a, (tx) =>
        tx.sessaoManual.count({ where: { pacienteId: p } }),
      );
    expect(qtd).toBe(0);
  });

  it('senha provisoria = 403 em toda rota nova', async () => {
    const clinicaC = await novaClinica();
    const emailPsi = `prov-${sufixo}@teste.local`;
    await com(
      clinicaC.token,
      http().post('/psicologos').send({
        nome: 'Provisorio',
        email: emailPsi,
        senha: SENHA,
        abordagemPadrao: 'TCC',
      }),
    ).expect(201);
    const login = await http()
      .post('/auth/login')
      .set(CLIENTE_API)
      .send({ email: emailPsi, senha: SENHA })
      .expect(200);
    const t = (login.body as { token: string }).token;
    const pc = await novoPaciente(clinicaC);
    await registrar({ ...clinicaC, token: t }, pc, {
      realizadaEm: diasAtras(9),
    }).expect(403);
    await apagar({ ...clinicaC, token: t }, pc, randomUUID()).expect(403);
    await ajustar(t, { retornoDias: 30 }).expect(403);
  });
});

describe('DELETE /pacientes/:id/sessoes-manuais/:id', () => {
  it('apaga a propria sessao (204 vazio) e audita; depois a linha some', async () => {
    const reg = await registrar(a, pa, { realizadaEm: diasAtras(3) }).expect(
      201,
    );
    const id = (reg.body as { id: string }).id;
    const res = await apagar(a, pa, id).expect(204);
    expect(res.body).toEqual({});
    expect(await linha(a, id)).toBeNull();
    expect(await trilha(a)).toContainEqual({
      acao: 'APAGOU_SESSAO_MANUAL',
      recurso: 'Retornos',
      recursoId: id,
    });
  });

  it('id inexistente, id alheio e id de outro paciente = MESMO 404, sem apagar nada', async () => {
    const reg = await registrar(b, pb, { realizadaEm: diasAtras(4) }).expect(
      201,
    );
    const sessaoB = (reg.body as { id: string }).id;
    const inexistente = await apagar(b, pb, randomUUID()).expect(404);
    // A tenta apagar a sessao de B pela rota de um paciente INEXISTENTE de A...
    const alheioPaciente = await apagar(a, randomUUID(), sessaoB).expect(404);
    expect((alheioPaciente.body as { message: string }).message).toBe(
      'Paciente nao encontrado',
    );
    // ...e pela rota de um PACIENTE SEU: a sessao nao e daquele paciente -> 404 de sessao.
    const pa2 = await novoPaciente(a);
    const sessaoErrada = await apagar(a, pa2, sessaoB).expect(404);
    expect((sessaoErrada.body as { message: string }).message).toBe(
      'Sessao manual nao encontrada',
    );
    expect(await linha(b, sessaoB)).not.toBeNull();
    // B apaga a propria e o corpo bate com o do inexistente, byte a byte.
    const ok = await apagar(b, pb, sessaoB).expect(204);
    expect(ok.body).toEqual({});
    expect(sessaoErrada.body).toEqual(inexistente.body);
  });

  it('sem token = 401', async () => {
    await registrar(undefined, pa, { realizadaEm: diasAtras(1) }).expect(401);
    await apagar(undefined, pa, randomUUID()).expect(401);
    await ajustar(undefined, { retornoDias: 30 }).expect(401);
  });
});

describe('PATCH /eu/retorno-dias', () => {
  it('ajusta a propria linha (200 {retornoDias} so) e persiste; audita com o id do psicologo', async () => {
    const res = await ajustar(a.token, { retornoDias: 45 }).expect(200);
    expect(res.body).toEqual({ retornoDias: 45 });
    expect(await prazoNoBanco(a)).toEqual({ retornoDias: 45 });
    expect(await trilha(a)).toContainEqual({
      acao: 'AJUSTOU_RETORNO_DIAS',
      recurso: 'Retornos',
      recursoId: a.psicologoId,
    });
    // O outro nao mudou.
    expect(await prazoNoBanco(b)).toEqual({ retornoDias: 30 });
  });

  it('fora de 7-365, nao inteiro ou campo extra = 400, sem gravar', async () => {
    for (const corpo of [
      { retornoDias: 366 },
      { retornoDias: 6 },
      { retornoDias: 30.5 },
      { retornoDias: 'abc' },
      { retornoDias: 30, extra: 1 },
      {},
    ]) {
      await ajustar(a.token, corpo).expect(400);
    }
    expect(await prazoNoBanco(a)).toEqual({ retornoDias: 45 });
  });

  it('os bordos 7 e 365 passam', async () => {
    await ajustar(a.token, { retornoDias: 7 }).expect(200);
    await ajustar(a.token, { retornoDias: 365 }).expect(200);
    expect(await prazoNoBanco(a)).toEqual({ retornoDias: 365 });
  });
});
