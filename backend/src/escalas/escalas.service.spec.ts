import { randomBytes } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { relogio } from '../comum/relogio';
import {
  aadDe,
  CriptografiaService,
} from '../criptografia/criptografia.service';
import {
  EscalasService,
  ESCALAS,
  calcularTotal,
  faixaDe,
  alertaDe,
} from './escalas.service';

// Relógio fixo num dia cuja janela de 2 anos NÃO atravessa 29 de fevereiro (spec §7):
// hoje = 2026-12-27, janela = [2024-12-27, 2026-12-27].
const HOJE = new Date('2026-12-27T09:00:00.000Z');
const AGORA_REAL = relogio.agora;
beforeAll(() => {
  relogio.agora = () => new Date(HOJE);
});
afterAll(() => {
  relogio.agora = AGORA_REAL;
});

// CriptografiaService REAL (chave aleatória só deste arquivo), mesmo molde de
// ficha.service.spec: o round-trip e o AAD-swap exercitam o cifrador de verdade.
const criptoReal = (() => {
  const antes = { ...process.env };
  for (const k of [
    'PRAXIS_MASTER_KEY',
    'PRAXIS_MASTER_KEYS',
    'PRAXIS_MASTER_KEY_ATUAL',
  ]) {
    delete process.env[k];
  }
  process.env.PRAXIS_MASTER_KEY = randomBytes(32).toString('hex');
  try {
    return new CriptografiaService();
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in antes)) delete process.env[k];
    }
    Object.assign(process.env, antes);
  }
})();

const user = { clinicaId: 'c1', psicologoId: 'ps1' };

type CriacaoArgs = { data?: Record<string, unknown> };
type UpdateArgs = {
  where?: Record<string, unknown>;
  data?: Record<string, unknown>;
};

// O fake devolve o MESMO objeto tx para runComoUsuario e espiona auditoria com ele: a
// igualdade de identidade prova que criação e trilha caem na MESMA transação.
function cenario(
  opts: {
    pacienteExiste?: boolean;
    atualizou?: number;
    cripto?: CriptografiaService;
  } = {},
) {
  const criacoes: CriacaoArgs[] = [];
  const tx = {
    escalaAplicacao: {
      create: jest.fn((args: CriacaoArgs) => {
        criacoes.push(args);
        return Promise.resolve(args?.data);
      }),
      // Fake fiel ao banco: so linhas VIGENTE saem no UPDATE condicional.
      updateMany: jest.fn((args: UpdateArgs) =>
        Promise.resolve({
          count: args?.where?.estado === 'VIGENTE' ? (opts.atualizou ?? 1) : 0,
        }),
      ),
    },
    paciente: {
      findFirst: jest.fn(() =>
        Promise.resolve(opts.pacienteExiste === false ? null : { id: 'p1' }),
      ),
    },
  };
  const sessoes: unknown[] = [];
  const tenant = {
    runComoUsuario: jest.fn(
      (u: unknown, fn: (tx: unknown) => Promise<unknown>) => {
        sessoes.push(u);
        return fn(tx);
      },
    ),
  };
  // O AAD tem o id, entao as args do cifrar sao capturadas num array (todas usadas) —
  // os testes leem daqui em vez de dar cast em mock.calls.
  const cifradas: Array<[string, string, string]> = [];
  const criptoFake = {
    cifrar: jest.fn((clinicaId: string, texto: string, aad: string) => {
      cifradas.push([clinicaId, texto, aad]);
      return texto;
    }),
  };
  const cripto = opts.cripto ?? (criptoFake as unknown as CriptografiaService);
  const trilhas: unknown[][] = [];
  const auditoria = {
    registrar: jest.fn((...args: unknown[]) => {
      trilhas.push(args);
      return Promise.resolve();
    }),
  };
  const service = new EscalasService(tenant as never, cripto, auditoria);
  return {
    service,
    tx,
    cripto,
    criptoFake,
    auditoria,
    sessoes,
    criacoes,
    cifradas,
    trilhas,
  };
}

const phq = (respostas: unknown[], aplicadaEm = '2026-12-27') => ({
  instrumento: 'PHQ9',
  aplicadaEm,
  respostas,
});
const gad = (respostas: unknown[], aplicadaEm = '2026-12-27') => ({
  instrumento: 'GAD7',
  aplicadaEm,
  respostas,
});

describe('Pontuacao — funcoes puras (spec §5, faixas exatas)', () => {
  it('PHQ-9: total em TODOS os viradores de faixa', () => {
    for (const t of [0, 4]) expect(faixaDe('PHQ9', t)).toBe('MINIMO');
    for (const t of [5, 9]) expect(faixaDe('PHQ9', t)).toBe('LEVE');
    for (const t of [10, 14]) expect(faixaDe('PHQ9', t)).toBe('MODERADO');
    for (const t of [15, 19])
      expect(faixaDe('PHQ9', t)).toBe('MODERADAMENTE_GRAVE');
    for (const t of [20, 27]) expect(faixaDe('PHQ9', t)).toBe('GRAVE');
  });

  it('GAD-7: total em TODOS os viradores (0-4 e LEVE, nao MINIMO)', () => {
    for (const t of [0, 4]) expect(faixaDe('GAD7', t)).toBe('LEVE');
    for (const t of [5, 9]) expect(faixaDe('GAD7', t)).toBe('MODERADO');
    for (const t of [10, 14])
      expect(faixaDe('GAD7', t)).toBe('MODERADAMENTE_GRAVE');
    for (const t of [15, 21]) expect(faixaDe('GAD7', t)).toBe('GRAVE');
  });

  it('total fora do intervalo do instrumento e erro de programacao, nao faixa', () => {
    expect(() => faixaDe('PHQ9', 28)).toThrow(Error);
    expect(() => faixaDe('PHQ9', -1)).toThrow(Error);
    expect(() => faixaDe('GAD7', 22)).toThrow(Error);
  });

  it('PHQ-9 item 9 (indice 8): >0 dispara alerta, =0 nao; GAD-7 nunca alerta', () => {
    for (const v of [1, 2, 3]) {
      expect(alertaDe('PHQ9', [0, 0, 0, 0, 0, 0, 0, 0, v])).toBe(true);
    }
    expect(alertaDe('PHQ9', [2, 3, 1, 2, 2, 1, 2, 3, 0])).toBe(false);
    // GAD-7 nao tem pergunta de autolesao: nem com indice 8 preenchido ele alerta.
    expect(alertaDe('GAD7', [3, 3, 3, 3, 3, 3, 3])).toBe(false);
  });

  it('calcularTotal soma a Likert', () => {
    expect(calcularTotal([2, 3, 1, 2, 2, 1, 2, 3, 2])).toBe(18);
    expect(calcularTotal([3, 3, 3, 3, 3, 3, 3])).toBe(21);
    expect(calcularTotal([])).toBe(0);
  });

  it('constantes exportadas batem com o contrato da spec (§5)', () => {
    expect(ESCALAS.PHQ9.itens).toBe(9);
    expect(ESCALAS.PHQ9.totalMax).toBe(27);
    expect(ESCALAS.PHQ9.autolesaoItemIndice).toBe(8);
    expect(ESCALAS.GAD7.itens).toBe(7);
    expect(ESCALAS.GAD7.totalMax).toBe(21);
    expect(ESCALAS.PHQ9.faixas[0]).toEqual([4, 'MINIMO']);
    expect(ESCALAS.GAD7.faixas[0]).toEqual([4, 'LEVE']);
    expect(faixaDe('PHQ9', ESCALAS.PHQ9.totalMax)).toBe('GRAVE');
    expect(faixaDe('GAD7', ESCALAS.GAD7.totalMax)).toBe('GRAVE');
  });
});

describe('registrar — payload, AAD e sessao', () => {
  it('grava so as colunas da tabela: sem total, faixa, alerta ou campo extra', async () => {
    const { service, tx, criacoes } = cenario();
    await service.registrar(user, 'p1', {
      ...phq([2, 3, 1, 2, 2, 1, 2, 3, 2]),
      // campo que passou por um pipe frouxo: o service NUNCA o escreve
      metadata: 'x',
    } as never);

    expect(tx.escalaAplicacao.create).toHaveBeenCalledTimes(1);
    const dados = criacoes[0].data!;
    expect(Object.keys(dados).sort()).toEqual(
      [
        'aplicadaEm',
        'clinicaId',
        'conteudoCifrado',
        'estado',
        'id',
        'instrumento',
        'pacienteId',
        'psicologoId',
      ].sort(),
    );
    expect(dados).not.toHaveProperty('respostas');
    expect(dados).not.toHaveProperty('total');
    expect(dados).not.toHaveProperty('severidade');
    expect(dados).not.toHaveProperty('alertaAutolesao');
    expect(dados.estado).toBe('VIGENTE');
    expect(dados.instrumento).toBe('PHQ9');
    expect(dados.clinicaId).toBe('c1');
    expect(dados.psicologoId).toBe('ps1');
    expect(dados.pacienteId).toBe('p1');
  });

  it('id nasce no app como UUID v4 (entra no AAD) e a resposta devolve o mesmo id', async () => {
    const { service, criacoes } = cenario();
    const saida = await service.registrar(
      user,
      'p1',
      phq([0, 0, 0, 0, 0, 0, 0, 0, 0]),
    );
    const dados = criacoes[0].data!;
    expect(dados.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(saida.id).toBe(dados.id);
  });

  it('cifra {respostas} com AAD EscalaAplicacao|conteudoCifrado|id|psicologoId — nunca o cru no payload', async () => {
    const { service, criacoes, criptoFake, cifradas } = cenario();
    const respostas = [2, 3, 1, 2, 2, 1, 2, 3, 2];
    await service.registrar(user, 'p1', phq(respostas));

    const dados = criacoes[0].data!;
    expect(criptoFake.cifrar).toHaveBeenCalledTimes(1);
    const [clinica, texto, aad] = cifradas[0];
    expect(clinica).toBe('c1');
    expect(JSON.parse(texto) as { respostas: number[] }).toEqual({
      respostas,
    });
    expect(aad).toBe(
      aadDe('EscalaAplicacao', 'conteudoCifrado', dados.id as string, 'ps1'),
    );
  });

  it('aplicadaEm vira meia-noite UTC do dia dito, e a resposta devolve a data pura', async () => {
    const { service, criacoes } = cenario();
    const saida = await service.registrar(
      user,
      'p1',
      phq([0, 0, 0, 0, 0, 0, 0, 0, 0], '2026-12-25'),
    );
    expect((criacoes[0].data!.aplicadaEm as Date).getTime()).toBe(
      new Date('2026-12-25T00:00:00.000Z').getTime(),
    );
    expect(saida.aplicadaEm).toBe('2026-12-25');
  });

  it('resposta 201 com pontuacao recalculada na hora: total 18 -> MODERADAMENTE_GRAVE + alerta', async () => {
    const { service } = cenario();
    const saida = await service.registrar(
      user,
      'p1',
      phq([2, 3, 1, 2, 2, 1, 2, 3, 2]),
    );
    expect(saida).toEqual({
      id: expect.any(String) as string,
      instrumento: 'PHQ9',
      aplicadaEm: '2026-12-27',
      total: 18,
      severidade: 'MODERADAMENTE_GRAVE',
      alertaAutolesao: true,
      estado: 'VIGENTE',
    });
  });

  it('sessao unica runComoUsuario com o user do token', async () => {
    const { service, sessoes } = cenario();
    await service.registrar(user, 'p1', phq([0, 0, 0, 0, 0, 0, 0, 0, 0]));
    expect(sessoes).toEqual([user]);
  });

  it('auditoria REGISTROU_ESCALA na MESMA tx (tx identica ao create), so recursoId', async () => {
    const { service, tx, auditoria, criacoes, trilhas } = cenario();
    await service.registrar(user, 'p1', phq([0, 0, 0, 0, 0, 0, 0, 0, 0]));
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    const args = trilhas[0];
    expect(args[0]).toBe(tx); // mesma transacao da escrita
    expect(args[1]).toBe(user);
    expect(args.slice(2)).toEqual([
      'REGISTROU_ESCALA',
      'Escalas',
      criacoes[0].data!.id as string,
    ]);
    expect(JSON.stringify(args.slice(2))).not.toContain('respostas');
  });

  it('paciente inexistente/alheio: 404 "Paciente nao encontrado", sem create nem trilha', async () => {
    const { service, tx, auditoria } = cenario({ pacienteExiste: false });
    const tentativa = service.registrar(
      user,
      'p1',
      phq([0, 0, 0, 0, 0, 0, 0, 0, 0]),
    );
    await expect(tentativa).rejects.toBeInstanceOf(NotFoundException);
    await expect(tentativa).rejects.toThrow('Paciente nao encontrado');
    expect(tx.escalaAplicacao.create).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it.each([
    ['PHQ-9 com 8 respostas', phq([0, 0, 0, 0, 0, 0, 0, 0])],
    ['PHQ-9 com 10 respostas', phq([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])],
    ['GAD-7 com 8 respostas', gad([0, 0, 0, 0, 0, 0, 0, 0])],
    ['GAD-7 com 6 respostas', gad([0, 0, 0, 0, 0, 0])],
    ['valor 4', phq([0, 0, 0, 0, 0, 0, 0, 0, 4])],
    ['valor -1', phq([0, 0, 0, 0, 0, 0, 0, 0, -1])],
    ['valor 1.5', phq([0, 0, 0, 0, 0, 0, 0, 0, 1.5])],
    ['valor "x"', phq([0, 0, 0, 0, 0, 0, 0, 0, 'x'])],
    ['respostas nao-e-lista', { ...phq([]), respostas: '123456789' }],
  ] as Array<[string, Record<string, unknown>]>)(
    '400 sem eco: %s',
    async (_nome, corpo) => {
      const { service, tx } = cenario();
      const erro = await service
        .registrar(user, 'p1', corpo as never)
        .catch((e: unknown) => e);
      expect(erro).toBeInstanceOf(BadRequestException);
      // mensagem fixa do código — nenhuma resposta recebida aparece no corpo do erro.
      const msg = (
        (erro as BadRequestException).getResponse() as { message: unknown }
      ).message;
      expect(['Respostas invalidas', 'Instrumento invalido']).toContain(msg);
      expect(tx.escalaAplicacao.create).not.toHaveBeenCalled();
    },
  );

  it.each(['PHQ-9', 'phq9', 'PHQ9 ', 'PHQ8', 'COLUMBIA', ''])(
    '400 para instrumento "%s"',
    async (instrumento) => {
      const { service, tx } = cenario();
      await expect(
        service.registrar(user, 'p1', {
          ...phq([0, 0, 0, 0, 0, 0, 0, 0, 0]),
          instrumento,
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.escalaAplicacao.create).not.toHaveBeenCalled();
    },
  );

  it('amanha cai, hoje passa', async () => {
    const { service, tx } = cenario();
    await expect(
      service.registrar(
        user,
        'p1',
        phq([0, 0, 0, 0, 0, 0, 0, 0, 0], '2026-12-28'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.registrar(
        user,
        'p1',
        phq([0, 0, 0, 0, 0, 0, 0, 0, 0], '2026-12-27'),
      ),
    ).resolves.toBeTruthy();
    expect(tx.escalaAplicacao.create).toHaveBeenCalledTimes(1);
  });

  it('janela POR DIA: hoje-2anos exato passa, um dia antes cai', async () => {
    const { service } = cenario();
    // hoje = 2026-12-27 → [2024-12-27, 2026-12-27], bordos inclusos, sem bissexto no meio
    await expect(
      service.registrar(
        user,
        'p1',
        phq([0, 0, 0, 0, 0, 0, 0, 0, 0], '2024-12-27'),
      ),
    ).resolves.toBeTruthy();
    await expect(
      service.registrar(
        user,
        'p1',
        phq([0, 0, 0, 0, 0, 0, 0, 0, 0], '2024-12-26'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each(['2026-02-30', '27-12-2026', '2026-12-7', '2026-12-27T00:00:00Z'])(
    '400 para data "%s" malformada ou inexistente',
    async (aplicadaEm) => {
      const { service, tx } = cenario();
      await expect(
        service.registrar(
          user,
          'p1',
          phq([0, 0, 0, 0, 0, 0, 0, 0, 0], aplicadaEm),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.escalaAplicacao.create).not.toHaveBeenCalled();
    },
  );
});

describe('registrar — com a criptografia REAL', () => {
  it('round-trip: o conteudoCifrado abre SO com o AAD do proprio registro e devolve {respostas}', async () => {
    const { service, criacoes } = cenario({ cripto: criptoReal });
    const respostas = [2, 3, 1, 2, 2, 1, 2, 3, 2];
    const saida = await service.registrar(user, 'p1', phq(respostas));

    const dados = criacoes[0].data!;
    const aberto = JSON.parse(
      criptoReal.decifrar(
        'c1',
        dados.conteudoCifrado as string,
        aadDe('EscalaAplicacao', 'conteudoCifrado', dados.id as string, 'ps1'),
      ),
    ) as { respostas: number[] };
    expect(aberto.respostas).toEqual(respostas);
    expect(saida.total).toBe(18);
    expect(saida.severidade).toBe('MODERADAMENTE_GRAVE');
    expect(saida.alertaAutolesao).toBe(true);
    expect(saida.estado).toBe('VIGENTE');
  });

  it('AAD trocado (psicologo no lugar do id) nao abre: lanca falha ao decifrar', async () => {
    const { service, criacoes } = cenario({ cripto: criptoReal });
    await service.registrar(user, 'p1', phq([0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const dados = criacoes[0].data!;
    expect(() =>
      criptoReal.decifrar(
        'c1',
        dados.conteudoCifrado as string,
        aadDe(
          'EscalaAplicacao',
          'conteudoCifrado',
          dados.psicologoId as string,
          dados.id as string,
        ),
      ),
    ).toThrow(/falha ao decifrar/i);
  });

  it('chave de OUTRA clinica nao abre o conteudo (cifrao e por clinica)', async () => {
    const { service, criacoes } = cenario({ cripto: criptoReal });
    await service.registrar(user, 'p1', phq([0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const dados = criacoes[0].data!;
    expect(() =>
      criptoReal.decifrar(
        'c-outra',
        dados.conteudoCifrado as string,
        aadDe('EscalaAplicacao', 'conteudoCifrado', dados.id as string, 'ps1'),
      ),
    ).toThrow(/falha ao decifrar/i);
  });
});

describe('invalidar — condicional VIGENTE, 3-way sem oraculo', () => {
  it('WHERE com dono+paciente+estado VIGENTE; SET so estado e invalidadoEm no relogio do app', async () => {
    const { service, tx } = cenario();
    await service.invalidar(user, 'p1', 'e1');
    expect(tx.escalaAplicacao.updateMany).toHaveBeenCalledTimes(1);
    const [args] = tx.escalaAplicacao.updateMany.mock.calls[0];
    expect(args.where).toEqual({
      clinicaId: 'c1',
      psicologoId: 'ps1',
      id: 'e1',
      pacienteId: 'p1',
      estado: 'VIGENTE',
    });
    expect(Object.keys(args.data!).sort()).toEqual(['estado', 'invalidadoEm']);
    expect(args.data!.estado).toBe('INVALIDADA');
    expect((args.data!.invalidadoEm as Date).getTime()).toBe(HOJE.getTime());
  });

  it('sucesso: 200 { id, estado INVALIDADA, invalidadoEm ISO } e trilha na MESMA tx', async () => {
    const { service, tx, auditoria, trilhas } = cenario();
    const saida = await service.invalidar(user, 'p1', 'e1');
    expect(saida).toEqual({
      id: 'e1',
      estado: 'INVALIDADA',
      invalidadoEm: HOJE.toISOString(),
    });
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    const args = trilhas[0];
    expect(args[0]).toBe(tx);
    expect(args.slice(2)).toEqual(['INVALIDOU_ESCALA', 'Escalas', 'e1']);
  });

  it('zero linhas (inexistente / de colega / ja invalidada) = o MESMO 404 "Aplicacao de escala nao encontrada" para os tres', async () => {
    const { service, auditoria } = cenario({ atualizou: 0 });
    const erros = await Promise.all([
      service.invalidar(user, 'p1', 'nao-existe').catch((e: unknown) => e),
      service
        .invalidar({ ...user, psicologoId: 'ps-outro' }, 'p1', 'de-colega')
        .catch((e: unknown) => e),
      service.invalidar(user, 'p1', 'ja-invalidada').catch((e: unknown) => e),
    ]);
    for (const erro of erros) {
      expect(erro).toBeInstanceOf(NotFoundException);
      expect((erro as NotFoundException).message).toBe(
        'Aplicacao de escala nao encontrada',
      );
    }
    const corpo = (e: unknown) =>
      JSON.stringify((e as NotFoundException).getResponse());
    expect(corpo(erros[1])).toEqual(corpo(erros[0]));
    expect(corpo(erros[2])).toEqual(corpo(erros[0]));
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('sessao unica com o user do token (clinica e psicologo NUNCA do cliente)', async () => {
    const { service, sessoes } = cenario();
    await service.invalidar(user, 'p1', 'e1');
    expect(sessoes).toEqual([user]);
  });
});
