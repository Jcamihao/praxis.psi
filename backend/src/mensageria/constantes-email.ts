// Constantes de identidade dos e-mails do sistema (fonte unica; contato provisorio).
export const EMAIL_CONTATO = 'tech.praxis.hq@gmail.com';
export const SITE_PRAXIS = 'praxishq.com.br';
export const SITE_APP = 'psi.praxishq.com.br';
export const URL_BASE_APP_PADRAO = 'https://psi.praxishq.com.br';

// Lida em tempo de chamada (o e2e pode apontar outro valor).
export function urlBaseApp(env: NodeJS.ProcessEnv = process.env): string {
  const configurada = env.PRAXIS_APP_URL?.trim();
  return (configurada || URL_BASE_APP_PADRAO).replace(/\/+$/, '');
}
