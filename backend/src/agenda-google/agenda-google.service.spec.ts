import { AgendaGoogleService } from './agenda-google.service';
import type { GoogleAgendaClient } from './google-agenda.client';
import type { UsuarioAutenticado } from '../auth/jwt-auth.guard';

const user: UsuarioAutenticado = {
  clinicaId: '11111111-1111-4111-8111-111111111111',
  psicologoId: '22222222-2222-4222-8222-222222222222',
  papel: 'PSICOLOGO',
  senhaProvisoria: false,
};

describe('AgendaGoogleService OAuth', () => {
  const token = 'segredo-refresh-falso';
  let google: jest.Mocked<GoogleAgendaClient>;
  let tenant: { runComoUsuario: jest.Mock };
  let service: AgendaGoogleService;
  let tx: Record<string, unknown>;
  let criada: unknown;

  beforeEach(() => {
    process.env.PRAXIS_APP_URL = 'http://localhost:4200';
    google = {
      urlAutorizacao: jest.fn(
        (state, challenge) =>
          `https://accounts.google.com/auth?state=${state}&code_challenge=${challenge}`,
      ),
      trocarCodigo: jest.fn().mockResolvedValue(token),
      criarEvento: jest.fn(),
      alterarEvento: jest.fn(),
      cancelarEvento: jest.fn(),
      revogar: jest.fn(),
    };
    criada = null;
    tx = {
      psicologo: { findFirst: jest.fn().mockResolvedValue({ tokenVersao: 0 }) },
      $queryRaw: jest.fn().mockResolvedValue([{ id: user.psicologoId }]),
      integracaoGoogle: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }: { data: unknown }) => {
          criada = data;
          return Promise.resolve(data);
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    tenant = {
      runComoUsuario: jest
        .fn()
        .mockImplementation(
          (_u: unknown, fn: (tx: unknown) => Promise<unknown>) => fn(tx),
        ),
    };
    const cripto = {
      cifrar: jest.fn(() => 'v1.k1.fake.opaque.ciphertext'),
      decifrar: jest.fn(),
    };
    const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
    service = new AgendaGoogleService(
      tenant as never,
      cripto as never,
      auditoria,
      google,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('cria URL com state e PKCE, troca code uma vez e persiste refresh cifrado', async () => {
    const authUrl = await service.iniciarOAuth(
      user,
      '33333333-3333-4333-8333-333333333333',
      'PESSOAL',
    );
    const url = new URL(authUrl);
    const state = url.searchParams.get('state')!;
    const challenge = url.searchParams.get('code_challenge')!;
    expect(state).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(challenge).not.toBe(state);

    const redirect = await service.callback('codigo-descartavel', state);
    expect(redirect).toBe('http://localhost:4200/agenda?google=conectado');
    expect(redirect).not.toContain('codigo-descartavel');
    expect(google.trocarCodigo.mock.calls).toHaveLength(1);
    expect(google.trocarCodigo.mock.calls[0][0]).toBe('codigo-descartavel');
    expect(google.trocarCodigo.mock.calls[0][1]).not.toBe(state);
    expect(tenant.runComoUsuario).toHaveBeenCalledWith(
      user,
      expect.any(Function),
    );
    expect(criada).toEqual(
      expect.objectContaining({
        tipoConta: 'PESSOAL',
        refreshTokenCifrado: 'v1.k1.fake.opaque.ciphertext',
      }),
    );
    expect(JSON.stringify(criada)).not.toContain(token);
    expect(JSON.stringify(criada)).not.toContain('codigo-descartavel');

    expect(await service.callback('outro-code', state)).toBe(
      'http://localhost:4200/agenda?google=erro',
    );
    expect(google.trocarCodigo.mock.calls).toHaveLength(1);
  });

  it('expira state e apaga-o sem trocar o codigo', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-07T12:00:00Z'));
    const authUrl = await service.iniciarOAuth(
      user,
      '33333333-3333-4333-8333-333333333333',
      'CONSULTORIO',
    );
    const state = new URL(authUrl).searchParams.get('state')!;
    jest.advanceTimersByTime(5 * 60_000 + 1);
    expect(await service.callback('nao-guardar', state)).toBe(
      'http://localhost:4200/agenda?google=erro',
    );
    expect(google.trocarCodigo.mock.calls).toHaveLength(0);
    expect(await service.callback('nao-guardar', state)).toBe(
      'http://localhost:4200/agenda?google=erro',
    );
  });

  it.each(['conta desativada', 'sessao revogada ou token obsoleto'])(
    'callback publico nao persiste para %s',
    async (cenario) => {
      const state = new URL(
        await service.iniciarOAuth(
          user,
          '33333333-3333-4333-8333-333333333333',
          'PESSOAL',
        ),
      ).searchParams.get('state')!;
      if (cenario === 'conta desativada')
        (tx.$queryRaw as jest.Mock).mockResolvedValueOnce([]);
      else
        (tx.$queryRaw as jest.Mock)
          .mockResolvedValueOnce([{ id: user.psicologoId }])
          .mockResolvedValueOnce([]);
      expect(await service.callback('codigo', state)).toBe(
        'http://localhost:4200/agenda?google=erro',
      );
      expect(criada).toBeNull();
    },
  );

  it('nao substitui conta Google com compromisso agendado nela', async () => {
    const state = new URL(
      await service.iniciarOAuth(
        user,
        '33333333-3333-4333-8333-333333333333',
        'PESSOAL',
      ),
    ).searchParams.get('state')!;
    (
      tx.integracaoGoogle as { findFirst: jest.Mock }
    ).findFirst.mockResolvedValue({ id: 'integracao-antiga' });
    tx.compromisso = {
      findFirst: jest.fn().mockResolvedValue({ id: 'compromisso-ativo' }),
    };
    expect(await service.callback('codigo', state)).toBe(
      'http://localhost:4200/agenda?google=erro',
    );
    expect(
      (tx.integracaoGoogle as { updateMany: jest.Mock }).updateMany,
    ).not.toHaveBeenCalled();
    expect(criada).toBeNull();
  });
});

describe('AgendaGoogleService edicao', () => {
  it('REMOTA -> PRESENCIAL limpa Meet cifrado e so sincroniza apos Google confirmar', async () => {
    const registro = {
      id: '44444444-4444-4444-8444-444444444444',
      clinicaId: user.clinicaId,
      psicologoId: user.psicologoId,
      pacienteId: '55555555-5555-4555-8555-555555555555',
      integracaoId: '66666666-6666-4666-8666-666666666666',
      inicio: new Date('2027-01-01T10:00:00Z'),
      fim: new Date('2027-01-01T11:00:00Z'),
      modalidade: 'REMOTA',
      estado: 'AGENDADO',
      googleEventId: 'abcd1234',
      meetUrlCifrada: 'v1.k1.link-cifrado',
      sincronizacao: 'SINCRONIZADO',
      atualizadoEm: new Date(),
    };
    let achadas = 0;
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      compromisso: {
        findFirst: jest
          .fn()
          .mockImplementation(() =>
            Promise.resolve(++achadas === 1 ? registro : null),
          ),
        update: jest
          .fn()
          .mockImplementation(({ data }: { data: Record<string, unknown> }) => {
            Object.assign(registro, data);
            return Promise.resolve({ ...registro });
          }),
        updateMany: jest
          .fn()
          .mockImplementation(({ data }: { data: Record<string, unknown> }) => {
            Object.assign(registro, data);
            return Promise.resolve({ count: 1 });
          }),
        findFirstOrThrow: jest
          .fn()
          .mockImplementation(() => Promise.resolve({ ...registro })),
      },
      integracaoGoogle: {
        findFirst: jest.fn().mockResolvedValue({
          id: registro.integracaoId,
          psicologoId: user.psicologoId,
          refreshTokenCifrado: 'cifra',
        }),
      },
    };
    let emTx = false;
    const tenant = {
      runComoUsuario: jest
        .fn()
        .mockImplementation(
          async (_u, fn: (t: typeof tx) => Promise<unknown>) => {
            emTx = true;
            try {
              return await fn(tx);
            } finally {
              emTx = false;
            }
          },
        ),
    };
    const google = {
      alterarEvento: jest.fn().mockImplementation(() => {
        expect(emTx).toBe(false);
        return Promise.resolve({ id: 'abcd1234', meetUrl: null });
      }),
    };
    const service = new AgendaGoogleService(
      tenant as never,
      { decifrar: jest.fn(() => 'refresh-falso'), cifrar: jest.fn() } as never,
      { registrar: jest.fn().mockResolvedValue(undefined) },
      google as never,
    );
    const resposta = await service.editar(user, registro.id, {
      inicio: '2027-01-01T12:00:00Z',
      fim: '2027-01-01T13:00:00Z',
      modalidade: 'PRESENCIAL',
    });
    expect(google.alterarEvento).toHaveBeenCalledWith(
      'refresh-falso',
      'abcd1234',
      expect.objectContaining({ modalidade: 'PRESENCIAL' }),
    );
    expect(JSON.stringify(tx.compromisso.update.mock.calls)).toContain(
      '"meetUrlCifrada":null',
    );
    expect(registro.meetUrlCifrada).toBeNull();
    expect(resposta).toEqual(
      expect.objectContaining({
        modalidade: 'PRESENCIAL',
        sincronizacao: 'SINCRONIZADO',
        meetUrl: null,
      }),
    );
  });
});

describe('AgendaGoogleService agenda geral', () => {
  it('filtra pelo dono e sobreposicao, limita 500, ordena e retorna DTO seguro', async () => {
    const registro = {
      id: '44444444-4444-4444-8444-444444444444',
      clinicaId: user.clinicaId,
      psicologoId: user.psicologoId,
      pacienteId: '55555555-5555-4555-8555-555555555555',
      inicio: new Date('2027-01-01T10:00:00.000Z'),
      fim: new Date('2027-01-01T11:00:00.000Z'),
      modalidade: 'REMOTA',
      estado: 'AGENDADO',
      sincronizacao: 'SINCRONIZADO',
      meetUrlCifrada: 'cifrado',
      googleEventId: 'nao-deve-sair',
    };
    const tx = {
      compromisso: { findMany: jest.fn().mockResolvedValue([registro]) },
    };
    const tenant = {
      runComoUsuario: jest
        .fn()
        .mockImplementation((_u: unknown, fn: (tx: unknown) => unknown) =>
          fn(tx),
        ),
    };
    const cripto = { decifrar: jest.fn(() => 'https://meet.google.com/falso') };
    const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
    const service = new AgendaGoogleService(
      tenant as never,
      cripto as never,
      auditoria,
      {} as never,
    );

    await expect(
      service.listarAgendaGeral(
        user,
        '2027-01-01T10:30:00.000Z',
        '2027-01-02T10:30:00.000Z',
      ),
    ).resolves.toEqual([
      {
        id: registro.id,
        pacienteId: registro.pacienteId,
        inicio: registro.inicio,
        fim: registro.fim,
        modalidade: 'REMOTA',
        estado: 'AGENDADO',
        sincronizacao: 'SINCRONIZADO',
        meetUrl: 'https://meet.google.com/falso',
      },
    ]);
    expect(tx.compromisso.findMany).toHaveBeenCalledWith({
      where: {
        clinicaId: user.clinicaId,
        psicologoId: user.psicologoId,
        inicio: { lt: new Date('2027-01-02T10:30:00.000Z') },
        fim: { gt: new Date('2027-01-01T10:30:00.000Z') },
      },
      orderBy: { inicio: 'asc' },
      take: 500,
    });
    expect(auditoria.registrar).toHaveBeenCalledWith(
      tx,
      user,
      'LISTOU',
      'Compromisso',
    );
  });

  it('recusa intervalo invalido antes de consultar o banco', async () => {
    const tenant = { runComoUsuario: jest.fn() };
    const service = new AgendaGoogleService(
      tenant as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(
      service.listarAgendaGeral(
        user,
        '2027-01-02T00:00:00.000Z',
        '2027-01-01T00:00:00.000Z',
      ),
    ).rejects.toThrow('Intervalo invalido');
    expect(tenant.runComoUsuario).not.toHaveBeenCalled();
  });
});
