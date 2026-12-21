const HOSTS_LOCAIS = ['localhost', '127.0.0.1'];
const REMETENTE_COM_NOME = /^[^<>\r\n]+<[^<>\s@]+@[^<>\s@]+>$/;
const REMETENTE_SIMPLES = /^[^<>\s@]+@[^<>\s@]+$/;
const TAMANHO_MAXIMO_REMETENTE = 200;

function preenchida(valor: string | undefined): string | undefined {
  const aparado = valor?.trim();
  return aparado ? aparado : undefined;
}

function emDesenvolvimento(env: NodeJS.ProcessEnv): boolean {
  return ['development', 'test'].includes(
    (env.NODE_ENV ?? '').trim().toLowerCase(),
  );
}

function validarUrlResend(env: NodeJS.ProcessEnv): void {
  const bruta = preenchida(env.PRAXIS_RESEND_URL);
  if (bruta === undefined) return;
  let url: URL;
  try {
    url = new URL(bruta);
  } catch {
    throw new Error('PRAXIS_RESEND_URL invalida (use https://...)');
  }
  const localEmDev =
    emDesenvolvimento(env) && HOSTS_LOCAIS.includes(url.hostname);
  const protocoloAceito =
    url.protocol === 'https:' || (url.protocol === 'http:' && localEmDev);
  if (!protocoloAceito || url.username !== '' || url.password !== '') {
    throw new Error('PRAXIS_RESEND_URL invalida (https, sem usuario/senha)');
  }
}

function validarRemetente(env: NodeJS.ProcessEnv): void {
  const bruto = preenchida(env.PRAXIS_MENSAGERIA_DE);
  if (bruto === undefined) return;
  const valido =
    bruto.length <= TAMANHO_MAXIMO_REMETENTE &&
    (REMETENTE_COM_NOME.test(bruto) || REMETENTE_SIMPLES.test(bruto));
  if (!valido) {
    throw new Error(
      'PRAXIS_MENSAGERIA_DE invalida (use "Nome <email@dominio>" ou "email@dominio")',
    );
  }
}

function validarChave(env: NodeJS.ProcessEnv): void {
  const chave = preenchida(env.PRAXIS_RESEND_API_KEY);
  if (chave !== undefined && /\s/.test(chave)) {
    throw new Error('PRAXIS_RESEND_API_KEY invalida (contem espaco ou quebra)');
  }
}

// Todas opcionais: sem chave o transporte fica desligado e nada quebra. Nunca ecoa valor.
export function validarEnvMensageria(
  env: NodeJS.ProcessEnv = process.env,
): void {
  validarChave(env);
  validarUrlResend(env);
  validarRemetente(env);
}
