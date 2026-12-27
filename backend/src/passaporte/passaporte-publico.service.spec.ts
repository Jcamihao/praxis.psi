import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { relogio } from '../comum/relogio';
import {
  aadDe,
  type CriptografiaService,
} from '../criptografia/criptografia.service';
import {
  hashToken,
  LINK_INVALIDO,
  TokenPipe,
} from '../convite-consentimento/convite.token';
import type { TenantPrismaService } from '../prisma/tenant-prisma.service';
import { PassaporteResponderDto } from './passaporte.dto';
import { PassaportePublicoService } from './passaporte-publico.service';

const AGORA = new Date('2026-11-05T12:00:00.000Z');
const EXPIRA = new Date('2026-11-12T12:00:00.000Z');
const convite = {
  id: randomUUID(),
  clinicaId: randomUUID(),
  psicologoId: randomUUID(),
  pacienteId: randomUUID(),
};

afterEach(() => jest.restoreAllMocks());

// Banco FALSO sem RLS. `runPassaporte` chama fn com o tx falso e um `assumirDono` que registra
// a ordem; `cifrar` registra cada AAD para provar a cifragem por coluna.
function montar(
  opts: { achaConvite?: boolean; count?: number; psicologo?: boolean } = {},
) {
  jest.spyOn(relogio, 'agora').mockReturnValue(AGORA);
  const chamadas: string[] = [];
  const tx = {
    passaporteConvite: {
      findFirst: jest.fn<Promise<object | null>, [object]>(() => {
        chamadas.push('abrir');
        return Promise.resolve(
          opts.achaConvite === false
            ? null
            : {
                clinicaId: convite.clinicaId,
                psicologoId: convite.psicologoId,
                expiraEm: EXPIRA,
              },
        );
      }),
      updateMany: jest.fn<Promise<{ count: number }>, [object]>(() => {
        chamadas.push('virar');
        return Promise.resolve({ count: opts.count ?? 1 });
      }),
      findFirstOrThrow: jest.fn<Promise<typeof convite>, [object]>(() => {
        chamadas.push('ler');
        return Promise.resolve(convite);
      }),
    },
    psicologo: {
      findFirst: jest.fn<Promise<object | null>, [object]>(() => {
        chamadas.push('psicologo');
        return Promise.resolve(
          opts.psicologo === false
            ? null
            : { nome: 'Ana Teste', clinica: { nome: 'Clinica Teste' } },
        );
      }),
    },
    passaporteResposta: {
      create: jest.fn<Promise<object>, [{ data: Record<string, unknown> }]>(
        ({ data }) => {
          chamadas.push('resposta');
          return Promise.resolve(data);
        },
      ),
    },
  };
  const hashes: string[] = [];
  const tenant = {
    runPassaporte: jest.fn(
      (
        hash: string,
        fn: (
          t: typeof tx,
          assumir: (d: object) => Promise<void>,
        ) => Promise<unknown>,
      ) => {
        hashes.push(hash);
        return fn(tx, () => {
          chamadas.push('assumirDono');
          return Promise.resolve();
        });
      },
    ),
  };
  const registrar = jest.fn((...a: unknown[]) => {
    chamadas.push(`auditoria:${String(a[2])}`);
    return Promise.resolve();
  });
  const cifrar = jest.fn((_clinicaId: string, _texto: string, aad: string) => {
    chamadas.push('cifrar');
    return `cif:${aad}`;
  });
  const criptografia = { cifrar };
  const service = new PassaportePublicoService(
    tenant as unknown as TenantPrismaService,
    { registrar },
    criptografia as unknown as CriptografiaService,
  );
  return {
    tx,
    service,
    registrar,
    cifrar,
    chamadas,
    hashes,
    tenant,
  };
}

const VALIDO = (hash: string) => ({
  tokenHash: hash,
  estado: 'PENDENTE',
  expiraEm: { gt: AGORA },
});

describe('PassaportePublicoService.abrir', () => {
  it('devolve clinica, psicologo e expiracao: nada do paciente; nao grava nem audita', async () => {
    const { tx, service, registrar, chamadas, hashes } = montar();
    const token = 'A'.repeat(43);
    const r = await service.abrir(token);
    expect(r).toEqual({
      clinica: 'Clinica Teste',
      psicologo: 'Ana Teste',
      expiraEm: EXPIRA.toISOString(),
    });
    expect(hashes).toEqual([hashToken(token)]);
    expect(JSON.stringify(r)).not.toContain(convite.pacienteId);
    expect(JSON.stringify(r)).not.toContain(convite.clinicaId);
    expect(JSON.stringify(r)).not.toContain(convite.psicologoId);
    expect(tx.passaporteConvite.updateMany).not.toHaveBeenCalled();
    expect(tx.passaporteResposta.create).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
    expect(chamadas).toEqual(['abrir', 'assumirDono', 'psicologo']);
  });

  it('o filtro e o mesmo de responder: PENDENTE, prazo e pelo hash (nunca pelo token cru)', async () => {
    const { tx, service } = montar();
    const token = 'B'.repeat(43);
    await service.abrir(token);
    expect(tx.passaporteConvite.findFirst.mock.calls[0][0]).toEqual({
      where: VALIDO(hashToken(token)),
      select: {
        clinicaId: true,
        psicologoId: true,
        expiraEm: true,
      },
    });
    expect(
      JSON.stringify(tx.passaporteConvite.findFirst.mock.calls),
    ).not.toContain(token);
  });

  it('inexistente, usado, cancelado ou expirado (findFirst vazio) = 404 generico, sem assumir dono', async () => {
    const { service, chamadas } = montar({ achaConvite: false });
    await expect(service.abrir('C'.repeat(43))).rejects.toEqual(
      new NotFoundException(LINK_INVALIDO),
    );
    expect(chamadas).toEqual(['abrir']);
  });

  it('psicologo desativado = o MESMO 404 generico', async () => {
    const { service, chamadas } = montar({ psicologo: false });
    await expect(service.abrir('D'.repeat(43))).rejects.toEqual(
      new NotFoundException(LINK_INVALIDO),
    );
    expect(chamadas).toEqual(['abrir', 'assumirDono', 'psicologo']);
  });
});

describe('PassaportePublicoService.responder', () => {
  const dto = {
    comoEsta: 7,
    sono: 3,
    apetite: 10,
    trazer: 'Quero falar da ansiedade',
    semana: 'Dormi bem',
  };

  it('ordem: UPDATE condicional do convite -> dono -> psicologo ativo -> cifra -> INSERT -> auditoria', async () => {
    const { service, chamadas, registrar } = montar();
    await expect(service.responder('E'.repeat(43), dto)).resolves.toEqual({
      ok: true,
    });
    expect(chamadas.slice(0, 4)).toEqual([
      'virar',
      'ler',
      'assumirDono',
      'psicologo',
    ]);
    expect(chamadas.slice(4, 9).every((c) => c === 'cifrar')).toBe(true);
    expect(chamadas.slice(9)).toEqual([
      'resposta',
      'auditoria:PACIENTE_RESPONDEU_PASSAPORTE',
    ]);
    expect(registrar.mock.calls[0].slice(1)).toEqual([
      convite,
      'PACIENTE_RESPONDEU_PASSAPORTE',
      'Passaporte',
      convite.pacienteId,
    ]);
  });

  it('marca USADO com UPDATE condicional (PENDENTE e dentro do prazo) pelo hash; nunca pelo token cru', async () => {
    const token = 'F'.repeat(43);
    const { tx, service, hashes } = montar();
    await service.responder(token, dto);
    expect(hashes).toEqual([hashToken(token)]);
    expect(tx.passaporteConvite.updateMany.mock.calls[0][0]).toEqual({
      where: VALIDO(hashToken(token)),
      data: { estado: 'USADO', usadoEm: AGORA },
    });
    expect(
      JSON.stringify(tx.passaporteConvite.updateMany.mock.calls),
    ).not.toContain(token);
  });

  it('0 linhas atualizadas (usado, cancelado, expirado, desconhecido) = 404 generico e NADA mais acontece', async () => {
    const { service, registrar, cifrar, chamadas } = montar({ count: 0 });
    await expect(service.responder('G'.repeat(43), dto)).rejects.toEqual(
      new NotFoundException(LINK_INVALIDO),
    );
    expect(chamadas).toEqual(['virar']);
    expect(cifrar).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
  });

  it('psicologo desativado = 404 generico; nada cifrado, nada inserido, nada auditado', async () => {
    const { tx, service, registrar, cifrar, chamadas } = montar({
      psicologo: false,
    });
    await expect(service.responder('H'.repeat(43), dto)).rejects.toEqual(
      new NotFoundException(LINK_INVALIDO),
    );
    expect(chamadas).toEqual(['virar', 'ler', 'assumirDono', 'psicologo']);
    expect(cifrar).not.toHaveBeenCalled();
    expect(tx.passaporteResposta.create).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
  });

  it('cifra os 5 campos com AAD por coluna (id gerado no app + psicologo do convite); notas viram String(n)', async () => {
    const { tx, service, cifrar } = montar();
    await service.responder('I'.repeat(43), dto);
    const data = tx.passaporteResposta.create.mock.calls[0][0].data;
    const id = data.id as string;
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(id).not.toBe(convite.id);
    const esperado = (
      coluna: string,
      texto: string,
    ): [string, string, string] => [
      convite.clinicaId,
      texto,
      aadDe('PassaporteResposta', coluna, id, convite.psicologoId),
    ];
    expect(cifrar.mock.calls).toEqual([
      esperado('comoEstaCifrado', '7'),
      esperado('sonoCifrado', '3'),
      esperado('apetiteCifrado', '10'),
      esperado('trazerCifrado', dto.trazer),
      esperado('semanaCifrado', dto.semana),
    ]);
    expect(data).toEqual({
      id,
      clinicaId: convite.clinicaId,
      psicologoId: convite.psicologoId,
      pacienteId: convite.pacienteId,
      conviteId: convite.id,
      comoEstaCifrado: `cif:${aadDe('PassaporteResposta', 'comoEstaCifrado', id, convite.psicologoId)}`,
      sonoCifrado: `cif:${aadDe('PassaporteResposta', 'sonoCifrado', id, convite.psicologoId)}`,
      apetiteCifrado: `cif:${aadDe('PassaporteResposta', 'apetiteCifrado', id, convite.psicologoId)}`,
      trazerCifrado: `cif:${aadDe('PassaporteResposta', 'trazerCifrado', id, convite.psicologoId)}`,
      semanaCifrado: `cif:${aadDe('PassaporteResposta', 'semanaCifrado', id, convite.psicologoId)}`,
      respondidoEm: AGORA,
    });
  });

  it('trazer e semana ausentes cifram string vazia; auditoria nunca recebe texto do formulario', async () => {
    const { service, cifrar, registrar } = montar();
    await service.responder('J'.repeat(43), {
      comoEsta: 0,
      sono: 10,
      apetite: 5,
    });
    expect(cifrar.mock.calls.map((c) => c[1])).toEqual([
      '0',
      '10',
      '5',
      '',
      '',
    ]);
    const tudo = JSON.stringify(registrar.mock.calls);
    expect(tudo).toContain('PACIENTE_RESPONDEU_PASSAPORTE');
    expect(tudo).not.toContain('comoEsta');
  });
});

describe('PassaporteResponderDto', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const validar = async (corpo: unknown) => {
    let erro: BadRequestException | undefined;
    try {
      const r = (await pipe.transform(corpo, {
        type: 'body',
        metatype: PassaporteResponderDto,
      })) as PassaporteResponderDto;
      return { erro, valor: r };
    } catch (e) {
      erro = e as BadRequestException;
      return { erro, valor: undefined };
    }
  };
  const base = { comoEsta: 5, sono: 5, apetite: 5 };
  const TEXTO_LONGO = `SEGREDO-NAO-ECOAR-${'x'.repeat(2001)}`;

  it('aceita notas inteiras 0..10 e textos opcionais ate 2000', async () => {
    const { erro, valor } = await validar({
      comoEsta: 0,
      sono: 10,
      apetite: 5,
      trazer: 'a'.repeat(2000),
      semana: '',
    });
    expect(erro).toBeUndefined();
    expect(valor).toMatchObject({
      comoEsta: 0,
      sono: 10,
      apetite: 5,
      trazer: 'a'.repeat(2000),
      semana: '',
    });
    expect((await validar(base)).erro).toBeUndefined();
  });

  it.each([
    ['comoEsta', 11],
    ['comoEsta', -1],
    ['comoEsta', 1.5],
    ['comoEsta', 'abc'],
    ['sono', 11],
    ['sono', -1],
    ['apetite', 1.5],
    ['apetite', 'abc'],
  ])('recusa %s = %j', async (campo, valor) => {
    const { erro } = await validar({ ...base, [campo]: valor });
    expect(erro).toBeInstanceOf(BadRequestException);
  });

  it('recusa texto com mais de 2000 chars e tipo errado, sem ecoar o texto recebido', async () => {
    for (const corpo of [
      { ...base, trazer: TEXTO_LONGO },
      { ...base, semana: TEXTO_LONGO },
      { ...base, trazer: 123 },
      { ...base, semana: { texto: TEXTO_LONGO } },
      { ...base, extra: TEXTO_LONGO },
    ]) {
      const { erro } = await validar(corpo);
      expect(erro).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify(erro?.getResponse())).not.toContain(
        'SEGREDO-NAO-ECOAR',
      );
    }
  });

  it('exige os tres campos obrigatorios', async () => {
    for (const campo of ['comoEsta', 'sono', 'apetite']) {
      const corpo: Record<string, unknown> = { ...base };
      delete corpo[campo];
      const { erro } = await validar(corpo);
      expect(erro).toBeInstanceOf(BadRequestException);
    }
  });
});

describe('TokenPipe nas rotas publicas do passaporte', () => {
  it.each(['', 'a'.repeat(42), 'a'.repeat(44), '..'])(
    'recusa %j com o 404 generico LINK_INVALIDO',
    (valor) => {
      expect(() => new TokenPipe().transform(valor)).toThrow(
        new NotFoundException(LINK_INVALIDO),
      );
    },
  );
});
