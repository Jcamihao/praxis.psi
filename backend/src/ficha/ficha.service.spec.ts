import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { isUUID, validate } from 'class-validator';
import {
  aadDe,
  CriptografiaService,
} from '../criptografia/criptografia.service';
import { relogio } from '../comum/relogio';
import type { TenantPrismaService } from '../prisma/tenant-prisma.service';
import { CriarPendenciaDto, ListarPendenciasQuery } from './ficha.dto';
import { cortarPorPalavra, FichaService } from './ficha.service';

const user = {
  psicologoId: randomUUID(),
  clinicaId: randomUUID(),
  papel: 'PSICOLOGO' as const,
  senhaProvisoria: false,
};
const dono = { clinicaId: user.clinicaId, psicologoId: user.psicologoId };
const pacienteId = randomUUID();
// Relogio CONGELADO fora de janela bissesta (licao do ledger do item 81): a janela de
// +/- 2 anos e comparada POR DIA e as datas do teste sao puras.
const AGORA = new Date('2026-12-27T12:00:00.000Z');

// CriptografiaService REAL (chave aleatoria so deste arquivo): os testes de payload e de
// leitura conferem o cifrado de verdade, e o AAD-swap lanca de verdade. O ambiente e
// montado, o servico construido e o ambiente restaurado na hora (nao vaza para outros
// specs que correm no mesmo worker).
const cripto = (() => {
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

afterEach(() => jest.restoreAllMocks());

// Linha viva como a SELECT do listar devolve (texto JÁ cifrado com o AAD da própria linha).
type LinhaViva = {
  id: string;
  clinicaId: string;
  psicologoId: string;
  tipo: string;
  textoCifrado: string;
  dataAlvo: Date | null;
  estado: string;
  concluidoEm: Date | null;
  criadoEm: Date;
};

function linha(
  texto: string,
  overrides: Partial<Omit<LinhaViva, 'textoCifrado'>> = {},
): LinhaViva {
  const base = {
    id: randomUUID(),
    clinicaId: user.clinicaId,
    psicologoId: user.psicologoId,
    tipo: 'COMBINADO',
    dataAlvo: null as Date | null,
    estado: 'ABERTO',
    concluidoEm: null as Date | null,
    criadoEm: new Date('2026-12-26T10:00:00.000Z'),
  };
  const l = { ...base, ...overrides };
  return {
    ...l,
    textoCifrado: cripto.cifrar(
      l.clinicaId,
      texto,
      aadDe('Pendencia', 'textoCifrado', l.id, l.psicologoId),
    ),
  };
}

// Candidato do panorama: linha do Documento como o select do panorama devolve (conteudo JÁ
// cifrado com o AAD da própria linha, no MESMO caminho de Documento/criar).
type LinhaEvo = {
  id: string;
  clinicaId: string;
  psicologoId: string;
  dataSessao: Date | null;
  atualizadoEm: Date;
  conteudoCifrado: string;
};

function evolucao(
  texto: string,
  overrides: Partial<
    Pick<
      LinhaEvo,
      'id' | 'clinicaId' | 'psicologoId' | 'dataSessao' | 'atualizadoEm'
    >
  > = {},
): LinhaEvo {
  const base = {
    id: randomUUID(),
    clinicaId: user.clinicaId,
    psicologoId: user.psicologoId,
    dataSessao: new Date('2026-12-20') as Date | null,
    atualizadoEm: new Date('2026-12-21T10:00:00.000Z'),
  };
  const l = { ...base, ...overrides };
  return {
    ...l,
    conteudoCifrado: cripto.cifrar(
      l.clinicaId,
      texto,
      aadDe('Documento', 'conteudoCifrado', l.id, l.psicologoId),
    ),
  };
}

// Banco FALSO sem RLS: prova os payloads EXATOS de INSERT/UPDATE, o WHERE condicional e a
// forma das queries do listar (a defesa em profundidade do RLS e provada no e2e de acesso).
function montar(
  opts: {
    achaPaciente?: boolean;
    updateCount?: number;
    abertas?: LinhaViva[];
    concluidas?: LinhaViva[];
    evolucao?: LinhaEvo | null;
  } = {},
) {
  jest.spyOn(relogio, 'agora').mockReturnValue(AGORA);
  const tx = {
    paciente: {
      findFirst: jest.fn(() =>
        Promise.resolve(
          opts.achaPaciente === false ? null : { id: pacienteId },
        ),
      ),
    },
    documento: {
      findFirst: jest.fn(() => Promise.resolve(opts.evolucao ?? null)),
    },
    pendencia: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: data.id, tipo: data.tipo }),
      ),
      updateMany: jest.fn(() =>
        Promise.resolve({ count: opts.updateCount ?? 1 }),
      ),
      findMany: jest.fn((args: { where: { estado: string } }) =>
        Promise.resolve(
          args.where.estado === 'ABERTO'
            ? (opts.abertas ?? [])
            : (opts.concluidas ?? []),
        ),
      ),
    },
  };
  const tenant = {
    runComoUsuario: jest.fn(
      (_u: object, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    ),
  };
  const registrar = jest.fn(() => Promise.resolve());
  const service = new FichaService(
    tenant as unknown as TenantPrismaService,
    cripto,
    { registrar },
  );
  return { tx, service, registrar };
}

describe('FichaService.criar', () => {
  const TEXTO = 'Retomar o exercicio de respiracao toda terca';

  it('insere com id do app, texto CIFRADO com o AAD da linha, dataAlvo em meia-noite UTC; devolve {id,tipo,estado}; audita na MESMA transacao; o texto cru nunca aparece no payload nem na trilha', async () => {
    const { tx, service, registrar } = montar();
    const r = await service.criar(user, pacienteId, {
      tipo: 'COMBINADO',
      texto: TEXTO,
      dataAlvo: '2027-01-01',
    });
    const chamada = tx.pendencia.create.mock.calls[0][0].data;
    const { id: idGerado, textoCifrado, ...resto } = chamada;
    expect(resto).toEqual({
      ...dono,
      pacienteId,
      tipo: 'COMBINADO',
      dataAlvo: new Date('2027-01-01T00:00:00.000Z'),
    });
    expect(typeof idGerado).toBe('string');
    expect(typeof textoCifrado).toBe('string');
    expect(isUUID(idGerado as string)).toBe(true);
    // O cifrado e real: decifra com o AAD da PROPRIA linha (tabela|coluna|id|psicologoId).
    expect(
      cripto.decifrar(
        user.clinicaId,
        textoCifrado as string,
        aadDe(
          'Pendencia',
          'textoCifrado',
          idGerado as string,
          user.psicologoId,
        ),
      ),
    ).toBe(TEXTO);
    // O texto cru NUNCA no payload.
    expect(JSON.stringify(chamada)).not.toContain(TEXTO);
    expect(r).toEqual({ id: idGerado, tipo: 'COMBINADO', estado: 'ABERTO' });
    // Auditoria na mesma tx, so com o recursoId, sem texto.
    expect(registrar).toHaveBeenCalledWith(
      tx,
      user,
      'CRIOU_PENDENCIA',
      'Pendencias',
      idGerado,
    );
    expect(JSON.stringify(registrar.mock.calls)).not.toContain(TEXTO);
  });

  it('sem dataAlvo: INSERT com dataAlvo null', async () => {
    const { tx, service } = montar();
    await service.criar(user, pacienteId, { tipo: 'PENDENCIA', texto: TEXTO });
    const chamada = tx.pendencia.create.mock.calls[0][0].data;
    expect(chamada.dataAlvo).toBe(null);
    expect(chamada.tipo).toBe('PENDENCIA');
  });

  it('janela POR DIA: hoje, hoje - 2 anos exato e hoje + 2 anos exato passam; um dia de cada lado vira 400 sem tocar no banco', async () => {
    const { tx, service } = montar();
    await expect(
      service.criar(user, pacienteId, {
        tipo: 'COMBINADO',
        texto: TEXTO,
        dataAlvo: '2026-12-27',
      }),
    ).resolves.toBeTruthy();
    await expect(
      service.criar(user, pacienteId, {
        tipo: 'COMBINADO',
        texto: TEXTO,
        dataAlvo: '2024-12-27',
      }),
    ).resolves.toBeTruthy();
    await expect(
      service.criar(user, pacienteId, {
        tipo: 'COMBINADO',
        texto: TEXTO,
        dataAlvo: '2028-12-27',
      }),
    ).resolves.toBeTruthy();
    expect(tx.pendencia.create.mock.calls.length).toBe(3);
    await expect(
      service.criar(user, pacienteId, {
        tipo: 'COMBINADO',
        texto: TEXTO,
        dataAlvo: '2024-12-26',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.criar(user, pacienteId, {
        tipo: 'COMBINADO',
        texto: TEXTO,
        dataAlvo: '2028-12-28',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(tx.pendencia.create.mock.calls.length).toBe(3);
  });

  it('400 de data NAO ecoa o texto nem a data recebida', async () => {
    const { service } = montar();
    const erro = await service
      .criar(user, pacienteId, {
        tipo: 'COMBINADO',
        texto: TEXTO,
        dataAlvo: '2028-12-28',
      })
      .catch((e: unknown) => e);
    expect((erro as Error).message).toBe('Data invalida');
    expect((erro as Error).message).not.toContain(TEXTO);
    expect((erro as Error).message).not.toContain('2028');
  });

  it('paciente alheio ou inexistente = 404 "Paciente nao encontrado", sem INSERT nem auditoria', async () => {
    const { tx, service, registrar } = montar({ achaPaciente: false });
    await expect(
      service.criar(user, pacienteId, { tipo: 'COMBINADO', texto: TEXTO }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.criar(user, pacienteId, { tipo: 'COMBINADO', texto: TEXTO }),
    ).rejects.toThrow('Paciente nao encontrado');
    expect(tx.pendencia.create).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
  });
});

describe('FichaService.concluir', () => {
  it('UPDATE condicional com estado=ABERTO no WHERE; data so {estado, concluidoEm=agora do relogio}; devolve {id, estado, concluidoEm ISO}; audita na mesma transacao', async () => {
    const { tx, service, registrar } = montar();
    const id = randomUUID();
    const r = await service.concluir(user, pacienteId, id);
    const args = tx.pendencia.updateMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    expect(args.where).toEqual({ ...dono, id, pacienteId, estado: 'ABERTO' });
    expect(args.data).toEqual({ estado: 'CONCLUIDO', concluidoEm: AGORA });
    expect(r).toEqual({
      id,
      estado: 'CONCLUIDO',
      concluidoEm: AGORA.toISOString(),
    });
    expect(registrar).toHaveBeenCalledWith(
      tx,
      user,
      'CONCLUIU_PENDENCIA',
      'Pendencias',
      id,
    );
  });

  it('0 linhas (inexistente, de colega ou JÁ concluída) = MESMO 404 "Pendencia nao encontrada", sem auditoria (sem oraculo de estado)', async () => {
    const { service, registrar } = montar({ updateCount: 0 });
    const erro = await service
      .concluir(user, pacienteId, randomUUID())
      .catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(NotFoundException);
    expect((erro as Error).message).toBe('Pendencia nao encontrada');
    expect(registrar).not.toHaveBeenCalled();
  });

  it('paciente fora: 404 "Paciente nao encontrado" e nenhum UPDATE', async () => {
    const { tx, service } = montar({ achaPaciente: false });
    await expect(
      service.concluir(user, pacienteId, randomUUID()),
    ).rejects.toThrow('Paciente nao encontrado');
    expect(tx.pendencia.updateMany).not.toHaveBeenCalled();
  });
});

describe('FichaService.listar', () => {
  const itemEsperado = (l: LinhaViva, texto: string) => ({
    id: l.id,
    tipo: l.tipo,
    texto,
    dataAlvo: l.dataAlvo ? l.dataAlvo.toISOString() : null,
    estado: l.estado,
    concluidoEm: l.concluidoEm ? l.concluidoEm.toISOString() : null,
    criadoEm: l.criadoEm.toISOString(),
  });

  it('default ABERTAS: so abertas, com dono no WHERE, dataAlvo asc NULLS LAST e criadoEm asc, teto 100; texto decifrado com o AAD da PROPRIA linha; sem o cifrado na resposta', async () => {
    const a = linha('texto A', {
      dataAlvo: new Date('2027-01-05T00:00:00.000Z'),
    });
    const b = linha('texto B');
    const { tx, service } = montar({ abertas: [a, b] });
    const r = await service.listar(user, pacienteId);
    const args = tx.pendencia.findMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
      orderBy: unknown;
      take: number;
    };
    expect(args.where).toEqual({ ...dono, pacienteId, estado: 'ABERTO' });
    expect(args.orderBy).toEqual([
      { dataAlvo: { sort: 'asc', nulls: 'last' } },
      { criadoEm: 'asc' },
    ]);
    expect(args.take).toBe(100);
    // ABERTAS nao consulta concluidas.
    expect(tx.pendencia.findMany.mock.calls.length).toBe(1);
    expect(r).toEqual([itemEsperado(a, 'texto A'), itemEsperado(b, 'texto B')]);
    // So as 7 chaves do contrato; nada de clinicaId/psicologoId/textoCifrado.
    expect(Object.keys(r[0]).sort()).toEqual([
      'concluidoEm',
      'criadoEm',
      'dataAlvo',
      'estado',
      'id',
      'texto',
      'tipo',
    ]);
    expect(JSON.stringify(r)).not.toContain('v1.');
  });

  it('CONCLUIDAS: so concluidas, ordem concluidoEm desc, teto 100', async () => {
    const c = linha('concluida', {
      estado: 'CONCLUIDO',
      concluidoEm: new Date('2026-12-20T09:00:00.000Z'),
    });
    const { tx, service } = montar({ concluidas: [c] });
    const r = await service.listar(user, pacienteId, 'CONCLUIDAS');
    const args = tx.pendencia.findMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
      orderBy: unknown;
      take: number;
    };
    expect(args.where).toEqual({ ...dono, pacienteId, estado: 'CONCLUIDO' });
    expect(args.orderBy).toEqual({ concluidoEm: 'desc' });
    expect(args.take).toBe(100);
    expect(r).toEqual([itemEsperado(c, 'concluida')]);
  });

  it('TODAS: abertas primeiro e concluidas completam o teto de 100 (take restante); com teto de abertas cheio, concluidas nem sao consultadas', async () => {
    const a = linha('aberta');
    const c1 = linha('concluida 1', {
      estado: 'CONCLUIDO',
      concluidoEm: new Date('2026-12-20T09:00:00.000Z'),
    });
    const { tx, service } = montar({ abertas: [a], concluidas: [c1] });
    const r = await service.listar(user, pacienteId, 'TODAS');
    expect(r.map((x) => x.texto)).toEqual(['aberta', 'concluida 1']);
    const segunda = tx.pendencia.findMany.mock.calls[1][0] as {
      where: Record<string, unknown>;
      take: number;
    };
    expect(segunda.where).toEqual({ ...dono, pacienteId, estado: 'CONCLUIDO' });
    expect(segunda.take).toBe(99);
  });

  it('TODAS com 100 abertas: resposta tem 100 e nenhuma segunda query', async () => {
    const cheias = Array.from({ length: 100 }, (_, i) => linha(`cheia ${i}`));
    const { tx, service } = montar({ abertas: cheias, concluidas: [] });
    const r = await service.listar(user, pacienteId, 'TODAS');
    expect(r.length).toBe(100);
    expect(tx.pendencia.findMany.mock.calls.length).toBe(1);
  });

  it('exige o paciente antes de listar (404 Paciente nao encontrado)', async () => {
    const { tx, service } = montar({ achaPaciente: false });
    await expect(service.listar(user, pacienteId)).rejects.toThrow(
      'Paciente nao encontrado',
    );
    expect(tx.pendencia.findMany).not.toHaveBeenCalled();
  });

  it('AAD-swap com a criptografia REAL: linha cifrada com o AAD de OUTRA linha nao decifra — o listar falha FECHADO (500 generico), nunca texto errado ou parcial', async () => {
    const idA = randomUUID();
    const idB = randomUUID();
    const cifradoDeA = cripto.cifrar(
      user.clinicaId,
      'secredo A',
      aadDe('Pendencia', 'textoCifrado', idA, user.psicologoId),
    );
    // Prova direta do GCM: o mesmo valor com o AAD da linha B lanca.
    expect(() =>
      cripto.decifrar(
        user.clinicaId,
        cifradoDeA,
        aadDe('Pendencia', 'textoCifrado', idB, user.psicologoId),
      ),
    ).toThrow('falha ao decifrar');
    // E pelo servico: a linha B carrega o cifrado de A (id diferente no AAD) -> 500.
    const linhaB: LinhaViva = {
      id: idB,
      clinicaId: user.clinicaId,
      psicologoId: user.psicologoId,
      tipo: 'COMBINADO',
      textoCifrado: cifradoDeA,
      dataAlvo: null,
      estado: 'ABERTO',
      concluidoEm: null,
      criadoEm: AGORA,
    };
    const { service } = montar({ abertas: [linhaB] });
    await expect(service.listar(user, pacienteId)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });
});

describe('cortarPorPalavra', () => {
  it('texto <= limite volta INTACTO (599, 600 exatos e um curto sem espaco)', () => {
    expect(cortarPorPalavra('x'.repeat(599))).toBe('x'.repeat(599));
    expect(cortarPorPalavra('x'.repeat(600))).toBe('x'.repeat(600));
    expect(cortarPorPalavra('sem espaco mesmo')).toBe('sem espaco mesmo');
  });

  it('601 com espaco em 598: corta em 598 (ultimo espaco que mantem prefixo <= limite)', () => {
    const texto = `${'a'.repeat(598)} bb`; // 601 chars, espaco no indice 598
    expect(texto.length).toBe(601);
    expect(cortarPorPalavra(texto)).toBe('a'.repeat(598));
  });

  it('palavra cruzando o limite NUNCA e cortada no meio (espaco em 599 -> prefixo 599)', () => {
    const texto = `${'a'.repeat(599)} b`; // 601 chars, espaco em 599
    expect(cortarPorPalavra(texto)).toBe('a'.repeat(599));
  });

  it('espaco exatamente no limite (indice 600): prefixo de 600 vale', () => {
    const texto = `${'a'.repeat(600)} b`; // 602 chars, espaco no indice 600
    expect(cortarPorPalavra(texto)).toBe('a'.repeat(600));
  });

  it('UNICO corte duro: primeira palavra maior que o limite (nenhum espaco ate ele) -> slice(0, 600)', () => {
    // Sem espaco em posicao <= 600 nao ha como cortar sem quebrar palavra: e o unico
    // caso de corte por caractere (comentado no codigo, spec 5/6).
    expect(cortarPorPalavra('x'.repeat(700))).toBe('x'.repeat(600));
    expect(cortarPorPalavra(`${'x'.repeat(650)} fim`)).toBe('x'.repeat(600));
  });

  it('SEM reticencias: a saida nunca ganha "..." nem "…" (a tela decide como mostrar)', () => {
    const texto = `lorem ipsum dolor ${'sit amet '.repeat(80)}`;
    const r = cortarPorPalavra(texto);
    expect(r.length).toBeLessThanOrEqual(600);
    expect(r).not.toContain('...');
    expect(r).not.toContain('…');
    expect(texto.startsWith(r)).toBe(true);
    // o corte caiu num espaco: o caractere seguinte no texto inteiro e espaco
    expect(texto[r.length]).toBe(' ');
  });

  it('limite customizado: corta no ultimo espaco <= limite', () => {
    expect(cortarPorPalavra('alpha beta gamma', 10)).toBe('alpha beta');
    expect(cortarPorPalavra('alpha beta gamma', 9)).toBe('alpha');
  });
});

describe('FichaService.panorama', () => {
  it('monta o shape EXATO: ultimaEvolucao com 4 chaves (dataSessao AAAA-MM-DD, trecho decifrado, atualizadoEm ISO) e pendenciasAbertas com 5 chaves', async () => {
    const evo = evolucao('paciente evoluiu bem', {
      dataSessao: new Date('2026-12-20'),
      atualizadoEm: new Date('2026-12-21T10:00:00.000Z'),
    });
    const p = linha('respiracao guiada', {
      dataAlvo: new Date('2027-01-01T00:00:00.000Z'),
    });
    const { service } = montar({ evolucao: evo, abertas: [p] });
    const r = await service.panorama(user, pacienteId);
    expect(r).toEqual({
      ultimaEvolucao: {
        id: evo.id,
        dataSessao: '2026-12-20',
        trecho: 'paciente evoluiu bem',
        atualizadoEm: '2026-12-21T10:00:00.000Z',
      },
      pendenciasAbertas: [
        {
          id: p.id,
          tipo: p.tipo,
          texto: 'respiracao guiada',
          dataAlvo: '2027-01-01T00:00:00.000Z',
          criadoEm: p.criadoEm.toISOString(),
        },
      ],
    });
    expect(Object.keys(r.ultimaEvolucao!).sort()).toEqual([
      'atualizadoEm',
      'dataSessao',
      'id',
      'trecho',
    ]);
    expect(Object.keys(r.pendenciasAbertas[0]).sort()).toEqual([
      'criadoEm',
      'dataAlvo',
      'id',
      'texto',
      'tipo',
    ]);
  });

  it('consulta so EVOLUCAO APROVADO (RASCUNHO e ANAMNESE ficam FORA do WHERE), ordem dataSessao desc NULLS LAST + atualizadoEm desc, take 1; abertas com teto 50 do panorama', async () => {
    const { tx, service } = montar({ evolucao: evolucao('ok') });
    await service.panorama(user, pacienteId);
    const args = tx.documento.findFirst.mock.calls[0][0] as {
      where: Record<string, unknown>;
      orderBy: unknown;
      take: number;
    };
    expect(args.where).toEqual({
      ...dono,
      pacienteId,
      tipo: 'EVOLUCAO',
      status: 'APROVADO',
    });
    expect(args.orderBy).toEqual([
      { dataSessao: { sort: 'desc', nulls: 'last' } },
      { atualizadoEm: 'desc' },
    ]);
    expect(args.take).toBe(1);
    // abertas: MESMA where/ordem do listar, teto proprio de 50 (nada de fatia depois).
    const pend = tx.pendencia.findMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
      orderBy: unknown;
      take: number;
    };
    expect(pend.where).toEqual({ ...dono, pacienteId, estado: 'ABERTO' });
    expect(pend.orderBy).toEqual([
      { dataAlvo: { sort: 'asc', nulls: 'last' } },
      { criadoEm: 'asc' },
    ]);
    expect(pend.take).toBe(50);
  });

  it('sem candidato: ultimaEvolucao null e as abertas vao mesmo assim', async () => {
    const p = linha('ainda aberta');
    const { service } = montar({ evolucao: null, abertas: [p] });
    const r = await service.panorama(user, pacienteId);
    expect(r.ultimaEvolucao).toBeNull();
    expect(r.pendenciasAbertas).toHaveLength(1);
    expect(r.pendenciasAbertas[0].texto).toBe('ainda aberta');
  });

  it('dataSessao null vira null na resposta (NULLS LAST e do banco; a resposta e string AAAA-MM-DD ou null)', async () => {
    const evo = evolucao('sem data', { dataSessao: null });
    const { service } = montar({ evolucao: evo });
    const r = await service.panorama(user, pacienteId);
    expect(r.ultimaEvolucao!.dataSessao).toBeNull();
  });

  it('trecho: texto de 700 chars com palavra final longa corta NO LIMITE DE PALAVRA (palavra intacta, sem reticencias)', async () => {
    const texto = `${'ab '.repeat(199)}palavra-final-longa`; // 597 + 19 = 616
    const evo = evolucao(texto);
    const { service } = montar({ evolucao: evo });
    const r = await service.panorama(user, pacienteId);
    const t = r.ultimaEvolucao!.trecho;
    expect(t.length).toBeLessThanOrEqual(600);
    expect(texto.startsWith(t)).toBe(true);
    expect(texto[t.length]).toBe(' '); // o corte caiu num espaco: nenhuma palavra partida
    expect(t).not.toContain('palavra-final-longa');
    expect(t).not.toContain('…');
  });

  it('exige o paciente ANTES de qualquer leitura (404; nada de documento nem pendencia consultado)', async () => {
    const { tx, service } = montar({ achaPaciente: false });
    await expect(service.panorama(user, pacienteId)).rejects.toThrow(
      'Paciente nao encontrado',
    );
    expect(tx.documento.findFirst).not.toHaveBeenCalled();
    expect(tx.pendencia.findMany).not.toHaveBeenCalled();
  });

  it('decifragem da evolucao falha (cifrado com o AAD de OUTRA linha) = 500 fail-closed, nunca texto errado ou parcial; o texto cru nao aparece no erro', async () => {
    const evo = evolucao('segredo clinico');
    const trocada: LinhaEvo = {
      ...evo,
      conteudoCifrado: cripto.cifrar(
        user.clinicaId,
        'OUTRO texto',
        aadDe('Documento', 'conteudoCifrado', randomUUID(), user.psicologoId),
      ),
    };
    const { service } = montar({ evolucao: trocada });
    const erro = await service
      .panorama(user, pacienteId)
      .catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(InternalServerErrorException);
    expect(JSON.stringify(erro)).not.toContain('segredo clinico');
  });

  it('ler evolucao e abertas NAO audita nada (leitura simples, como a lista de passaportes)', async () => {
    const { service, registrar } = montar({ evolucao: evolucao('ok') });
    await service.panorama(user, pacienteId);
    expect(registrar).not.toHaveBeenCalled();
  });
});

describe('CriarPendenciaDto', () => {
  const base = { tipo: 'COMBINADO', texto: 'combinado valido' };
  const checar = async (corpo: Record<string, unknown>) =>
    (await validate(plainToInstance(CriarPendenciaDto, corpo))).length === 0;

  it('texto: 3-1000 DEPOIS do trim (2 cai, 3 e 1000 passam, 1001 cai, so espacos cai)', async () => {
    await expect(checar({ ...base, texto: 'ab' })).resolves.toBe(false);
    await expect(checar({ ...base, texto: 'abc' })).resolves.toBe(true);
    await expect(checar({ ...base, texto: 'x'.repeat(1000) })).resolves.toBe(
      true,
    );
    await expect(checar({ ...base, texto: 'x'.repeat(1001) })).resolves.toBe(
      false,
    );
    await expect(checar({ ...base, texto: '   ' })).resolves.toBe(false);
  });

  it('o trim e aplicado no proprio dto (o que entra no servico ja vem aparado)', async () => {
    const dto = plainToInstance(CriarPendenciaDto, {
      ...base,
      texto: '  respiracao toda terca  ',
    });
    expect(await validate(dto)).toEqual([]);
    expect(dto.texto).toBe('respiracao toda terca');
  });

  it('tipo: so COMBINADO ou PENDENCIA', async () => {
    await expect(checar({ ...base, tipo: 'PENDENCIA' })).resolves.toBe(true);
    await expect(checar({ ...base, tipo: 'OUTRO' })).resolves.toBe(false);
    await expect(checar({ texto: 'combinado valido' })).resolves.toBe(false);
  });

  it('dataAlvo: opcional; so data pura AAAA-MM-DD (data-hora, mesmo de hoje, vira 400)', async () => {
    await expect(checar(base)).resolves.toBe(true);
    await expect(checar({ ...base, dataAlvo: '2027-01-01' })).resolves.toBe(
      true,
    );
    await expect(
      checar({ ...base, dataAlvo: '2027-01-01T10:00Z' }),
    ).resolves.toBe(false);
    await expect(
      checar({ ...base, dataAlvo: '2027-01-01T10:00:00.000Z' }),
    ).resolves.toBe(false);
    await expect(checar({ ...base, dataAlvo: '01/01/2027' })).resolves.toBe(
      false,
    );
  });
});

describe('ListarPendenciasQuery', () => {
  const checar = async (query: Record<string, unknown>) =>
    (await validate(plainToInstance(ListarPendenciasQuery, query))).length ===
    0;

  it('estado: ausente vale, e so ABERTAS, CONCLUIDAS ou TODAS', async () => {
    await expect(checar({})).resolves.toBe(true);
    await expect(checar({ estado: 'ABERTAS' })).resolves.toBe(true);
    await expect(checar({ estado: 'CONCLUIDAS' })).resolves.toBe(true);
    await expect(checar({ estado: 'TODAS' })).resolves.toBe(true);
    await expect(checar({ estado: 'ABERTO' })).resolves.toBe(false);
  });
});
