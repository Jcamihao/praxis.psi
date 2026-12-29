import { randomUUID } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { isUUID, validate } from 'class-validator';
import { relogio } from '../comum/relogio';
import type { PacientesService } from '../pacientes/pacientes.service';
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
    { nomeDe: () => 'Sem nome' } as unknown as PacientesService,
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

// ---------------------------------------------------------------------------
// listar (Task 3). O fake de $queryRaw implementa o CONTRATO do SQL real sobre
// uma fixture crua (paciente com `ultima` = MAX(REALIZADO.inicio,
// SessaoManual.realizadaEm) e `faltas` = inicios de FALTOU): os bordos saem do
// parametro `hoje` RECEBIDO na query (dia UTC do relogio congelado), nunca de
// new Date(). O SQL real e provado no e2e com as mesmas fixtures.
//
// Forma da linha devolvida pelo SQL (documentada aqui):
//   { pacienteId, nomeCifrado, clinicaId, psicologoId,
//     ultimaSessao: Date | null, diasSemSessao: number | null, faltas30d: number }
// ---------------------------------------------------------------------------
const MSG_SESSAO = (nome: string, dias: number) =>
  `Oi, ${nome}! Faz ${dias} dias desde a nossa última conversa. Se fizer sentido a gente retomar, é só me responder e a gente marca um horário.`;
const MSG_FALTAS = (nome: string) =>
  `Oi, ${nome}! Notei que as duas últimas sessões não deram certo. Se ainda quiser retomar, me diga um horário que funciona para você.`;

type FixPaciente = {
  id: string;
  nome: string; // em claro: o fake de nomeDe devolve por id (a decifragem real e do e2e)
  ultima?: Date;
  faltas?: Date[];
};

function montarLista(
  opts: {
    pacientes?: FixPaciente[];
    retornoDias?: number;
    psiExiste?: boolean;
    // linhas cruas devolVIDAS verbatim pelo fake: testam o RECHECK do service
    // (o que ele faz com uma linha que o SQL deveria ter filtrado).
    linhasCruas?: unknown[];
  } = {},
) {
  jest.spyOn(relogio, 'agora').mockReturnValue(AGORA);
  const retornoDias = opts.retornoDias ?? 30;
  const nomes = new Map((opts.pacientes ?? []).map((p) => [p.id, p.nome]));
  const chamadas: { sql: string; valores: unknown[] }[] = [];
  const dia = (d: Date) => d.toISOString().slice(0, 10); // dia UTC (string ISO compara)
  const tx = {
    psicologo: {
      findFirst: jest.fn(() =>
        Promise.resolve(opts.psiExiste === false ? null : { retornoDias }),
      ),
    },
    $queryRaw: jest.fn(
      (strings: TemplateStringsArray, ...valores: unknown[]) => {
        chamadas.push({ sql: strings.join('?'), valores });
        if (opts.linhasCruas) return Promise.resolve(opts.linhasCruas);
        const hoje = valores.find((v) => v instanceof Date) as Date;
        const janela = dia(new Date(hoje.getTime() - 30 * 86_400_000)); // ${hoje}::date - 30
        const linhas = (opts.pacientes ?? [])
          .map((p) => {
            const dias = p.ultima
              ? Math.round(
                  (new Date(`${dia(hoje)}T00:00:00Z`).getTime() -
                    new Date(`${dia(p.ultima)}T00:00:00Z`).getTime()) /
                    86_400_000,
                )
              : null;
            const faltas = (p.faltas ?? []).filter(
              (f) => dia(f) >= janela,
            ).length;
            return {
              entra: (dias !== null && dias > retornoDias) || faltas >= 2,
              linha: {
                pacienteId: p.id,
                nomeCifrado: 'x',
                clinicaId: user.clinicaId,
                psicologoId: user.psicologoId,
                ultimaSessao: p.ultima ?? null,
                diasSemSessao: dias,
                faltas30d: faltas,
              },
            };
          })
          .filter((r) => r.entra)
          .map((r) => r.linha)
          .slice(0, 200); // o LIMIT 200 do SQL, espelhado no fake
        return Promise.resolve(linhas);
      },
    ),
  };
  const nomeDe = jest.fn((l: { id: string }) => nomes.get(l.id) ?? '??');
  const tenant = {
    runComoUsuario: jest.fn(
      (_u: object, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    ),
  };
  const service = new RetornosService(
    tenant as unknown as TenantPrismaService,
    { registrar: jest.fn() },
    { nomeDe } as unknown as PacientesService,
  );
  return { chamadas, nomeDe, service, tx };
}

describe('RetornosService.listar', () => {
  it('UMA query com CTEs, dentro de runComoUsuario, toda parametrizada, com o hoje do relogio em dia UTC e o prazo como parametro', async () => {
    const { chamadas, service, tx } = montarLista();
    await service.listar(user);
    // retornoDias vem da linha do psicologo, na MESMA transacao da lista.
    expect(
      (tx.psicologo.findFirst.mock.calls[0][0] as { where: object }).where,
    ).toEqual({ id: user.psicologoId, clinicaId: user.clinicaId });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const { sql, valores } = chamadas[0];
    for (const trecho of [
      'ultima_sessao', // CTE que une REALIZADO + SessaoManual
      'UNION ALL',
      "'REALIZADO'",
      "'FALTOU'",
      'excluidoEm" IS NULL', // anonimizado nunca na lista
      'IS NOT NULL', // SEM_SESSAO exige ter sessao
      '>= 2', // FALTAS comecam em 2
      'DESC NULLS LAST', // ordenacao do brief
      'LIMIT 200', // teto
    ]) {
      expect(sql).toContain(trecho);
    }
    expect(valores).toContain(user.clinicaId);
    expect(valores).toContain(user.psicologoId);
    expect(valores).toContain(30); // prazo da propria linha, como bind
    expect(valores.find((v) => v instanceof Date)).toEqual(
      new Date('2026-12-27T00:00:00.000Z'),
    ); // dia UTC do relogio compartilhado, nao o instante nem o now() do banco
    // Nothing user-supplied or dated is interpolated into the text (binds only).
    expect(sql).not.toContain(user.clinicaId);
    expect(sql).not.toContain(user.psicologoId);
    expect(sql).not.toMatch(/2026/);
  });

  it('borda: exatamente retornoDias dias FORA; +1 dia entra como SEM_SESSAO com o corpo exato do contrato', async () => {
    const p30 = randomUUID();
    const p31 = randomUUID();
    const { service } = montarLista({
      pacientes: [
        // 30º dia com hora (instante 30,5 dias): o dia UTC ainda e "hoje - 30" -> nao venceu.
        {
          id: p30,
          nome: 'Trinta',
          ultima: new Date('2026-11-27T23:30:00.000Z'),
        },
        {
          id: p31,
          nome: 'Trinta e Um',
          ultima: new Date('2026-11-26T00:30:00.000Z'),
        },
      ],
    });
    const r = await service.listar(user);
    expect(r).toEqual({
      retornoDias: 30,
      itens: [
        {
          pacienteId: p31,
          nome: 'Trinta e Um',
          ultimaSessaoEm: '2026-11-26T00:30:00.000Z',
          diasSemSessao: 31,
          faltas30d: 0,
          motivo: 'SEM_SESSAO',
          mensagemPronta: MSG_SESSAO('Trinta e Um', 31),
        },
      ],
    });
  });

  it('linha no prazo exato que o SQL devolvese (corrompida) e descartada pelo recheck do service', async () => {
    const p = randomUUID();
    const { service } = montarLista({
      linhasCruas: [
        {
          pacienteId: p,
          nomeCifrado: 'x',
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          ultimaSessao: new Date('2026-11-27T00:00:00.000Z'),
          diasSemSessao: 30,
          faltas30d: 0,
        },
      ],
    });
    await expect(service.listar(user)).resolves.toEqual({
      retornoDias: 30,
      itens: [],
    });
  });

  it('faltas: 2 na janela entram como FALTAS com mensagem fixa; falta no 30º dia exato CONTA, a do 31º nao', async () => {
    const dentro = randomUUID(); // faltas no 30º dia (com hora) e em 2 dias atras
    const fora = randomUUID(); // 31º dia + 30º dia: so 1 conta
    const { service } = montarLista({
      pacientes: [
        {
          id: dentro,
          nome: 'Dentro',
          faltas: [
            new Date('2026-11-27T23:00:00.000Z'),
            new Date('2026-12-25T10:00:00.000Z'),
          ],
        },
        {
          id: fora,
          nome: 'Fora',
          faltas: [
            new Date('2026-11-26T23:00:00.000Z'),
            new Date('2026-11-27T01:00:00.000Z'),
          ],
        },
      ],
    });
    await expect(service.listar(user)).resolves.toEqual({
      retornoDias: 30,
      itens: [
        {
          pacienteId: dentro,
          nome: 'Dentro',
          ultimaSessaoEm: null,
          diasSemSessao: null,
          faltas30d: 2,
          motivo: 'FALTAS',
          mensagemPronta: MSG_FALTAS('Dentro'),
        },
      ],
    });
  });

  it('sem sessao registrada nunca entra (nem recheck com 900 dias de dias); 1 falta nunca entra', async () => {
    const { service } = montarLista({
      pacientes: [
        { id: randomUUID(), nome: 'Sem sessao' }, // nem 900 dias de cadastro mudam a regra
        {
          id: randomUUID(),
          nome: 'Uma falta',
          faltas: [new Date('2026-12-26T10:00:00.000Z')],
        },
      ],
    });
    await expect(service.listar(user)).resolves.toEqual({
      retornoDias: 30,
      itens: [],
    });
    // linha corrompida vinda do SQL (sem sessao, faltas insuficientes): descarta.
    const { service: s2 } = montarLista({
      linhasCruas: [
        {
          pacienteId: randomUUID(),
          nomeCifrado: 'x',
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          ultimaSessao: null,
          diasSemSessao: 900,
          faltas30d: 1,
        },
      ],
    });
    await expect(s2.listar(user)).resolves.toEqual({
      retornoDias: 30,
      itens: [],
    });
  });

  it('AMBOS quando as duas regras batem; a mensagem e a de sessao, com o dia', async () => {
    const p = randomUUID();
    const { service } = montarLista({
      pacientes: [
        {
          id: p,
          nome: 'Ana Ç',
          ultima: new Date('2026-11-12T15:00:00.000Z'), // 45 dias
          faltas: [
            new Date('2026-12-20T09:00:00.000Z'),
            new Date('2026-12-24T09:00:00.000Z'),
          ],
        },
      ],
    });
    const r = await service.listar(user);
    expect(r.itens[0]).toEqual({
      pacienteId: p,
      nome: 'Ana Ç',
      ultimaSessaoEm: '2026-11-12T15:00:00.000Z',
      diasSemSessao: 45,
      faltas30d: 2,
      motivo: 'AMBOS',
      mensagemPronta: MSG_SESSAO('Ana Ç', 45),
    });
  });

  it('lista vazia = { retornoDias, itens: [] } sem decifrar nome; psicologo sem linha = 404 antes da query', async () => {
    const { nomeDe, service } = montarLista({ pacientes: [] });
    await expect(service.listar(user)).resolves.toEqual({
      retornoDias: 30,
      itens: [],
    });
    expect(nomeDe).not.toHaveBeenCalled();
    const { service: s2, tx } = montarLista({ psiExiste: false });
    await expect(s2.listar(user)).rejects.toThrow('Psicologo nao encontrado');
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('decifra o nome so dos itens devolvidos, pela linha da propria linha (mesmo caminho de pacientes), sem vazar clinicaId/psicologoId', async () => {
    const p = randomUUID();
    const { nomeDe, service } = montarLista({
      pacientes: [
        { id: p, nome: 'Ana Ç', ultima: new Date('2026-11-01T00:00:00.000Z') },
      ],
    });
    const r = await service.listar(user);
    expect(nomeDe).toHaveBeenCalledWith({
      id: p,
      clinicaId: user.clinicaId,
      psicologoId: user.psicologoId,
      nomeCifrado: 'x',
    });
    const json = JSON.stringify(r);
    expect(json).not.toContain(user.clinicaId);
    expect(json).not.toContain(user.psicologoId);
    expect(json).not.toContain('nomeCifrado');
  });

  it('teto de 200: 250 pacientes vencidos chegam cortados pelo LIMIT do SQL e o service devolve 200', async () => {
    const pacientes = Array.from({ length: 250 }, (_, i) => ({
      id: randomUUID(),
      nome: `T${i}`,
      ultima: new Date('2026-11-01T00:00:00.000Z'), // 56 dias: todos vencidos
    }));
    const { service } = montarLista({ pacientes });
    const r = await service.listar(user);
    expect(r.itens).toHaveLength(200);
  });

  it('preserva a ordem do SQL (dias DESC NULLS LAST, faltas DESC) e os motivos compostos; nao reordena', async () => {
    const [a60, a31f2, a31f0, soFaltas] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    const linha = (
      pacienteId: string,
      ultimaSessao: Date | null,
      diasSemSessao: number | null,
      faltas30d: number,
    ) => ({
      pacienteId,
      nomeCifrado: 'x',
      clinicaId: user.clinicaId,
      psicologoId: user.psicologoId,
      ultimaSessao,
      diasSemSessao,
      faltas30d,
    });
    const { service } = montarLista({
      pacientes: [],
      linhasCruas: [
        linha(a60, new Date('2026-11-01'), 56, 0),
        linha(a31f2, new Date('2026-11-26'), 31, 2),
        linha(a31f0, new Date('2026-11-26'), 31, 0),
        linha(soFaltas, null, null, 3),
      ],
    });
    const r = await service.listar(user);
    expect(r.itens.map((i) => i.pacienteId)).toEqual([
      a60,
      a31f2,
      a31f0,
      soFaltas,
    ]);
    expect(r.itens.map((i) => i.motivo)).toEqual([
      'SEM_SESSAO',
      'AMBOS',
      'SEM_SESSAO',
      'FALTAS',
    ]);
  });
});
