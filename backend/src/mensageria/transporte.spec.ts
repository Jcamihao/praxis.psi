import {
  ErroEnvioFatal,
  ErroEnvioTransiente,
  ResendTransporte,
  TransporteDesligado,
  ErroTransporteDesligado,
} from './transporte';

const PEDIDO = { para: 'a@b.com', assunto: 's', texto: 't' };
const CORPO_DO_RESEND = 'SEGREDO-DO-CORPO a@b.com';

function criar() {
  return new ResendTransporte({
    url: 'https://api.stub/emails',
    apiKey: 're_chave_de_teste',
    de: 'praxis.psi <no-reply@praxishq.com.br>',
  });
}

function respostaFalsa(status: number): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve({ message: CORPO_DO_RESEND }),
    text: () => Promise.resolve(CORPO_DO_RESEND),
  } as unknown as Response;
}

let fetchFalso: jest.SpyInstance;
beforeEach(() => {
  fetchFalso = jest.spyOn(globalThis, 'fetch');
});
afterEach(() => fetchFalso.mockRestore());

async function falhaDe(transporte: ResendTransporte): Promise<Error> {
  try {
    await transporte.enviar(PEDIDO);
  } catch (e) {
    return e as Error;
  }
  throw new Error('deveria ter falhado');
}

describe('ResendTransporte', () => {
  it('200: resolve', async () => {
    fetchFalso.mockResolvedValue(respostaFalsa(200));
    await expect(criar().enviar(PEDIDO)).resolves.toBeUndefined();
  });

  it.each([400, 401, 403])(
    '%i e fatal, com codigo fixo e sem corpo',
    async (s) => {
      fetchFalso.mockResolvedValue(respostaFalsa(s));
      const erro = await falhaDe(criar());
      expect(erro).toBeInstanceOf(ErroEnvioFatal);
      expect((erro as ErroEnvioFatal).codigo).toBe(`resend ${s}`);
      expect(erro.message).not.toContain('SEGREDO');
      expect(erro.message).not.toContain('a@b.com');
    },
  );

  it.each([429, 500, 502, 503])('%i e transiente', async (s) => {
    fetchFalso.mockResolvedValue(respostaFalsa(s));
    const erro = await falhaDe(criar());
    expect(erro).toBeInstanceOf(ErroEnvioTransiente);
    expect((erro as ErroEnvioTransiente).codigo).toBe(`resend ${s}`);
  });

  it('falha de rede e timeout sao transientes, sem vazar a causa', async () => {
    fetchFalso.mockRejectedValueOnce(new Error('ECONNRESET a@b.com'));
    let erro = await falhaDe(criar());
    expect(erro).toBeInstanceOf(ErroEnvioTransiente);
    expect(erro.message).toBe('resend sem resposta');
    fetchFalso.mockRejectedValueOnce(
      new DOMException('timeout', 'TimeoutError'),
    );
    erro = await falhaDe(criar());
    expect(erro).toBeInstanceOf(ErroEnvioTransiente);
    expect(erro.message).toBe('resend sem resposta');
  });

  it('manda Authorization, User-Agent proprio, timeout e payload', async () => {
    fetchFalso.mockResolvedValue(respostaFalsa(200));
    await criar().enviar({ ...PEDIDO, html: '<p>t</p>' });
    const [url, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.stub/emails');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer re_chave_de_teste');
    expect(headers['User-Agent']).toBe(
      'praxis-psi/1.0 (https://praxishq.com.br)',
    );
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'praxis.psi <no-reply@praxishq.com.br>',
      to: ['a@b.com'],
      subject: 's',
      text: 't',
      html: '<p>t</p>',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.redirect).toBe('error');
  });

  it('sem html, nao manda o campo html', async () => {
    fetchFalso.mockResolvedValue(respostaFalsa(200));
    await criar().enviar(PEDIDO);
    const [, init] = fetchFalso.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).not.toHaveProperty('html');
  });
});

describe('TransporteDesligado', () => {
  it('rejeita com ErroTransporteDesligado', async () => {
    await expect(new TransporteDesligado().enviar()).rejects.toBeInstanceOf(
      ErroTransporteDesligado,
    );
  });
});
