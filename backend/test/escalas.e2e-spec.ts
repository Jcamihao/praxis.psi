import { randomUUID } from 'node:crypto';
import { Logger, LoggerService } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { isUUID } from 'class-validator';
import request from 'supertest';
import {
  aadDe,
  CriptografiaService,
} from '../src/criptografia/criptografia.service';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import { comoOwner } from './acesso-owner';
import {
  apagarClinicas,
  corpoClinica,
  criarAppSemLimite,
} from './criar-app-sem-limite';
import { CLIENTE_API } from './cliente-api';

// Item 83 (Task 2) ponta a ponta: registrar PHQ-9/GAD-7 e invalidar — shape exato do 201
// (pontuacao recalculada, NUNCA respostas), cifragem REAL no banco com o AAD da linha,
// 400 sem eco, janela POR DIA, 404 identico (inexistente == de colega == ja invalidada;
// paciente alheio == inexistente), senha provisoria 403 e auditoria/log sem NENHUMA resposta.
const sufixo = randomUUID().slice(0, 8);
const SENHA = 'senha-forte-123';
type U = { clinicaId: string; psicologoId: string; token: string };
type Registrada = {
  id: string;
  instrumento: string;
  aplicadaEm: string;
  total: number;
  severidade: string;
  alertaAutolesao: boolean;
  estado: string;
};

let app: NestExpressApplication;
const criadas: string[] = [];
let n = 0;

const http = () => request(app.getHttpServer());
const com = (t: string | undefined, r: request.Test) =>
  t ? r.set('Authorization', `Bearer ${t}`) : r;

// Datas SEMPRE relativas a hoje (UTC), nunca hardcode (molde ficha): a janela de 2 anos
// caducaria e a suite viraria bomba-relogio.
const diaUtc = (d: Date) => d.toISOString().slice(0, 10);
const hoje = () => diaUtc(new Date());
const janela = (anos: number, dias: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() + anos);
  d.setUTCDate(d.getUTCDate() + dias);
  return diaUtc(d);
};

async function novaClinica(): Promise<U> {
  const email = `esc-${++n}-${sufixo}@teste.local`;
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

const registrar = (u: U | undefined, p: string, corpo: object) =>
  com(u?.token, http().post(`/pacientes/${p}/escalas`).send(corpo));
const invalidar = (u: U | undefined, p: string, id: string) =>
  com(u?.token, http().post(`/pacientes/${p}/escalas/${id}/invalidar`));

// O PHQ-9 "GRAVE com alerta": item 9 (indice 8) = 2 → soma 26. Serve de marcador nos testes
// de nao-eco: a sequencia literal das respostas NUNCA pode aparecer em corpo de erro,
// trilha ou saida do processo.
const RESPOSTAS_GRAVE = [3, 3, 3, 3, 3, 3, 3, 3, 2];

// Linha crua lida pelo dono (prova a cifragem REAL: so o AAD da propria linha abre).
const linhaEscala = (u: U, id: string) =>
  app.get(TenantPrismaService).runComoUsuario(u, (tx) =>
    tx.escalaAplicacao.findFirst({
      where: { id },
      select: {
        id: true,
        clinicaId: true,
        psicologoId: true,
        instrumento: true,
        aplicadaEm: true,
        conteudoCifrado: true,
        estado: true,
        invalidadoEm: true,
      },
    }),
  );

const qtdEscalas = (u: U, pacienteId: string) =>
  app
    .get(TenantPrismaService)
    .runComoUsuario(u, (tx) =>
      tx.escalaAplicacao.count({ where: { pacienteId } }),
    );

const trilha = (u: U) =>
  app.get(TenantPrismaService).runComoUsuario(u, (tx) =>
    tx.auditoria.findMany({
      select: { acao: true, recurso: true, recursoId: true },
      orderBy: { criadoEm: 'asc' },
    }),
  ) as Promise<{ acao: string; recurso: string; recursoId: string | null }[]>;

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

describe('POST /pacientes/:pacienteId/escalas', () => {
  it('PHQ-9 GRAVE com alerta: 201 de 7 chaves SEM respostas; no banco so cifrado que abre com o AAD da linha; trilha sem conteudo', async () => {
    const p = await novoPaciente(a);
    const res = await registrar(a, p, {
      instrumento: 'PHQ9',
      aplicadaEm: hoje(),
      respostas: RESPOSTAS_GRAVE,
    }).expect(201);
    const criado = res.body as Registrada;
    expect(Object.keys(criado).sort()).toEqual([
      'alertaAutolesao',
      'aplicadaEm',
      'estado',
      'id',
      'instrumento',
      'severidade',
      'total',
    ]);
    expect(criado).toEqual({
      id: expect.any(String) as string,
      instrumento: 'PHQ9',
      aplicadaEm: hoje(),
      total: 26,
      severidade: 'GRAVE',
      alertaAutolesao: true,
      estado: 'VIGENTE',
    });
    expect(isUUID(criado.id)).toBe(true);
    // a resposta NUNCA ecoa as respostas recebidas
    expect(JSON.stringify(res.body)).not.toContain('respostas');
    const id = criado.id;

    const l = await linhaEscala(a, id);
    expect(l).not.toBe(null);
    const cru = l!;
    expect(cru.estado).toBe('VIGENTE');
    expect(cru.invalidadoEm).toBe(null);
    expect(cru.aplicadaEm).toEqual(new Date(`${hoje()}T00:00:00.000Z`));
    // o JSON cru jamais chega ao banco; abre SO com o AAD da PROPRIA linha
    expect(cru.conteudoCifrado).not.toContain('respostas');
    expect(
      JSON.parse(
        app
          .get(CriptografiaService)
          .decifrar(
            cru.clinicaId,
            cru.conteudoCifrado,
            aadDe(
              'EscalaAplicacao',
              'conteudoCifrado',
              cru.id,
              cru.psicologoId,
            ),
          ),
      ),
    ).toEqual({ respostas: RESPOSTAS_GRAVE });

    const tr = await trilha(a);
    expect(tr).toContainEqual({
      acao: 'REGISTROU_ESCALA',
      recurso: 'Escalas',
      recursoId: id,
    });
    expect(JSON.stringify(tr)).not.toContain('respostas');
    expect(JSON.stringify(tr)).not.toContain(JSON.stringify(RESPOSTAS_GRAVE));
  });

  it('GAD-7 sem item de autolesao: total 10 → MODERADAMENTE_GRAVE e alertaAutolesao false (leitura, nada armazenado)', async () => {
    const p = await novoPaciente(a);
    const res = await registrar(a, p, {
      instrumento: 'GAD7',
      aplicadaEm: hoje(),
      respostas: [2, 2, 2, 1, 1, 1, 1],
    }).expect(201);
    expect(res.body as Registrada).toEqual({
      id: expect.any(String) as string,
      instrumento: 'GAD7',
      aplicadaEm: hoje(),
      total: 10,
      severidade: 'MODERADAMENTE_GRAVE',
      alertaAutolesao: false,
      estado: 'VIGENTE',
    });
  });

  it('400 SEM eco das respostas: comprimento errado, valor fora, instrumento invalido, campo extra, data com hora/errada/fora da janela — e nada gravado nem trilhado', async () => {
    const p = await novoPaciente(a);
    const antes = (await trilha(a)).filter(
      (l) => l.acao === 'REGISTROU_ESCALA',
    ).length;
    const casos: object[] = [
      // comprimento errado para o instrumento (o service conhece o 9/7 exato)
      {
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        respostas: [0, 0, 0, 0, 0, 0, 0, 0],
      },
      {
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        respostas: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      },
      {
        instrumento: 'GAD7',
        aplicadaEm: hoje(),
        respostas: [0, 0, 0, 0, 0, 0, 0, 0],
      },
      // valores fora da Likert (o dto barra antes do service)
      {
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        respostas: [4, 0, 0, 0, 0, 0, 0, 0, 0],
      },
      {
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        respostas: [-1, 0, 0, 0, 0, 0, 0, 0, 0],
      },
      {
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        respostas: [1.5, 0, 0, 0, 0, 0, 0, 0, 0],
      },
      // instrumento invalido
      { instrumento: 'PHQ-9', aplicadaEm: hoje(), respostas: RESPOSTAS_GRAVE },
      {
        instrumento: 'COLUMBIA',
        aplicadaEm: hoje(),
        respostas: RESPOSTAS_GRAVE,
      },
      // campo extra (forbidNonWhitelisted)
      {
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        respostas: [0, 0, 0, 0, 0, 0, 0, 0, 0],
        total: 0,
      },
      // data: com hora, formato errado, inexistente no calendario
      {
        instrumento: 'PHQ9',
        aplicadaEm: `${hoje()}T00:00:00Z`,
        respostas: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      },
      {
        instrumento: 'PHQ9',
        aplicadaEm: '2026-02-30',
        respostas: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      },
      // janela POR DIA: amanha e um-dia-alem-do-limite-caem; os bordos passam no proximo teste
      {
        instrumento: 'PHQ9',
        aplicadaEm: janela(0, 1),
        respostas: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      },
      {
        instrumento: 'PHQ9',
        aplicadaEm: janela(-2, -1),
        respostas: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      },
    ];
    for (const corpo of casos) {
      const res = await registrar(a, p, corpo).expect(400);
      // eco proibido é o VALOR recebido (molde ficha, que só mede a MARCA): o class-validator
      // pode citar o nome da propriedade ('respostas'), nunca o conteúdo do array.
      expect(JSON.stringify(res.body)).not.toContain(
        JSON.stringify((corpo as { respostas?: unknown }).respostas),
      );
    }
    const depois = (await trilha(a)).filter(
      (l) => l.acao === 'REGISTROU_ESCALA',
    ).length;
    expect(depois).toBe(antes);
    expect(await qtdEscalas(a, p)).toBe(0);
  });

  it('janela POR DIA: hoje e hoje-2anos exatos passam; um dia fora de cada lado = 400', async () => {
    const p = await novoPaciente(a);
    const zero = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    await registrar(a, p, {
      instrumento: 'PHQ9',
      aplicadaEm: hoje(),
      respostas: zero,
    }).expect(201);
    await registrar(a, p, {
      instrumento: 'PHQ9',
      aplicadaEm: janela(-2, 0),
      respostas: zero,
    }).expect(201);
    expect(await qtdEscalas(a, p)).toBe(2);
  });

  it('paciente inexistente, de colega ou anonimizado = o MESMO 404 das rotas de pacientes, sem gravar', async () => {
    const zero = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const corpo = { instrumento: 'PHQ9', aplicadaEm: hoje(), respostas: zero };
    const inexistente = await registrar(a, randomUUID(), corpo).expect(404);
    const pB = await novoPaciente(b);
    const colega = await registrar(a, pB, corpo).expect(404);
    const anonimizado = await novoPaciente(a);
    await com(
      a.token,
      http()
        .post(`/pacientes/${anonimizado}/excluir`)
        .send({ confirmacao: 'EXCLUIR' }),
    ).expect(200);
    const ex = await registrar(a, anonimizado, corpo).expect(404);
    for (const r of [colega, ex]) {
      expect(JSON.stringify(r.body)).toBe(JSON.stringify(inexistente.body));
      expect((r.body as { message: string }).message).toBe(
        'Paciente nao encontrado',
      );
    }
    expect(await qtdEscalas(a, anonimizado)).toBe(0);
  });
});

describe('POST /pacientes/:pacienteId/escalas/:id/invalidar', () => {
  it('invalida: 200 de 3 chaves, linha continua no banco com estado INVALIDADA e invalidadoEm; trilha INVALIDOU_ESCALA sem conteudo', async () => {
    const p = await novoPaciente(a);
    const criado = (
      await registrar(a, p, {
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        respostas: RESPOSTAS_GRAVE,
      }).expect(201)
    ).body as Registrada;

    const res = await invalidar(a, p, criado.id).expect(200);
    const saida = res.body as {
      id: string;
      estado: string;
      invalidadoEm: string;
    };
    expect(Object.keys(saida).sort()).toEqual(['estado', 'id', 'invalidadoEm']);
    expect(saida).toEqual({
      id: criado.id,
      estado: 'INVALIDADA',
      invalidadoEm: expect.any(String) as string,
    });
    expect(Date.parse(saida.invalidadoEm)).not.toBeNaN();

    // nada apagado: a linha segue la, invalidada (historico clinico preservado)
    const cru = (await linhaEscala(a, criado.id))!;
    expect(cru.estado).toBe('INVALIDADA');
    expect(cru.invalidadoEm).not.toBe(null);
    expect(cru.invalidadoEm.toISOString()).toBe(saida.invalidadoEm);

    const tr = await trilha(a);
    expect(tr).toContainEqual({
      acao: 'INVALIDOU_ESCALA',
      recurso: 'Escalas',
      recursoId: criado.id,
    });
    expect(JSON.stringify(tr)).not.toContain('respostas');
  });

  it('inexistente, de colega ou ja invalidada = o MESMO 404 byte a byte — sem oraculo "ja invalidada"', async () => {
    const pA = await novoPaciente(a);
    const pB = await novoPaciente(b);
    const inexistente = await invalidar(a, pA, randomUUID()).expect(404);

    const escB = (
      await registrar(b, pB, {
        instrumento: 'GAD7',
        aplicadaEm: hoje(),
        respostas: [1, 1, 1, 1, 1, 1, 1],
      }).expect(201)
    ).body as Registrada;
    const colega = await invalidar(a, pA, escB.id).expect(404);

    const meu = (
      await registrar(a, pA, {
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        respostas: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      }).expect(201)
    ).body as Registrada;
    await invalidar(a, pA, meu.id).expect(200);
    const repetida = await invalidar(a, pA, meu.id).expect(404);

    const corpoA = JSON.stringify(inexistente.body);
    expect(JSON.stringify(colega.body)).toBe(corpoA);
    expect(JSON.stringify(repetida.body)).toBe(corpoA);
    expect((inexistente.body as { message: string }).message).toBe(
      'Aplicacao de escala nao encontrada',
    );
  });

  it('paciente de colega no caminho = 404 "Paciente nao encontrado" (mesmo corpo das rotas de pacientes)', async () => {
    const pB = await novoPaciente(b);
    const res = await invalidar(a, pB, randomUUID()).expect(404);
    expect((res.body as { message: string }).message).toBe(
      'Paciente nao encontrado',
    );
  });
});

describe('senha provisoria', () => {
  it('403 nas duas rotas de escala — nenhuma rota nova libera provisoria', async () => {
    const emailPsi = `escprov-${sufixo}@teste.local`;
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
    await registrar(u, p, {
      instrumento: 'PHQ9',
      aplicadaEm: hoje(),
      respostas: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    }).expect(403);
    await invalidar(u, p, randomUUID()).expect(403);
    // a serie do grafico e leitura de dado clinico: mesma regra, sem liberação
    await com(t, http().get(`/pacientes/${p}/escalas`)).expect(403);
  });
});

describe('log publico', () => {
  it('nenhum log nem saida do processo contem as respostas (nem no 201, nem no 400)', async () => {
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
    // marcador: a sequencia literal das respostas e a palavra do corpo da requisicao
    const MARCA_RESPOSTAS = JSON.stringify([2, 3, 2, 3, 2, 3, 2, 3, 2]);
    try {
      const u = await novaClinica();
      const p = await novoPaciente(u);
      await registrar(u, p, {
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        respostas: [2, 3, 2, 3, 2, 3, 2, 3, 2],
      }).expect(201);
      await invalidar(u, p, randomUUID()).expect(404);
      // 400 com respostas estranhas: nem a rejeicao pode ecoar
      await registrar(u, p, {
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        respostas: [2, 3, 2, 3, 2, 3, 2, 3],
      }).expect(400);
    } finally {
      app = mesmo;
      saida.forEach((s) => s.mockRestore());
      await appLog.close();
    }
    const tudo =
      linhas.join('\n') +
      saida.map((s) => JSON.stringify(s.mock.calls)).join('\n');
    expect(linhas.length).toBeGreaterThan(0);
    expect(tudo).not.toContain(MARCA_RESPOSTAS);
    expect(tudo).not.toContain('"respostas"');
  });
});

// ── Task 3: a linha do tempo do grafico da ficha ─────────────────────────────
const ERRO_500 = { statusCode: 500, message: 'Internal Server Error' };
type Ponto = {
  id: string;
  instrumento: string;
  aplicadaEm: string;
  total: number;
  severidade: string;
  alertaAutolesao: boolean;
  estado: string;
  invalidadoEm: string | null;
  criadoEm: string;
};
const serieDe = (u: U | undefined, p: string, q = '') =>
  com(u?.token, http().get(`/pacientes/${p}/escalas${q}`));
const corpoEscala = (instrumento: string, respostas: number[]) => ({
  instrumento,
  aplicadaEm: hoje(),
  respostas,
});

describe('GET /pacientes/:pacienteId/escalas (linha do tempo do grafico)', () => {
  it('200 com exatamente as 9 chaves do contrato, ordem cronologica (empate por criadoEm), pontuacao recalculada e sem respostas cruas', async () => {
    const p = await novoPaciente(a);
    const grave = (
      await registrar(a, p, corpoEscala('PHQ9', RESPOSTAS_GRAVE)).expect(201)
    ).body as Registrada;
    const gad = (
      await registrar(a, p, corpoEscala('GAD7', [1, 1, 1, 1, 1, 1, 1])).expect(
        201,
      )
    ).body as Registrada;
    const zero = (
      await registrar(
        a,
        p,
        corpoEscala('PHQ9', [0, 0, 0, 0, 0, 0, 0, 0, 0]),
      ).expect(201)
    ).body as Registrada;

    const res = await serieDe(a, p).expect(200);

    // toEqual com array literal: a ordem EXATA e exatamente estas 9 chaves por elemento —
    // uma `respostas` crua ou um campo a mais reprova. Tudo aplicado hoje: a ordem final
    // e' a de criacao (desempate por criadoEm, como na unidade). PHQ9 [3x8 + item9 2] = 26
    // GRAVE com alerta; GAD-7 7 = MODERADO sem alerta; zerado = MINIMO — sai da conta sobre
    // as respostas, nunca de coluna (a tabela nao guarda pontuacao).
    expect(res.body).toEqual([
      {
        id: grave.id,
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        total: 26,
        severidade: 'GRAVE',
        alertaAutolesao: true,
        estado: 'VIGENTE',
        invalidadoEm: null,
        criadoEm: expect.any(String) as string,
      },
      {
        id: gad.id,
        instrumento: 'GAD7',
        aplicadaEm: hoje(),
        total: 7,
        severidade: 'MODERADO',
        alertaAutolesao: false,
        estado: 'VIGENTE',
        invalidadoEm: null,
        criadoEm: expect.any(String) as string,
      },
      {
        id: zero.id,
        instrumento: 'PHQ9',
        aplicadaEm: hoje(),
        total: 0,
        severidade: 'MINIMO',
        alertaAutolesao: false,
        estado: 'VIGENTE',
        invalidadoEm: null,
        criadoEm: expect.any(String) as string,
      },
    ]);
    // o carimbo nao e' previsivel (timestamp real), mas o PADRAO e': ISO completo, igual ao
    // resto do prontuario — data truncada aqui é regressao de shape (revisao da Task 3).
    for (const ponto of res.body as Ponto[]) {
      expect(ponto.criadoEm).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
      );
    }
    const varrido = JSON.stringify(res.body);
    expect(varrido).not.toContain('"respostas"');
    expect(varrido).not.toContain(JSON.stringify(RESPOSTAS_GRAVE));
  });

  it('invalidada continua na serie com estado e invalidadoEm — invalidar nao apaga ponto do grafico', async () => {
    const p = await novoPaciente(a);
    const r = (
      await registrar(
        a,
        p,
        corpoEscala('PHQ9', [1, 1, 1, 1, 1, 1, 1, 1, 0]),
      ).expect(201)
    ).body as Registrada;
    const saida = (await invalidar(a, p, r.id).expect(200)).body as {
      id: string;
      estado: string;
      invalidadoEm: string;
    };
    const res = await serieDe(a, p).expect(200);
    const serie = res.body as Ponto[];
    expect(serie).toHaveLength(1);
    expect(serie[0]).toMatchObject({
      id: r.id,
      total: 8,
      severidade: 'LEVE',
      estado: 'INVALIDADA',
      invalidadoEm: saida.invalidadoEm,
    });
  });

  it('filtro: ?instrumento=PHQ9 ou GAD7 so traz aquela escala; sem parametro (e TODOS) traz as duas', async () => {
    const p = await novoPaciente(a);
    const phq = (
      await registrar(
        a,
        p,
        corpoEscala('PHQ9', [0, 0, 0, 0, 0, 0, 0, 0, 0]),
      ).expect(201)
    ).body as Registrada;
    const gad = (
      await registrar(a, p, corpoEscala('GAD7', [0, 0, 0, 0, 0, 0, 0])).expect(
        201,
      )
    ).body as Registrada;

    expect((await serieDe(a, p, '?instrumento=PHQ9').expect(200)).body).toEqual(
      [expect.objectContaining({ id: phq.id })],
    );
    expect((await serieDe(a, p, '?instrumento=GAD7').expect(200)).body).toEqual(
      [expect.objectContaining({ id: gad.id })],
    );
    expect((await serieDe(a, p).expect(200)).body).toHaveLength(2);
    expect(
      (await serieDe(a, p, '?instrumento=TODOS').expect(200)).body,
    ).toHaveLength(2);
  });

  it('400 antes de qualquer query: instrumento fora de PHQ9/GAD7/TODOS com mensagem FIXA (sem eco), string vazia e parametro desconhecido tambem', async () => {
    const p = await novoPaciente(a);
    const ruim = await serieDe(a, p, '?instrumento=STRESS').expect(400);
    expect(String((ruim.body as { message: unknown }).message)).toContain(
      'PHQ9, GAD7 ou TODOS',
    );
    // mensagem fixa do codigo: nada do que chegou aparece no corpo
    expect(JSON.stringify(ruim.body)).not.toContain('STRESS');
    await serieDe(a, p, '?instrumento=').expect(400);
    await serieDe(a, p, '?pagina=2').expect(400); // forbidNonWhitelisted global
  });

  it('paciente de outro tenant e inexistente = o MESMO 404 das rotas de pacientes; uuid malformado e 400 do pipe', async () => {
    const pB = await novoPaciente(b);
    const alheio = await serieDe(a, pB).expect(404);
    const inexistente = await serieDe(a, randomUUID()).expect(404);
    expect(JSON.stringify(alheio.body)).toBe(JSON.stringify(inexistente.body));
    expect((alheio.body as { message: string }).message).toBe(
      'Paciente nao encontrado',
    );
    await serieDe(a, 'nao-e-uuid').expect(400);
  });

  it('101 aplicacoes: a serie traz as 100 MAIS RECENTES cortando a MAIS ANTIGA, ainda em ordem cronologica', async () => {
    const p = await novoPaciente(a);
    const ids: string[] = [];
    for (let i = 0; i < 101; i++) {
      const r = (
        await registrar(
          a,
          p,
          corpoEscala(
            'PHQ9',
            i % 2 ? [1, 1, 1, 1, 1, 1, 1, 1, 1] : [1, 1, 1, 1, 1, 1, 1, 1, 0],
          ),
        ).expect(201)
      ).body as Registrada;
      ids.push(r.id);
    }

    const res = await serieDe(a, p).expect(200);

    expect(res.body).toHaveLength(100);
    // o corte e na ponta antiga da linha do tempo: a PRIMEIRA aplicada ficou fora e a
    // ultima registrada e a ULTIMA da serie — a serie inteira e' a esperada, em ordem.
    expect((res.body as Ponto[]).map((s) => s.id)).toEqual(ids.slice(1));
  });

  it('leitura nao deixa rastro: a trilha de auditoria e identica antes e depois de duas GETs', async () => {
    const p = await novoPaciente(a);
    await registrar(
      a,
      p,
      corpoEscala('PHQ9', [0, 0, 0, 0, 0, 0, 0, 0, 0]),
    ).expect(201);
    const antes = await trilha(a);

    await serieDe(a, p).expect(200);
    await serieDe(a, p, '?instrumento=GAD7').expect(200);

    expect(await trilha(a)).toEqual(antes);
  });

  it('linha violada no banco real (AAD trocado): serie NAO volta parcial — 500 generico sem dado no corpo nem no log; restaurada, volta ao normal', async () => {
    const p = await novoPaciente(a);
    const r1 = (
      await registrar(a, p, corpoEscala('PHQ9', RESPOSTAS_GRAVE)).expect(201)
    ).body as Registrada;
    const r2 = (
      await registrar(
        a,
        p,
        corpoEscala('PHQ9', [0, 0, 0, 0, 0, 0, 0, 0, 0]),
      ).expect(201)
    ).body as Registrada;
    const c1 = (await linhaEscala(a, r1.id))!.conteudoCifrado;
    const c2 = (await linhaEscala(a, r2.id))!.conteudoCifrado;
    // o praxis_app nao pode escrever conteudoCifrado (permissao de coluna): a troca vai de
    // OWNER (dono da tabela, escreve qualquer coluna), aberta pela policy update_estado_proprio,
    // que vale para todos os papeis e so pede linha VIGENTE no contexto da clinica — mesmo
    // molde do teste de AAD de Documentos. r1 fica
    // com o cifrado de r2, que so abre com o AAD de r2: a leitura da serie tem de cair.
    const troca = (id: string, blob: string) =>
      comoOwner(
        a.clinicaId,
        (tx) =>
          tx.escalaAplicacao.updateMany({
            where: { id },
            data: { conteudoCifrado: blob },
          }),
        { psicologoId: a.psicologoId },
      );
    await troca(r1.id, c2);

    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    try {
      const res = await serieDe(a, p).expect(500);
      // nada parcial: ou a serie inteira, ou o erro — nunca a r2 sozinha como se fosse tudo
      expect(res.body).toEqual(ERRO_500);
      const logado = JSON.stringify(erro.mock.calls);
      expect(logado).not.toContain('respostas');
      expect(logado).not.toContain(JSON.stringify(RESPOSTAS_GRAVE));
      expect(JSON.stringify(res.body)).not.toContain(
        JSON.stringify(RESPOSTAS_GRAVE),
      );
    } finally {
      erro.mockRestore();
      await troca(r1.id, c1); // restaura: prova que a causa foi a troca, nao a rota
    }
    expect((await serieDe(a, p).expect(200)).body).toHaveLength(2);
  });
});
