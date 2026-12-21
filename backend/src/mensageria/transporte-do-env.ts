import {
  ResendTransporte,
  TransporteDesligado,
  type TransporteEmail,
} from './transporte';

export const URL_RESEND_PADRAO = 'https://api.resend.com/emails';
export const REMETENTE_PADRAO = 'praxis.psi <no-reply@praxishq.com.br>';

// Sem PRAXIS_RESEND_API_KEY vira TransporteDesligado (nada quebra).
export function criarTransporteDoEnv(env: NodeJS.ProcessEnv): TransporteEmail {
  const apiKey = env.PRAXIS_RESEND_API_KEY?.trim();
  if (!apiKey) return new TransporteDesligado();
  return new ResendTransporte({
    url: env.PRAXIS_RESEND_URL?.trim() || URL_RESEND_PADRAO,
    apiKey,
    de: env.PRAXIS_MENSAGERIA_DE?.trim() || REMETENTE_PADRAO,
  });
}
