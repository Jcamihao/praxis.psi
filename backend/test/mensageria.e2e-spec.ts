import { randomUUID } from 'node:crypto';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  aadDe,
  CriptografiaService,
} from '../src/criptografia/criptografia.service';
import {
  ErroEnvioFatal,
  ErroEnvioTransiente,
  TransporteDesligado,
  type EnvioRequest,
  type TransporteEmail,
} from '../src/mensageria/transporte';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import { comoOwner } from './acesso-owner';
import { CLIENTE_API } from './cliente-api';
import {
  apagarClinicas,
  corpoClinica,
  criarAppSemLimite,
} from './criar-app-sem-limite';

const sufixo = randomUUID().slice(0, 8);
const email = (n: string) => `mens-${n}-${sufixo}@teste.local`;
const SENHA = 'senha-forte-123';
const SENHA_NOVA = 'senha-definitiva-1';
const FORBIDDEN = {
  statusCode: 403,
  message: 'Forbidden resource',
  error: 'Forbidden',
};

type Falha = 'ok' | 'transiente' | 'fatal' | 'estranha';
let falha: Falha = 'ok';
const enviados: EnvioRequest[] = [];
const transporteFalso: TransporteEmail = {
  enviar(p) {
    enviados.push(p);
    if (falha === 'transiente')
      return Promise.reject(new ErroEnvioTransiente('resend 429'));
    if (falha === 'fatal')
      return Promise.reject(new ErroEnvioFatal('resend 403'));
    if (falha === 'estranha')
      return Promise.reject(new Error(`boom ${p.para} ${p.texto}`));
    return Promise.resolve();
  },
};

type Clinica = {
  clinicaId: string;
  adminId: string;
  token: string;
  email: string;
};

let app: NestExpressApplication;
let appSemChave: NestExpressApplication;
const criadas: string[] = [];

async function login(e: string, senha = SENHA) {
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .set(CLIENTE_API)
    .send({ email: e, senha })
    .expect(200);
  return (res.body as { token: string }).token;
}

async function novaClinica(e: string): Promise<Clinica> {
  const res = await request(app.getHttpServer())
    .post('/clinicas')
    .set(CLIENTE_API)
    .send(corpoClinica(e, { senha: SENHA }))
    .expect(201);
  const { clinicaId, psicologoId } = res.body as {
    clinicaId: string;
    psicologoId: string;
  };
  criadas.push(clinicaId);
  return { clinicaId, adminId: psicologoId, token: await login(e), email: e };
}

async function novoPsicologo(admin: Clinica, e: string): Promise<string> {
  await request(app.getHttpServer())
    .post('/psicologos')
    .set('Authorization', `Bearer ${admin.token}`)
    .send({ nome: 'Psi Comum', email: e, senha: SENHA, abordagemPadrao: 'TCC' })
    .expect(201);
  const provisorio = await login(e);
  const troca = await request(app.getHttpServer())
    .post('/auth/trocar-senha')
    .set(CLIENTE_API)
    .set('Authorization', `Bearer ${provisorio}`)
    .send({ senhaAtual: SENHA, novaSenha: SENHA_NOVA })
    .expect(200);
  return (troca.body as { token: string }).token;
}

const rota = (
  metodo: 'get' | 'post',
  caminho: string,
  token?: string,
  alvo: NestExpressApplication = app,
) => {
  const r = request(alvo.getHttpServer())[metodo](caminho);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};
const listar = (token?: string) => rota('get', '/mensagens', token);
const reenviar = (token?: string) => rota('post', '/mensagens/reenviar', token);
const testar = (token?: string, alvo?: NestExpressApplication) =>
  rota('post', '/mensagens/teste', token, alvo);

type Publica = {
  id: string;
  origem: string;
  destinatarioMascara: string;
  estado: string;
  tentativas: number;
  ultimoErro: string | null;
  criadoEm: string;
  enviadoEm: string | null;
};
const linhas = (r: { body: unknown }) => r.body as Publica[];

let a: Clinica;
let b: Clinica;
let psiToken: string;

beforeAll(async () => {
  app = await criarAppSemLimite({ transporteEmail: transporteFalso });
  appSemChave = await criarAppSemLimite({
    transporteEmail: new TransporteDesligado(),
  });
  a = await novaClinica(email('admin-a'));
  b = await novaClinica(email('admin-b'));
  psiToken = await novoPsicologo(a, email('psi-a'));
});

afterAll(async () => {
  await apagarClinicas(app, criadas);
  await app.close();
  await appSemChave.close();
});

describe('guards globais', () => {
  it.each([
    ['get', '/mensagens'],
    ['post', '/mensagens/reenviar'],
    ['post', '/mensagens/teste'],
  ] as const)('%s %s sem token: 401', async (metodo, caminho) => {
    await rota(metodo, caminho).expect(401);
  });

  it('PSICOLOGO (nao ADMIN): 403 nas tres rotas e nada enviado', async () => {
    const antes = enviados.length;
    await listar(psiToken).expect(403, FORBIDDEN);
    await reenviar(psiToken).expect(403, FORBIDDEN);
    await testar(psiToken).expect(403, FORBIDDEN);
    expect(enviados).toHaveLength(antes);
  });
});

describe('ADMIN: teste, listar e sigilo', () => {
  it('POST /mensagens/teste envia ao proprio ADMIN, aguarda e responde no-store', async () => {
    const res = await testar(a.token).expect(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      id: expect.any(String) as string,
      estado: 'ENVIADA',
    });
    const envio = enviados[enviados.length - 1];
    expect(envio.para).toBe(a.email);
    expect(envio.assunto).toBe('Teste de envio: praxis.psi');
    expect(envio.html).toContain('cabecalho-praxis-psi.png');
  });

  it('GET /mensagens: metadados mascarados, no-store e nenhum conteudo', async () => {
    const res = await listar(a.token).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const lista = linhas(res);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({
      origem: 'TESTE',
      destinatarioMascara: expect.stringMatching(
        /^m\*\*\*@t\*\*\*\.local$/,
      ) as string,
      estado: 'ENVIADA',
      tentativas: 0,
      ultimoErro: null,
    });
    expect(Object.keys(lista[0]).sort()).toEqual(
      [
        'criadoEm',
        'destinatarioMascara',
        'enviadoEm',
        'estado',
        'id',
        'origem',
        'tentativas',
        'ultimoErro',
      ].sort(),
    );
    const bruto = JSON.stringify(res.body);
    expect(bruto).not.toContain(a.email);
    expect(bruto).not.toContain('Teste de envio');
    expect(bruto).not.toContain('v1.');
  });

  it('banco guarda destinatario, assunto e corpo cifrados com AAD da clinica', async () => {
    const [linha] = await app
      .get(TenantPrismaService)
      .run(a.clinicaId, (tx) => tx.mensagemEmail.findMany());
    const cripto = app.get(CriptografiaService);
    for (const [coluna, texto] of [
      ['destinatarioCifrado', a.email],
      ['assuntoCifrado', 'Teste de envio: praxis.psi'],
    ] as const) {
      const valor = linha[coluna];
      expect(valor.startsWith('v1.')).toBe(true);
      expect(valor).not.toContain(texto);
      expect(
        cripto.decifrar(
          a.clinicaId,
          valor,
          aadDe('MensagemEmail', coluna, linha.id, a.clinicaId),
        ),
      ).toBe(texto);
    }
    expect(linha.corpoCifrado).not.toContain('Tudo certo');
    expect(() =>
      cripto.decifrar(
        a.clinicaId,
        linha.corpoCifrado,
        aadDe('MensagemEmail', 'corpoCifrado', randomUUID(), a.clinicaId),
      ),
    ).toThrow();
  });

  it('ADMIN da outra clinica nao ve nada e o reenvio dele nao toca a fila alheia', async () => {
    falha = 'transiente';
    await testar(a.token).expect(201);
    falha = 'ok';
    expect(linhas(await listar(b.token).expect(200))).toEqual([]);
    const antes = enviados.length;
    const dreno = await reenviar(b.token).expect(201);
    expect(dreno.body).toEqual({ enviadas: 0, falhas: 0, puladas: 0 });
    expect(enviados).toHaveLength(antes);
    const deA = linhas(await listar(a.token).expect(200));
    expect(deA.filter((l) => l.estado === 'FALHA')).toHaveLength(1);
  });
});

describe('maquina de estados via rotas', () => {
  it('ultimoErro guarda so o codigo fixo; reenviar recupera a FALHA transiente', async () => {
    const falhada = linhas(await listar(a.token).expect(200)).find(
      (l) => l.estado === 'FALHA',
    );
    expect(falhada).toMatchObject({ tentativas: 1, ultimoErro: 'resend 429' });
    const dreno = await reenviar(a.token).expect(201);
    expect(dreno.body).toEqual({ enviadas: 1, falhas: 0, puladas: 0 });
    expect(dreno.headers['cache-control']).toBe('no-store');
    const depois = linhas(await listar(a.token).expect(200));
    expect(depois.every((l) => l.estado === 'ENVIADA')).toBe(true);
  });

  it('fatal encerra em 5 tentativas e o reenvio nao tenta de novo', async () => {
    falha = 'fatal';
    await testar(a.token).expect(201);
    const antes = enviados.length;
    falha = 'ok';
    const dreno = await reenviar(a.token).expect(201);
    expect(dreno.body).toEqual({ enviadas: 0, falhas: 0, puladas: 0 });
    expect(enviados).toHaveLength(antes);
    const fatal = linhas(await listar(a.token).expect(200)).find(
      (l) => l.ultimoErro === 'resend 403',
    );
    expect(fatal).toMatchObject({ estado: 'FALHA', tentativas: 5 });
  });

  it('erro desconhecido do transporte nunca vaza para ultimoErro nem para a listagem', async () => {
    falha = 'estranha';
    await testar(a.token).expect(201);
    falha = 'ok';
    const res = await listar(a.token).expect(200);
    const bruto = JSON.stringify(res.body);
    expect(bruto).toContain('erro no transporte');
    expect(bruto).not.toContain('boom');
    expect(bruto).not.toContain(a.email);
  });

  it('sem chave (transporte desligado): nada quebra, fica FILA e nao e perdido', async () => {
    const res = await testar(b.token, appSemChave).expect(201);
    expect(res.body).toMatchObject({ estado: 'FILA' });
    const lista = linhas(
      await rota('get', '/mensagens', b.token, appSemChave).expect(200),
    );
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({
      estado: 'FILA',
      tentativas: 0,
      ultimoErro: 'resend nao configurado',
    });
    const dreno = await rota(
      'post',
      '/mensagens/reenviar',
      b.token,
      appSemChave,
    ).expect(201);
    expect(dreno.body).toEqual({ enviadas: 0, falhas: 0, puladas: 1 });
    const recuperada = await reenviar(b.token).expect(201);
    expect(recuperada.body).toEqual({ enviadas: 1, falhas: 0, puladas: 0 });
  });
});

describe('auditoria', () => {
  it('registra CRIOU, LISTOU e REENVIOU de MensagemEmail na clinica, sem conteudo', async () => {
    const trilha = await comoOwner(
      a.clinicaId,
      (tx) =>
        tx.auditoria.findMany({
          where: { clinicaId: a.clinicaId, recurso: 'MensagemEmail' },
        }),
      { psicologoId: a.adminId },
    );
    const acoes = new Set(trilha.map((t) => t.acao));
    expect(acoes).toEqual(new Set(['CRIOU', 'LISTOU', 'REENVIOU']));
    expect(trilha.every((t) => t.psicologoId === a.adminId)).toBe(true);
    expect(JSON.stringify(trilha)).not.toContain(a.email);
  });
});
