import { randomUUID } from 'node:crypto';
import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { relogio } from '../comum/relogio';
import {
  aadDe,
  CriptografiaService,
} from '../criptografia/criptografia.service';
import { hashToken } from '../convite-consentimento/convite.token';
import type { TenantPrismaService } from '../prisma/tenant-prisma.service';
import { PassaporteService } from './passaporte.service';

const user = {
  psicologoId: randomUUID(),
  clinicaId: randomUUID(),
  papel: 'PSICOLOGO' as const,
  senhaProvisoria: false,
};
const pacienteId = randomUUID();
const AGORA = new Date('2026-11-05T12:00:00.000Z');
const APP_URL = 'https://app.exemplo.com';
const dono = { clinicaId: user.clinicaId, psicologoId: user.psicologoId };

afterEach(() => jest.restoreAllMocks());

// Banco FALSO sem RLS: prova o filtro por dono NO CODIGO e a ordem das chamadas.
function montar(
  opts: {
    achaPaciente?: boolean;
    pendente?: { id: string } | null;
    updateCount?: number;
  } = {},
) {
  jest.spyOn(relogio, 'agora').mockReturnValue(AGORA);
  const chamadas: string[] = [];
  const tx = {
    paciente: {
      findFirst: jest.fn<Promise<{ id: string } | null>, [object]>(() =>
        Promise.resolve(
          opts.achaPaciente === false ? null : { id: pacienteId },
        ),
      ),
    },
    passaporteConvite: {
      findFirst: jest.fn<Promise<{ id: string } | null>, [object]>(() =>
        Promise.resolve(opts.pendente ?? null),
      ),
      updateMany: jest.fn<Promise<{ count: number }>, [object]>(() => {
        chamadas.push('update');
        return Promise.resolve({ count: opts.updateCount ?? 1 });
      }),
      create: jest.fn(({ data }: { data: { expiraEm: Date } }) => {
        chamadas.push('create');
        return Promise.resolve({ id: 'pass-novo', expiraEm: data.expiraEm });
      }),
    },
  };
  const tenant = {
    runComoUsuario: jest.fn(
      (_u: object, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    ),
  };
  const registrar = jest.fn<Promise<void>, unknown[]>(() => Promise.resolve());
  const service = new PassaporteService(
    tenant as unknown as TenantPrismaService,
    { registrar },
    { appUrl: APP_URL },
    // criar/cancelar nao usam criptografia; o fake so fecha o contrato do construtor.
    {
      cifrar: jest.fn(),
      decifrar: jest.fn(),
      recifrar: jest.fn(),
    } as unknown as CriptografiaService,
  );
  return { tx, service, registrar, chamadas };
}

describe('PassaporteService.criar', () => {
  it('grava SO o hash do token, com dono do token e prazo de 7 dias; devolve o link com o token', async () => {
    const { tx, service, registrar } = montar();
    const r = await service.criar(user, pacienteId);
    const data = (
      tx.passaporteConvite.create.mock.calls[0][0] as {
        data: Record<string, unknown>;
      }
    ).data;
    const token = r.link.replace(`${APP_URL}/passaporte/`, '');
    expect(r.link).toBe(`${APP_URL}/passaporte/${token}`);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(data).toEqual({
      clinicaId: user.clinicaId,
      psicologoId: user.psicologoId,
      pacienteId,
      tokenHash: hashToken(token),
      expiraEm: new Date(AGORA.getTime() + 7 * 24 * 3600 * 1000),
    });
    expect(JSON.stringify(data)).not.toContain(token);
    expect(r).toEqual({
      id: 'pass-novo',
      link: r.link,
      expiraEm: '2026-11-12T12:00:00.000Z',
    });
    expect(Object.keys(r).sort()).toEqual(['expiraEm', 'id', 'link']);
    expect(registrar).toHaveBeenCalledWith(
      tx,
      user,
      'ENVIOU_PASSAPORTE',
      'Passaporte',
      'pass-novo',
    );
    expect(
      registrar.mock.calls.some((c) => JSON.stringify(c).includes(token)),
    ).toBe(false);
  });

  it('a cada passaporte um token diferente', async () => {
    const { service } = montar();
    const a = await service.criar(user, pacienteId);
    const b = await service.criar(user, pacienteId);
    expect(a.link).not.toBe(b.link);
  });

  it('where do paciente com o dono do token; 404 sem gravar nem auditar', async () => {
    const { tx, service, registrar } = montar({ achaPaciente: false });
    await expect(service.criar(user, pacienteId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.paciente.findFirst.mock.calls[0][0]).toEqual({
      where: { id: pacienteId, ...dono, excluidoEm: null },
      select: { id: true },
    });
    expect(tx.passaporteConvite.create).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
  });

  it('substitui o PENDENTE: cancela (condicional, com o dono) ANTES de criar e audita as duas', async () => {
    const { tx, service, registrar, chamadas } = montar({
      pendente: { id: 'pass-velho' },
    });
    await service.criar(user, pacienteId);
    expect(chamadas).toEqual(['update', 'create']);
    expect(tx.passaporteConvite.findFirst.mock.calls[0][0]).toMatchObject({
      where: { ...dono, pacienteId, estado: 'PENDENTE' },
    });
    expect(tx.passaporteConvite.updateMany.mock.calls[0][0]).toEqual({
      where: { ...dono, id: 'pass-velho', estado: 'PENDENTE' },
      data: { estado: 'CANCELADO', usadoEm: AGORA },
    });
    expect(registrar.mock.calls.map((c) => [c[2], c[3], c[4]])).toEqual([
      ['CANCELOU_PASSAPORTE', 'Passaporte', 'pass-velho'],
      ['ENVIOU_PASSAPORTE', 'Passaporte', 'pass-novo'],
    ]);
  });

  it('o PENDENTE ja nao esta pendente na hora do cancelamento (paciente respondeu agora): 409, nada criado', async () => {
    const { tx, service, registrar } = montar({
      pendente: { id: 'pass-velho' },
      updateCount: 0,
    });
    await expect(service.criar(user, pacienteId)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.passaporteConvite.create).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
  });

  it('colisao do indice unico parcial (2 envios simultaneos) vira 409', async () => {
    const { tx, service } = montar();
    const { Prisma } =
      jest.requireActual<typeof import('@prisma/client')>('@prisma/client');
    tx.passaporteConvite.create.mockImplementationOnce(() =>
      Promise.reject(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      ),
    );
    await expect(service.criar(user, pacienteId)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe('PassaporteService.cancelar', () => {
  const id = randomUUID();

  it('UPDATE condicional PENDENTE com o dono do token; audita CANCELOU_PASSAPORTE', async () => {
    const { tx, service, registrar } = montar();
    await expect(service.cancelar(user, pacienteId, id)).resolves.toEqual({
      id,
      estado: 'CANCELADO',
    });
    expect(tx.passaporteConvite.updateMany.mock.calls[0][0]).toEqual({
      where: { ...dono, id, pacienteId, estado: 'PENDENTE' },
      data: { estado: 'CANCELADO', usadoEm: AGORA },
    });
    expect(registrar).toHaveBeenCalledWith(
      tx,
      user,
      'CANCELOU_PASSAPORTE',
      'Passaporte',
      id,
    );
  });

  it('0 linhas (inexistente, alheio ou ja fora de PENDENTE) = 404 e nao audita', async () => {
    const { service, registrar } = montar({ updateCount: 0 });
    await expect(service.cancelar(user, pacienteId, id)).rejects.toMatchObject({
      status: 404,
    });
    expect(registrar).not.toHaveBeenCalled();
  });

  it('paciente alheio = 404 antes de tocar no passaporte', async () => {
    const { tx, service } = montar({ achaPaciente: false });
    await expect(service.cancelar(user, pacienteId, id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.passaporteConvite.updateMany).not.toHaveBeenCalled();
  });
});

// ---------- listar (ficha do psicologo) ----------

describe('PassaporteService.listar', () => {
  const MASTER = '0123456789abcdef'.repeat(4);
  const MASTER_ORIGINAL = process.env.PRAXIS_MASTER_KEY;
  let cripto: CriptografiaService;

  beforeAll(() => {
    const antes = process.env.PRAXIS_MASTER_KEY;
    process.env.PRAXIS_MASTER_KEY = MASTER;
    delete process.env.PRAXIS_MASTER_KEYS;
    delete process.env.PRAXIS_MASTER_KEY_ATUAL;
    cripto = new CriptografiaService();
    if (antes === undefined) delete process.env.PRAXIS_MASTER_KEY;
    else process.env.PRAXIS_MASTER_KEY = antes;
  });
  afterAll(() => {
    if (MASTER_ORIGINAL === undefined) delete process.env.PRAXIS_MASTER_KEY;
    else process.env.PRAXIS_MASTER_KEY = MASTER_ORIGINAL;
  });

  // Linha igual a do gravador publico: AAD = PassaporteResposta|coluna|id|psicologoId.
  function linhaCifrada(id: string, n: number, respondidoEm: Date) {
    const cifrar = (coluna: string, texto: string) =>
      cripto.cifrar(
        user.clinicaId,
        texto,
        aadDe('PassaporteResposta', coluna, id, user.psicologoId),
      );
    return {
      id,
      respondidoEm,
      comoEstaCifrado: cifrar('comoEstaCifrado', '4'),
      sonoCifrado: cifrar('sonoCifrado', '3'),
      apetiteCifrado: cifrar('apetiteCifrado', '2'),
      trazerCifrado: cifrar('trazerCifrado', `trazer ${n}`),
      semanaCifrado: cifrar('semanaCifrado', `semana ${n}`),
    };
  }

  function montarLista(rows: unknown[], opts: { achaPaciente?: boolean } = {}) {
    const tx = {
      paciente: {
        findFirst: jest.fn(() =>
          Promise.resolve(
            opts.achaPaciente === false ? null : { id: pacienteId },
          ),
        ),
      },
      passaporteResposta: {
        findMany: jest.fn(() => Promise.resolve(rows)),
      },
    };
    const tenant = {
      runComoUsuario: jest.fn(
        (_u: object, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
      ),
    };
    const registrar = jest.fn(() => Promise.resolve());
    const service = new PassaporteService(
      tenant as unknown as TenantPrismaService,
      { registrar },
      { appUrl: APP_URL },
      cripto,
    );
    return { tx, service, registrar };
  }

  it('devolve texto puro no formato exato da ficha: notas numericas, respondidoEm ISO, zero chaves Cifrado', async () => {
    const id = randomUUID();
    const { service, registrar } = montarLista([
      linhaCifrada(id, 1, new Date('2026-12-01T10:00:00.000Z')),
    ]);
    const r = await service.listar(user, pacienteId);
    expect(r).toEqual([
      {
        id,
        respondidoEm: '2026-12-01T10:00:00.000Z',
        comoEsta: 4,
        sono: 3,
        apetite: 2,
        trazer: 'trazer 1',
        semana: 'semana 1',
      },
    ]);
    expect(Object.keys(r[0]).sort()).toEqual([
      'apetite',
      'comoEsta',
      'id',
      'respondidoEm',
      'semana',
      'sono',
      'trazer',
    ]);
    expect(JSON.stringify(r)).not.toMatch(/Cifrado/);
    expect(registrar).not.toHaveBeenCalled();
  });

  it('so respostas do dono no paciente, convite USADO, take 20, mais recente primeiro', async () => {
    const { tx, service } = montarLista([]);
    await service.listar(user, pacienteId);
    expect(tx.passaporteResposta.findMany).toHaveBeenCalledWith({
      where: {
        clinicaId: user.clinicaId,
        psicologoId: user.psicologoId,
        pacienteId,
        convite: { estado: 'USADO' },
      },
      orderBy: { respondidoEm: 'desc' },
      take: 20,
      select: {
        id: true,
        respondidoEm: true,
        comoEstaCifrado: true,
        sonoCifrado: true,
        apetiteCifrado: true,
        trazerCifrado: true,
        semanaCifrado: true,
      },
    });
  });

  it('mantem a ordem do banco (mais recente primeiro); sem resposta devolve []', async () => {
    const idNovo = randomUUID();
    const idVelho = randomUUID();
    const { service } = montarLista([
      linhaCifrada(idNovo, 2, new Date('2026-12-08T10:00:00.000Z')),
      linhaCifrada(idVelho, 1, new Date('2026-12-01T10:00:00.000Z')),
    ]);
    const r = await service.listar(user, pacienteId);
    expect(r.map((x) => x.id)).toEqual([idNovo, idVelho]);
    const vazio = montarLista([]);
    await expect(vazio.service.listar(user, pacienteId)).resolves.toEqual([]);
  });

  it('sem trazer nem semana cifrados devolve string vazia', async () => {
    const id = randomUUID();
    const linha = linhaCifrada(id, 1, new Date('2026-12-01T10:00:00.000Z'));
    const cifrar = (coluna: string) =>
      cripto.cifrar(
        user.clinicaId,
        '',
        aadDe('PassaporteResposta', coluna, id, user.psicologoId),
      );
    linha.trazerCifrado = cifrar('trazerCifrado');
    linha.semanaCifrado = cifrar('semanaCifrado');
    const { service } = montarLista([linha]);
    const r = await service.listar(user, pacienteId);
    expect(r[0]).toMatchObject({ trazer: '', semana: '' });
  });

  it('forja de linha: campo cifrado com o AAD de OUTRA resposta nao decifra e o erro fecha a lista', async () => {
    const idA = randomUUID();
    const idB = randomUUID();
    const a = linhaCifrada(idA, 1, new Date('2026-12-01T10:00:00.000Z'));
    const b = linhaCifrada(idB, 2, new Date('2026-12-02T10:00:00.000Z'));
    b.trazerCifrado = cripto.cifrar(
      user.clinicaId,
      'injetado',
      aadDe('PassaporteResposta', 'trazerCifrado', idA, user.psicologoId),
    );
    const { service } = montarLista([a, b]);
    const log = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    await expect(service.listar(user, pacienteId)).rejects.toThrow(
      'falha ao decifrar',
    );
    // O log traz o id da resposta e a clinica (paracaça do incidente) e NUNCA o conteudo.
    const logado = JSON.stringify(log.mock.calls);
    expect(logado).toContain(idB);
    expect(logado).toContain(user.clinicaId);
    expect(logado).not.toContain('injetado');
    log.mockRestore();
  });

  it('campo cifrado com o AAD de OUTRA coluna tambem fecha a lista', async () => {
    const id = randomUUID();
    const linha = linhaCifrada(id, 1, new Date('2026-12-01T10:00:00.000Z'));
    linha.sonoCifrado = cripto.cifrar(
      user.clinicaId,
      '9',
      aadDe('PassaporteResposta', 'comoEstaCifrado', id, user.psicologoId),
    );
    const { service } = montarLista([linha]);
    await expect(service.listar(user, pacienteId)).rejects.toThrow(
      'falha ao decifrar',
    );
  });

  it('paciente de outro psicologo ou inexistente: 404 sem consultar respostas nem auditar', async () => {
    const { tx, service, registrar } = montarLista([], {
      achaPaciente: false,
    });
    await expect(service.listar(user, randomUUID())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.passaporteResposta.findMany).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
  });
});
