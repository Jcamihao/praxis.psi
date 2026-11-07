import { randomUUID } from 'node:crypto';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PayloadTooLargeException } from '@nestjs/common';
import {
  aadDe,
  CriptografiaService,
} from '../src/criptografia/criptografia.service';
import { PacientesService } from '../src/pacientes/pacientes.service';
import {
  apagarClinicas,
  corpoClinica,
  criarAppSemLimite,
} from './criar-app-sem-limite';
import { comoOwner } from './acesso-owner';
import { CLIENTE_API } from './cliente-api';
import { subirSelahiaFalso } from './selahia-falso';

// Item 26 (back): exportar e excluir (anonimizar) o paciente, ponta a ponta, com o app de verdade
// e um SelahIA FALSO. A prova de "nada sobrou no banco" usa o notta_owner (superuser nao serve:
// ignora RLS e nao prova nada).
const sufixo = randomUUID().slice(0, 8);
const email = (n: string) => `exc-${n}-${sufixo}@teste.local`;
const SENHA = 'senha-forte-123';
const NOME = 'Maria da Silva Souza';
const NOTA = `${NOME} (CPF 529.982.247-25) ligou de (11) 91234-5678, e-mail maria.souza@exemplo.com. Relatou insonia e conflito com o pai.`;
const TEXTO_SENSIVEL = [
  'Maria',
  'Souza',
  '529.982',
  '91234',
  'exemplo.com',
  'insonia',
];
const CHAVE = `chave-so-de-teste-${randomUUID().replace(/-/g, '')}`;
const TOMB_DOC = '[conteúdo excluído a pedido do titular]';
const TOMB_NOME = '[paciente excluído]';

type Usuario = { clinicaId: string; psicologoId: string; token: string };
let app: NestExpressApplication;
let falso: Awaited<ReturnType<typeof subirSelahiaFalso>>;
const criadas: string[] = [];
const envAntes = { ...process.env };

const http = () => request(app.getHttpServer());
const com = (token: string | undefined, r: request.Test) =>
  token ? r.set('Authorization', `Bearer ${token}`) : r;
const corpo = <T>(r: { body: unknown }) => r.body as T;

async function login(e: string) {
  const res = await http()
    .post('/auth/login')
    .set(CLIENTE_API)
    .send({ email: e, senha: SENHA });
  return (res.body as { token: string }).token;
}

async function novaClinica(e: string): Promise<Usuario> {
  const res = await http()
    .post('/clinicas')
    .set(CLIENTE_API)
    .send(corpoClinica(e, { senha: SENHA }))
    .expect(201);
  const { clinicaId, psicologoId } = corpo<{
    clinicaId: string;
    psicologoId: string;
  }>(res);
  criadas.push(clinicaId);
  return { clinicaId, psicologoId, token: await login(e) };
}

// Paciente com consentimento, 1 nota, 1 nota aprovada e 1 previa de IA (sem confirmar).
async function cenario(u: Usuario) {
  const p = await com(u.token, http().post('/pacientes'))
    .send({ nome: NOME, telefone: '11912345678', email: 'maria@exemplo.com' })
    .expect(201);
  const pid = corpo<{ id: string }>(p).id;
  // Convite antes do consentimento: o convite so nasce sem consentimento concedido.
  const convite = await com(
    u.token,
    http().post(`/pacientes/${pid}/convites-consentimento`),
  ).expect(201);
  await com(u.token, http().post(`/pacientes/${pid}/consentimento`))
    .send({ evento: 'CONCEDIDO' })
    .expect(201);
  const d1 = await com(u.token, http().post(`/pacientes/${pid}/documentos`))
    .send({ tipo: 'NOTA_BRUTA', conteudo: NOTA })
    .expect(201);
  const nota = corpo<{ id: string }>(d1).id;
  const d2 = await com(u.token, http().post(`/pacientes/${pid}/documentos`))
    .send({ tipo: 'NOTA_BRUTA', conteudo: 'Segunda nota da Maria.' })
    .expect(201);
  const aprovada = corpo<{ id: string }>(d2).id;
  await com(
    u.token,
    http().post(`/pacientes/${pid}/documentos/${aprovada}/aprovar`),
  ).expect(200);
  const previa = await com(
    u.token,
    http().post(`/pacientes/${pid}/documentos/${nota}/previa-ia`),
  )
    .send({ tipoDocumento: 'EVOLUCAO' })
    .expect(201);
  const geracaoId = corpo<{ id: string }>(previa).id;
  return {
    pid,
    nota,
    aprovada,
    geracaoId,
    conviteId: corpo<{ id: string }>(convite).id,
  };
}

const exportar = (u: Usuario | undefined, pid: string) =>
  com(u?.token, http().get(`/pacientes/${pid}/exportar`));
const excluir = (
  u: Usuario | undefined,
  pid: string,
  b: object = { confirmacao: 'EXCLUIR' },
) => com(u?.token, http().post(`/pacientes/${pid}/excluir`)).send(b);

// Leitura de conferencia no banco como notta_owner, com o contexto do psicologo dono.
const porOwner = <T>(
  u: Usuario,
  fn: (tx: Parameters<Parameters<typeof comoOwner>[1]>[0]) => Promise<T>,
) => comoOwner(u.clinicaId, fn, { psicologoId: u.psicologoId });

let cripto: CriptografiaService;

beforeAll(async () => {
  falso = await subirSelahiaFalso();
  process.env.NOTTA_IA_HABILITADA = '1';
  process.env.SELAHIA_URL = falso.url;
  process.env.SELAHIA_API_KEY = CHAVE;
  app = await criarAppSemLimite();
  cripto = app.get(CriptografiaService);
});

afterAll(async () => {
  await apagarClinicas(app, criadas);
  await app.close();
  await falso.fechar();
  process.env = envAntes;
});

describe('GET /pacientes/:id/exportar (item 26)', () => {
  it('200: arquivo JSON com todas as secoes, cabecalhos e conteudo legivel', async () => {
    const u = await novaClinica(email('exp1'));
    const c = await cenario(u);
    const res = await exportar(u, c.pid).expect(200);
    expect(res.headers['content-disposition']).toMatch(
      new RegExp(`^attachment; filename="paciente-${c.pid}-\\d{8}\\.json"$`),
    );
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-type']).toMatch(
      /^application\/json; charset=utf-8/,
    );
    const b = corpo<Record<string, unknown>>(res);
    expect(Object.keys(b).sort()).toEqual(
      [
        'acessos',
        'consentimentos',
        'convites',
        'documentos',
        'geradoEm',
        'paciente',
        'pedidosDeIa',
        'versao',
      ].sort(),
    );
    expect(b.versao).toBe(1);
    expect(b.paciente).toMatchObject({
      id: c.pid,
      nome: NOME,
      telefone: '11912345678',
      email: 'maria@exemplo.com',
    });
    const docs = b.documentos as {
      id: string;
      conteudo: string;
      status: string;
    }[];
    expect(docs.map((d) => d.id)).toEqual([c.nota, c.aprovada]);
    expect(docs[0].conteudo).toBe(NOTA);
    expect(docs.find((d) => d.id === c.aprovada)?.status).toBe('APROVADO');
    expect(b.pedidosDeIa).toEqual([
      expect.objectContaining({
        id: c.geracaoId,
        estado: 'PREVIA',
        documentoId: null,
      }),
    ]);
    expect(b.convites).toEqual([
      expect.objectContaining({ estado: 'PENDENTE' }),
    ]);
    expect((b.consentimentos as unknown[]).length).toBe(1);
  });

  it('nao vaza hash, token, coluna cifrada, texto da IA nem mapa, e nao expoe recursoId na trilha', async () => {
    const u = await novaClinica(email('exp2'));
    const c = await cenario(u);
    const texto = JSON.stringify(
      await exportar(u, c.pid)
        .expect(200)
        .then((r) => corpo<object>(r)),
    );
    for (const proibido of [
      'Cifrado',
      'tokenHash',
      'refreshHash',
      'v1.k1.',
      'mapa',
      'textoAnonimizado',
      'recursoId',
    ]) {
      expect(texto).not.toContain(proibido);
    }
  });

  it('auditoria EXPORTOU na mesma transacao, sem conteudo no registro', async () => {
    const u = await novaClinica(email('exp3'));
    const c = await cenario(u);
    await exportar(u, c.pid).expect(200);
    const linhas = await porOwner(u, (tx) =>
      tx.auditoria.findMany({ where: { acao: 'EXPORTOU', recursoId: c.pid } }),
    );
    expect(linhas).toEqual([
      expect.objectContaining({
        recurso: 'Paciente',
        psicologoId: u.psicologoId,
      }),
    ]);
  });

  it('teto: acima do limite = 413 (chamado direto no service com teto 1, sem gerar 5000 linhas)', async () => {
    const u = await novaClinica(email('exp4'));
    const c = await cenario(u); // 2 documentos
    const svc = app.get(PacientesService);
    await expect(
      svc.exportar(
        { clinicaId: u.clinicaId, psicologoId: u.psicologoId } as never,
        c.pid,
        1,
      ),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
  });

  it('404 generico para inexistente, alheio e ADMIN de outra clinica', async () => {
    const dona = await novaClinica(email('exp5'));
    const outra = await novaClinica(email('exp5b'));
    const c = await cenario(dona);
    await exportar(dona, randomUUID()).expect(404);
    await exportar(outra, c.pid).expect(404);
    const msg = corpo<{ message: string }>(await exportar(outra, c.pid));
    expect(msg.message).toBe('Paciente nao encontrado');
  });
});

describe('POST /pacientes/:id/excluir (item 26)', () => {
  it('confirmacao errada, ausente ou campo extra = 400, e nada muda', async () => {
    const u = await novaClinica(email('exc1'));
    const c = await cenario(u);
    await excluir(u, c.pid, { confirmacao: 'SIM' }).expect(400);
    await excluir(u, c.pid, {}).expect(400);
    await excluir(u, c.pid, { confirmacao: 'EXCLUIR', extra: 1 }).expect(400);
    const r = await com(u.token, http().get(`/pacientes/${c.pid}`)).expect(200);
    expect(corpo<{ nome: string }>(r).nome).toBe(NOME);
  });

  it('alheio, inexistente e ADMIN de outra clinica = 404 generico', async () => {
    const dona = await novaClinica(email('exc2'));
    const outra = await novaClinica(email('exc2b'));
    const c = await cenario(dona);
    await excluir(outra, c.pid).expect(404);
    await excluir(dona, randomUUID()).expect(404);
  });

  it('200 {ok, excluidoEm}; depois tudo do paciente vira 404 e some da lista', async () => {
    const u = await novaClinica(email('exc3'));
    const c = await cenario(u);
    const r = await excluir(u, c.pid).expect(200);
    expect(corpo<{ ok: boolean }>(r).ok).toBe(true);
    expect(
      new Date(corpo<{ excluidoEm: string }>(r).excluidoEm).toString(),
    ).not.toBe('Invalid Date');

    const lista = await com(u.token, http().get('/pacientes')).expect(200);
    expect(corpo<{ id: string }[]>(lista).map((p) => p.id)).not.toContain(
      c.pid,
    );

    const get = (caminho: string) => com(u.token, http().get(caminho));
    const nao = async (r: request.Test) => {
      // 404 em todas as rotas. A mensagem pode ser a do recurso (ex.: "Documento nao encontrado"),
      // igual ao alheio e ao inexistente: nao denuncia que o paciente existiu.
      await r.expect(404);
    };
    await get(`/pacientes/${c.pid}`)
      .expect(404)
      .expect((r) => {
        expect(corpo<{ message: string }>(r).message).toBe(
          'Paciente nao encontrado',
        );
      });
    await nao(get(`/pacientes/${c.pid}/exportar`));
    await nao(
      com(u.token, http().patch(`/pacientes/${c.pid}`)).send({ nome: 'X' }),
    );
    await nao(get(`/pacientes/${c.pid}/documentos`));
    await nao(get(`/pacientes/${c.pid}/documentos/${c.nota}`));
    await nao(
      com(
        u.token,
        http().patch(`/pacientes/${c.pid}/documentos/${c.nota}`),
      ).send({ conteudo: 'novo' }),
    );
    await nao(
      com(
        u.token,
        http().post(`/pacientes/${c.pid}/documentos/${c.nota}/aprovar`),
      ),
    );
    await nao(
      com(u.token, http().post(`/pacientes/${c.pid}/documentos`)).send({
        tipo: 'NOTA_BRUTA',
        conteudo: 'x',
      }),
    );
    await nao(get(`/pacientes/${c.pid}/consentimento`));
    await nao(
      com(u.token, http().post(`/pacientes/${c.pid}/consentimento`)).send({
        evento: 'REVOGADO',
      }),
    );
    await nao(get(`/pacientes/${c.pid}/convites-consentimento`));
    await nao(
      com(u.token, http().post(`/pacientes/${c.pid}/convites-consentimento`)),
    );
    await nao(get(`/pacientes/${c.pid}/geracoes-ia`));
    await nao(
      com(
        u.token,
        http().post(`/pacientes/${c.pid}/documentos/${c.nota}/previa-ia`),
      ).send({ tipoDocumento: 'EVOLUCAO' }),
    );
    await nao(get(`/geracoes-ia/${c.geracaoId}/previa`));
    await nao(
      com(u.token, http().post(`/geracoes-ia/${c.geracaoId}/confirmar`)),
    );
    await nao(get(`/geracoes-ia/${c.geracaoId}`));
    await excluir(u, c.pid).expect(404);
  });

  it('banco: nenhum texto original sobrou; tombstones decifram com o AAD da propria linha', async () => {
    const u = await novaClinica(email('exc4'));
    const c = await cenario(u);
    await excluir(u, c.pid).expect(200);
    const linhas = await porOwner(u, async (tx) => ({
      paciente: await tx.paciente.findFirstOrThrow({ where: { id: c.pid } }),
      documentos: await tx.documento.findMany({ where: { pacienteId: c.pid } }),
      geracoes: await tx.geracaoIa.findMany({ where: { pacienteId: c.pid } }),
      convites: await tx.conviteConsentimento.findMany({
        where: { pacienteId: c.pid },
      }),
      consentimentos: await tx.consentimento.findMany({
        where: { pacienteId: c.pid },
      }),
      auditoria: await tx.auditoria.findMany({
        where: { recursoId: c.pid, acao: 'EXCLUIU' },
      }),
    }));
    expect(linhas.paciente.nascimentoCifrado).toBeNull();
    expect(linhas.paciente.telefoneCifrado).toBeNull();
    expect(linhas.paciente.emailCifrado).toBeNull();
    expect(linhas.paciente.excluidoEm).toBeInstanceOf(Date);
    const decifra = (
      valor: string,
      tabela: string,
      coluna: string,
      id: string,
    ) =>
      cripto.decifrar(
        u.clinicaId,
        valor,
        aadDe(tabela, coluna, id, u.psicologoId),
      );
    expect(
      decifra(linhas.paciente.nomeCifrado, 'Paciente', 'nomeCifrado', c.pid),
    ).toBe(TOMB_NOME);
    const docs = Object.fromEntries(linhas.documentos.map((d) => [d.id, d]));
    expect(
      decifra(
        docs[c.nota].conteudoCifrado,
        'Documento',
        'conteudoCifrado',
        c.nota,
      ),
    ).toBe(TOMB_DOC);
    expect(
      decifra(
        docs[c.aprovada].conteudoCifrado,
        'Documento',
        'conteudoCifrado',
        c.aprovada,
      ),
    ).toBe(TOMB_DOC);
    expect(docs[c.aprovada].status).toBe('APROVADO');
    expect(docs[c.aprovada].dataSessao).toBeNull();
    const ger = linhas.geracoes[0];
    expect(
      decifra(ger.textoCifrado!, 'GeracaoIa', 'textoCifrado', c.geracaoId),
    ).toBe('[texto excluído a pedido do titular]');
    expect(linhas.convites[0].estado).toBe('CANCELADO');
    expect(linhas.consentimentos).toHaveLength(1);
    expect(linhas.auditoria).toHaveLength(1);
    // Texto original nao aparece em nenhuma coluna do paciente nem dos documentos.
    const bruto =
      JSON.stringify(linhas.documentos) +
      JSON.stringify(linhas.paciente) +
      JSON.stringify(linhas.geracoes);
    for (const t of TEXTO_SENSIVEL) expect(bruto).not.toContain(t);
  });

  it('a exclusao nao cria documento nem gera IA: previa vira tombstone, nenhum documento IA aparece', async () => {
    const u = await novaClinica(email('exc5'));
    const c = await cenario(u);
    await excluir(u, c.pid).expect(200);
    const geradosIa = await porOwner(u, (tx) =>
      tx.documento.count({ where: { pacienteId: c.pid, geradoPorIa: true } }),
    );
    expect(geradosIa).toBe(0);
    const antes = falso.chamadas.length;
    await com(
      u.token,
      http().post(`/geracoes-ia/${c.geracaoId}/confirmar`),
    ).expect(404);
    expect(falso.chamadas.length).toBe(antes);
  });

  it('o outro paciente do mesmo psicologo continua intacto', async () => {
    const u = await novaClinica(email('exc6'));
    const c = await cenario(u);
    const outro = await cenario(u);
    await excluir(u, c.pid).expect(200);
    const r = await com(u.token, http().get(`/pacientes/${outro.pid}`)).expect(
      200,
    );
    expect(corpo<{ nome: string }>(r).nome).toBe(NOME);
    const d = await com(
      u.token,
      http().get(`/pacientes/${outro.pid}/documentos/${outro.nota}`),
    ).expect(200);
    expect(corpo<{ conteudo: string }>(d).conteudo).toBe(NOTA);
  });
});
