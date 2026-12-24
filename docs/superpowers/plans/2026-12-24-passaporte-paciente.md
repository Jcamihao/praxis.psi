# Passaporte do Paciente (item 80) — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (regra do dono: dev Haiku → revisor Sonnet com mutantes → conferência do orquestrador; UM subagente por vez). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** link de uso único que o paciente preenche no celular (triagem pré-sessão fixa), com respostas cifradas por clínica, append-only, lidas pelo psicólogo na ficha.

**Architecture:** módulo `src/passaporte/` no backend espelhando `src/convite-consentimento/` (token de 256 bits com só hash no banco, rotas públicas sem login via `TenantPrismaService`, RLS ENABLE+FORCE por psicólogo dono, append-only com trigger). Front NÃO é feito aqui: o contrato vai para o bloco 80 de `docs/PROMPT-TELAS.md`.

**Tech Stack:** NestJS 11, Prisma 6 (Postgres 16), Jest (unit + e2e), sem dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-24-passaporte-paciente-design.md` (ler antes de qualquer task; o plano argumenta a partir dele)

**Padrão-modelo (ler antes da Task 1, é o espelho de tudo):**
- `backend/src/convite-consentimento/` (arquivos inteiros, ~1,3 mil linhas)
- `backend/prisma/migrations/20261107120000_convite_consentimento/migration.sql`
- `backend/test/convite-consentimento.e2e-spec.ts`
- `docs/ACESSO.md`

## Global Constraints

- Banco de dev: Docker na porta 5436 (`docker compose up -d`); migrations só como `DATABASE_URL_OWNER=postgresql://praxis_owner:praxis_owner@localhost:5436/praxis_psi npx prisma migrate deploy`. NUNCA `migrate reset`, `db push --force-reset` nem `--shadow-database-url` apontando para `praxis_psi`.
- Tabela nova: cols `clinicaId`/`psicologoId`, FK composta incluindo o dono, RLS ENABLE+FORCE, grants mínimos por coluna, policies separadas por operação (padrão `docs/ACESSO.md`).
- `set_config` só existe em `backend/src/prisma/tenant-prisma.service.ts`. Criptografia: `CriptografiaService.cifrar/decifrar(clinicaId, texto, aad)` com `aadDe(tabela, coluna, id, psicologoId)` de `src/criptografia/criptografia.service.ts`; `id` gerado no app ANTES do INSERT; colunas `*Cifrado` nunca saem por rota.
- Auditoria na MESMA transação, via `AuditoriaService.registrar(tx, dono, acao, recurso, recursoId)` — NUNCA conteúdo, token ou nome no log/auditoria.
- Erro 404 idêntico para inexistente e alheio; `LINK_INVALIDO` (`'Link invalido ou expirado'`) é o corpo único de todo "não vale".
- Nenhuma rota nova com `@PermiteSenhaProvisoria()`. Rotas públicas usam `@Publico()` + throttler próprio + headers `no-store`/`no-referrer`.
- Commits em português, um por task, `git add <caminho>` explícito (nunca `-A`), sem `--amend`/`reset`/`rebase`.
- Antes de cada commit: `graphify update .` (nunca dois em paralelo). Gates de cada task: `backend/`: `npm run build`, `npm run lint`, `npm run format:check`, `npm test`, e2e da task; suíte que faz `TRUNCATE`/DDL vai para `test/jest-e2e-serial.json`.
- Item de segurança (token público + criptografia + RLS): revisor Sonnet obrigatório com mutantes (lista na Task 6).

## Review Focus

Falhas que os testes das tasks precisam fixar (cada linha ganha teste na task indicada):

1. **Dois POSTs simultâneos no mesmo token** → exatamente UMA resposta gravada; o perdedor recebe o mesmo `404` genérico, nunca 500 (Task 3).
2. **Token fora do formato** (vazio, `..`, 42/44 chars, UTF-8) → `404` genérico sem calcular hash nem tocar o banco (Task 3).
3. **Notas fora de 0–10 ou não inteiras, texto > 2 000 chars** → `400` de validação sem ecoar o texto recebido na resposta nem no log (Task 3).
4. **Cifrado copiado de outra linha/paciente** → leitura falha (AAD muda por linha); nunca decifra dado de outro paciente (Task 4).
5. **`expiraEm` já passou mas `estado` segue `PENDENTE`** → o fluxo público lê como morto (404), sem gravar nada (Task 3).

---

## Task 1: Tabelas, RLS, triggers e `runPassaporte`

**Files:**
- Modify: `backend/prisma/schema.prisma` (models `PassaporteConvite`, `PassaporteResposta` ao lado de `ConviteConsentimento`)
- Create: `backend/prisma/migrations/20261224120000_passaporte/migration.sql`
- Modify: `backend/src/prisma/tenant-prisma.service.ts` (novo método `runPassaporte`, espelho de `runConvite` em L54-90, GUC `app.passaporte_hash`)
- Test: `backend/test/passaporte-rls.e2e-spec.ts` (grupo paralelo; limpeza via `apagarClinicas` de `test/acesso-owner.ts`, sem `TRUNCATE`)

**Interfaces:**
- Produz: tabelas + policies; `TenantPrismaService.runPassaporte<T>(tokenHash: string, fn: (tx, assumirDono) => Promise<T>): Promise<T>` com o mesmo contrato de `runConvite` (rejeita hash fora de `^[0-9a-f]{64}$`; sets `app.passaporte_hash`, `assumirDono` sets os dois `app.current_*`).

**Migration (espelhar o SQL de 20261107120000 linha a linha):**
- `PassaporteConvite`: cols id/clinicaId/psicologoId/pacienteId/tokenHash/estado/`expiraEm`/`criadoEm`/`usadoEm`; CHECK `estado IN ('PENDENTE','USADO','CANCELADO')`; CHECK `(estado='PENDENTE') = (usadoEm IS NULL)`; CHECK `tokenHash ~ '^[0-9a-f]{64}$'`; unique `tokenHash`; unique `(id,pacienteId,psicologoId,clinicaId)`; índice `(clinicaId,psicologoId,pacienteId,criadoEm)`; **unique parcial** `(pacienteId,psicologoId) WHERE estado='PENDENTE'`; FK composta a Paciente `onDelete Restrict`.
- Grants `praxis_app`: SELECT, INSERT + UPDATE(`estado`,`usadoEm`) apenas. Sem DELETE.
- Policies do convite: `passaporte_convite_select_proprio`, `_insert_proprio` (WITH CHECK estado='PENDENTE'), `_cancelar_proprio` (USING PENDENTE → WITH CHECK CANCELADO) — todas com os dois `NULLIF(current_setting(...))`; público: `passaporte_convite_por_token_select` e `_por_token_update` (USING hash+PENDENTE → WITH CHECK hash+estado='USADO'); dono: `_dono_select`/`_dono_update`/`_dono_delete TO praxis_owner` com flag `app.limpeza_de_teste` no delete, como nas tabelas atuais.
- `PassaporteResposta`: cols id/clinicaId/psicologoId/pacienteId/conviteId + 5 `*Cifrado TEXT NOT NULL` (`comoEstaCifrado`,`sonoCifrado`,`apetiteCifrado`,`trazerCifrado`,`semanaCifrado`) + `respondidoEm TIMESTAMP(3) NOT NULL`; CHECK de formato nos cifrados igual ao de `Documento.conteudoCifrado` (ler a migration do documento); unique `(conviteId,pacienteId,psicologoId)`; unique `(id,pacienteId,psicologoId,clinicaId)`; FK composta a `PassaporteConvite` (usa o unique de 4 cols) `onDelete Restrict`.
- Grants `praxis_app` na resposta: apenas SELECT, INSERT.
- Policies da resposta: SELECT `psicologo_proprio` (os dois GUCs current_*); INSERT só `AS RESTRICTIVE` combinada com uma policy de inserção por hash, no padrão `consentimento_origem_paciente` do convite: `WITH CHECK (EXISTS (SELECT 1 FROM "PassaporteConvite" c WHERE c."id" = "conviteId" AND c."tokenHash" = NULLIF(current_setting('app.passaporte_hash', true), '') AND c."estado" = 'USADO'))` — ou seja, resposta só nasce no fluxo público, depois do convite virar USADO; o psicólogo logado NÃO tem policy de INSERT.
- Trigger `passaporte_resposta_barreira` barra UPDATE e DELETE de TODOS os papéis, com o desvio `app.limpeza_de_teste = 'on'` só para DELETE pelo dono — espelho exata do trigger de `Documento` (ler a migration onde ele nasce).
- Owner policies da resposta no mesmo padrão das demais append-only.

- [ ] **Step 1:** escrever `passaporte-rls.e2e-spec.ts` com estes casos (espera falhar — tabelas não existem):
  1. leitura das duas tabelas **sem** contexto (`praxis_app` sem set_config) = 0 linhas;
  2. psicólogo B (contexto B) não vê convite/resposta de A (0 linhas) e INSERT de B apontando para paciente de A falha (policy/FK);
  3. `runPassaporte(hash)` enxerga exatamente o convite daquele hash; hash errado = 0 linhas; hash fora do hex-64 = rejeição antes de tocar o banco;
  4. UPDATE e DELETE em `PassaporteResposta` falham para `praxis_app` E para `praxis_owner` sem a flag `app.limpeza_de_teste`; DELETE do dono COM a flag passa;
  5. segundo convite PENDENTE para o mesmo paciente → erro `P2002` (unique parcial);
  6. CHECK: `estado='PENDENTE'` com `usadoEm` preenchido é recusado; `tokenHash` não-hex é recusado.
- [ ] **Step 2:** rodar `npx jest --config ./test/jest-e2e.json passaporte-rls` → FAIL.
- [ ] **Step 3:** escrever os models no `schema.prisma` (espelho `ConviteConsentimento` + relações em `Paciente`), o `migration.sql`, `runPassaporte` no tenant service; `npx prisma generate` + `migrate deploy` no banco de dev.
- [ ] **Step 4:** rodar o e2e da task → PASS (e o `papeis.e2e-spec.ts` continua verde, pois o tenant service mudou).
- [ ] **Step 5:** gates (`build`, `lint`, `format:check`, `npm test`) + `graphify update .` + commit `feat(passaporte): tabelas de passaporte com RLS, triggers e contexto de token`.

## Task 2: Rotas do psicólogo — criar e cancelar convite

**Files:**
- Create: `backend/src/passaporte/passaporte.module.ts`, `passaporte.service.ts`, `passaporte.controller.ts`
- Modify: `backend/src/app.module.ts` (importar `PassaporteModule`); `backend/src/auditoria/auditoria.service.ts` (ações `ENVIOU_PASSAPORTE`, `CANCELOU_PASSAPORTE`, recurso `Passaporte`, no lugar onde as ações atuais são listadas)
- Test: `backend/src/passaporte/passaporte.service.spec.ts` (unit, mocks como `convite-consentimento.service.spec.ts`) + casos e2e novos em `backend/test/passaporte.e2e-spec.ts`

**Interfaces:**
- Consumes: Task 1 (tabelas, `runPassaporte`); `gerarToken/hashToken/LINK_INVALIDO/TokenPipe` de `src/convite-consentimento/convite.token.ts` (importar de lá, não duplicar); `CONVITE_CONFIG`/`lerConfigConvite` de `src/convite-consentimento/convite.config.ts` (mesmo `PRAXIS_APP_URL`; provider `@Inject(CONVITE_CONFIG)` recriado no módulo novo, como no módulo convite).
- Produz (Task 3 e 4 consomem):
  - `PassaporteService.criar(user: UsuarioAutenticado, pacienteId: string): Promise<{ id: string; link: string; expiraEm: string }>` — `link = ${appUrl}/passaporte/${token}`
  - `PassaporteService.cancelar(user, pacienteId, id): Promise<{ id: string; estado: 'CANCELADO' }>`
  - Controller `@Controller('pacientes/:pacienteId/passaportes')`: `POST /` (201), `POST :id/cancelar` (200). O `GET /` chega na Task 4.

**Comportamento (espelho `ConviteConsentimentoService.criar/cancelar`):**
- `criar`: em `runComoUsuario`, exige paciente do dono (404 `NAO_ENCONTRADO` idêntico), cancela PENDENTE com UPDATE condicional (`count!==1` → `CONVITE_MUDOU`), INSERT do convite (`expiraEm = agora + 7d`, `PRAZO_MS` espelhado), auditoria `CANCELOU_PASSAPORTE` (se houve) + `ENVIOU_PASSAPORTE`, retorna o link — token nunca auditado/logado.
- `cancelar`: UPDATE condicional PENDENTE→CANCELADO pelo id; 0 linhas = 404 idêntico.

- [ ] **Step 1:** unit specs (esperar fail): criar retorna `{id, link, expiraEm}` com link `${appUrl}/passaporte/<token-43>`; cria CANCELADO no pendente anterior e audita as duas ações; paciente alheio → 404; corrida (UPDATE condicional devolve 0) → `ConflictException`.
- [ ] **Step 2:** `npm test -- passaporte` → FAIL.
- [ ] **Step 3:** implementar service/controller/module + ações de auditoria + app.module.
- [ ] **Step 4:** `npm test -- passaporte` → PASS; implementar e rodar os casos e2e: 201 com link válido; segundo criar cancela o 1º (checar no banco via `apagarClinicas`-safe read do próprio e2e); `GET /pacientes/:id/convites-consentimento` não é afetado; psicólogo B cria para paciente de A → 404 idêntico ao inexistente; senha provisória → 403 (padrão dos e2es de rota clínica); resposta NUNCA contém `tokenHash`.
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(passaporte): psicologo cria e cancela convite por link`.

## Task 3: Rotas públicas — abrir e responder (fluxo do paciente)

**Files:**
- Create: `backend/src/passaporte/passaporte-publico.controller.ts`, `passaporte-publico.service.ts`, `passaporte.dto.ts`
- Modify: `backend/src/limite-tentativas/limite-tentativas.guard.ts` (`export const LimitePassaportePublico = () => limite('passaporte-publico');` com os mesmos limites de `consentimento-publico`); `backend/src/comum/` (extrair `CabecalhosPrivadosGuard` de `consentimento-publico.controller.ts` para `cabecalhos-privados.guard.ts` e importar nos dois controladores — comportamento idêntico, sem mudança de teste); `backend/src/passaporte/passaporte.module.ts` (controller público + provider)
- Test: `backend/src/passaporte/passaporte-publico.service.spec.ts` + casos e2e em `backend/test/passaporte.e2e-spec.ts`

**Interfaces:**
- Consumes: Task 1 (tabelas, `runPassaporte`, policies de hash), Task 2 (convite criado pelo psicólogo), `CriptografiaService` + `aadDe`, `relogio`.
- Produz:
  - `@Publico()` `@Controller('publico/passaporte')` com `GET :token` (`TokenPipe`) e `@HttpCode(201) POST :token`, ambos com `@LimitePassaportePublico()` e o guard de headers.
  - `GET` → `200 { clinica, psicologo, expiraEm }` | `404 { message: LINK_INVALIDO }` (inexistente, usado, cancelado, **expirado lido por `expiraEm > agora`**, psicólogo desativado — todos idênticos, sem gravar nada).
  - `POST :token` corpo `PassaporteResponderDto { comoEsta: number; sono: number; apetite: number; trazer?: string; semana?: string }` com `@IsInt @Min(0) @Max(10)` e `@MaxLength(2000)`; `201 { ok: true }` | `404 LINK_INVALIDO` | `400` (validação; a mensagem do 400 nunca ecoa o texto recebido).
  - `PassaportePublicoService.abrir(token)` / `.responder(token, dto)`; ordem fixa dentro de `runPassaporte`: (1) UPDATE condicional hash+PENDENTE+dentro do prazo → `USADO` + `usadoEm` (0 linhas = 404), (2) `psicologoAtivo` (espelho do serviço do convite), (3) INSERT da resposta com `id = randomUUID()` gerado no app e os 5 campos via `cifrar(clinicaId, texto, aadDe('PassaporteResposta', <coluna>, id, psicologoId))` — notas viram `String(n)` antes de cifrar, `trazer/semana` ausentes cifram string vazia, (4) auditoria `PACIENTE_RESPONDEU_PASSAPORTE`, recurso `Passaporte`, `recursoId = pacienteId`.

- [ ] **Step 1:** unit specs (fail): abrir válido devolve `{clinica, psicologo, expiraEm}`; cada motivo de morte devolve o mesmo `NotFoundException(LINK_INVALIDO)`; responder cifra 5 campos com AAD por coluna e grava convite USADO condicional primeiro (assert de ordem); DTO recusa 11, -1, 1.5, 'abc', texto 2001.
- [ ] **Step 2:** `npm test -- passaporte-publico` → FAIL.
- [ ] **Step 3:** implementar controller/service/dto + limite novo + extração do guard.
- [ ] **Step 4:** e2e (fail→pass): fluxo completo criar→GET→POST 201→GET vira 404; segundo POST = mesmo 404; **Review Focus 1**: dois POSTs concorrentes (`Promise.all`) → um 201, outro 404, contagem no banco = 1; **Review Focus 2**: `GET /publico/passaporte/abc` e `.../` + `..` → 404 com o mesmo corpo, sem query no banco (assert com `app.passaporte_hash` nunca setado); **Review Focus 5**: convite vencido → GET/POST 404 (inserir a linha ja vencida direto em SQL como `praxis_owner`, INSERT com `expiraEm` no passado — o trigger do convite barra UPDATE de `expiraEm`, então nada de UPDATE); headers `Cache-Control: no-store` e `Referrer-Policy: no-referrer` no 200 e no 404; respostas do POST nunca contêm o texto enviado.
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(passaporte): fluxo publico de resposta com criptografia por campo`.

## Task 4: Listar respostas decifradas na ficha

**Files:**
- Modify: `backend/src/passaporte/passaporte.service.ts` (método `listar`), `passaporte.controller.ts` (`GET /`)
- Test: unit em `passaporte.service.spec.ts` + e2e em `test/passaporte.e2e-spec.ts`

**Interfaces:**
- Consumes: Task 1–3.
- Produz: `PassaporteService.listar(user, pacienteId): Promise<Array<{ id: string; respondidoEm: string; comoEsta: number; sono: number; apetite: number; trazer: string; semana: string }>>` — `runComoUsuario`, join resposta↔convite `USADO`, `criadoEm`/`respondidoEm` recentes primeiro, `take 20`; decifra os 5 campos com o AAD de cada coluna; notas voltam como `number`.

- [ ] **Step 1:** unit + e2e (fail): e2e do fluxo completo termina com `GET` devolvendo a resposta decifrada com as notas como números e `trazer`/`semana` vazios quando ausentes; ADMIN da mesma clínica NÃO vê resposta de colega (política `psicologo_proprio` — 404/vazio como o prontuário hoje, conferir `docs/ACESSO.md`); psicólogo A em paciente de B → 404 idêntico; corpo NUNCA tem chave terminada em `Cifrado`; **Review Focus 4**: o cifrado de um campo, decifrado com o AAD de OUTRA linha (mesma clínica, outro id), falha — provar no unit chamando `decifrar` com o AAD trocado e, se a policy de dono permitir INSERT na tabela, também por linha forjada lida pelo `GET` (que deve dar erro, nunca texto errado).
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar → PASS.
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(passaporte): ficha lista respostas decifradas do passaporte`.

## Task 5: LGPD (exportar + anonimizar), limpeza de teste e página /seguranca

**Files:**
- Modify: `backend/src/pacientes/pacientes.service.ts` (exportação: array `passaportes` com as respostas decifradas + convites sem conteúdo; exclusão: tratar as tabelas novas no fluxo que chama a função SQL `anonimizar_paciente` — LER `prisma/migrations/20261110120000_anonimizar_paciente/migration.sql` e o de 20261111120000 e espelhar o tratamento de `Documento`/`ConviteConsentimento`), migration nova `20261224130000_passaporte_lgpd/migration.sql` se `anonimizar_paciente` for SQL (provável)
- Modify: `backend/test/acesso-owner.ts` (`apagarClinicas`: apagar `PassaporteResposta` antes de `PassaporteConvite`, com a flag de limpeza)
- Modify: `frontend/src/app/seguranca/seguranca.conteudo.ts` + `docs/SEGURANCA-AFIRMACOES.md` (manutenção obrigatória da página: "o que é cifrado" passa a incluir respostas de passaporte; texto só, sem tela nova)
- Test: casos e2e em `test/` de exportação/exclusão já existentes para paciente (provar onde vivem; estender, não recriar)

- [ ] **Step 1:** estender os e2es de exportar/excluir (fail): exportado contém `passaportes` decifrados com data; após excluir, nenhuma resposta decifrável associada ao paciente resta (mesmo critério usado para `Documento` no teste atual); trilha de consentimento intacta.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar SQL/service/acesso-owner/textos de segurança.
- [ ] **Step 4:** rodar → PASS (incluindo `npm run test:e2e` completo, grupo serial se houver `TRUNCATE`).
- [ ] **Step 5:** gates back E front (`npm test` do front confere a paridade `/seguranca` × evidências; `CHROME_BIN=/home/caminhao/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`) + `graphify update .` + commit `feat(passaporte): exportacao, anonimizacao e pagina de seguranca cobrem passaporte`.

## Task 6: Contrato no PROMPT-TELAS, docs do projeto, revisão final e merge

**Files:**
- Modify: `docs/PROMPT-TELAS.md` bloco 80 (substituir "Status: NÃO feito" pelo contrato real: as 5 rotas com corpos/respostas/erros exatos, telas e estados, "não mostrar" do spec), `docs/FEATURES.md` (item 80 → `[x]` SÓ após todos os gates), `docs/HANDOFF.md` (seções Estado/Branch/0.1-C, bloco "Branch de trabalho"), `docs/SEGURANCA-AFIRMACOES.md` se ainda faltou linha.

- [ ] **Step 1:** atualizar os quatro docs com o que FOI verificado (nunca com o que foi presumido).
- [ ] **Step 2:** gates completos na branch: back `build`/`lint`/`format:check`/`npm test`/`test:e2e` (paralelo+serial)/`scan:segredos`; front `lint`/`format:check`/`build`/`npm test`/`verificar:csp`.
- [ ] **Step 3:** exercitar o fluxo real uma vez com o backend de pé (curl: criar convite logado → GET público → POST resposta → GET ficha), conferir os 404 idênticos na mão.
- [ ] **Step 4 (revisor Sonnet, obrigatório):** diff completo `develop..HEAD`; mutantes: remover `FORCE ROW LEVEL SECURITY` da resposta; remover o UPDATE condicional do `responder`; trocar o `aadDe` de uma coluna; logar o corpo do POST público; remover o CHECK do tokenHash; trocar 404 por erro distinguível no fluxo público. Cada mutante DERRUBA um teste; os que sobreviverem viram teste novo no mesmo commit do revisor.
- [ ] **Step 5:** `ponytail-review` no diff; `graphify update .`; commit dos docs; merge `--no-ff` na `develop`, testes de novo na `develop`, push `origin develop` (com retry 2/4/8/16 s se 503), apagar `feat/passaporte-paciente` local e remota. `master` NÃO recebe merge (só a pedido do dono).
