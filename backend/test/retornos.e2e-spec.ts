import { randomUUID } from 'node:crypto';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  aadDe,
  CriptografiaService,
} from '../src/criptografia/criptografia.service';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import {
  apagarClinicas,
  corpoClinica,
  criarAppSemLimite,
} from './criar-app-sem-limite';
import { CLIENTE_API } from './cliente-api';

// Item 81 ponta a ponta. Task 2: registro manual de sessao (POST/DELETE) e ajuste do prazo de
// retorno (PATCH /eu/retorno-dias) — identidade de 404 (alheio == inexistente), senha provisoria
// 403, limites do DTO e auditoria na mesma transacao sem nenhum conteudo.
// Task 3: GET /retornos-a-vencer — bordos das duas regras, AMBOS, ordenacao, teto, RLS por
// psicologo e mensagem pronta com nome decifrado de verdade.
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

// ---------------------------------------------------------------------------
// Task 3 — GET /retornos-a-vencer.
// FALTOU/REALIZADO sao semeados direto no banco pelo mesmo caminho da rota de desfecho da
// agenda: o INSERT nasce AGENDADO (a policy compromisso_insert_proprio so aceita AGENDADO +
// PENDENTE) e o desfecho chega por UPDATE — nao existe atalho; e assim que se planta falta.
// O nome sai decifrado de verdade da rota; o teste compara com o nome da FIXTURE (nao
// decifra nada aqui). Datas seguem relativas a hoje (nunca hardcode).
// ---------------------------------------------------------------------------
type Item = {
  pacienteId: string;
  nome: string;
  ultimaSessaoEm: string | null;
  diasSemSessao: number | null;
  faltas30d: number;
  motivo: string;
  mensagemPronta: string;
};
const listar = (t?: string) => com(t, http().get('/retornos-a-vencer'));
const itensDe = (res: request.Response) =>
  (res.body as { itens: Item[] }).itens;
const idsDe = (res: request.Response) => itensDe(res).map((i) => i.pacienteId);

const MSG_SESSAO = (nome: string, dias: number) =>
  `Oi, ${nome}! Faz ${dias} dias desde a nossa última conversa. Se fizer sentido a gente retomar, é só me responder e a gente marca um horário.`;
const MSG_FALTAS = (nome: string) =>
  `Oi, ${nome}! Notei que as duas últimas sessões não deram certo. Se ainda quiser retomar, me diga um horário que funciona para você.`;

const pacienteNome = async (u: U, nome: string): Promise<string> => {
  const res = await com(
    u.token,
    http().post('/pacientes').send({ nome }),
  ).expect(201);
  return (res.body as { id: string }).id;
};

const loginToken = async (email: string, senha: string): Promise<string> => {
  const res = await http()
    .post('/auth/login')
    .set(CLIENTE_API)
    .send({ email, senha })
    .expect(200);
  return (res.body as { token: string }).token;
};

const compromissoComEstado = async (
  u: U,
  pacienteId: string,
  diaStr: string,
  estado: 'REALIZADO' | 'FALTOU',
) => {
  const inicio = new Date(`${diaStr}T14:00:00.000Z`);
  await app.get(TenantPrismaService).runComoUsuario(u, async (tx) => {
    const c = await tx.compromisso.create({
      data: {
        id: randomUUID(),
        clinicaId: u.clinicaId,
        psicologoId: u.psicologoId,
        pacienteId,
        inicio,
        fim: new Date(inicio.getTime() + 3_600_000),
        modalidade: 'PRESENCIAL',
      },
    });
    // INSERT so pode nascer AGENDADO (policy); o estado chega por UPDATE, como no PATCH
    // de desfecho da agenda (compromisso_update_proprio deixa; grant de coluna tem estado).
    await tx.compromisso.update({ where: { id: c.id }, data: { estado } });
  });
};

describe('GET /retornos-a-vencer', () => {
  // A suíte do PATCH deixou o prazo de A em 365; esta suíte fixa o proprio estado.
  beforeAll(async () => {
    await ajustar(a.token, { retornoDias: 30 }).expect(200);
  });

  it('200 com o contrato exato; sessao manual ha 31 dias entra SEM_SESSAO com mensagem pronta; 30 exatos fica fora', async () => {
    const nomeV = `Vence ${sufixo}`;
    const pv = await pacienteNome(a, nomeV);
    await registrar(a, pv, { realizadaEm: diasAtras(31) }).expect(201);
    const pj = await pacienteNome(a, `Junta ${sufixo}`);
    await registrar(a, pj, { realizadaEm: diasAtras(30) }).expect(201);
    const res = await listar(a.token).expect(200);
    expect(Object.keys(res.body as object).sort()).toEqual([
      'itens',
      'retornoDias',
    ]);
    expect((res.body as { retornoDias: number }).retornoDias).toBe(30);
    expect(idsDe(res)).toContain(pv);
    expect(idsDe(res)).not.toContain(pj); // 30 dias exatos: ainda nao passou do prazo
    expect(itensDe(res).find((i) => i.pacienteId === pv)).toEqual({
      pacienteId: pv,
      nome: nomeV, // decifragem real da rota bate com a fixture
      ultimaSessaoEm: `${diasAtras(31)}T00:00:00.000Z`,
      diasSemSessao: 31,
      faltas30d: 0,
      motivo: 'SEM_SESSAO',
      mensagemPronta: MSG_SESSAO(nomeV, 31),
    });
    // Nada de dono nem de cifrado no corpo (shape do contrato e tudo).
    expect(JSON.stringify(res.body)).not.toContain(a.clinicaId);
    expect(JSON.stringify(res.body)).not.toContain(a.psicologoId);
    expect(JSON.stringify(res.body)).not.toContain('nomeCifrado');
  });

  it('REALIZADO da agenda (instante) entra na uniao como ultima sessao', async () => {
    const nome = `Agenda ${sufixo}`;
    const p = await pacienteNome(a, nome);
    await compromissoComEstado(a, p, diasAtras(31), 'REALIZADO');
    const res = await listar(a.token).expect(200);
    expect(itensDe(res).find((i) => i.pacienteId === p)).toEqual({
      pacienteId: p,
      nome,
      ultimaSessaoEm: `${diasAtras(31)}T14:00:00.000Z`,
      diasSemSessao: 31, // o dia UTC do instante, nao o instante
      faltas30d: 0,
      motivo: 'SEM_SESSAO',
      mensagemPronta: MSG_SESSAO(nome, 31),
    });
  });

  it('paciente sem historico (nem velho, nem com 1 so falta) nunca entra', async () => {
    const pZero = await pacienteNome(a, `Zero ${sufixo}`);
    const pUma = await pacienteNome(a, `UmaFalta ${sufixo}`);
    await compromissoComEstado(a, pUma, diasAtras(10), 'FALTOU');
    const res = await listar(a.token).expect(200);
    expect(idsDe(res)).not.toContain(pZero);
    expect(idsDe(res)).not.toContain(pUma); // 1 falta nunca comoe FALTAS e nao ha sessao
  });

  it('FALTAS: 2 FALTOU na janela trazem mesmo sem sessao; falta no 30o dia exato CONTA, a do 31o nao', async () => {
    const nomeD = `FaltasDentro ${sufixo}`;
    const dentro = await pacienteNome(a, nomeD);
    await compromissoComEstado(a, dentro, diasAtras(30), 'FALTOU'); // 30o dia: janela >=
    await compromissoComEstado(a, dentro, diasAtras(2), 'FALTOU');
    const fora = await pacienteNome(a, `FaltasFora ${sufixo}`);
    await compromissoComEstado(a, fora, diasAtras(31), 'FALTOU'); // 31o dia: fora da janela
    await compromissoComEstado(a, fora, diasAtras(30), 'FALTOU'); // sobra 1 -> nao comoe
    const res = await listar(a.token).expect(200);
    expect(itensDe(res).find((i) => i.pacienteId === dentro)).toEqual({
      pacienteId: dentro,
      nome: nomeD,
      ultimaSessaoEm: null,
      diasSemSessao: null,
      faltas30d: 2,
      motivo: 'FALTAS',
      mensagemPronta: MSG_FALTAS(nomeD),
    });
    expect(idsDe(res)).not.toContain(fora);
  });

  it('1 falta + sessao vencida: o motivo e SEM_SESSAO (nao composto), com faltas30d = 1', async () => {
    const p = await pacienteNome(a, `Meia ${sufixo}`);
    await registrar(a, p, { realizadaEm: diasAtras(40) }).expect(201);
    await compromissoComEstado(a, p, diasAtras(10), 'FALTOU');
    const res = await listar(a.token).expect(200);
    const item = itensDe(res).find((i) => i.pacienteId === p)!;
    expect(item.motivo).toBe('SEM_SESSAO');
    expect(item.faltas30d).toBe(1);
    expect(item.diasSemSessao).toBe(40);
  });

  it('AMBOS: sessao vencida + 2 faltas; a mensagem e a de sessao, com o dia', async () => {
    const nome = `Ambos ${sufixo}`;
    const p = await pacienteNome(a, nome);
    await registrar(a, p, { realizadaEm: diasAtras(45) }).expect(201);
    await compromissoComEstado(a, p, diasAtras(5), 'FALTOU');
    await compromissoComEstado(a, p, diasAtras(3), 'FALTOU');
    const res = await listar(a.token).expect(200);
    expect(itensDe(res).find((i) => i.pacienteId === p)).toEqual({
      pacienteId: p,
      nome,
      ultimaSessaoEm: `${diasAtras(45)}T00:00:00.000Z`,
      diasSemSessao: 45,
      faltas30d: 2,
      motivo: 'AMBOS',
      mensagemPronta: MSG_SESSAO(nome, 45),
    });
  });

  it('paciente anonimizado (excluidoEm) nunca aparece, nem com sessao vencida', async () => {
    const p = await pacienteNome(a, `Anon ${sufixo}`);
    await registrar(a, p, { realizadaEm: diasAtras(60) }).expect(201);
    await com(
      a.token,
      http().post(`/pacientes/${p}/excluir`).send({ confirmacao: 'EXCLUIR' }),
    ).expect(200);
    const res = await listar(a.token).expect(200);
    expect(idsDe(res)).not.toContain(p);
  });

  it('ordenacao diasSemSessao DESC NULLS LAST, empate por faltas DESC — monotona na lista inteira', async () => {
    const x = await pacienteNome(a, `OrdX ${sufixo}`); // 60 dias
    await registrar(a, x, { realizadaEm: diasAtras(60) }).expect(201);
    const w2 = await pacienteNome(a, `OrdW2 ${sufixo}`); // 40 dias + 2 faltas
    await registrar(a, w2, { realizadaEm: diasAtras(40) }).expect(201);
    await compromissoComEstado(a, w2, diasAtras(6), 'FALTOU');
    await compromissoComEstado(a, w2, diasAtras(4), 'FALTOU');
    const w1 = await pacienteNome(a, `OrdW1 ${sufixo}`); // 40 dias, zero falta
    await registrar(a, w1, { realizadaEm: diasAtras(40) }).expect(201);
    const z = await pacienteNome(a, `OrdZ ${sufixo}`); // so faltas (sem dias)
    await compromissoComEstado(a, z, diasAtras(2), 'FALTOU');
    await compromissoComEstado(a, z, diasAtras(1), 'FALTOU');
    const res = await listar(a.token).expect(200);
    const itens = itensDe(res);
    // Vale para TODOS os itens (incluindo resduos dos testes anteriores), nao so os meus.
    const chave = (i: Item) => [i.diasSemSessao ?? -1, i.faltas30d] as const;
    for (let i = 1; i < itens.length; i++) {
      const [pd, pf] = chave(itens[i - 1]);
      const [qd, qf] = chave(itens[i]);
      expect(pd > qd || (pd === qd && pf >= qf)).toBe(true);
    }
    const ids = itens.map((i) => i.pacienteId);
    expect(ids.indexOf(x)).toBeLessThan(ids.indexOf(w2));
    expect(ids.indexOf(w2)).toBeLessThan(ids.indexOf(w1)); // empate nos dias: faltas primeiro
    expect(ids.indexOf(w1)).toBeLessThan(ids.indexOf(z)); // NULLS LAST por ultimo
  });

  it('ADMIN (dono da clinica) ve so os proprios pacientes; o colega ve os dele (spec 4)', async () => {
    const emailCol = `col-${sufixo}@teste.local`;
    await com(
      a.token,
      http().post('/psicologos').send({
        nome: 'Colega Retornos',
        email: emailCol,
        senha: SENHA,
        abordagemPadrao: 'TCC',
      }),
    ).expect(201);
    // Senha provisoria bloqueia as rotas novas: o colega troca a senha (fluxo do item 62)
    // e so entao registra sessao no paciente DELE.
    const t1 = await loginToken(emailCol, SENHA);
    await com(
      t1,
      http()
        .post('/auth/trocar-senha')
        .set(CLIENTE_API)
        .send({ senhaAtual: SENHA, novaSenha: 'nova-senha-forte-456' }),
    ).expect(200);
    const tCol = await loginToken(emailCol, 'nova-senha-forte-456');
    const nomeCol = `Paciente do Colega ${sufixo}`;
    const pCol = await pacienteNome({ ...a, token: tCol }, nomeCol);
    await registrar({ ...a, token: tCol }, pCol, {
      realizadaEm: diasAtras(40),
    }).expect(201);
    const resCol = await listar(tCol).expect(200);
    expect(idsDe(resCol)).toContain(pCol); // o colega ve o proprio
    const resA = await listar(a.token).expect(200);
    expect(idsDe(resA)).not.toContain(pCol); // o ADMIN nao ve paciente de colega...
    expect(JSON.stringify(resA.body)).not.toContain(nomeCol); // ...nem como contagem/nome
  });

  it('psicologo de outra clinica (B) nao ve paciente de A nem como contagem: lista vazia', async () => {
    const res = await listar(b.token).expect(200);
    expect(res.body).toEqual({ retornoDias: 30, itens: [] });
  });

  it('sem token = 401; senha provisoria = 403 (nenhuma rota nova libera provisoria)', async () => {
    await listar(undefined).expect(401);
    const emailP = `prov-lista-${sufixo}@teste.local`;
    await com(
      a.token,
      http().post('/psicologos').send({
        nome: 'Provisorio Lista',
        email: emailP,
        senha: SENHA,
        abordagemPadrao: 'TCC',
      }),
    ).expect(201);
    await listar(await loginToken(emailP, SENHA)).expect(403);
  });

  it('teto de 200: 205 vencidos no banco devolvem exatamente 200 itens', async () => {
    // Semeia direto no banco (410 POSTs HTTP seriam um e2e caro): nomes CIFRADOS DE VERDADE
    // (mesmo AAD da rota) para a decifragem dos 200 itens funcionar. Limpeza = apagarClinicas
    // (SessaoManual e Paciente saem por psicologo sob o desvio de teste).
    const cripto = new CriptografiaService(); // mesma PRAXIS_MASTER_KEY do criarAppSemLimite
    const ids: string[] = [];
    await app.get(TenantPrismaService).runComoUsuario(a, async (tx) => {
      await tx.paciente.createMany({
        data: Array.from({ length: 205 }, () => {
          const id = randomUUID();
          ids.push(id);
          return {
            id,
            clinicaId: a.clinicaId,
            psicologoId: a.psicologoId,
            nomeCifrado: cripto.cifrar(
              a.clinicaId,
              `Teto ${id.slice(0, 8)}`,
              aadDe('Paciente', 'nomeCifrado', id, a.psicologoId),
            ),
          };
        }),
      });
      await tx.sessaoManual.createMany({
        data: ids.map((pacienteId) => ({
          id: randomUUID(),
          clinicaId: a.clinicaId,
          psicologoId: a.psicologoId,
          pacienteId,
          realizadaEm: new Date(`${diasAtras(60)}T00:00:00.000Z`),
        })),
      });
    });
    const res = await listar(a.token).expect(200);
    expect(itensDe(res)).toHaveLength(200);
  });
});
