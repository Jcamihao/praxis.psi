import { randomUUID } from 'node:crypto';
import { LoggerService } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { isUUID } from 'class-validator';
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

// Item 82 ponta a ponta (Task 2 + Task 3): criar/concluir/listar combinados e pendencias e
// panorama da ficha — shape
// exato das respostas, cifragem real com o AAD da linha, identidade de 404 (inexistente ==
// de colega == ja concluida; paciente alheio == inexistente), senha provisoria 403, teto de
// 100, ordem da lista e auditoria/log sem nenhum conteudo clinico.
const sufixo = randomUUID().slice(0, 8);
const SENHA = 'senha-forte-123';
type U = { clinicaId: string; psicologoId: string; token: string };
type Item = {
  id: string;
  tipo: string;
  texto: string;
  dataAlvo: string | null;
  estado: string;
  concluidoEm: string | null;
  criadoEm: string;
};

let app: NestExpressApplication;
const criadas: string[] = [];
let n = 0;

const http = () => request(app.getHttpServer());
const com = (t: string | undefined, r: request.Test) =>
  t ? r.set('Authorization', `Bearer ${t}`) : r;

// Datas SEMPRE calculadas a partir de hoje (UTC), nunca hardcode (a janela de 2 anos
// caducaria e a suite viraria bomba-relogio). `janelaFutura(2, 1)` = hoje + 2 anos + 1 dia.
const diaUtc = (d: Date) => d.toISOString().slice(0, 10);
const hoje = () => diaUtc(new Date());
const janela = (anos: number, dias: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() + anos);
  d.setUTCDate(d.getUTCDate() + dias);
  return diaUtc(d);
};

async function novaClinica(): Promise<U> {
  const email = `fic-${++n}-${sufixo}@teste.local`;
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

const criarP = (u: U | undefined, p: string, corpo: object) =>
  com(u?.token, http().post(`/pacientes/${p}/pendencias`).send(corpo));
const concluirP = (u: U | undefined, p: string, id: string) =>
  com(u?.token, http().post(`/pacientes/${p}/pendencias/${id}/concluir`));
const listarP = (u: U | undefined, p: string, estado?: string) =>
  com(
    u?.token,
    http().get(
      `/pacientes/${p}/pendencias${estado ? `?estado=${estado}` : ''}`,
    ),
  );

// Linha crua lida pelo dono (prova a cifragem REAL no banco: so o AAD da propria linha abre).
const linhaPend = (u: U, id: string) =>
  app.get(TenantPrismaService).runComoUsuario(u, (tx) =>
    tx.pendencia.findFirst({
      where: { id },
      select: {
        id: true,
        clinicaId: true,
        psicologoId: true,
        tipo: true,
        textoCifrado: true,
        estado: true,
        dataAlvo: true,
      },
    }),
  );

const trilha = (u: U) =>
  app.get(TenantPrismaService).runComoUsuario(u, (tx) =>
    tx.auditoria.findMany({
      select: { acao: true, recurso: true, recursoId: true },
      orderBy: { criadoEm: 'asc' },
    }),
  ) as Promise<{ acao: string; recurso: string; recursoId: string | null }[]>;

const qtdPendencias = (u: U, pacienteId: string) =>
  app
    .get(TenantPrismaService)
    .runComoUsuario(u, (tx) => tx.pendencia.count({ where: { pacienteId } }));

// ---- Panorama (Task 3) ----
// Fluxo REAL de evolucao: rascunho pela rota de documentos + aprovar (nunca INSERT direto),
// com consentimento CONCEDIDO (exigido no criar). Datas sempre relativas a hoje (UTC).
const panorama = (u: U | undefined, p: string) =>
  com(u?.token, http().get(`/pacientes/${p}/panorama`));

const diasAtras = (dias: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - dias);
  return diaUtc(d);
};

const conceder = async (u: U, p: string) => {
  await com(
    u.token,
    http().post(`/pacientes/${p}/consentimento`).send({ evento: 'CONCEDIDO' }),
  ).expect(201);
};

const criarDoc = async (
  u: U,
  p: string,
  corpo: { tipo: string; conteudo: string; dataSessao?: string },
) =>
  (
    await com(
      u.token,
      http().post(`/pacientes/${p}/documentos`).send(corpo),
    ).expect(201)
  ).body as { id: string };

const evolucaoAprovada = async (
  u: U,
  p: string,
  conteudo: string,
  dataSessao?: string,
) => {
  const d = await criarDoc(u, p, {
    tipo: 'EVOLUCAO',
    conteudo,
    ...(dataSessao && { dataSessao }),
  });
  await com(
    u.token,
    http().post(`/pacientes/${p}/documentos/${d.id}/aprovar`),
  ).expect(200);
  return d.id;
};

type Panorama = {
  ultimaEvolucao: {
    id: string;
    dataSessao: string | null;
    trecho: string;
    atualizadoEm: string;
  } | null;
  pendenciasAbertas: {
    id: string;
    tipo: string;
    texto: string;
    dataAlvo: string | null;
    criadoEm: string;
  }[];
};

let a: U;
let b: U;

beforeAll(async () => {
  app = await criarAppSemLimite();
  a = await novaClinica();
  b = await novaClinica();
});

afterAll(async () => {
  await apagarClinicas(app, criadas);
  await app.close();
});

describe('POST /pacientes/:pacienteId/pendencias', () => {
  it('cria COMBINADO com dataAlvo: 201 de 3 chaves, texto cifrado no banco com o AAD da linha, trilha CRIOU_PENDENCIA sem conteudo e GET default mostra o item', async () => {
    const p = await novoPaciente(a);
    const TEXTO = 'Retomar respiracao guiada antes das provas';
    const res = await criarP(a, p, {
      tipo: 'COMBINADO',
      texto: TEXTO,
      dataAlvo: hoje(),
    }).expect(201);
    const criado = res.body as { id: string; tipo: string; estado: string };
    expect(Object.keys(criado).sort()).toEqual(['estado', 'id', 'tipo']);
    expect(criado.tipo).toBe('COMBINADO');
    expect(criado.estado).toBe('ABERTO');
    expect(isUUID(criado.id)).toBe(true);
    const id = criado.id;

    const l = await linhaPend(a, id);
    expect(l).not.toBe(null);
    const cru = l!;
    // O texto cru NUNCA chega ao banco; o cifrado abre so com o AAD da PROPRIA linha.
    expect(cru.textoCifrado).not.toContain(TEXTO);
    expect(
      app
        .get(CriptografiaService)
        .decifrar(
          cru.clinicaId,
          cru.textoCifrado,
          aadDe('Pendencia', 'textoCifrado', cru.id, cru.psicologoId),
        ),
    ).toBe(TEXTO);
    // dataAlvo grava em meia-noite UTC (o dia, nao o instante).
    expect(cru.dataAlvo).toEqual(new Date(`${hoje()}T00:00:00.000Z`));

    const tr = await trilha(a);
    expect(tr).toContainEqual({
      acao: 'CRIOU_PENDENCIA',
      recurso: 'Pendencias',
      recursoId: id,
    });
    expect(JSON.stringify(tr)).not.toContain(TEXTO);

    const lista = await listarP(a, p).expect(200);
    const itens = lista.body as Item[];
    expect(itens).toHaveLength(1);
    expect(Object.keys(itens[0]).sort()).toEqual([
      'concluidoEm',
      'criadoEm',
      'dataAlvo',
      'estado',
      'id',
      'texto',
      'tipo',
    ]);
    expect(itens[0]).toEqual({
      id,
      tipo: 'COMBINADO',
      texto: TEXTO,
      dataAlvo: `${hoje()}T00:00:00.000Z`,
      estado: 'ABERTO',
      concluidoEm: null,
      criadoEm: itens[0].criadoEm,
    });
    expect(Date.parse(itens[0].criadoEm)).not.toBeNaN();
  });

  it('validacoes 400 SEM eco do texto: 2/1001 caracteres, so espacos, tipo invalido e dataAlvo com hora — e nada e gravado', async () => {
    const p = await novoPaciente(a);
    const antes = (await trilha(a)).filter(
      (l) => l.acao === 'CRIOU_PENDENCIA',
    ).length;
    const MARCA = `SIGILO-${sufixo}`;
    const casos: object[] = [
      { tipo: 'COMBINADO', texto: 'ab' },
      { tipo: 'COMBINADO', texto: '   ' },
      { tipo: 'COMBINADO', texto: MARCA + 'x'.repeat(1001 - MARCA.length) },
      { tipo: 'OUTRO', texto: 'combinado valido' },
      { tipo: 'COMBINADO', dataAlvo: hoje() },
      {
        tipo: 'COMBINADO',
        texto: 'combinado valido',
        dataAlvo: `${hoje()}T10:00:00Z`,
      },
    ];
    for (const corpo of casos) {
      const res = await criarP(a, p, corpo).expect(400);
      expect(JSON.stringify(res.body)).not.toContain(MARCA);
    }
    const depois = (await trilha(a)).filter(
      (l) => l.acao === 'CRIOU_PENDENCIA',
    ).length;
    expect(depois).toBe(antes);
    expect(await qtdPendencias(a, p)).toBe(0);
  });

  it('janela da dataAlvo POR DIA: hoje +/- 2 anos exatos passam; um dia fora de cada lado = 400', async () => {
    const p = await novoPaciente(a);
    await criarP(a, p, {
      tipo: 'PENDENCIA',
      texto: 'bem velha',
      dataAlvo: janela(-2, 0),
    }).expect(201);
    await criarP(a, p, {
      tipo: 'PENDENCIA',
      texto: 'bem futura',
      dataAlvo: janela(2, 0),
    }).expect(201);
    await criarP(a, p, {
      tipo: 'PENDENCIA',
      texto: 'um dia antes',
      dataAlvo: janela(-2, -1),
    }).expect(400);
    await criarP(a, p, {
      tipo: 'PENDENCIA',
      texto: 'um dia depois',
      dataAlvo: janela(2, 1),
    }).expect(400);
    expect(await qtdPendencias(a, p)).toBe(2);
  });

  it('paciente inexistente, de colega ou anonimizado = o MESMO 404 das rotas de pacientes, sem gravar', async () => {
    const inexistente = await criarP(a, randomUUID(), {
      tipo: 'COMBINADO',
      texto: 'combinado valido',
    }).expect(404);
    const pB = await novoPaciente(b);
    const colega = await criarP(a, pB, {
      tipo: 'COMBINADO',
      texto: 'combinado valido',
    }).expect(404);
    const anonimizado = await novoPaciente(a);
    await com(
      a.token,
      http()
        .post(`/pacientes/${anonimizado}/excluir`)
        .send({ confirmacao: 'EXCLUIR' }),
    ).expect(200);
    const ex = await criarP(a, anonimizado, {
      tipo: 'COMBINADO',
      texto: 'combinado valido',
    }).expect(404);
    for (const r of [colega, ex]) {
      expect(JSON.stringify(r.body)).toBe(JSON.stringify(inexistente.body));
      expect((r.body as { message: string }).message).toBe(
        'Paciente nao encontrado',
      );
    }
    expect(await qtdPendencias(a, anonimizado)).toBe(0);
  });
});

describe('POST /pacientes/:pacienteId/pendencias/:id/concluir e GET lista', () => {
  it('concluir: 200 de 3 chaves, item sai das ABERTAS e entra nas CONCLUIDAS com concluidoEm; trilha CONCLUIU_PENDENCIA', async () => {
    const p = await novoPaciente(a);
    const res = await criarP(a, p, {
      tipo: 'PENDENCIA',
      texto: 'ligar para a escola',
    }).expect(201);
    const id = (res.body as { id: string }).id;
    const done = (await concluirP(a, p, id).expect(200)).body as {
      id: string;
      estado: string;
      concluidoEm: string;
    };
    expect(Object.keys(done).sort()).toEqual(['concluidoEm', 'estado', 'id']);
    expect({ id: done.id, estado: done.estado }).toEqual({
      id,
      estado: 'CONCLUIDO',
    });
    expect(Date.parse(done.concluidoEm)).not.toBeNaN();

    expect((await listarP(a, p).expect(200)).body as Item[]).toEqual([]);
    const conc = (await listarP(a, p, 'CONCLUIDAS').expect(200)).body as Item[];
    expect(conc).toHaveLength(1);
    expect(conc[0]).toEqual({
      id,
      tipo: 'PENDENCIA',
      texto: 'ligar para a escola',
      dataAlvo: null,
      estado: 'CONCLUIDO',
      concluidoEm: done.concluidoEm,
      criadoEm: conc[0].criadoEm,
    });
    const tr = await trilha(a);
    expect(tr).toContainEqual({
      acao: 'CONCLUIU_PENDENCIA',
      recurso: 'Pendencias',
      recursoId: id,
    });
    expect(JSON.stringify(tr)).not.toContain('ligar para a escola');
  });

  it('concluir de novo = 404 IGUAL (corpo byte a byte) ao inexistente e ao de colega — sem oraculo "ja concluida"', async () => {
    const pA = await novoPaciente(a);
    const pB = await novoPaciente(b);
    const inexistente = await concluirP(a, pA, randomUUID()).expect(404);
    const pendB = (
      await criarP(b, pB, { tipo: 'COMBINADO', texto: 'dos outros' }).expect(
        201,
      )
    ).body as { id: string };
    const colega = await concluirP(a, pA, pendB.id).expect(404);
    const meu = (
      await criarP(a, pA, { tipo: 'COMBINADO', texto: 'meu' }).expect(201)
    ).body as { id: string };
    await concluirP(a, pA, meu.id).expect(200);
    const repetida = await concluirP(a, pA, meu.id).expect(404);
    const corpoA = JSON.stringify(inexistente.body);
    expect(JSON.stringify(colega.body)).toBe(corpoA);
    expect(JSON.stringify(repetida.body)).toBe(corpoA);
    expect((inexistente.body as { message: string }).message).toBe(
      'Pendencia nao encontrada',
    );
  });

  it('TODAS ordena abertas primeiro (dataAlvo asc NULLS LAST, criadoEm asc) e depois as concluidas', async () => {
    const p = await novoPaciente(a);
    const o1 = (
      await criarP(a, p, {
        tipo: 'COMBINADO',
        texto: 'alvo longe',
        dataAlvo: janela(0, 5),
      }).expect(201)
    ).body as { id: string };
    const o2 = (
      await criarP(a, p, { tipo: 'COMBINADO', texto: 'sem alvo' }).expect(201)
    ).body as { id: string };
    const o3 = (
      await criarP(a, p, {
        tipo: 'PENDENCIA',
        texto: 'alvo perto',
        dataAlvo: janela(0, 2),
      }).expect(201)
    ).body as { id: string };
    const c1 = (
      await criarP(a, p, { tipo: 'PENDENCIA', texto: 'antiga' }).expect(201)
    ).body as { id: string };
    await concluirP(a, p, c1.id).expect(200);
    const todas = (await listarP(a, p, 'TODAS').expect(200)).body as Item[];
    expect(todas.map((i) => i.id)).toEqual([o3.id, o1.id, o2.id, c1.id]);
    // Default = ABERTAS: as tres abertas, mesma ordem, sem a concluida.
    const abertas = (await listarP(a, p).expect(200)).body as Item[];
    expect(abertas.map((i) => i.id)).toEqual([o3.id, o1.id, o2.id]);
  });

  it('?estado fora dos tres valores = 400; sem token = 401 nas tres rotas', async () => {
    const p = await novoPaciente(a);
    await listarP(a, p, 'ABERTO').expect(400);
    await criarP(undefined, p, {
      tipo: 'COMBINADO',
      texto: 'sem token',
    }).expect(401);
    await concluirP(undefined, p, randomUUID()).expect(401);
    await listarP(undefined, p).expect(401);
  });
});

describe('teto de 100 na lista', () => {
  it('com 101 itens gravados no banco, a rota devolve exatamente 100 (ABERTAS e TODAS)', async () => {
    // Seed barato: um createMany (nada de 101 POSTs). Cada linha cifra com o AAD do proprio
    // id — a leitura decifra de verdade os 100 do teto.
    const u = await novaClinica();
    const p = await novoPaciente(u);
    const cripto = app.get(CriptografiaService);
    // criadoEm EXPLICITO e crescente: a ordem do teto fica deterministica e o teste pode
    // NOMEAR quais ids entram (sem isso, empate em criadoEm nao tem ordem garantida).
    const base = Date.UTC(2026, 0, 1);
    const ids = Array.from({ length: 101 }, () => randomUUID());
    await app.get(TenantPrismaService).runComoUsuario(u, async (tx) => {
      const dados = ids.map((id, i) => ({
        id,
        clinicaId: u.clinicaId,
        psicologoId: u.psicologoId,
        pacienteId: p,
        tipo: 'PENDENCIA',
        textoCifrado: cripto.cifrar(
          u.clinicaId,
          'item do teto',
          aadDe('Pendencia', 'textoCifrado', id, u.psicologoId),
        ),
        criadoEm: new Date(base + i * 1000),
      }));
      await tx.pendencia.createMany({ data: dados });
    });
    const abertas = (await listarP(u, p).expect(200)).body as Item[];
    expect(abertas).toHaveLength(100);
    const todas = (await listarP(u, p, 'TODAS').expect(200)).body as Item[];
    expect(todas).toHaveLength(100);
    expect(todas.every((i) => i.texto === 'item do teto')).toBe(true);
    // panorama tem teto PROPRIO: das 101 abertas, as 50 primeiras (spec 5) — com os ids das
    // pontas NOMEADOS: a 1a e a 50a mais antigas (criadoEm asc); a 51a fica de fora.
    const pano = (await panorama(u, p).expect(200)).body as Panorama;
    expect(pano.pendenciasAbertas).toHaveLength(50);
    expect(pano.pendenciasAbertas[0].id).toBe(ids[0]);
    expect(pano.pendenciasAbertas[49].id).toBe(ids[49]);
    expect(pano.pendenciasAbertas.map((i) => i.id)).toEqual(ids.slice(0, 50));
    expect(pano.ultimaEvolucao).toBeNull();
    expect(await qtdPendencias(u, p)).toBe(101);
  }, 30_000);
});

describe('senha provisoria', () => {
  it('403 em tudo do ficha (criar, concluir, listar, panorama) — nenhuma rota nova libera provisoria', async () => {
    const emailPsi = `ficprov-${sufixo}@teste.local`;
    await com(
      a.token,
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
    const p = await novoPaciente(a);
    const u: U = { ...a, token: t };
    await criarP(u, p, { tipo: 'COMBINADO', texto: 'combinado valido' }).expect(
      403,
    );
    await concluirP(u, p, randomUUID()).expect(403);
    await listarP(u, p).expect(403);
    await panorama(u, p).expect(403);
  });
});

describe('log publico', () => {
  it('nenhum log nem saida do processo contem o texto do combinado (nem na criacao, nem no 400)', async () => {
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
    const TEXTO_LOG = `SEGREDO-FICHA-${sufixo}`;
    const MARCA_EVO = `SEGREDO-EVO-${sufixo}`;
    try {
      const u = await novaClinica();
      const p = await novoPaciente(u);
      const res = await criarP(u, p, {
        tipo: 'COMBINADO',
        texto: TEXTO_LOG,
      }).expect(201);
      await listarP(u, p).expect(200);
      await concluirP(u, p, (res.body as { id: string }).id).expect(200);
      // 400 com o texto longo: nem a rejeicao pode ecoar.
      await criarP(u, p, {
        tipo: 'COMBINADO',
        texto: `${TEXTO_LOG}-${'x'.repeat(1001 - TEXTO_LOG.length - 1)}`,
      }).expect(400);
      // panorama (Task 3): texto de EVOLUCAO aprovada crianda pelas rotas reais nunca
      // aparece em log nem na saida do processo — nem lido pelo GET.
      await conceder(u, p);
      await evolucaoAprovada(u, p, `evolugao com ${MARCA_EVO}`, hoje());
      await panorama(u, p).expect(200);
    } finally {
      app = mesmo;
      saida.forEach((s) => s.mockRestore());
      await appLog.close();
    }
    const tudo =
      linhas.join('\n') +
      saida.map((s) => JSON.stringify(s.mock.calls)).join('\n');
    expect(linhas.length).toBeGreaterThan(0);
    expect(tudo).not.toContain(TEXTO_LOG);
    expect(tudo).not.toContain(MARCA_EVO);
  });
});

describe('GET /pacientes/:pacienteId/panorama', () => {
  it('mostra a evolucao APROVADA mais recente e as abertas: corpo EXATO (toEqual), dataSessao AAAA-MM-DD', async () => {
    const p = await novoPaciente(a);
    await conceder(a, p);
    await evolucaoAprovada(a, p, 'sessao antiga', diasAtras(7));
    const maisNova = await evolucaoAprovada(a, p, 'sessao de hoje', hoje());
    const pend = (
      await criarP(a, p, {
        tipo: 'COMBINADO',
        texto: 'respiracao antes da prova',
        dataAlvo: hoje(),
      }).expect(201)
    ).body as { id: string };

    const corpo = (await panorama(a, p).expect(200)).body as Panorama;
    expect(Object.keys(corpo).sort()).toEqual([
      'pendenciasAbertas',
      'ultimaEvolucao',
    ]);
    expect(corpo.ultimaEvolucao).not.toBeNull();
    expect(Object.keys(corpo.ultimaEvolucao!).sort()).toEqual([
      'atualizadoEm',
      'dataSessao',
      'id',
      'trecho',
    ]);
    expect(corpo.ultimaEvolucao!.id).toBe(maisNova);
    expect(corpo.ultimaEvolucao!.trecho).toBe('sessao de hoje');
    expect(corpo.ultimaEvolucao!.dataSessao).toBe(hoje());
    expect(corpo.ultimaEvolucao!.dataSessao).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Date.parse(corpo.ultimaEvolucao!.atualizadoEm)).not.toBeNaN();
    expect(Object.keys(corpo.pendenciasAbertas[0]).sort()).toEqual([
      'criadoEm',
      'dataAlvo',
      'id',
      'texto',
      'tipo',
    ]);
    expect(corpo.pendenciasAbertas[0]).toEqual({
      id: pend.id,
      tipo: 'COMBINADO',
      texto: 'respiracao antes da prova',
      dataAlvo: `${hoje()}T00:00:00.000Z`,
      criadoEm: corpo.pendenciasAbertas[0].criadoEm,
    });
  });

  it('RASCUNHO mais nova e ANAMNESE aprovada mais nova NAO encobrem a EVOLUCAO aprovada mais velha', async () => {
    const p = await novoPaciente(a);
    await conceder(a, p);
    const boa = await evolucaoAprovada(
      a,
      p,
      'aprovada velhinha',
      diasAtras(10),
    );
    await criarDoc(a, p, {
      tipo: 'EVOLUCAO',
      conteudo: 'rascunho mais novo (jamais aparece)',
      dataSessao: hoje(),
    });
    const an = await criarDoc(a, p, {
      tipo: 'ANAMNESE',
      conteudo: 'anamnese aprovada mais nova (tipo errado)',
      dataSessao: hoje(),
    });
    await com(
      a.token,
      http().post(`/pacientes/${p}/documentos/${an.id}/aprovar`),
    ).expect(200);
    const corpo = (await panorama(a, p).expect(200)).body as Panorama;
    expect(corpo.ultimaEvolucao!.id).toBe(boa);
    expect(corpo.ultimaEvolucao!.trecho).toBe('aprovada velhinha');
  });

  it('sem evolucao: ultimaEvolucao null e as abertas continuam la', async () => {
    const p = await novoPaciente(a);
    await criarP(a, p, {
      tipo: 'PENDENCIA',
      texto: 'ligar para a escola',
    }).expect(201);
    const corpo = (await panorama(a, p).expect(200)).body as Panorama;
    expect(corpo.ultimaEvolucao).toBeNull();
    expect(corpo.pendenciasAbertas).toHaveLength(1);
    expect(corpo.pendenciasAbertas[0].texto).toBe('ligar para a escola');
  });

  it('evolucao com mais de 600 caracteres: trecho cortado no ultimo espaco (palavra intacta, sem reticencias)', async () => {
    const p = await novoPaciente(a);
    await conceder(a, p);
    const texto = `${'ab '.repeat(199)}palavra-final-longa`; // 597 + 19 = 616
    await evolucaoAprovada(a, p, texto, hoje());
    const corpo = (await panorama(a, p).expect(200)).body as Panorama;
    const t = corpo.ultimaEvolucao!.trecho;
    expect(t.length).toBeGreaterThan(590);
    expect(t.length).toBeLessThanOrEqual(600);
    expect(texto.startsWith(t)).toBe(true);
    expect(texto[t.length]).toBe(' '); // o corte caiu num espaco: nenhuma palavra partida
    expect(t).not.toContain('palavra-final-longa');
    expect(t).not.toContain('…');
    expect(t).not.toContain('...');
  });

  it('evolucao aprovada SEM dataSessao: e a ultima quando so ela existe (dataSessao null) e NUNCA encobre uma com data (NULLS LAST)', async () => {
    const p = await novoPaciente(a);
    await conceder(a, p);
    // So a sem data existe: ela e a ultima, com dataSessao null no corpo.
    const semData = await evolucaoAprovada(a, p, 'evolucao sem data de sessao');
    let corpo = (await panorama(a, p).expect(200)).body as Panorama;
    expect(corpo.ultimaEvolucao!.id).toBe(semData);
    expect(corpo.ultimaEvolucao!.dataSessao).toBeNull();

    // Chega uma COM data, aprovada DEPOIS: NULLS LAST manda a com data para a frente,
    // mesmo a sem data sendo mais nova no atualizadoEm.
    const comData = await evolucaoAprovada(a, p, 'evolucao com data', hoje());
    corpo = (await panorama(a, p).expect(200)).body as Panorama;
    expect(corpo.ultimaEvolucao!.id).toBe(comData);
    expect(corpo.ultimaEvolucao!.dataSessao).toBe(hoje());
  });

  it('duas aprovadas com a MESMA dataSessao: o empate e decidido por atualizadoEm (a mais recente vence)', async () => {
    const p = await novoPaciente(a);
    await conceder(a, p);
    const ontem = diasAtras(1);
    const primeira = await evolucaoAprovada(a, p, 'primeira do dia', ontem);
    // Pequena espera: atualizadoEm tem resolucao de milissegundos e dois POSTs seguidos
    // podem cair no mesmo ms (o desempate deixaria de ser verificavel).
    await new Promise((r) => setTimeout(r, 20));
    const segunda = await evolucaoAprovada(a, p, 'segunda do dia', ontem);
    const corpo = (await panorama(a, p).expect(200)).body as Panorama;
    expect(corpo.ultimaEvolucao!.id).toBe(segunda);
    expect(corpo.ultimaEvolucao!.trecho).toBe('segunda do dia');

    // Prova de que foi o atualizadoEm (e nao a ordem de chegada da query): as duas linhas
    // existem com a MESMA dataSessao e a segunda tem atualizadoEm maior no banco.
    const [l1, l2] = await app
      .get(TenantPrismaService)
      .runComoUsuario(a, (tx) =>
        tx.documento.findMany({
          where: { id: { in: [primeira, segunda] } },
          select: { id: true, dataSessao: true, atualizadoEm: true },
        }),
      );
    const d1 = l1.id === primeira ? l1 : l2;
    const d2 = l1.id === segunda ? l1 : l2;
    expect(d1.dataSessao).toEqual(d2.dataSessao);
    expect(d2.atualizadoEm.getTime()).toBeGreaterThan(
      d1.atualizadoEm.getTime(),
    );
  });

  it('leitura SEM auditoria: panorama nao acresce nenhuma linha de trilha e o texto da evolucao nunca na trilha', async () => {
    const p = await novoPaciente(a);
    await conceder(a, p);
    const MARCA = `EVO-TRILHA-${sufixo}`;
    await evolucaoAprovada(a, p, `evolugao ${MARCA}`, hoje());
    await criarP(a, p, { tipo: 'COMBINADO', texto: 'algo aberto' }).expect(201);
    const antes = await trilha(a);
    await panorama(a, p).expect(200);
    await panorama(a, p).expect(200);
    expect(await trilha(a)).toEqual(antes);
    expect(JSON.stringify(antes)).not.toContain(MARCA);
  });

  it('paciente inexistente, alheio e anonimizado = o MESMO corpo byte a byte das rotas irmas; colega NUNCA ve evolucao nem pendencias de A (404)', async () => {
    const inexistente = await panorama(a, randomUUID()).expect(404);
    expect((inexistente.body as { message: string }).message).toBe(
      'Paciente nao encontrado',
    );
    const corpoA = JSON.stringify(inexistente.body);
    // irmas: criar pendencia no mesmo id e GET do paciente na rota de pacientes.
    const irma = await criarP(a, randomUUID(), {
      tipo: 'COMBINADO',
      texto: 'combinado valido',
    }).expect(404);
    expect(JSON.stringify(irma.body)).toBe(corpoA);
    const getPac = await com(
      a.token,
      http().get(`/pacientes/${randomUUID()}`),
    ).expect(404);
    expect(JSON.stringify(getPac.body)).toBe(corpoA);

    // colega B no paciente de A: nao ve a evolucao nem as abertas — 404 mesmo corpo
    // (paciente nao e de B; nao existe "panorama vazio" para alheio).
    const pA = await novoPaciente(a);
    await conceder(a, pA);
    await evolucaoAprovada(a, pA, 'segredo de A', hoje());
    await criarP(a, pA, { tipo: 'PENDENCIA', texto: 'aberta de A' }).expect(
      201,
    );
    const colega = await panorama(b, pA).expect(404);
    expect(JSON.stringify(colega.body)).toBe(corpoA);

    // anonimizado: irrecuperavel pela rota (404 antes de qualquer leitura).
    const anon = await novoPaciente(a);
    await com(
      a.token,
      http()
        .post(`/pacientes/${anon}/excluir`)
        .send({ confirmacao: 'EXCLUIR' }),
    ).expect(200);
    const ex = await panorama(a, anon).expect(404);
    expect(JSON.stringify(ex.body)).toBe(corpoA);
  });

  it('pacienteId nao-uuid = 400; sem token = 401', async () => {
    await panorama(a, 'nao-uuid').expect(400);
    await panorama(undefined, randomUUID()).expect(401);
  });
});
