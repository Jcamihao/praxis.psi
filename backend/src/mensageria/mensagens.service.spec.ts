import { aadDe } from '../criptografia/criptografia.service';
import { relogio } from '../comum/relogio';
import { MAX_TENTATIVAS, MensagensService } from './mensagens.service';
import {
  ErroEnvioFatal,
  ErroEnvioTransiente,
  ErroTransporteDesligado,
  type TransporteEmail,
} from './transporte';

type Reg = Record<string, unknown>;
type Mock = jest.Mock<Promise<unknown>, [Reg]>;
const reg = (v: unknown): Reg => v as Reg;
const mock = (): Mock => jest.fn() as Mock;
const arg0 = (m: Mock): Reg => m.mock.calls[0][0];

const CLINICA = 'cli-1';
const AUTOR = { clinicaId: CLINICA, psicologoId: 'psi-1' };
const AGORA = new Date('2026-12-21T12:00:00Z');

// Cripto falsa com registro: afirma AAD e round-trip.
function criptoFalsa() {
  const cifras = new Map<string, { texto: string; aad: string }>();
  let seq = 0;
  return {
    cifras,
    cifrar(_clinicaId: string, texto: string, aad: string): string {
      const valor = `v1.${seq++}`;
      cifras.set(valor, { texto, aad });
      return valor;
    },
    decifrar(_clinicaId: string, valor: string, aad: string): string {
      const cifra = cifras.get(valor);
      if (!cifra || cifra.aad !== aad) throw new Error('aad invalido');
      return cifra.texto;
    },
  };
}

function txFalso() {
  const tx = {
    mensagemEmail: {
      findFirst: mock(),
      findMany: mock(),
      create: mock(),
      update: mock(),
    },
    psicologo: { findFirst: mock() },
  };
  tx.mensagemEmail.findFirst.mockResolvedValue(null);
  tx.mensagemEmail.findMany.mockResolvedValue([]);
  tx.mensagemEmail.create.mockResolvedValue({});
  tx.mensagemEmail.update.mockResolvedValue({});
  tx.psicologo.findFirst.mockResolvedValue({ email: 'admin@clinica.com' });
  return tx;
}

type Comportamento = 'ok' | 'transiente' | 'fatal' | 'desligado' | 'estranho';

function transporteFalso(comportamento: Comportamento) {
  const chamadas: {
    para: string;
    assunto: string;
    texto: string;
    html?: string;
  }[] = [];
  const falhas: Record<string, Error> = {
    transiente: new ErroEnvioTransiente('resend 429'),
    fatal: new ErroEnvioFatal('resend 400'),
    desligado: new ErroTransporteDesligado(),
    estranho: new Error('boom a@b.com SEGREDO'),
  };
  const transporte: TransporteEmail = {
    enviar: (p) => {
      chamadas.push(p);
      return comportamento === 'ok'
        ? Promise.resolve()
        : Promise.reject(falhas[comportamento]);
    },
  };
  return { transporte, chamadas };
}

function criarServico(
  tx: ReturnType<typeof txFalso>,
  comportamento: Comportamento = 'ok',
) {
  const cripto = criptoFalsa();
  const auditoria = {
    registrar: jest.fn((): Promise<void> => Promise.resolve()),
  };
  const tenant = {
    run: jest.fn(
      (_c: string, fn: (t: unknown) => Promise<unknown>): Promise<unknown> =>
        fn(tx),
    ),
  };
  const { transporte, chamadas } = transporteFalso(comportamento);
  const service = new MensagensService(
    tenant as never,
    auditoria,
    cripto,
    transporte,
  );
  return { service, cripto, auditoria, tenant, chamadas };
}

const MSG = {
  origem: 'TESTE' as const,
  destinatario: 'joao.marcos@gmail.com',
  assunto: 'Assunto de teste',
  corpo: 'Corpo de teste.',
  aguardar: true,
};

beforeEach(() => {
  jest.spyOn(relogio, 'agora').mockReturnValue(AGORA);
});
afterEach(() => jest.restoreAllMocks());

describe('MensagensService.encaminhar', () => {
  it('cifra tres colunas com AAD da linha, grava so a mascara, audita CRIOU e envia', async () => {
    const tx = txFalso();
    const { service, cripto, auditoria, chamadas } = criarServico(tx);
    const saida = await service.encaminhar(AUTOR, MSG);
    const criada = reg(arg0(tx.mensagemEmail.create).data);
    const id = criada.id as string;
    expect(criada.clinicaId).toBe(CLINICA);
    expect(criada.origem).toBe('TESTE');
    expect(criada.destinatarioMascara).toBe('j***@g***.com');
    for (const [coluna, texto] of [
      ['destinatarioCifrado', 'joao.marcos@gmail.com'],
      ['assuntoCifrado', 'Assunto de teste'],
      ['corpoCifrado', 'Corpo de teste.'],
    ]) {
      const cifra = cripto.cifras.get(criada[coluna] as string);
      expect(cifra?.texto).toBe(texto);
      expect(cifra?.aad).toBe(aadDe('MensagemEmail', coluna, id, CLINICA));
    }
    expect(JSON.stringify(criada)).not.toContain('joao.marcos');
    expect(auditoria.registrar).toHaveBeenCalledWith(
      tx,
      AUTOR,
      'CRIOU',
      'MensagemEmail',
      id,
    );
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].para).toBe('joao.marcos@gmail.com');
    expect(chamadas[0].html).toContain('Corpo de teste.');
    expect(saida).toEqual({ id, estado: 'ENVIADA' });
    expect(arg0(tx.mensagemEmail.update)).toMatchObject({
      where: { id_clinicaId: { id, clinicaId: CLINICA } },
      data: { estado: 'ENVIADA', enviadoEm: AGORA, ultimoErro: null },
    });
  });

  it('roda tudo na clinica e no psicologo do autor', async () => {
    const tx = txFalso();
    const { service, tenant } = criarServico(tx);
    await service.encaminhar(AUTOR, MSG);
    expect(tenant.run.mock.calls[0][0]).toBe(CLINICA);
    expect(tenant.run.mock.calls[0][2]).toEqual({ psicologoId: 'psi-1' });
  });

  it('transiente: FALHA, soma 1 tentativa e grava so o codigo fixo', async () => {
    const tx = txFalso();
    const { service } = criarServico(tx, 'transiente');
    const saida = await service.encaminhar(AUTOR, MSG);
    expect(saida.estado).toBe('FALHA');
    const dados = reg(arg0(tx.mensagemEmail.update).data);
    expect(dados).toMatchObject({
      estado: 'FALHA',
      tentativas: { increment: 1 },
      ultimoErro: 'resend 429',
    });
    expect(dados.enviadoEm).toBeUndefined();
  });

  it('fatal (400/401/403): vai direto a tentativas maxima', async () => {
    const tx = txFalso();
    const { service } = criarServico(tx, 'fatal');
    const saida = await service.encaminhar(AUTOR, MSG);
    expect(saida.estado).toBe('FALHA');
    expect(arg0(tx.mensagemEmail.update).data).toMatchObject({
      estado: 'FALHA',
      tentativas: MAX_TENTATIVAS,
      ultimoErro: 'resend 400',
    });
  });

  it('erro desconhecido: ultimoErro generico, sem mensagem original nem e-mail', async () => {
    const tx = txFalso();
    const { service } = criarServico(tx, 'estranho');
    await service.encaminhar(AUTOR, MSG);
    const dados = reg(arg0(tx.mensagemEmail.update).data);
    expect(dados.ultimoErro).toBe('erro no transporte');
    expect(JSON.stringify(dados)).not.toContain('SEGREDO');
    expect(JSON.stringify(dados)).not.toContain('a@b.com');
  });

  it('transporte desligado: fica FILA com erro legivel e sem somar tentativa', async () => {
    const tx = txFalso();
    const { service } = criarServico(tx, 'desligado');
    const saida = await service.encaminhar(AUTOR, MSG);
    expect(saida.estado).toBe('FILA');
    const dados = reg(arg0(tx.mensagemEmail.update).data);
    expect(dados).toEqual({
      estado: 'FILA',
      ultimoErro: 'resend nao configurado',
    });
  });

  it('falha ao renderizar (url de botao nao http): envia texto puro, sem html, sem logar a url', async () => {
    const tx = txFalso();
    const { service, chamadas } = criarServico(tx);
    const aviso = jest
      .spyOn(service['log'], 'warn')
      .mockImplementation(() => undefined);
    const corpo = 'Oi\n\n[botao:Abrir] javascript:alert(1)';
    const saida = await service.encaminhar(AUTOR, { ...MSG, corpo });
    expect(saida.estado).toBe('ENVIADA');
    expect(chamadas[0].html).toBeUndefined();
    expect(chamadas[0].texto).toBe(corpo);
    expect(JSON.stringify(aviso.mock.calls)).not.toContain('javascript');
  });

  it('url https no botao vira link no html', async () => {
    const tx = txFalso();
    const { service, chamadas } = criarServico(tx);
    await service.encaminhar(AUTOR, {
      ...MSG,
      corpo: 'Oi\n\n[botao:Abrir] https://psi.praxishq.com.br/x?t=1',
    });
    expect(chamadas[0].html).toContain(
      'href="https://psi.praxishq.com.br/x?t=1"',
    );
  });

  it('dedupe por (origem, referenciaId, diaChave): devolve a existente sem criar nem enviar', async () => {
    const tx = txFalso();
    tx.mensagemEmail.findFirst.mockResolvedValue({
      id: 'msg-antiga',
      estado: 'ENVIADA',
    });
    const { service, chamadas } = criarServico(tx);
    const saida = await service.encaminhar(AUTOR, {
      ...MSG,
      referenciaId: 'ref-1',
      diaChave: '2026-12-21',
    });
    expect(saida).toEqual({ id: 'msg-antiga', estado: 'ENVIADA' });
    expect(tx.mensagemEmail.create).not.toHaveBeenCalled();
    expect(chamadas).toHaveLength(0);
    expect(arg0(tx.mensagemEmail.findFirst).where).toEqual({
      clinicaId: CLINICA,
      origem: 'TESTE',
      referenciaId: 'ref-1',
      diaChave: '2026-12-21',
    });
  });

  it('corrida no dedupe (P2002 no create): devolve a existente, sem 500 e sem enviar', async () => {
    const tx = txFalso();
    tx.mensagemEmail.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'msg-vencedora', estado: 'FILA' });
    tx.mensagemEmail.create.mockRejectedValue(
      Object.assign(new Error('unique'), { code: 'P2002' }),
    );
    const { service, chamadas } = criarServico(tx);
    const saida = await service.encaminhar(AUTOR, {
      ...MSG,
      referenciaId: 'ref-1',
      diaChave: '2026-12-21',
    });
    expect(saida).toEqual({ id: 'msg-vencedora', estado: 'FILA' });
    expect(chamadas).toHaveLength(0);
  });

  it('outro erro no create nao e engolido', async () => {
    const tx = txFalso();
    tx.mensagemEmail.create.mockRejectedValue(new Error('boom'));
    const { service } = criarServico(tx);
    await expect(service.encaminhar(AUTOR, MSG)).rejects.toThrow('boom');
  });

  it('assunto com quebra de linha vai em uma linha so (sem injecao de cabecalho)', async () => {
    const tx = txFalso();
    const { service, chamadas } = criarServico(tx);
    await service.encaminhar(AUTOR, {
      ...MSG,
      assunto: 'Oi\r\nBcc: x@y.com\nmais',
    });
    expect(chamadas[0].assunto).toBe('Oi Bcc: x@y.com mais');
    expect(chamadas[0].assunto).not.toMatch(/[\r\n]/);
  });

  it('sem diaChave: nenhuma busca de dedupe', async () => {
    const tx = txFalso();
    const { service } = criarServico(tx);
    await service.encaminhar(AUTOR, MSG);
    expect(tx.mensagemEmail.findFirst).not.toHaveBeenCalled();
  });

  it('sem aguardar: devolve FILA na hora e envia depois do commit', async () => {
    const tx = txFalso();
    const { service, chamadas } = criarServico(tx);
    const saida = await service.encaminhar(AUTOR, { ...MSG, aguardar: false });
    expect(saida.estado).toBe('FILA');
    expect(chamadas).toHaveLength(0);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(chamadas).toHaveLength(1);
  });
});

describe('MensagensService.testarEnvio', () => {
  it('manda para o e-mail do proprio autor, a espera do resultado, sem texto clinico', async () => {
    const tx = txFalso();
    const { service, chamadas } = criarServico(tx);
    const saida = await service.testarEnvio(AUTOR);
    expect(arg0(tx.psicologo.findFirst).where).toEqual({
      id: 'psi-1',
      clinicaId: CLINICA,
    });
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].para).toBe('admin@clinica.com');
    expect(chamadas[0].assunto).toBe('Teste de envio: praxis.psi');
    expect(chamadas[0].texto).toContain('praxis.psi');
    expect(chamadas[0].texto).not.toMatch(/RH|paciente/i);
    expect(chamadas[0].html).toContain('Equipe Praxis');
    expect(saida).toEqual({
      id: expect.any(String) as unknown,
      estado: 'ENVIADA',
    });
  });

  it('autor inexistente: 404 e nada enviado', async () => {
    const tx = txFalso();
    tx.psicologo.findFirst.mockResolvedValue(null);
    const { service, chamadas } = criarServico(tx);
    await expect(service.testarEnvio(AUTOR)).rejects.toThrow(
      'usuario nao encontrado',
    );
    expect(chamadas).toHaveLength(0);
  });
});

describe('MensagensService.drenar', () => {
  function linhaCifrada(cripto: ReturnType<typeof criptoFalsa>, id: string) {
    const c = (coluna: string, texto: string) =>
      cripto.cifrar(
        CLINICA,
        texto,
        aadDe('MensagemEmail', coluna, id, CLINICA),
      );
    return {
      id,
      destinatarioCifrado: c('destinatarioCifrado', 'a@b.com'),
      assuntoCifrado: c('assuntoCifrado', 'assunto'),
      corpoCifrado: c('corpoCifrado', 'corpo'),
    };
  }

  it('busca FILA/FALHA com tentativas < max, na clinica, ate 20, mais antigas primeiro, e audita', async () => {
    const tx = txFalso();
    const { service, cripto, auditoria, chamadas } = criarServico(tx);
    tx.mensagemEmail.findMany.mockResolvedValue([
      linhaCifrada(cripto, 'msg-1'),
    ]);
    const saida = await service.drenar(AUTOR);
    expect(saida).toEqual({ enviadas: 1, falhas: 0, puladas: 0 });
    expect(arg0(tx.mensagemEmail.findMany)).toMatchObject({
      where: {
        clinicaId: CLINICA,
        estado: { in: ['FILA', 'FALHA'] },
        tentativas: { lt: MAX_TENTATIVAS },
      },
      orderBy: { criadoEm: 'asc' },
      take: 20,
    });
    expect(auditoria.registrar).toHaveBeenCalledWith(
      tx,
      AUTOR,
      'REENVIOU',
      'MensagemEmail',
    );
    expect(chamadas[0].para).toBe('a@b.com');
  });

  it('transiente conta falha e soma tentativa; desligado conta pulada', async () => {
    const tx = txFalso();
    const a = criarServico(tx, 'transiente');
    tx.mensagemEmail.findMany.mockResolvedValue([
      linhaCifrada(a.cripto, 'msg-1'),
    ]);
    expect(await a.service.drenar(AUTOR)).toEqual({
      enviadas: 0,
      falhas: 1,
      puladas: 0,
    });
    expect(arg0(tx.mensagemEmail.update).data).toMatchObject({
      tentativas: { increment: 1 },
    });
    const tx2 = txFalso();
    const b = criarServico(tx2, 'desligado');
    tx2.mensagemEmail.findMany.mockResolvedValue([
      linhaCifrada(b.cripto, 'msg-2'),
    ]);
    expect(await b.service.drenar(AUTOR)).toEqual({
      enviadas: 0,
      falhas: 0,
      puladas: 1,
    });
  });

  it('AAD de outra linha nao decifra (cifra amarrada ao id)', async () => {
    const tx = txFalso();
    const { service, cripto, chamadas } = criarServico(tx);
    tx.mensagemEmail.findMany.mockResolvedValue([
      { ...linhaCifrada(cripto, 'msg-1'), id: 'msg-outra' },
      linhaCifrada(cripto, 'msg-2'),
    ]);
    expect(await service.drenar(AUTOR)).toEqual({
      enviadas: 1,
      falhas: 1,
      puladas: 0,
    });
    expect(chamadas).toHaveLength(1);
  });
});

describe('MensagensService.listar', () => {
  it('devolve so metadados mascarados, filtra pela clinica, limita a 200 e audita LISTOU', async () => {
    const tx = txFalso();
    tx.mensagemEmail.findMany.mockResolvedValue([
      {
        id: 'm1',
        origem: 'TESTE',
        destinatarioMascara: 'j***@g***.com',
        destinatarioCifrado: 'v1.SEGREDO-A',
        assuntoCifrado: 'v1.SEGREDO-B',
        corpoCifrado: 'v1.SEGREDO-C',
        estado: 'FALHA',
        tentativas: 2,
        ultimoErro: 'resend 429',
        criadoEm: AGORA,
        enviadoEm: null,
      },
    ]);
    const { service, auditoria } = criarServico(tx);
    const lista = await service.listar(AUTOR);
    expect(lista).toEqual([
      {
        id: 'm1',
        origem: 'TESTE',
        destinatarioMascara: 'j***@g***.com',
        estado: 'FALHA',
        tentativas: 2,
        ultimoErro: 'resend 429',
        criadoEm: AGORA.toISOString(),
        enviadoEm: null,
      },
    ]);
    expect(JSON.stringify(lista)).not.toContain('SEGREDO');
    expect(arg0(tx.mensagemEmail.findMany)).toMatchObject({
      where: { clinicaId: CLINICA },
      orderBy: { criadoEm: 'desc' },
      take: 200,
    });
    expect(auditoria.registrar).toHaveBeenCalledWith(
      tx,
      AUTOR,
      'LISTOU',
      'MensagemEmail',
    );
  });
});
