import { ResendTransporte, TransporteDesligado } from './transporte';
import {
  criarTransporteDoEnv,
  REMETENTE_PADRAO,
  URL_RESEND_PADRAO,
} from './transporte-do-env';

describe('criarTransporteDoEnv', () => {
  it('sem chave (ausente, vazia ou so espacos): transporte desligado', () => {
    expect(criarTransporteDoEnv({})).toBeInstanceOf(TransporteDesligado);
    expect(criarTransporteDoEnv({ PRAXIS_RESEND_API_KEY: '' })).toBeInstanceOf(
      TransporteDesligado,
    );
    expect(
      criarTransporteDoEnv({ PRAXIS_RESEND_API_KEY: '  ' }),
    ).toBeInstanceOf(TransporteDesligado);
  });

  it('com chave: Resend', () => {
    expect(criarTransporteDoEnv({ PRAXIS_RESEND_API_KEY: 'k' })).toBeInstanceOf(
      ResendTransporte,
    );
  });

  it('padroes: URL da API e remetente praxis.psi', () => {
    expect(URL_RESEND_PADRAO).toBe('https://api.resend.com/emails');
    expect(REMETENTE_PADRAO).toBe('praxis.psi <no-reply@praxishq.com.br>');
  });
});
