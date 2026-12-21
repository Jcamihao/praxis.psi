// Transporte de saida: a porta e estreita, o service nao sabe HTTP. Erros discriminam o retry:
// transiente (429/5xx/rede/timeout) soma tentativa; fatal (400/401/403) encerra a linha.
// O codigo do erro e FIXO ("resend <status>"): nunca corpo da resposta nem dado do destinatario.

export type EnvioRequest = {
  para: string;
  assunto: string;
  texto: string;
  html?: string;
};

export interface TransporteEmail {
  enviar(p: EnvioRequest): Promise<void>;
}

export const TRANSPORTE_EMAIL = Symbol('TRANSPORTE_EMAIL');

export class ErroEnvio extends Error {
  constructor(readonly codigo: string) {
    super(codigo);
  }
}

export class ErroEnvioTransiente extends ErroEnvio {}

export class ErroEnvioFatal extends ErroEnvio {}

// Sem PRAXIS_RESEND_API_KEY: nada e enviado e nada se perde (a mensagem continua em FILA).
export const CODIGO_TRANSPORTE_DESLIGADO = 'resend nao configurado';
export class ErroTransporteDesligado extends Error {
  constructor() {
    super(CODIGO_TRANSPORTE_DESLIGADO);
  }
}

export type ConfigResend = { url: string; apiKey: string; de: string };

const TIMEOUT_MS = 10_000;
const STATUS_FATAIS = new Set([400, 401, 403]);

// User-Agent proprio: a API do Resend devolve 403 (codigo 1010) para fetch cru sem UA.
export class ResendTransporte implements TransporteEmail {
  constructor(private readonly cfg: ConfigResend) {}

  async enviar(p: EnvioRequest): Promise<void> {
    const resposta = await this.postar(p);
    if (resposta.ok) return;
    const codigo = `resend ${resposta.status}`;
    throw STATUS_FATAIS.has(resposta.status)
      ? new ErroEnvioFatal(codigo)
      : new ErroEnvioTransiente(codigo);
  }

  private async postar(p: EnvioRequest): Promise<Response> {
    try {
      return await fetch(this.cfg.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': 'praxis-psi/1.0 (https://praxishq.com.br)',
        },
        body: JSON.stringify({
          from: this.cfg.de,
          to: [p.para],
          subject: p.assunto,
          text: p.texto,
          ...(p.html ? { html: p.html } : {}),
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ErroEnvioTransiente('resend sem resposta');
    }
  }
}

export class TransporteDesligado implements TransporteEmail {
  enviar(): Promise<void> {
    return Promise.reject(new ErroTransporteDesligado());
  }
}
