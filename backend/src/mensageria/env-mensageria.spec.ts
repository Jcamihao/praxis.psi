import { validarEnv } from '../env';
import { validarEnvMensageria } from './env-mensageria';

const base = { DATABASE_URL: 'postgresql://x:y@h/db' };

describe('validarEnvMensageria', () => {
  it('tudo ausente ou vazio passa (transporte desligado)', () => {
    expect(() => validarEnvMensageria({})).not.toThrow();
    expect(() =>
      validarEnvMensageria({
        PRAXIS_RESEND_API_KEY: '',
        PRAXIS_RESEND_URL: '',
        PRAXIS_MENSAGERIA_DE: '',
      }),
    ).not.toThrow();
  });

  it('valores validos passam', () => {
    expect(() =>
      validarEnvMensageria({
        PRAXIS_RESEND_API_KEY: 're_abc',
        PRAXIS_RESEND_URL: 'https://api.resend.com/emails',
        PRAXIS_MENSAGERIA_DE: 'praxis.psi <no-reply@praxishq.com.br>',
      }),
    ).not.toThrow();
    expect(() =>
      validarEnvMensageria({ PRAXIS_MENSAGERIA_DE: 'a@b.com' }),
    ).not.toThrow();
  });

  it('http so em development/test e so para localhost', () => {
    const url = 'http://127.0.0.1:9999/emails';
    expect(() =>
      validarEnvMensageria({ NODE_ENV: 'test', PRAXIS_RESEND_URL: url }),
    ).not.toThrow();
    expect(() =>
      validarEnvMensageria({ NODE_ENV: 'production', PRAXIS_RESEND_URL: url }),
    ).toThrow(/PRAXIS_RESEND_URL/);
    expect(() =>
      validarEnvMensageria({
        NODE_ENV: 'test',
        PRAXIS_RESEND_URL: 'http://api.exemplo.com/emails',
      }),
    ).toThrow(/PRAXIS_RESEND_URL/);
  });

  it('URL invalida ou com usuario:senha derruba o boot sem ecoar o valor', () => {
    for (const ruim of ['nada', 'https://u:segredo123@api.com/x']) {
      let erro = '';
      try {
        validarEnvMensageria({ PRAXIS_RESEND_URL: ruim });
      } catch (e) {
        erro = (e as Error).message;
      }
      expect(erro).toMatch(/PRAXIS_RESEND_URL/);
      expect(erro).not.toContain('segredo123');
      expect(erro).not.toContain(ruim);
    }
  });

  it('remetente com quebra de linha ou formato estranho derruba o boot', () => {
    for (const ruim of [
      'sem-email',
      'x <a@b.com>\nBcc: z@z.com',
      'praxis <a@b.com> extra',
    ]) {
      expect(() =>
        validarEnvMensageria({ PRAXIS_MENSAGERIA_DE: ruim }),
      ).toThrow(/PRAXIS_MENSAGERIA_DE/);
    }
  });

  it('chave com espaco ou quebra derruba o boot sem ecoar a chave', () => {
    let erro = '';
    try {
      validarEnvMensageria({ PRAXIS_RESEND_API_KEY: 're_abc def' });
    } catch (e) {
      erro = (e as Error).message;
    }
    expect(erro).toMatch(/PRAXIS_RESEND_API_KEY/);
    expect(erro).not.toContain('re_abc');
  });

  it('validarEnv aplica a validacao da mensageria', () => {
    expect(() => validarEnv(base)).not.toThrow();
    expect(() => validarEnv({ ...base, PRAXIS_RESEND_URL: 'nada' })).toThrow(
      /PRAXIS_RESEND_URL/,
    );
  });
});
