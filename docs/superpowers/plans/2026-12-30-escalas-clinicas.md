# Escalas Clínicas (item 83) — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (regra do dono: dev no modelo barato disponível → revisor no modelo forte com mutantes → conferência do orquestrador; UM subagente por vez). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** cadastro de aplicações de PHQ-9/GAD-7 com respostas cifradas, invalidação um-sentido e série cronológica com total/faixa/alerta de autolesão para o gráfico da ficha.

**Architecture:** tabela única `EscalaAplicacao` (RLS FORCE, UPDATE grant só em estado/invalidadoEm, INSERT gated VIGENTE, trigger de transição, conteúdo = 1 coluna cifrada com AAD por linha, total recalculado na leitura); módulo `src/escalas/` no backend; LGPD no padrão da fase (exportação decifrada + função irmã `anonimizar_escala` em migração nova). Front NÃO é feito aqui: contrato vai para o bloco 83 de `docs/PROMPT-TELAS.md`.

**Tech Stack:** NestJS 11, Prisma 6 (Postgres 16), Jest (unit + e2e), sem dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-30-escalas-clinicas-design.md` (ler antes de qualquer task; conflitos resolvem contra o spec — §5 tem as faixas aprovadas pelo dono)

**Padrão-modelo (ler antes da Task 1):**
- `backend/prisma/migrations/20261229120000_ficha_evolucao/migration.sql` + `20261230120000_ficha_insert_aberto/migration.sql` (RLS/grants/trigger de transição/INSERT-gated — o estado da arte desta casa, já corrigido pela revisão)
- `backend/src/ficha/` (módulo mais recente: service+dto+controller+specs com AAD, 404 sem oráculo, auditoria na tx)
- `backend/src/passaporte/passaporte-publico.service.ts` (cifragem por campo com AAD)

## Global Constraints

- Banco de dev: `docker compose up -d` na raiz (Postgres 16, `127.0.0.1:5436`). Migrations só com `DATABASE_URL_OWNER=postgresql://praxis_owner:praxis_owner@localhost:5436/praxis_psi npx prisma migrate deploy`. NUNCA `migrate reset`, `db push --force-reset`, `--shadow-database-url`, `down -v`.
- Tabela nova: FK composta ao `Paciente` com dono RESTRICT, RLS ENABLE+FORCE, `REVOKE ALL` + grants mínimos, policies com os DOIS `NULLIF(current_setting(...))`, owner gated `app.limpeza_de_teste='1'` (nunca `'on'`), `set_config` só via tenant-prisma.
- Cifragem: `aadDe('EscalaAplicacao', 'conteudoCifrado', linha.id, linha.psicologoId)`; falha de decifragem = erro fail-closed; respostas NUNCA em log/auditoria/erro.
- Datas: `relogio` compartilhado; data pura em meia-noite UTC; comparação POR DIA. Relógio congelado dos testes unitários NUNCA em janela bissesta (AGORA=2026-12-27 do ficha.spec serve).
- Auditoria na MESMA transação; ações novas `REGISTROU_ESCALA`, `INVALIDOU_ESCALA`; 404 idêntico inexistente/alheio/já-invalidada; sem `@PermiteSenhaProvisoria`; sem rota pública.
- Commits em português, um por task, caminhos explícitos, sem `--amend`/`reset`/`rebase`. `graphify update .` antes de cada commit (nunca dois em paralelo).
- Gates por task: `backend/`: `npm run build`, `npm run lint`, `npm run format:check`, `npm test`, e2e da task via `npx jest --config ./test/jest-e2e.json <nome>` (grupo paralelo sem TRUNCATE/DDL).
- Baseline conhecido: unit `criptografia.module.spec.ts` "sem PRAXIS_MASTER_KEY" falha pré-existente — única falha permitida.

## Review Focus

1. **INSERT nunca nasce INVALIDADA** (Task 1): cláusula `AND "estado"='VIGENTE' AND "invalidadoEm" IS NULL` na WITH CHECK da policy de INSERT desde a PRIMEIRA migration (não repetir o retrabalho do 82).
2. **Transição um sentido** (Task 1+2): trigger barra `INVALIDADA→*` e `invalidadoEm` fora da transição; grant UPDATE SÓ (`estado`,`invalidadoEm`) — testar permission denied em `conteudoCifrado` como erro de GRANT (42501) distinto de RLS.
3. **Validação das respostas** (Task 2): comprimento exato por instrumento (9/7), inteiros 0–3 (4 e −1 e não-inteiro → 400), 400 SEM eco das respostas.
4. **Total/faixa/alerta** (Tasks 2-3): totais recalculados das respostas lidas (nunca armazenados); faixas nos PONTOS DE VIRADA (PHQ 4/5, 9/10, 14/15, 19/20; GAD 4/5, 9/10, 14/15); `alertaAutolesao` só PHQ-9 e só item 9>0.
5. **Série pronta pro gráfico** (Task 3): asc por `aplicadaEm` (empate `criadoEm` asc), teto 100 MAIS RECENTES devolvidos asc, inválidas incluídas com estado, decifragem fail-closed.

---

## Task 1: Migration — tabela `EscalaAplicacao` com RLS, transição e INSERT-gated

**Files:**
- Modify: `backend/prisma/schema.prisma` (model `EscalaAplicacao`; relação em `Paciente`)
- Create: `backend/prisma/migrations/20270101120000_escalas/migration.sql` (slot depois de `20261231120000_ficha_lgpd`; confirmar com `ls prisma/migrations | tail -3` antes de criar)
- Test: `backend/test/escalas-rls.e2e-spec.ts` (grupo paralelo, cleanup `apagarClinicas`, sem TRUNCATE)
- Modify: `backend/test/acesso-owner.ts` (deletar `EscalaAplicacao` antes de `Paciente`)

**Interfaces:**
- Produz: `EscalaAplicacao(id TEXT PK, clinicaId, psicologoId, pacienteId, instrumento TEXT CHECK PHQ9|GAD7, aplicadaEm TIMESTAMP(3), conteudoCifrado TEXT, estado TEXT DEFAULT 'VIGENTE' CHECK VIGENTE|INVALIDADA, invalidadoEm TIMESTAMP(3) NULL, criadoEm)`; FK composta RESTRICT; UNIQUE `(id, psicologoId, clinicaId)`; índice `(clinicaId, psicologoId, pacienteId, instrumento, aplicadaEm)`.
- SQL espelhando `20261229120000_ficha_evolucao` + a cláusula de INSERT da `20261230120000` JÁ integrada na primeira migration: `REVOKE ALL`; `GRANT SELECT, INSERT` + `GRANT UPDATE ("estado","invalidadoEm")` a praxis_app (sem DELETE); RLS ENABLE+FORCE; policies `escala_aplicacao_select/insert_proprio` (INSERT com `AND "estado"='VIGENTE' AND "invalidadoEm" IS NULL`), `_update_estado_proprio` (USING `estado='VIGENTE'`), dono `select/update` gated `'1'`; trigger `escala_aplicacao_transicao` (só VIGENTE→INVALIDADA com data; barra o resto com ERRCODE check_violation — espelhar a do ficha); trigger compartilhada `paciente_excluido_barreira_insert`; CHECK coerência bicondicional.

- [ ] **Step 1:** escrever `escalas-rls.e2e-spec.ts` (espera fail): sem contexto = 0 linhas; B não lê/insere/atualiza; UPDATE em `conteudoCifrado`/`instrumento`/`aplicadaEm` → permission denied (42501 por GRANT, afirmar que NÃO é erro de RLS — molde ficha-rls:389-396); transição VIGENTE→INVALIDADA com data ok; sem data → erro; INVALIDADA→VIGENTE → erro; invalidadoEm mexido fora da transição → erro; INSERT nascendo INVALIDADA → RLS; INSERT nascendo VIGENTE ok; DELETE app negado, dono sem flag negado, dono flag '1' ok; CHECKs (instrumento 'ASRS' → rejeita; coerência estado/data); INSERT em paciente anonimizado → trigger compartilhada; `relforcerowsecurity='t'`; inventário estrutural (nomes de policies/triggers/CHECKs + cláusula da insert policy via `pg_get_expr` — congelar o texto novo desde já).
- [ ] **Step 2:** `npx jest --config ./test/jest-e2e.json escalas-rls` → FAIL.
- [ ] **Step 3:** schema + migration; `npx prisma generate`; `migrate deploy`.
- [ ] **Step 4:** e2e → PASS.
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(escalas): tabela de aplicacoes de escala com RLS e imutabilidade`.

## Task 2: Escrita — registrar e invalidar aplicação

**Files:**
- Create: `backend/src/escalas/escalas.module.ts`, `escalas.service.ts`, `escalas.controller.ts`, `escalas.dto.ts`
- Modify: `backend/src/app.module.ts`; `backend/src/auditoria/auditoria.service.ts` (ações `REGISTROU_ESCALA`, `INVALIDOU_ESCALA`; recurso `Escalas`)
- Test: `backend/src/escalas/escalas.service.spec.ts` (unit) + `backend/test/escalas.e2e-spec.ts`

**Interfaces:**
- Consumes: Task 1; `TenantPrismaService.runComoUsuario`; `AuditoriaService`; `relogio`; exigirPaciente (mesmo corpo 404).
- Produz (Task 3 consome):
  - constantes exportadas `ESCALAS = { PHQ9: { itens: 9, totalMax: 27, faixas: [[4,'MINIMO'],[9,'LEVE'],[14,'MODERADO'],[19,'MODERADAMENTE_GRAVE'],[27,'GRAVE']], autolesaoItemIndice: 8 }, GAD7: { itens: 7, totalMax: 21, faixas: [[4,'LEVE'],[9,'MODERADO'],[14,'MODERADAMENTE_GRAVE'],[21,'GRAVE']] } }` + `calcularTotal(respostas)`, `faixaDe(instrumento,total)`, `alertaDe(instrumento,respostas)` (funções puras exportadas — unit testáveis).
  - `EscalasService.registrar(user, pacienteId, dto): Promise<{ id, instrumento, aplicadaEm, total, severidade, alertaAutolesao, estado: 'VIGENTE' }>` — exigirPaciente; DTO valida instrumento @IsIn, `aplicadaEm` @Matches AAAA-MM-DD + janela por dia (≤ hoje, ≥ hoje−2anos), respostas `@IsIntArray @Min(0) @Max(3)` + comprimento por instrumento no service (400 fixo sem eco); JSON `{"respostas":[...]}` cifrado com AAD; INSERT id=randomUUID; audit na tx.
  - `EscalasService.invalidar(user, pacienteId, id)` — updateMany condicional `estado='VIGENTE'`; 0 → 404 `Aplicacao de escala nao encontrada`; audit.
  - Rotas: `POST /pacientes/:pacienteId/escalas` (201), `POST /pacientes/:pacienteId/escalas/:id/invalidar` (200).
- [ ] **Step 1:** unit specs (fail): funções puras (faixas em TODOS os viradas, total, alerta: item9=0 false / =1 true / GAD nunca true); payload INSERT exato (conteúdo cru ausente, AAD certo, aplicadaEm meia-noite UTC); invalidar condicional; validações (8/9/10 respostas; valor 4/−1/não-inteiro; data amanhã/−2anos exato/−2anos−1d; corpo com campo extra → 400); AAD-swap com cripto real → lança.
- [ ] **Step 2:** `npm test -- escalas` → FAIL.
- [ ] **Step 3:** implementar service/dto/controller/module + app.module + auditoria.
- [ ] **Step 4:** e2e (fail→pass): registrar PHQ-9 (item 9 = 2) → 201 total 20+ GRAVE alerta true; registrar GAD-7 → faixa certa; invalidar → 200 estado/data; invalidar de novo / de colega / inexistente → MESMO 404 (JSON.stringify 3-way); registrar no paciente de colega → 404 paciente; 400s sem eco; senha provisória → 403 nas 2 rotas; auditorias sem respostas; log varrido sem respostas (molde ficha.e2e).
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(escalas): registro e invalidacao de aplicacoes com pontuacao`.

## Task 3: Série — `GET /pacientes/:pacienteId/escalas`

**Files:**
- Modify: `backend/src/escalas/escalas.service.ts`, `escalas.controller.ts`
- Test: unit + e2e nos mesmos arquivos da Task 2

**Interfaces:**
- Produz: `EscalasService.serie(user, pacienteId, instrumento: 'PHQ9'|'GAD7'|'TODOS')` → `[{ id, instrumento, aplicadaEm, total, severidade, alertaAutolesao, estado, invalidadoEm, criadoEm }]` — findMany com dono+paciente+instrumento (TODOS = sem filtro), `orderBy [{aplicadaEm asc},{criadoEm asc}]`, `take: 100` dos MAIS RECENTES (order desc + take + reverter no JS — nomear no código; NÃO slice pós-asc), decifra por linha AAD da linha (fail-closed), recalcula total/faixa/alerta; datas ISO (`aplicadaEm` como 'YYYY-MM-DD' via `dia()` dos documentos). Sem auditoria.

- [ ] **Step 1:** unit + e2e (fail): série asc com 3 aplicações cruzando PHQ/GAD; inválidas presentes com estado; filtro instrumento; empate de data decidido por criadoEm; teto: 101 aplicações → 100 mais RECENTES (assert que a MAIS ANTIGA ficou fora, e devolvidas asc); decifragem adulterada → 500 sem série parcial; 404 paciente idêntico; keys exatas toEqual; sem auditoria (trilha congelada).
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar → PASS.
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(escalas): serie cronologica para o grafico da ficha`.

## Task 4: LGPD, docs e fechamento (mutantes e merge ficam com o coordenador)

**Files:**
- Modify: `backend/src/pacientes/pacientes.service.ts` (exportação: `escalas` decifradas `[{instrumento, aplicadaEm, respostas, total, severidade, alertaAutolesao, estado, invalidadoEm}]`, regime fail-closed/teto do passaporte, aviso do JSON mentioning escalas), `backend/prisma/migrations/20270102120000_escalas_lgpd/migration.sql` (função irmã `anonimizar_escala` no padrão `anonimizar_pendencia` + policy `escala_aplicacao_anonimizar_update` gated flag), wiring na tx do `excluir` ao lado das irmãs
- Modify: `docs/PROMPT-TELAS.md` (bloco 83: contrato das 3 rotas + **as perguntas literais do PHQ-9 e GAD-7 com as opções 0–3** em PT-BR para o Claude Design — conteúdo livre por licença, spec §2), `docs/FEATURES.md` (83 `[x]` só com tudo verde), `docs/HANDOFF.md` (Branch de trabalho, Estado, Onde parou, riscar 83), `docs/SEGURANCA-AFIRMACOES.md` + `frontend/src/app/seguranca/seguranca.conteudo.ts` (afirmação nova, paridade verde)
- Test: estender e2es existentes de exportar/excluir

- [ ] **Step 1:** estender e2e de exportação (fail): JSON tem `escalas` decifradas com respostas+faixas; exclusão: conteúdo vira tombstone, instrumento/datas/estado preservados, POST novo 404, 'falha no meio' estendido às tabelas novas.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar export + função irmã + wiring; rodar → PASS.
- [ ] **Step 4:** docs (bloco 82→83 com contrato VERIFICADO; perguntas das escalas em PT-BR conferidas contra o PDF oficial phqscreeners.com PHQ-9_Portuguese / GAD-7_Portuguese — baixar e copiar, não traduzir de memória), FEATURES, HANDOFF.
- [ ] **Step 5:** gates completos (unit + `npm run test:e2e` paralelo E serial + scan + paridade front com `CHROME_BIN` do cache) e `graphify update .`; commits `feat(escalas): exportacao e anonimizacao de escalas na LGPD` e `docs(escalas): contrato no PROMPT-TELAS e estado no HANDOFF`.

## Tarefas finais do coordenador (não são de subagente dev)

Revisão da branch inteira com os mutantes do spec §7 (remover FORCE RLS; trocar entrada do AAD na leitura; grant UPDATE em `conteudoCifrado`; transição invertida; INSERT sem cláusula de estado; `alertaAutolesao` sempre false; teto 100 removido; validação 0–3 removida — cada um deve derrubar um teste; **alegações de sobrevivo devem ser re-verificadas pelo coordenador rodando o mutante, precedente do item 82**), drift de migrations, depois merge `--no-ff` na `develop`, testes lá, push, apagar a branch.
