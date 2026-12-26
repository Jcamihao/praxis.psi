import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { relogio } from '../comum/relogio';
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
