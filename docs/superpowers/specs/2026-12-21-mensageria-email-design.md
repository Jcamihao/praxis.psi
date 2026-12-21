# Spec: mensageria por e-mail do praxis.psi (adaptada do praxis.rh)

Data: 2026-12-21. Pedido do dono: "olha o praxis.rh, lá já tem o e-mail e o sistema de mensageria completo; pega o de lá e adapte pra esse". Referência de design: `/home/caminhao/coding/praxis.rh/backend/src/mensageria/` (código do próprio dono). Adaptar ao contexto clínico do praxis.psi, sem trazer nada do domínio de RH.

## Objetivo
Base de envio de e-mail transacional (Resend) com fila (outbox) por clínica, conteúdo cifrado, reenvio e teste. É a base dos itens 24 (recuperar senha e confirmar e-mail), 47 (MFA por e-mail), 48 (aviso de novo login) e 65 (convite da equipe por e-mail de uso único). **Esta fase (M1) entrega só a base**; cada consumidor tem spec próprio depois.

## O que vem do praxis.rh (mesmo desenho)
- Porta estreita `TransporteEmail.enviar`; `ResendTransporte` por `fetch` com User-Agent próprio e timeout de 10 s; `TransporteDesligado` quando não há chave (nada quebra, a mensagem fica em FILA com erro legível).
- Erros: transiente (429, 5xx, rede, timeout) soma tentativa; fatal (400, 401, 403) encerra em 5 tentativas.
- Outbox: tabela de mensagens com destinatário, assunto e corpo CIFRADOS por clínica (AAD canônico); só a máscara do destinatário é exposta; nenhuma rota devolve conteúdo.
- Fluxo: transação curta cria e audita, rede fora de transação, transação curta grava o estado. Envio imediato logo após o commit (`aguardar` opcional). Idempotência por (origem, referenciaId, diaChave).
- Rotas só para ADMIN: listar (metadados mascarados), reenviar (drena até 20 da fila) e teste (e-mail para o próprio ADMIN). Sem cron nesta fase.
- Corpo em texto com convenção (`# título`, `[botao:Rótulo] url`, `> nota`), renderizado em HTML com tabelas e CSS inline, tudo escapado, só http(s) vira link; falha de renderização cai para texto puro.

## Adaptações para o praxis.psi (mapa)
| praxis.rh | praxis.psi |
|---|---|
| `escritorioId`, `usuarioId`, `TenantPrismaService.run(escritorioId, fn, {usuarioId})` | `clinicaId`, `psicologoId`, `TenantPrismaService.run(clinicaId, fn, {psicologoId})` (já existe) |
| model `MensagemEmail` com `escritorioId` | model `MensagemEmail` com `clinicaId`, RLS com FORCE, papéis `praxis_owner`/`praxis_app`, sem DELETE por rota (histórico fica; descarte só pelo item 52) |
| `PRAXIS_RH_RESEND_API_KEY`, `PRAXIS_RH_RESEND_URL`, `PRAXIS_RH_MENSAGERIA_DE`, `PRAXIS_RH_URL_APP` | `PRAXIS_RESEND_API_KEY`, `PRAXIS_RESEND_URL`, `PRAXIS_MENSAGERIA_DE`, `PRAXIS_APP_URL` (já existe) |
| Origens: ADMISSAO_LINK, LEMBRETE_ADMISSAO, LEMBRETE, AVISO_INTERNO, TESTE | Origens: TESTE, RECUPERAR_SENHA, CONFIRMAR_EMAIL, CONVITE_EQUIPE, AVISO_LOGIN, CODIGO_ACESSO (as quatro últimas só criadas quando o item respectivo chegar; M1 cria o tipo e usa TESTE) |
| Textos "Praxis RH", rodapé "processo do Praxis RH", `SITE_APP = rh.praxishq.com.br` | "praxis.psi", rodapé próprio ("Você recebeu este e-mail porque seu e-mail foi cadastrado no praxis.psi."), `SITE_APP = psi.praxishq.com.br` |
| Cabeçalho `cabecalho-praxis.png` com "praxis.rh" | `cabecalho-praxis-psi.png` (600x106, fundo preto embutido, lockup praxis.psi do brandbook v4), servido pelo front em `/assets/img/email/` |
| Cores do layout | Já são as do brandbook v4 (preto, azul, #F4F4F2); conferir contra o brandbook |
| Remetente `no-reply@praxishq.com.br` | Mesmo domínio verificado no Resend; nome de exibição "praxis.psi" (`PRAXIS_MENSAGERIA_DE`) |

## Regras de sigilo do praxis.psi (inegociáveis)
1. **Nunca dado de paciente nem texto clínico** em assunto, corpo, preheader, log, erro gravado ou resposta. O destinatário é sempre psicólogo ou membro da equipe. Envio a paciente fica FORA desta fase (decisão do dono).
2. Cifra por clínica com a chave existente e AAD `aadDe('MensagemEmail', coluna, id, clinicaId)`; rótulo HKDF congelado, não mexer.
3. `ultimoErro` guarda só tipo e código HTTP, nunca o corpo da resposta do Resend nem o e-mail do destinatário.
4. Links nos e-mails usam token de uso único gerado pelo consumidor; a mensageria nunca loga a URL. Nada de dado pessoal na querystring.
5. Anti-enumeração: consumidores (item 24) respondem igual exista ou não o e-mail; a mensageria não decide isso.
6. Sem chave de API no ambiente, transporte desligado; a chave nunca aparece em log, erro ou teste (scanner de segredos continua passando).
7. Rotas ADMIN com `Cache-Control: no-store`; ADMIN só vê as mensagens da própria clínica (RLS + where).

## Modelo de dados (migration nova, praxis_owner)
Tabela `MensagemEmail`: id, clinicaId (FK RESTRICT), origem, referenciaId?, diaChave? (VarChar 10), destinatarioCifrado, destinatarioMascara, assuntoCifrado, corpoCifrado, estado (FILA|ENVIADA|FALHA), tentativas, ultimoErro?, enviadoEm?, criadoEm, atualizadoEm; unique (id, clinicaId); índices (clinicaId, estado) e (clinicaId, criadoEm). RLS FORCE: SELECT/INSERT/UPDATE da própria clínica para `praxis_app`; sem DELETE para `praxis_app`. Segue o padrão das migrations existentes (ver `20261112120000_agenda_google`).

## Rotas (só ADMIN, todas `no-store`)
- `GET /mensagens`: até 200, mais recentes primeiro; id, origem, destinatarioMascara, estado, tentativas, ultimoErro, criadoEm, enviadoEm.
- `POST /mensagens/reenviar`: drena até 20 em FILA ou FALHA com tentativas < 5; devolve {enviadas, falhas, puladas}.
- `POST /mensagens/teste`: e-mail de teste para o próprio ADMIN, aguardando o envio; devolve {id, estado}.
Todas auditadas pelo `AuditoriaService` (CRIOU para a mensagem; reenvio e teste registram o ato sem conteúdo).

## Arquivos (backend/src/mensageria/)
`mensageria.module.ts`, `transporte.ts`, `transporte-do-env.ts`, `constantes-email.ts`, `layout-email.ts`, `corpo-email.ts`, `mascara.ts`, `mensagens.service.ts`, `mensagens.controller.ts` e specs; migration Prisma; `env.ts` (variáveis opcionais) e `.env.example`; registro no `app.module.ts`; rotas protegidas no guard global; `docs/SEGURANCA-AFIRMACOES.md` e página `/seguranca` só se a afirmação "e-mails" mudar (conferir). Asset do cabeçalho em `frontend/public/assets/img/email/`.

## Testes (proporcionais ao risco; item de segurança: revisor Sonnet obrigatório e mutantes)
Unit: transporte (200, 400/401/403 fatal, 429/5xx/rede/timeout transiente, UA e timeout), máscara, corpo (blocos, preheader), layout (escape de HTML, URL só http/https, snapshot textual sem dado variável), service (outbox cifrado, dedupe, FILA com transporte desligado, estados, tentativas, auditoria). E2E: RLS (outra clínica não vê nem altera), ADMIN x não-ADMIN (403), rotas `no-store`, nenhum conteúdo vaza em listar, reenviar com transporte falso, teste. Mutantes: remover cifra, remover where de clínica, trocar fatal por transiente, deixar passar URL `javascript:`, gravar corpo do Resend em ultimoErro. Um fuso, só arquivos tocados, máquina leve.

## Front (não é desta fase; vai para docs/PROMPT-TELAS.md)
Tela ADMIN "E-mails" (lista mascarada com estado, "Enviar e-mail de teste", "Reenviar pendentes") com o design system v4. Contrato acima.

## Decisões abertas do dono
1. Remetente: reutilizar `no-reply@praxishq.com.br` do rh (domínio raiz já verificado no Resend?) em vez de um subdomínio `envio.`. **Recomendado: reutilizar**, se já está verificado. Dono confirma.
2. Chave do Resend: a mesma do rh ou uma separada para o psi? **Recomendado: chave própria** (revogação independente). A chave nunca passa por chat nem por arquivo do repo.
3. Ver mensagens: só ADMIN da clínica (como no rh). Confirmar.
4. E-mail para paciente (links de termo, passaporte): fora do M1; decisão de produto depois.

## Fora do escopo
Consumidores (24, 47, 48, 65), e-mail para paciente, cron de reenvio (fica o botão), webhooks de entrega/bounce do Resend, templates por clínica.
