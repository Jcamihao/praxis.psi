import { randomUUID } from 'node:crypto';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AuditoriaService } from '../src/auditoria/auditoria.service';
import {
  aadDe,
  CriptografiaService,
} from '../src/criptografia/criptografia.service';
import { aadGeracao } from '../src/geracao-ia/geracao-ia.tipos';
import { comoOwner } from './acesso-owner';
import { CLIENTE_API } from './cliente-api';
import {
  apagarClinicas,
  corpoClinica,
  criarAppSemLimite,
} from './criar-app-sem-limite';
import {
  depoisDe,
  ok,
  RASCUNHO_PADRAO,
  status,
  subirIaFalso,
} from './ia-falso';

// Exclusao por anonimizacao (item 26) pela API: POST /pacientes/:id/excluir, o 404 identico, o uso normal
// barrado, o texto original fora de TODAS as colunas (decifrado como dono), a trilha, a corrida e a
// falha no meio. Roda no Postgres real (RLS + funcao SECURITY DEFINER). Nao faz TRUNCATE nem DDL.
const SENHA = 'senha-forte-123';
const sufixo = randomUUID().slice(0, 8);
const email = (n: string) => `exc-${n}-${sufixo}@teste.local`;
const NOME = 'Maria Exclusao Original';
const TEL = '(11) 91234-5678';
const EMAIL_PAC = 'maria.exclusao@exemplo.com';
const NASC = '1990-05-17';
const CLINICO_RASCUNHO = 'TEXTO-CLINICO-RASCUNHO-ORIGINAL';
const CLINICO_APROVADO = 'TEXTO-CLINICO-APROVADO-ORIGINAL';
const PASSA_TRAZER = 'TEXTO-PASSAPORTE-TRAZER-ORIGINAL';
const PASSA_SEMANA = 'TEXTO-PASSAPORTE-SEMANA-ORIGINAL';
const PEND_TEXTO = 'TEXTO-PENDENCIA-ORIGINAL-82';
const COMB_TEXTO = 'TEXTO-COMBINADO-ORIGINAL-82';
// Escalas (item 83): crachas de teste. O que o banco guarda e o JSON serializado das
// respostas — a serializacao (sem espacos) e o que nao pode sobrar apos a anonimizacao.
const PHQ9_CRACHA = [0, 1, 3, 2, 3, 1, 0, 1, 2];
const GAD7_CRACHA = [0, 2, 1, 1, 2, 0, 1];
const TOMB_NOME = 'Paciente excluido';
const TOMB_CONTEUDO = 'Conteudo excluido a pedido (LGPD)';
// Nada disto pode sobrar em nenhuma coluna decifrada depois da exclusao.
const PROIBIDOS = [
  NOME,
  'Maria Exclusao',
  TEL,
  EMAIL_PAC,
  CLINICO_RASCUNHO,
  CLINICO_APROVADO,
  PASSA_TRAZER,
  PASSA_SEMANA,
  PEND_TEXTO,
  COMB_TEXTO,
  JSON.stringify(PHQ9_CRACHA),
  JSON.stringify(GAD7_CRACHA),
];

type Usuario = { clinicaId: string; psicologoId: string; token: string };
type Ids = { p?: string; d?: string; g?: string };
type Linhas = Awaited<ReturnType<typeof lerTudo>>;

let app: NestExpressApplication;
let falso: Awaited<ReturnType<typeof subirIaFalso>>;
let cripto: CriptografiaService;
let admin: Usuario;
let colega: Usuario;
let outraClinica: Usuario;
const criadas: string[] = [];
const envAntes = { ...process.env };

const http = () => request(app.getHttpServer());
const com = (token: string | undefined, r: request.Test) =>
  token ? r.set('Authorization', `Bearer ${token}`) : r;
const corpo = <T>(r: { body: unknown }) => r.body as T;
const dormir = (ms: number) => new Promise((f) => setTimeout(f, ms));

async function login(e: string, senha = SENHA) {
  const res = await http()
    .post('/auth/login')
    .set(CLIENTE_API)
    .send({ email: e, senha })
    .expect(200);
  return (res.body as { token: string }).token;
}

async function novaClinica(e: string): Promise<Usuario> {
  const res = await http()
    .post('/clinicas')
    .set(CLIENTE_API)
    .send(corpoClinica(e, { senha: SENHA }))
    .expect(201);
  const { clinicaId, psicologoId } = res.body as {
    clinicaId: string;
    psicologoId: string;
  };
  criadas.push(clinicaId);
  return { clinicaId, psicologoId, token: await login(e) };
}

// Colega criado pelo ADMIN, ja com a senha trocada (senao toda rota daria 403).
async function novoColega(dono: Usuario, e: string): Promise<Usuario> {
  const res = await http()
    .post('/psicologos')
    .set('Authorization', `Bearer ${dono.token}`)
    .send({ nome: 'Colega', email: e, senha: SENHA, abordagemPadrao: 'ACT' })
    .expect(201);
  const provisorio = await login(e);
  const troca = await http()
    .post('/auth/trocar-senha')
    .set(CLIENTE_API)
    .set('Authorization', `Bearer ${provisorio}`)
    .send({ senhaAtual: SENHA, novaSenha: 'senha-definitiva-1' })
    .expect(200);
  return {
    clinicaId: dono.clinicaId,
    psicologoId: (res.body as { psicologoId: string }).psicologoId,
    token: (troca.body as { token: string }).token,
  };
}

// Leitura como praxis_owner, no contexto do psicologo (RLS). So SELECT.
const lerTudo = (u: Usuario, pid?: string) =>
  comoOwner(
    u.clinicaId,
    async (tx) => ({
      pacientes: await tx.paciente.findMany({
        where: { psicologoId: u.psicologoId, ...(pid && { id: pid }) },
      }),
      documentos: await tx.documento.findMany({
        where: { psicologoId: u.psicologoId, ...(pid && { pacienteId: pid }) },
      }),
      geracoes: await tx.geracaoIa.findMany({
        where: { psicologoId: u.psicologoId, ...(pid && { pacienteId: pid }) },
      }),
      convites: await tx.conviteConsentimento.findMany({
        where: { psicologoId: u.psicologoId, ...(pid && { pacienteId: pid }) },
      }),
      passaportes: await tx.passaporteConvite.findMany({
        where: { psicologoId: u.psicologoId, ...(pid && { pacienteId: pid }) },
      }),
      respostasPass: await tx.passaporteResposta.findMany({
        where: { psicologoId: u.psicologoId, ...(pid && { pacienteId: pid }) },
      }),
      consentimentos: await tx.consentimento.findMany({
        where: { psicologoId: u.psicologoId, ...(pid && { pacienteId: pid }) },
      }),
      sessoesManuais: await tx.sessaoManual.findMany({
        where: { psicologoId: u.psicologoId, ...(pid && { pacienteId: pid }) },
      }),
      pendencias: await tx.pendencia.findMany({
        where: { psicologoId: u.psicologoId, ...(pid && { pacienteId: pid }) },
      }),
      escalas: await tx.escalaAplicacao.findMany({
        where: { psicologoId: u.psicologoId, ...(pid && { pacienteId: pid }) },
      }),
      exclusoes: await tx.auditoria.findMany({
        where: { psicologoId: u.psicologoId, acao: 'EXCLUIU' },
      }),
    }),
    { psicologoId: u.psicologoId },
  );

// Decifra TODA coluna cifrada que o paciente tem no banco, com o AAD da propria linha.
function decifrarTudo(u: Usuario, t: Linhas): string[] {
  const claros: string[] = [];
  const d = (valor: string, aad: string) =>
    claros.push(cripto.decifrar(u.clinicaId, valor, aad));
  for (const p of t.pacientes) {
    d(p.nomeCifrado, aadDe('Paciente', 'nomeCifrado', p.id, u.psicologoId));
    for (const c of [
      'nascimentoCifrado',
      'telefoneCifrado',
      'emailCifrado',
    ] as const) {
      const v = p[c];
      if (v) d(v, aadDe('Paciente', c, p.id, u.psicologoId));
    }
  }
  for (const doc of t.documentos) {
    d(
      doc.conteudoCifrado,
      aadDe('Documento', 'conteudoCifrado', doc.id, u.psicologoId),
    );
  }
  for (const g of t.geracoes) {
    if (g.textoCifrado)
      d(g.textoCifrado, aadGeracao('textoCifrado', g.id, u.psicologoId));
    if (g.mapaCifrado)
      d(g.mapaCifrado, aadGeracao('mapaCifrado', g.id, u.psicologoId));
  }
  for (const r of t.respostasPass) {
    for (const c of [
      'comoEstaCifrado',
      'sonoCifrado',
      'apetiteCifrado',
      'trazerCifrado',
      'semanaCifrado',
    ] as const) {
      d(r[c], aadDe('PassaporteResposta', c, r.id, u.psicologoId));
    }
  }
  for (const p of t.pendencias) {
    d(p.textoCifrado, aadDe('Pendencia', 'textoCifrado', p.id, u.psicologoId));
  }
  for (const e of t.escalas) {
    d(
      e.conteudoCifrado,
      aadDe('EscalaAplicacao', 'conteudoCifrado', e.id, u.psicologoId),
    );
  }
  return claros;
}

async function criarDoc(u: Usuario, pid: string, conteudo: string) {
  const r = await com(u.token, http().post(`/pacientes/${pid}/documentos`))
    .send({ tipo: 'NOTA_BRUTA', conteudo })
    .expect(201);
  return corpo<{ id: string }>(r).id;
}

async function previa(u: Usuario, pid: string, origem: string) {
  const r = await com(
    u.token,
    http().post(`/pacientes/${pid}/documentos/${origem}/previa-ia`),
  )
    .send({ tipoDocumento: 'EVOLUCAO' })
    .expect(201);
  return corpo<{ id: string }>(r).id;
}

const consultar = (u: Usuario, id: string) =>
  com(u.token, http().get(`/geracoes-ia/${id}`));

async function esperar(u: Usuario, id: string, estados: string[]) {
  for (let i = 0; i < 200; i++) {
    const r = await consultar(u, id).expect(200);
    const estado = corpo<{ estado: string }>(r).estado;
    if (estados.includes(estado)) return estado;
    await dormir(50);
  }
  throw new Error(`geracao ${id} nao chegou a ${estados.join('/')}`);
}

// Paciente com: rascunho, aprovado, 1 geracao PRONTA (documento de IA), 1 PREVIA e 1 FALHOU.
async function pacienteComHistorico(u: Usuario) {
  const pid = corpo<{ id: string }>(
    await com(u.token, http().post('/pacientes'))
      .send({ nome: NOME, nascimento: NASC, telefone: TEL, email: EMAIL_PAC })
      .expect(201),
  ).id;
  await com(u.token, http().post(`/pacientes/${pid}/consentimento`))
    .send({ evento: 'CONCEDIDO' })
    .expect(201);
  const rascunho = await criarDoc(u, pid, CLINICO_RASCUNHO);
  const aprovado = await criarDoc(u, pid, CLINICO_APROVADO);
  await com(
    u.token,
    http().post(`/pacientes/${pid}/documentos/${aprovado}/aprovar`),
  ).expect(200);

  const pronta = await previa(u, pid, rascunho);
  await com(u.token, http().post(`/geracoes-ia/${pronta}/confirmar`)).expect(
    202,
  );
  expect(await esperar(u, pronta, ['PRONTO', 'FALHOU'])).toBe('PRONTO');

  const previaIa = await previa(u, pid, aprovado);

  falso.responder(status(503));
  const falhou = await previa(u, pid, rascunho);
  await com(u.token, http().post(`/geracoes-ia/${falhou}/confirmar`)).expect(
    202,
  );
  expect(await esperar(u, falhou, ['FALHOU'])).toBe('FALHOU');
  falso.responder(ok(RASCUNHO_PADRAO));

  return { pid, rascunho, aprovado, pronta, previa: previaIa, falhou };
}

// Excluir pela API: o paciente do token, com a confirmacao exata. Devolve a resposta crua.
const excluir = (u: Usuario | undefined, pid: string) =>
  com(
    u?.token,
    http().post(`/pacientes/${pid}/excluir`).send({ confirmacao: 'EXCLUIR' }),
  );

// Prova que o paciente segue legivel e nao anonimizado (nome original, sem excluidoEm, sem trilha).
async function seguePacienteIntacto(u: Usuario, pid: string) {
  await com(u.token, http().get(`/pacientes/${pid}`)).expect(200);
  const t = await lerTudo(u, pid);
  expect(t.pacientes[0].excluidoEm).toBeNull();
  expect(
    cripto.decifrar(
      u.clinicaId,
      t.pacientes[0].nomeCifrado,
      aadDe('Paciente', 'nomeCifrado', pid, u.psicologoId),
    ),
  ).toBe(NOME);
  expect(t.exclusoes).toHaveLength(0);
}

beforeAll(async () => {
  falso = await subirIaFalso();
  // IA ligada, apontando para o falso (a previa e o executor precisam dela).
  process.env.PRAXIS_IA_HABILITADA = '1';
  process.env.PRAXIS_IA_URL = falso.url;
  process.env.PRAXIS_IA_API_KEY = `chave-so-de-teste-${randomUUID().replace(/-/g, '')}`;
  process.env.PRAXIS_IA_LIMITE_DIARIO = '500';
  app = await criarAppSemLimite();
  cripto = app.get(CriptografiaService);
  const dono = await novaClinica(email('admin'));
  admin = { ...dono, token: dono.token };
  colega = await novoColega(admin, email('colega'));
  outraClinica = await novaClinica(email('outra'));
});

beforeEach(() => falso.responder(ok(RASCUNHO_PADRAO)));

afterEach(() => jest.restoreAllMocks());

afterAll(async () => {
  await apagarClinicas(app, criadas);
  await app.close();
  await falso.fechar();
  process.env = envAntes;
});

describe('POST /pacientes/:id/excluir (item 26, LGPD)', () => {
  it('sem token: 401 (e nada muda)', async () => {
    const p = await pacienteComHistorico(admin);
    await excluir(undefined, p.pid).expect(401);
    await com(admin.token, http().get(`/pacientes/${p.pid}`)).expect(200);
  });

  it('sem corpo: 400 e o paciente segue intacto', async () => {
    const dono = await novaClinica(email('corpo-a'));
    const p = await pacienteComHistorico(dono);
    await com(dono.token, http().post(`/pacientes/${p.pid}/excluir`)).expect(
      400,
    );
    await seguePacienteIntacto(dono, p.pid);
  });

  it('confirmacao em minuscula (excluir): 400 e o paciente segue intacto', async () => {
    const dono = await novaClinica(email('corpo-b'));
    const p = await pacienteComHistorico(dono);
    await com(
      dono.token,
      http()
        .post(`/pacientes/${p.pid}/excluir`)
        .send({ confirmacao: 'excluir' }),
    ).expect(400);
    await seguePacienteIntacto(dono, p.pid);
  });

  it('confirmacao certa com campo extra: 400 e o paciente segue intacto', async () => {
    const dono = await novaClinica(email('corpo-c'));
    const p = await pacienteComHistorico(dono);
    await com(
      dono.token,
      http()
        .post(`/pacientes/${p.pid}/excluir`)
        .send({ confirmacao: 'EXCLUIR', extra: 1 }),
    ).expect(400);
    await seguePacienteIntacto(dono, p.pid);
  });

  it('DELETE /pacientes/:id nao existe mais: 404', async () => {
    const dono = await novaClinica(email('delete-antigo'));
    const p = await pacienteComHistorico(dono);
    await com(dono.token, http().delete(`/pacientes/${p.pid}`)).expect(404);
    await seguePacienteIntacto(dono, p.pid);
  });

  it('o proprio paciente: 200 com excluidoEm (ISO); GET 404; some da lista e fica fora do que o app ve', async () => {
    const dono = await novaClinica(email('dono1'));
    const p = await pacienteComHistorico(dono);
    const outro = corpo<{ id: string }>(
      await com(dono.token, http().post('/pacientes'))
        .send({ nome: 'Outro Paciente' })
        .expect(201),
    ).id;

    const r = await excluir(dono, p.pid).expect(200);
    expect(corpo<{ excluidoEm: string }>(r).excluidoEm).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/,
    );
    await com(dono.token, http().get(`/pacientes/${p.pid}`)).expect(404);

    const lista = corpo<{ id: string }[]>(
      await com(dono.token, http().get('/pacientes')).expect(200),
    );
    expect(lista.map((x) => x.id)).toEqual([outro]);
  });

  it('alheio (colega, outra clinica) e inexistente: 404 com o MESMO corpo; nada muda', async () => {
    const dono = await novaClinica(email('dono2'));
    const p = await pacienteComHistorico(dono);
    const inexistente = await excluir(dono, randomUUID()).expect(404);
    const doColega = await excluir(colega, p.pid).expect(404);
    const deOutraClinica = await excluir(outraClinica, p.pid).expect(404);
    expect(doColega.body).toEqual(inexistente.body);
    expect(deOutraClinica.body).toEqual(inexistente.body);

    const t = await lerTudo(dono, p.pid);
    expect(t.pacientes[0].excluidoEm).toBeNull();
    expect(t.pacientes[0].nomeCifrado).not.toBe(TOMB_NOME);
  });

  it('paciente ja excluido: 404 identico ao inexistente, e a segunda exclusao nao audita de novo', async () => {
    const dono = await novaClinica(email('dono3'));
    const p = await pacienteComHistorico(dono);
    await excluir(dono, p.pid).expect(200);
    const de2 = await excluir(dono, p.pid).expect(404);
    const inexistente = await excluir(dono, randomUUID()).expect(404);
    expect(de2.body).toEqual(inexistente.body);
    const t = await lerTudo(dono, p.pid);
    expect(t.exclusoes).toHaveLength(1);
  });

  it('ADMIN da clinica nao exclui paciente de colega: 404 identico ao inexistente', async () => {
    const dono = await novoColega(admin, email('colega-b'));
    const p = await pacienteComHistorico(dono);
    const doAdmin = await excluir(admin, p.pid).expect(404);
    const inexistente = await excluir(admin, randomUUID()).expect(404);
    expect(doAdmin.body).toEqual(inexistente.body);
    expect((await lerTudo(dono, p.pid)).pacientes[0].excluidoEm).toBeNull();
  });

  it('uso normal do excluido: todo endpoint responde 404 IDENTICO ao de id inexistente', async () => {
    const dono = await novaClinica(email('dono4'));
    const p = await pacienteComHistorico(dono);
    await excluir(dono, p.pid).expect(200);

    const alvos: {
      nome: string;
      m: 'get' | 'post' | 'patch';
      caminho: (i: Ids) => string;
      corpo?: object;
    }[] = [
      { nome: 'GET paciente', m: 'get', caminho: (i) => `/pacientes/${i.p}` },
      {
        nome: 'PATCH paciente',
        m: 'patch',
        caminho: (i) => `/pacientes/${i.p}`,
        corpo: { telefone: '11 90000-0000' },
      },
      {
        nome: 'POST documento',
        m: 'post',
        caminho: (i) => `/pacientes/${i.p}/documentos`,
        corpo: { tipo: 'NOTA_BRUTA', conteudo: 'NOVO TEXTO' },
      },
      {
        nome: 'GET documentos',
        m: 'get',
        caminho: (i) => `/pacientes/${i.p}/documentos`,
      },
      {
        nome: 'GET documento',
        m: 'get',
        caminho: (i) => `/pacientes/${i.p}/documentos/${i.d}`,
      },
      {
        nome: 'PATCH documento',
        m: 'patch',
        caminho: (i) => `/pacientes/${i.p}/documentos/${i.d}`,
        corpo: { conteudo: 'NOVO TEXTO' },
      },
      {
        nome: 'aprovar rascunho',
        m: 'post',
        caminho: (i) => `/pacientes/${i.p}/documentos/${i.d}/aprovar`,
      },
      {
        nome: 'previa de IA',
        m: 'post',
        caminho: (i) => `/pacientes/${i.p}/documentos/${i.d}/previa-ia`,
        corpo: { tipoDocumento: 'EVOLUCAO' },
      },
      {
        nome: 'lista de geracoes',
        m: 'get',
        caminho: (i) => `/pacientes/${i.p}/geracoes-ia`,
      },
      { nome: 'GET geracao', m: 'get', caminho: (i) => `/geracoes-ia/${i.g}` },
      {
        nome: 'GET previa',
        m: 'get',
        caminho: (i) => `/geracoes-ia/${i.g}/previa`,
      },
      {
        nome: 'confirmar geracao',
        m: 'post',
        caminho: (i) => `/geracoes-ia/${i.g}/confirmar`,
      },
      {
        nome: 'GET consentimento',
        m: 'get',
        caminho: (i) => `/pacientes/${i.p}/consentimento`,
      },
      {
        nome: 'POST consentimento',
        m: 'post',
        caminho: (i) => `/pacientes/${i.p}/consentimento`,
        corpo: { evento: 'REVOGADO' },
      },
      {
        nome: 'criar convite',
        m: 'post',
        caminho: (i) => `/pacientes/${i.p}/convites-consentimento`,
      },
      {
        nome: 'listar convites',
        m: 'get',
        caminho: (i) => `/pacientes/${i.p}/convites-consentimento`,
      },
    ];

    for (const a of alvos) {
      const ids: Ids = { p: p.pid, d: p.aprovado, g: p.previa };
      const vazios: Ids = { p: randomUUID(), d: randomUUID(), g: randomUUID() };
      const doExcluido = await com(
        dono.token,
        http()
          [a.m](a.caminho(ids))
          .send(a.corpo ?? {}),
      );
      const deInexistente = await com(
        dono.token,
        http()
          [a.m](a.caminho(vazios))
          .send(a.corpo ?? {}),
      );
      expect({ nome: a.nome, status: doExcluido.status }).toEqual({
        nome: a.nome,
        status: 404,
      });
      expect({ nome: a.nome, corpo: doExcluido.body as unknown }).toEqual({
        nome: a.nome,
        corpo: deInexistente.body as unknown,
      });
    }

    // Nada gravado pelas tentativas: o texto segue o do tombstone (nenhum "NOVO TEXTO").
    const t = await lerTudo(dono, p.pid);
    expect(JSON.stringify(decifrarTudo(dono, t))).not.toContain('NOVO TEXTO');
    expect(t.convites).toHaveLength(0);
  });

  it('documento aprovado e rascunho viram tombstone; o texto original NAO sobra em nenhuma coluna; PRONTA e PREVIA/FALHOU coerentes', async () => {
    const dono = await novaClinica(email('dono5'));
    const p = await pacienteComHistorico(dono);
    const antes = await lerTudo(dono, p.pid);
    const aprovadoAntes = antes.documentos.find((d) => d.id === p.aprovado)!;
    const pronta = antes.geracoes.find((g) => g.id === p.pronta)!;
    expect(pronta.documentoId).not.toBeNull();

    await excluir(dono, p.pid).expect(200);
    const t = await lerTudo(dono, p.pid);

    // Paciente: identificadores somem, excluidoEm marcado.
    const pac = t.pacientes[0];
    expect(pac.excluidoEm).toBeInstanceOf(Date);
    expect(pac.nascimentoCifrado).toBeNull();
    expect(pac.telefoneCifrado).toBeNull();
    expect(pac.emailCifrado).toBeNull();
    expect(
      cripto.decifrar(
        dono.clinicaId,
        pac.nomeCifrado,
        aadDe('Paciente', 'nomeCifrado', p.pid, dono.psicologoId),
      ),
    ).toBe(TOMB_NOME);

    // Documentos: TODOS (rascunho, aprovado e o gerado pela IA) com tombstone e sem data de sessao.
    expect(t.documentos).toHaveLength(3);
    for (const d of t.documentos) {
      expect(
        cripto.decifrar(
          dono.clinicaId,
          d.conteudoCifrado,
          aadDe('Documento', 'conteudoCifrado', d.id, dono.psicologoId),
        ),
      ).toBe(TOMB_CONTEUDO);
      expect(d.dataSessao).toBeNull();
    }
    // Aprovado continua aprovado, com a mesma data de aprovacao.
    const aprovado = t.documentos.find((d) => d.id === p.aprovado)!;
    expect(aprovado.status).toBe('APROVADO');
    expect(aprovado.aprovadoEm).toEqual(aprovadoAntes.aprovadoEm);

    // Geracoes: PRONTA segue PRONTA com cifrados zerados (sem texto); as demais viram tombstone.
    const gPronta = t.geracoes.find((g) => g.id === p.pronta)!;
    expect(gPronta).toMatchObject({
      estado: 'PRONTO',
      textoCifrado: null,
      mapaCifrado: null,
    });
    for (const id of [p.previa, p.falhou]) {
      const g = t.geracoes.find((x) => x.id === id)!;
      expect(
        cripto.decifrar(
          dono.clinicaId,
          g.textoCifrado!,
          aadGeracao('textoCifrado', g.id, dono.psicologoId),
        ),
      ).toBe(TOMB_CONTEUDO);
      expect(
        cripto.decifrar(
          dono.clinicaId,
          g.mapaCifrado!,
          aadGeracao('mapaCifrado', g.id, dono.psicologoId),
        ),
      ).toBe('[]');
    }

    // Nenhum texto original em nenhuma coluna decifrada (o nome aparece dentro do documento
    // gerado pela IA antes da exclusao; depois tem que sumir).
    const claros = decifrarTudo(dono, t).join('\n');
    for (const proibido of PROIBIDOS) {
      expect(claros).not.toContain(proibido);
    }
  });

  it('trilha: exatamente 1 linha EXCLUIU com recursoId do paciente', async () => {
    const dono = await novaClinica(email('dono6'));
    const p = await pacienteComHistorico(dono);
    await excluir(dono, p.pid).expect(200);
    const t = await lerTudo(dono, p.pid);
    expect(t.exclusoes).toHaveLength(1);
    expect(t.exclusoes[0]).toMatchObject({
      acao: 'EXCLUIU',
      recursoId: p.pid,
      recurso: 'Paciente',
    });
  });

  it('duas exclusoes simultaneas: exatamente uma 200 e uma 404 (a funcao garante)', async () => {
    const dono = await novaClinica(email('dono7'));
    const p = await pacienteComHistorico(dono);
    const [a, b] = await Promise.all([
      excluir(dono, p.pid),
      excluir(dono, p.pid),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 404]);
    const perdedora = a.status === 404 ? a : b;
    const inexistente = await excluir(dono, randomUUID()).expect(404);
    expect(perdedora.body).toEqual(inexistente.body);
    expect((await lerTudo(dono, p.pid)).exclusoes).toHaveLength(1);
  });

  it('exclusao com a IA em voo: a chamada termina, nada novo e criado e o pedido vira FALHOU (texto so tombstone)', async () => {
    const dono = await novaClinica(email('dono9'));
    const pid = corpo<{ id: string }>(
      await com(dono.token, http().post('/pacientes'))
        .send({ nome: NOME })
        .expect(201),
    ).id;
    await com(dono.token, http().post(`/pacientes/${pid}/consentimento`))
      .send({ evento: 'CONCEDIDO' })
      .expect(201);
    const origem = await criarDoc(dono, pid, CLINICO_RASCUNHO);
    const g = await previa(dono, pid, origem);
    falso.responder(depoisDe(1200, ok(RASCUNHO_PADRAO)));
    const chamadasAntes = falso.chamadas.length;
    await com(dono.token, http().post(`/geracoes-ia/${g}/confirmar`)).expect(
      202,
    );
    for (let i = 0; i < 100 && falso.chamadas.length === chamadasAntes; i++)
      await dormir(20);
    expect(falso.chamadas.length).toBe(chamadasAntes + 1);

    // Exclui com a chamada ainda pendurada (PENDENTE no banco).
    await excluir(dono, pid).expect(200);

    let t = await lerTudo(dono, pid);
    for (let i = 0; i < 200; i++) {
      t = await lerTudo(dono, pid);
      if (t.geracoes[0].estado !== 'PENDENTE') break;
      await dormir(50);
    }
    expect(t.geracoes[0].estado).toBe('FALHOU');
    // So a nota original (tombstone); o documento da IA nao foi criado (trigger barra o INSERT).
    expect(t.documentos).toHaveLength(1);
    const claros = decifrarTudo(dono, t).join('\n');
    for (const proibido of PROIBIDOS) expect(claros).not.toContain(proibido);
    expect(claros).not.toContain('melhora do sono');
  });

  // Passaporte do Paciente (item 80): o conteudo cifrado das respostas vira tombstone (o texto
  // original para de existir) e o convite PENDENTE e cancelado, igual ao convite de consentimento.
  // A trilha de consentimento e a exclusao seguem intactas.
  it('passaporte: respostas viram tombstone, convite pendente vira CANCELADO e a trilha segue intacta', async () => {
    const dono = await novaClinica(email('passa-exc'));
    const pid = corpo<{ id: string }>(
      await com(dono.token, http().post('/pacientes'))
        .send({ nome: NOME, nascimento: NASC, telefone: TEL, email: EMAIL_PAC })
        .expect(201),
    ).id;
    await com(dono.token, http().post(`/pacientes/${pid}/consentimento`))
      .send({ evento: 'CONCEDIDO' })
      .expect(201);

    const criado = corpo<{ id: string; link: string }>(
      await com(
        dono.token,
        http().post(`/pacientes/${pid}/passaportes`),
      ).expect(201),
    );
    const token = criado.link.slice(criado.link.lastIndexOf('/') + 1);
    await http()
      .post(`/publico/passaporte/${token}`)
      .send({
        comoEsta: 7,
        sono: 3,
        apetite: 9,
        trazer: PASSA_TRAZER,
        semana: PASSA_SEMANA,
      })
      .expect(201);
    const pendente = corpo<{ id: string }>(
      await com(
        dono.token,
        http().post(`/pacientes/${pid}/passaportes`),
      ).expect(201),
    ).id;

    await excluir(dono, pid).expect(200);
    const t = await lerTudo(dono, pid);

    // Resposta: mesma linha, mesmas datas, os 5 cifrados trocados por tombstone valido.
    expect(t.respostasPass).toHaveLength(1);
    const resp = t.respostasPass[0];
    expect(resp.conviteId).toBe(criado.id);
    expect(resp.respondidoEm).toBeInstanceOf(Date);
    for (const c of [
      'comoEstaCifrado',
      'sonoCifrado',
      'apetiteCifrado',
      'trazerCifrado',
      'semanaCifrado',
    ] as const) {
      expect(
        cripto.decifrar(
          dono.clinicaId,
          resp[c],
          aadDe('PassaporteResposta', c, resp.id, dono.psicologoId),
        ),
      ).toBe(TOMB_CONTEUDO);
    }

    // Convite que estava PENDENTE: CANCELADO com usadoEm (mesmo criterio do convite de consentimento).
    const conv = t.passaportes.find((x) => x.id === pendente)!;
    expect(conv.estado).toBe('CANCELADO');
    expect(conv.usadoEm).toBeInstanceOf(Date);
    // O respondido segue USADO (estado final imutavel).
    expect(t.passaportes.find((x) => x.id === criado.id)!.estado).toBe('USADO');

    // Nenhum texto original sobra em nenhuma coluna decifrada (varredura dos PROIBIDOS).
    const claros = decifrarTudo(dono, t).join('\n');
    for (const proibido of PROIBIDOS) {
      expect(claros).not.toContain(proibido);
    }

    // Trilha de consentimento intacta: o CONCEDIDO continua la e a exclusao audita 1 vez.
    expect(t.consentimentos.length).toBeGreaterThan(0);
    expect(t.exclusoes).toHaveLength(1);
  });

  // Ficha de Evolucao (item 82): o texto cifrado de cada Pendencia vira tombstone (funcao irma
  // anonimizar_pendencia, mesma transacao). estado/concluidoEm/dataAlvo/criadoEm SAO metadado
  // nao clinico e ficam INTACTOS (igual Documento: o conteudo morre, o registro fica).
  it('pendencias: texto vira tombstone, estado e datas preservados, POST novo e 404 e a trilha segue intacta', async () => {
    const diaUtc = (x: Date) => x.toISOString().slice(0, 10);
    const dono = await novaClinica(email('pend-exc'));
    const pid = corpo<{ id: string }>(
      await com(dono.token, http().post('/pacientes'))
        .send({ nome: NOME, nascimento: NASC, telefone: TEL, email: EMAIL_PAC })
        .expect(201),
    ).id;

    const criado = corpo<{ id: string }>(
      await com(dono.token, http().post(`/pacientes/${pid}/pendencias`))
        .send({
          tipo: 'PENDENCIA',
          texto: PEND_TEXTO,
          dataAlvo: diaUtc(new Date()),
        })
        .expect(201),
    );
    const combinado = corpo<{ id: string }>(
      await com(dono.token, http().post(`/pacientes/${pid}/pendencias`))
        .send({ tipo: 'COMBINADO', texto: COMB_TEXTO })
        .expect(201),
    );
    const done = corpo<{ concluidoEm: string }>(
      await com(
        dono.token,
        http().post(`/pacientes/${pid}/pendencias/${combinado.id}/concluir`),
      ).expect(200),
    );

    const antes = await lerTudo(dono, pid);
    expect(antes.pendencias).toHaveLength(2);

    await excluir(dono, pid).expect(200);
    const t = await lerTudo(dono, pid);

    // MESMAS linhas: texto trocado por tombstone valido (o original nao decifra mais em lugar
    // nenhum) e estado/datas idênticos aos de antes.
    expect(t.pendencias).toHaveLength(2);
    for (const p of t.pendencias) {
      expect(
        cripto.decifrar(
          dono.clinicaId,
          p.textoCifrado,
          aadDe('Pendencia', 'textoCifrado', p.id, dono.psicologoId),
        ),
      ).toBe(TOMB_CONTEUDO);
      const antesLinha = antes.pendencias.find((x) => x.id === p.id)!;
      // So o cifrado mudou: TUDO o mais (estado, datas, dono) e linha por linha igual.
      expect(p.textoCifrado).not.toBe(antesLinha.textoCifrado);
      const semTexto = (x: typeof p) => {
        const copia: Record<string, unknown> = { ...x };
        delete copia.textoCifrado;
        return copia;
      };
      expect(semTexto(p)).toEqual(semTexto(antesLinha));
    }
    const pend = t.pendencias.find((x) => x.id === criado.id)!;
    expect(pend).toMatchObject({ estado: 'ABERTO', concluidoEm: null });
    expect(pend.dataAlvo).toEqual(
      antes.pendencias.find((x) => x.id === criado.id)!.dataAlvo,
    );
    const comb = t.pendencias.find((x) => x.id === combinado.id)!;
    expect(comb.estado).toBe('CONCLUIDO');
    expect(comb.concluidoEm).toEqual(new Date(done.concluidoEm));

    // POST novo no anonimizado: o MESMO 404 do inexistente e zero linha nova (o service barra;
    // a barreira real de INSERT e o trigger pendencia_paciente_excluido, coberto no ficha-rls).
    const corpoValido = { tipo: 'COMBINADO', texto: 'novo item apos excluir' };
    const novo = await com(
      dono.token,
      http().post(`/pacientes/${pid}/pendencias`),
    )
      .send(corpoValido)
      .expect(404);
    const deInexistente = await com(
      dono.token,
      http().post(`/pacientes/${randomUUID()}/pendencias`),
    )
      .send(corpoValido)
      .expect(404);
    expect(novo.body).toEqual(deInexistente.body);
    expect((await lerTudo(dono, pid)).pendencias).toHaveLength(2);

    // Nenhum texto original sobra em nenhuma coluna decifrada + trilha intacta (1 EXCLUIU).
    const claros = decifrarTudo(dono, t).join('\n');
    for (const proibido of PROIBIDOS) {
      expect(claros).not.toContain(proibido);
    }
    expect(t.exclusoes).toHaveLength(1);
  });

  // Escalas Clinicas (item 83): o conteudo cifrado de cada aplicacao vira tombstone (funcao irma
  // anonimizar_escala, mesma transacao). instrumento/aplicadaEm/estado/invalidadoEm/criadoEm SAO
  // metadado nao clinico e ficam INTACTOS (igual a ficha: o conteudo morre, o registro fica).
  it('escalas: conteudo vira tombstone, instrumento/datas/estado preservados, serie e POST novos e 404 e a trilha segue intacta', async () => {
    const diaUtc = (x: Date) => x.toISOString().slice(0, 10);
    const dono = await novaClinica(email('esc-exc'));
    const pid = corpo<{ id: string }>(
      await com(dono.token, http().post('/pacientes'))
        .send({ nome: NOME, nascimento: NASC, telefone: TEL, email: EMAIL_PAC })
        .expect(201),
    ).id;

    const viva = corpo<{ id: string }>(
      await com(dono.token, http().post(`/pacientes/${pid}/escalas`))
        .send({
          instrumento: 'PHQ9',
          aplicadaEm: diaUtc(new Date(Date.now() - 30 * 86_400_000)),
          respostas: PHQ9_CRACHA,
        })
        .expect(201),
    );
    const registada = corpo<{ id: string }>(
      await com(dono.token, http().post(`/pacientes/${pid}/escalas`))
        .send({
          instrumento: 'GAD7',
          aplicadaEm: diaUtc(new Date(Date.now() - 10 * 86_400_000)),
          respostas: GAD7_CRACHA,
        })
        .expect(201),
    );
    const done = corpo<{ invalidadoEm: string }>(
      await com(
        dono.token,
        http().post(`/pacientes/${pid}/escalas/${registada.id}/invalidar`),
      ).expect(200),
    );

    const antes = await lerTudo(dono, pid);
    expect(antes.escalas).toHaveLength(2);

    await excluir(dono, pid).expect(200);
    const t = await lerTudo(dono, pid);

    // MESMAS linhas: conteudo trocado por tombstone valido (o cracha nao decifra mais em lugar
    // nenhum) e instrumento/datas/estado idênticos aos de antes, linha por linha.
    expect(t.escalas).toHaveLength(2);
    for (const e of t.escalas) {
      const antesLinha = antes.escalas.find((x) => x.id === e.id)!;
      expect(
        cripto.decifrar(
          dono.clinicaId,
          e.conteudoCifrado,
          aadDe('EscalaAplicacao', 'conteudoCifrado', e.id, dono.psicologoId),
        ),
      ).toBe(TOMB_CONTEUDO);
      expect(e.conteudoCifrado).not.toBe(antesLinha.conteudoCifrado);
      const semCifra = (x: typeof e) => {
        const copia: Record<string, unknown> = { ...x };
        delete copia.conteudoCifrado;
        return copia;
      };
      expect(semCifra(e)).toEqual(semCifra(antesLinha));
    }
    // A INVALIDADA continua INVALIDADA com a MESMA data; a VIGENTE segue sem data.
    const iv = t.escalas.find((x) => x.id === registada.id)!;
    expect(iv.estado).toBe('INVALIDADA');
    expect(iv.invalidadoEm).toEqual(new Date(done.invalidadoEm));
    expect(t.escalas.find((x) => x.id === viva.id)!.invalidadoEm).toBeNull();

    // A serie nao e mais livel: GET no anonimizado = o MESMO 404 do inexistente. POST novo
    // no anonimizado: o MESMO 404 e zero linha nova (o service barra; a barreira real de
    // INSERT e o trigger escala_aplicacao_paciente_excluido, coberto no escalas-rls).
    const serie = await com(
      dono.token,
      http().get(`/pacientes/${pid}/escalas`),
    ).expect(404);
    const serieFalsa = await com(
      dono.token,
      http().get(`/pacientes/${randomUUID()}/escalas`),
    ).expect(404);
    expect(serie.body).toEqual(serieFalsa.body);
    const corpoValido = {
      instrumento: 'GAD7',
      aplicadaEm: diaUtc(new Date()),
      respostas: GAD7_CRACHA,
    };
    const novo = await com(dono.token, http().post(`/pacientes/${pid}/escalas`))
      .send(corpoValido)
      .expect(404);
    const novoFalso = await com(
      dono.token,
      http().post(`/pacientes/${randomUUID()}/escalas`),
    )
      .send(corpoValido)
      .expect(404);
    expect(novo.body).toEqual(novoFalso.body);
    expect((await lerTudo(dono, pid)).escalas).toHaveLength(2);

    // Nenhum cracha sobra em nenhuma coluna decifrada (varredura dos PROIBIDOS) + trilha 1.
    const claros = decifrarTudo(dono, t).join('\n');
    for (const proibido of PROIBIDOS) {
      expect(claros).not.toContain(proibido);
    }
    expect(t.exclusoes).toHaveLength(1);
  });

  // SessaoManual (item 81, spec 8): metadado de datas em claro — sobrevive a anonimizacao
  // INTACTO ao lado do tombstone (igual Compromisso: datas nao identificam sem o paciente) e
  // POST novo no anonimizado e o MESMO 404 (o service barra; a barreira real e o trigger de
  // INSERT, coberto no retornos.e2e-spec). Aqui se prova o fluxo real da rota de exclusao.
  it('sessoes manuais: linhas sobrevivem intactas ao lado do tombstone e POST novo e 404', async () => {
    const diaUtc = (x: Date) => x.toISOString().slice(0, 10);
    const diasAtras = (n: number) =>
      diaUtc(new Date(Date.now() - n * 86_400_000));
    const dono = await novaClinica(email('sm-exc'));
    const pid = corpo<{ id: string }>(
      await com(dono.token, http().post('/pacientes'))
        .send({ nome: NOME, nascimento: NASC, telefone: TEL, email: EMAIL_PAC })
        .expect(201),
    ).id;
    const s1 = corpo<{ id: string; realizadaEm: string }>(
      await com(dono.token, http().post(`/pacientes/${pid}/sessoes-manuais`))
        .send({ realizadaEm: diasAtras(400) })
        .expect(201),
    );
    const s2 = corpo<{ id: string; realizadaEm: string }>(
      await com(dono.token, http().post(`/pacientes/${pid}/sessoes-manuais`))
        .send({ realizadaEm: diasAtras(100) })
        .expect(201),
    );
    const antes = await lerTudo(dono, pid);
    expect(antes.sessoesManuais).toHaveLength(2);

    await excluir(dono, pid).expect(200);
    const t = await lerTudo(dono, pid);

    // Sobrevivencia: as MESMAS linhas (id, data e criadoEm) ao lado do paciente-tombstone.
    expect(t.sessoesManuais).toEqual(antes.sessoesManuais);
    expect(t.sessoesManuais.map((x) => x.id).sort()).toEqual(
      [s1.id, s2.id].sort(),
    );
    expect(t.pacientes[0].excluidoEm).toBeInstanceOf(Date);
    expect(
      cripto.decifrar(
        dono.clinicaId,
        t.pacientes[0].nomeCifrado,
        aadDe('Paciente', 'nomeCifrado', pid, dono.psicologoId),
      ),
    ).toBe(TOMB_NOME);

    // POST novo no anonimizado: o MESMO 404 do inexistente e zero linha nova (a data de hoje
    // e valida: se passasse do 404, viraria INSERT — o trigger de banco nega igual).
    const novo = await com(
      dono.token,
      http().post(`/pacientes/${pid}/sessoes-manuais`),
    )
      .send({ realizadaEm: diaUtc(new Date()) })
      .expect(404);
    expect(novo.body).toEqual({
      statusCode: 404,
      message: 'Paciente nao encontrado',
      error: 'Not Found',
    });
    const depois = await lerTudo(dono, pid);
    expect(depois.sessoesManuais).toEqual(antes.sessoesManuais);
  });

  it('falha no meio (auditoria cai depois da funcao): 500 e TUDO intacto', async () => {
    const dono = await novaClinica(email('dono8'));
    const p = await pacienteComHistorico(dono);
    // Pendencia no mesmo paciente: prova que o rollback desfaz tambem a anonimizacao dela
    // (a funcao irma roda na MESMA transacao, depois da do passaporte).
    await com(dono.token, http().post(`/pacientes/${p.pid}/pendencias`))
      .send({ tipo: 'PENDENCIA', texto: PEND_TEXTO })
      .expect(201);
    // Escala no mesmo paciente: mesma prova para a quarta irma (anonimizar_escala roda
    // na MESMA transacao e o tombstone dela tambem tem de ser desfeito pelo rollback).
    await com(dono.token, http().post(`/pacientes/${p.pid}/escalas`))
      .send({
        instrumento: 'PHQ9',
        aplicadaEm: new Date().toISOString().slice(0, 10),
        respostas: [1, 1, 1, 1, 1, 1, 1, 1, 0],
      })
      .expect(201);
    const antes = await lerTudo(dono, p.pid);
    expect(antes.pendencias).toHaveLength(1);
    expect(antes.escalas).toHaveLength(1);
    jest
      .spyOn(app.get(AuditoriaService), 'registrar')
      .mockRejectedValueOnce(new Error('falha simulada'));

    const r = await excluir(dono, p.pid).expect(500);
    expect(JSON.stringify(r.body)).not.toContain('falha simulada');

    const depois = await lerTudo(dono, p.pid);
    expect(depois.pacientes[0]).toEqual(antes.pacientes[0]);
    expect(depois.documentos).toEqual(antes.documentos);
    expect(depois.geracoes).toEqual(antes.geracoes);
    // Mesma cifra original (o texto clinico segue vivo: nada da anonimizacao pegou).
    expect(depois.pendencias).toEqual(antes.pendencias);
    expect(depois.escalas).toEqual(antes.escalas);
    expect(depois.exclusoes).toHaveLength(0);
    await com(dono.token, http().get(`/pacientes/${p.pid}`)).expect(200);
    // E a exclusao, feita de novo, funciona.
    await excluir(dono, p.pid).expect(200);
  });
});
