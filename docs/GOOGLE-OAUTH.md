# Agenda Google: como ligar o OAuth real (item 71)

Este guia é para o dono do produto. O código do OAuth já existe e tem testes (fluxo com PKCE, escopo único, token de renovação cifrado por clínica). O que falta é cadastrar o aplicativo no Google Cloud e entregar três valores ao backend. Os nomes de menus do Google Cloud mudam com frequência: os passos abaixo são o roteiro geral, não uma captura fiel da tela de hoje.

## O que o código usa (lido em `backend/src/agenda-google/google-agenda.client.ts`)

- Escopo único: `https://www.googleapis.com/auth/calendar.events.owned` (só os eventos que o próprio praxis.psi criou).
- Fluxo: Authorization Code com PKCE (`S256`), `access_type=offline`, `prompt=consent`.
- Rotas do backend: `POST /google/conectar` (devolve a URL de autorização) e `GET /google/callback` (rota pública que o Google chama). Com o prefixo padrão `/api` atrás do proxy, o callback visto pelo navegador é `<origem da API>/api/google/callback`.
- Variáveis (só os nomes; os valores ficam no `.env` do servidor, nunca no repositório): `PRAXIS_GOOGLE_CLIENT_ID`, `PRAXIS_GOOGLE_CLIENT_SECRET`, `PRAXIS_GOOGLE_REDIRECT_URI`.

## Passos

1. No Google Cloud Console, criar um projeto (por exemplo `praxis`) e ativar a **Google Calendar API**.
2. Configurar a **tela de consentimento OAuth**: tipo externo, nome do app `praxis.psi`, e-mail de suporte, logo da marca. Enquanto estiver em modo de teste, só as contas cadastradas como "usuários de teste" conseguem conectar (basta para validar o fluxo).
3. Em "escopos", adicionar `calendar.events.owned`.
4. Criar a credencial **ID do cliente OAuth** do tipo **aplicativo da Web**. Em "URIs de redirecionamento autorizados", cadastrar o callback EXATO. Para desenvolvimento local (back na porta 3000, front com proxy `/api`): `http://localhost:3000/google/callback` se o back for chamado direto, ou o endereço que o navegador enxerga se passar pelo proxy. O valor cadastrado tem de ser idêntico ao de `PRAXIS_GOOGLE_REDIRECT_URI`, caractere por caractere.
5. Copiar o ID e o segredo do cliente para o `.env` do backend (arquivo fora do git). Não colar em chat, issue ou commit.
6. Subir o backend, entrar no app como psicólogo, abrir **Agenda**, escolher a conta (pessoal ou consultório) e conectar. Conferir que o evento criado no Google tem título genérico, sem nome de paciente.
7. Para produção: verificação do app pelo Google (escopo sensível exige formulário e domínio verificado) e domínio com HTTPS. Isso depende da compra do domínio (ver `docs/HANDOFF.md`, seção 0.1 A).

## Como saber que funcionou

- Depois de autorizar, o navegador volta para a Agenda com o aviso "Conta Google conectada".
- Marcar um compromisso gera o evento no Google Agenda, e cancelar o remove.
- Desconectar chama a revogação no Google e apaga o token cifrado.

## O que este guia NÃO cobre (continua pendente)

- Lembretes e envio do link da reunião ao paciente: dependem do item 24 (e-mail com domínio verificado).
- Não foi feito teste com o Google real: nenhum passo acima foi executado por mim, por falta de credenciais.
