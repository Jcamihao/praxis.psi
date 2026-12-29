import { randomUUID } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { isUUID, validate } from 'class-validator';
import { relogio } from '../comum/relogio';
import type { TenantPrismaService } from '../prisma/tenant-prisma.service';
import { RegistrarSessaoDto } from './retornos.dto';
import { RetornosService } from './retornos.service';

const user = {
  psicologoId: randomUUID(),
  clinicaId: randomUUID(),
  papel: 'PSICOLOGO' as const,
  senhaProvisoria: false,
};
const dono = { clinicaId: user.clinicaId, psicologoId: user.psicologoId };
const pacienteId = randomUUID();
const AGORA = new Date('2026-12-27T12:00:00.000Z');

afterEach(() => jest.restoreAllMocks());

// Banco FALSO sem RLS: prova os payloads EXATOS de INSERT/DELETE/UPDATE e o filtro por dono
// no codigo (a defesa em profundidade do RLS).
function montar(opts: { achaPaciente?: boolean; deleteCount?: number } = {}) {
  jest.spyOn(relogio, 'agora').mockReturnValue(AGORA);
  const tx = {
    paciente: {
      findFirst: jest.fn(() =>
        Promise.resolve(
          opts.achaPaciente === false ? null : { id: pacienteId },
        ),
      ),
    },
    sessaoManual: {
      create: jest.fn(
        ({
          data,
        }: {
          data: { id: string; clinicaId: string; realizadaEm: Date };
        }) =>
          Promise.resolve({
            id: data.id,
            clinicaId: data.clinicaId,
            realizadaEm: data.realizadaEm,
          }),
      ),
      deleteMany: jest.fn(() =>
        Promise.resolve({ count: opts.deleteCount ?? 1 }),
      ),
    },
    psicologo: {
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
    },
  };
  const tenant = {
    runComoUsuario: jest.fn(
      (_u: object, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    ),
  };
  const registrar = jest.fn(() => Promise.resolve());
  const service = new RetornosService(
    tenant as unknown as TenantPrismaService,
    { registrar },
  );
  return { tx, service, registrar };
}

describe('RetornosService.registrarSessao', () => {
  it('insere com id gerado no app, dono do token e a data NORMALIZADA para meia-noite UTC; devolve so id e realizadaEm; audita na mesma transacao', async () => {
    const { tx, service, registrar } = montar();
    const realizadaEm = new Date('2026-12-20T14:00:00.000Z');
    const r = await service.registrarSessao(user, pacienteId, realizadaEm);
    const chamada = (
      tx.sessaoManual.create.mock.calls[0][0] as {
        data: Record<string, unknown>;
      }
    ).data;
    const { id: idGerado, ...resto } = chamada;
    expect(resto).toEqual({
      ...dono,
      pacienteId,
      realizadaEm: new Date('2026-12-20T00:00:00.000Z'),
    });
    expect(typeof idGerado).toBe('string');
    expect(isUUID(idGerado as string)).toBe(true);
    expect(r).toEqual({
      id: chamada.id,
      realizadaEm: '2026-12-20T00:00:00.000Z',
    });
    expect(registrar).toHaveBeenCalledWith(
      tx,
      user,
      'REGISTROU_SESSAO_MANUAL',
      'Retornos',
      chamada.id,
    );
  });

  it('hoje (data pura) e aceito; hoje + 1 dia vira 400 sem tocar no banco', async () => {
    const { tx, service, registrar } = montar();
    await expect(
      service.registrarSessao(user, pacienteId, new Date('2026-12-27')),
    ).resolves.toBeTruthy();
    tx.sessaoManual.create.mockClear();
    registrar.mockClear();
    await expect(
      service.registrarSessao(user, pacienteId, new Date('2026-12-28')),
    ).rejects.toThrow(BadRequestException);
    expect(tx.sessaoManual.create).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
  });

  it('hoje - 2 anos em DATA PURA e aceito (borda por dia, nao por instante); um dia antes vira 400', async () => {
    const { tx, service } = montar();
    await expect(
      service.registrarSessao(user, pacienteId, new Date('2024-12-27')),
    ).resolves.toBeTruthy();
    await expect(
      service.registrarSessao(user, pacienteId, new Date('2024-12-26')),
    ).rejects.toThrow(BadRequestException);
    expect(tx.sessaoManual.create.mock.calls.length).toBe(1);
  });

  it('400 nao ecoa a data recebida', async () => {
    const { service } = montar();
    const futura = new Date('2027-06-01T00:00:00.000Z');
    await expect(
      service.registrarSessao(user, pacienteId, futura),
    ).rejects.toThrow('Data invalida');
    await expect(
      service.registrarSessao(user, pacienteId, futura),
    ).rejects.not.toThrow('2027');
  });

  it('paciente alheio ou inexistente = 404 identico, sem INSERT nem auditoria', async () => {
    const { tx, service, registrar } = montar({ achaPaciente: false });
    await expect(
      service.registrarSessao(user, pacienteId, AGORA),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.registrarSessao(user, pacienteId, AGORA),
    ).rejects.toThrow('Paciente nao encontrado');
    expect(tx.sessaoManual.create).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
  });
});

describe('RetornosService.apagarSessao', () => {
  it('DELETE condicional pelo dono E paciente; 1 linha apaga, devolve nada e audita', async () => {
    const { tx, service, registrar } = montar();
    const id = randomUUID();
    await expect(service.apagarSessao(user, pacienteId, id)).resolves.toBe(
      undefined,
    );
    const chamada = (
      tx.sessaoManual.deleteMany.mock.calls[0][0] as {
        where: Record<string, unknown>;
      }
    ).where;
    expect(chamada).toEqual({ ...dono, id, pacienteId });
    expect(registrar).toHaveBeenCalledWith(
      tx,
      user,
      'APAGOU_SESSAO_MANUAL',
      'Retornos',
      id,
    );
  });

  it('0 linhas (inexistente, alheia ou de outro paciente) = mesmo 404, sem auditoria', async () => {
    const { service, registrar } = montar({ deleteCount: 0 });
    const erro = await service
      .apagarSessao(user, pacienteId, randomUUID())
      .catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(NotFoundException);
    expect((erro as Error).message).toBe('Sessao manual nao encontrada');
    expect(registrar).not.toHaveBeenCalled();
  });

  it('paciente fora: 404 Paciente nao encontrado e nenhum DELETE', async () => {
    const { tx, service } = montar({ achaPaciente: false });
    await expect(
      service.apagarSessao(user, pacienteId, randomUUID()),
    ).rejects.toThrow('Paciente nao encontrado');
    expect(tx.sessaoManual.deleteMany).not.toHaveBeenCalled();
  });
});

describe('RetornosService.ajustarPrazo', () => {
  it('UPDATE so na propria linha, devolve so {retornoDias} e audita na mesma transacao', async () => {
    const { tx, service, registrar } = montar();
    const r = await service.ajustarPrazo(user, 45);
    expect(
      (
        tx.psicologo.updateMany.mock.calls[0][0] as {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }
      ).where,
    ).toEqual({ id: user.psicologoId, clinicaId: user.clinicaId });
    expect(
      (
        tx.psicologo.updateMany.mock.calls[0][0] as {
          data: Record<string, unknown>;
        }
      ).data,
    ).toEqual({ retornoDias: 45 });
    expect(r).toEqual({ retornoDias: 45 });
    expect(registrar).toHaveBeenCalledWith(
      tx,
      user,
      'AJUSTOU_RETORNO_DIAS',
      'Retornos',
      user.psicologoId,
    );
  });

  it('0 linhas (linha nao existe mais) = 404 identico ao das rotas irmas, sem auditoria', async () => {
    const { tx, service, registrar } = montar();
    tx.psicologo.updateMany = jest.fn(() => Promise.resolve({ count: 0 }));
    const erro = await service.ajustarPrazo(user, 30).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(NotFoundException);
    expect((erro as Error).message).toBe('Psicologo nao encontrado');
    expect(registrar).not.toHaveBeenCalled();
  });
});

describe('RegistrarSessaoDto', () => {
  const checar = async (realizadaEm: unknown) =>
    (await validate(plainToInstance(RegistrarSessaoDto, { realizadaEm })))
      .length === 0;

  it('aceita so data pura AAAA-MM-DD; data-hora (mesmo de hoje) vira 400', async () => {
    await expect(checar('2026-12-27')).resolves.toBe(true);
    await expect(checar('2026-12-27T16:00:00-03:00')).resolves.toBe(false);
    await expect(checar('2026-12-27T12:00:00.000Z')).resolves.toBe(false);
    await expect(checar('27/12/2026')).resolves.toBe(false);
    await expect(checar('')).resolves.toBe(false);
  });
});
