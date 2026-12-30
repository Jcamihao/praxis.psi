# Ficha de Evolução (item 82) — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (regra do dono: dev no modelo barato disponível → revisor no modelo forte com mutantes → conferência do orquestrador; UM subagente por vez). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** cartão "à vista" na ficha do paciente (resumo da última EVOLUCAO aprovada + itens em aberto) e gestão de combinados/pendências cifrados, imutáveis no texto, com conclusão só um sentido.

**Architecture:** tabela nova `Pendencia` (RLS FORCE, texto cifrado por clínica com AAD próprio, grants `UPDATE` só em `estado`/`concluidoEm`, trigger de transição, sem DELETE do app); módulo `src/ficha/` no backend com a leitura `panorama` (reaproveita `Documento` lendo) e as rotas de escrita; LGPD no padrão passaporte (exportação decifrada + anonimização por função irmã em migração nova). Front NÃO é feito aqui: contrato vai para o bloco 82 de `docs/PROMPT-TELAS.md`.

**Tech Stack:** NestJS 11, Prisma 6 (Postgres 16), Jest (unit + e2e), sem dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-29-ficha-evolucao-design.md` (ler antes de qualquer task; conflitos resolvem contra o spec)

**Padrão-modelo (ler antes da Task 1):**
- `backend/prisma/migrations/20261224120000_passaporte/migration.sql` (RLS/grants/policies com `NULLIF(current_setting(...))`), `20261228120000_retornos/migration.sql` (a mais recente, gatilho compartilhado incluso) e o trigger `paciente_excluido_barreira_insert` em `20261110120000_anonimizar_paciente/migration.sql`
- `backend/src/passaporte/passaporte-publico.service.ts` (cifragem por campo com AAD) e `backend/src/pacientes/pacientes.service.ts` (exigirPaciente, decifragem fail-closed, exportar)
- `backend/src/retornos/` (módulo pequeno mais recente: controller+service+dto+specs)

## Global Constraints

- Banco de dev: `docker compose up -d` na raiz (Postgres 16, `127.0.0.1:5436`, roles `praxis_*`). Migrations só com `DATABASE_URL_OWNER=postgresql://praxis_owner:praxis_owner@localhost:5436/praxis_psi npx prisma migrate deploy`. NUNCA `migrate reset`, `db push --force-reset`, `--shadow-database-url`, `down -v`.
- Tabela nova: `clinicaId`/`psicologoId`, FK composta ao `Paciente` incluindo o dono (`onDelete Restrict`), RLS ENABLE+FORCE, `REVOKE ALL` antes de grants mínimos, policies com os DOIS `NULLIF(current_setting('app.current_*', true), '')`, owner gated por `app.limpeza_de_teste = '1'` (nunca `'on'`), `set_config` só via `tenant-prisma.service.ts`.
- Cifragem: `CriptografiaService` + AAD `aadDe('Pendencia', 'textoCifrado', linha.id, linha.psicologoId)`; rótulo HKDF congelado; falha de decifragem = erro (fail-closed), nunca texto parcial; NUNCA logged.
- Datas: `relogio` compartilhado (`src/comum/relogio.ts`), data pura em meia-noite UTC, comparação por dia (mesma régua de Retornos).
- Auditoria na MESMA transação via `AuditoriaService.registrar`; ações novas `CRIOU_PENDENCIA`, `CONCLUIU_PENDENCIA` na allowlist; sem conteúdo em log/auditoria.
- 404 idêntico para inexistente/alheio/já-concluído; sem `@PermiteSenhaProvisoria`; nenhuma rota pública.
- Commits em português, um por task, `git add` com caminhos explícitos, sem `--amend`/`reset`/`rebase`. `graphify update .` antes de cada commit (nunca dois em paralelo).
- Gates por task: `backend/`: `npm run build`, `npm run lint`, `npm run format:check`, `npm test`, e2e da task via `npx jest --config ./test/jest-e2e.json <nome>`; suítes com `TRUNCATE`/DDL vão para o grupo serial.
- Baseline conhecido: unit `criptografia.module.spec.ts` "sem PRAXIS_MASTER_KEY" falha pré-existente — única falha permitida.

## Review Focus

1. **Imutabilidade do texto** (Task 1): grant `UPDATE` SÓ em (`estado`,`concluidoEm`); trigger barra qualquer transição que não seja `ABERTO → CONCLUIDO` com `concluidoEm` preenchido; teste nega UPDATE em `textoCifrado` direto no banco.
2. **404 sem oráculo** (Task 2): inexistente, de colega e JÁ CONCLUÍDA produzem o MESMO corpo 404 — testar os três com igualdade de corpo, não só status.
3. **Corte de 600 no limite de palavra** (Task 3): texto de 599 → inteiro; palavra que cruza 600 → corta antes; sem reticências; decifragem falha = erro.
4. **`ultimaEvolucao` correta** (Task 3): só `EVOLUCAO` + `APROVADO`; ordem `dataSessao` desc com empate por `atualizadoEm` desc; RASCUNHO e ANAMNESE nunca; sem evolução → `null`.
5. **AAD consistente escrita↔leitura** (Tasks 2-3): panorama e listagem decifram com `aadDe('Pendencia','textoCifrado',linha.id,linha.psicologoId)` EXATAMENTE como a escrita cifrou; prova unit com AAD-swap lançando.

---

## Task 1: Migration — tabela `Pendencia` com RLS, cifragem-permitida e triggers

**Files:**
- Modify: `backend/prisma/schema.prisma` (model `Pendencia`; relação em `Paciente`)
- Create: `backend/prisma/migrations/20261229120000_ficha_evolucao/migration.sql`
- Test: `backend/test/ficha-rls.e2e-spec.ts` (grupo paralelo, cleanup `apagarClinicas`, sem `TRUNCATE`)
- Modify: `backend/test/acesso-owner.ts` (deletar `Pendencia` antes de `Paciente`)

**Interfaces:**
- Produz: `Pendencia(id TEXT PK, clinicaId, psicologoId, pacienteId, tipo, textoCifrado, dataAlvo TIMESTAMP(3) NULL, estado TEXT DEFAULT 'ABERTO', concluidoEm TIMESTAMP(3) NULL, criadoEm)`; índice `(clinicaId, psicologoId, pacienteId, estado, criadoEm)`; FK composta RESTRICT; UNIQUE `(id, psicologoId, clinicaId)` no padrão dos irmãos.

**Migration (espelhar `20261228120000_retornos` linha a linha onde aplicar):**
- `REVOKE ALL` + `GRANT SELECT, INSERT, UPDATE ("estado","concluidoEm"), DELETE` — DELETE SÓ ao dono com flag de teste; ao `praxis_app` **sem DELETE**.
- RLS ENABLE+FORCE; policies: `pendencia_select_proprio`, `_insert_proprio`, `_update_estado_proprio` (WITH CHECK + USING conferindo `estado='ABERTO'` na OLD), dono `select/update` gated `app.limpeza_de_teste='1'`.
- Trigger `pendencia_estado_transicao`: só deixa `ABERTO→CONCLUIDO` com `concluidoEm` preenchido; qualquer outra mudança de `estado` → RAISE; e `concluidoEm` não muda fora da transição.
- Trigger compartilhada `paciente_excluido_barreira_insert` (copiar anexo dos irmãos).
- CHECKs: `tipo IN ('COMBINADO','PENDENCIA')`, `estado IN ('ABERTO','CONCLUIDO')`, coerência `estado='CONCLUIDO' <=> concluidoEm IS NOT NULL`.

- [ ] **Step 1:** escrever `ficha-rls.e2e-spec.ts` (espera fail): sem contexto `set_config` = 0 linhas; B não lê/insere/atualiza linha do paciente de A; UPDATE em `textoCifrado` negado por grant (erro de permissão, não policy); UPDATE de `outro campo` (ex.: `tipo`) negado; transição válida ok; `CONCLUIDO→ABERTO` barrado pela trigger; `ABERTO→CONCLUIDO` sem `concluidoEm` barrado; DELETE pelo app negado, pelo dono com flag `'1'` ok e sem flag negado; CHECK de `tipo`/`estado`/coerência; inserção em paciente anonimizado barrada (molde `anonimizacao-paciente-rls`); `pg_class.relforcerowsecurity='t'`.
- [ ] **Step 2:** `npx jest --config ./test/jest-e2e.json ficha-rls` → FAIL.
- [ ] **Step 3:** schema + migration; `npx prisma generate`; `migrate deploy`.
- [ ] **Step 4:** e2e → PASS.
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(ficha): tabela de combinados e pendencias com RLS e imutabilidade`.

## Task 2: Escrita — criar, concluir, listar

**Files:**
- Create: `backend/src/ficha/ficha.module.ts`, `ficha.service.ts`, `ficha.controller.ts`, `ficha.dto.ts`
- Modify: `backend/src/app.module.ts`; `backend/src/auditoria/auditoria.service.ts` (ações `CRIOU_PENDENCIA`, `CONCLUIU_PENDENCIA`; recurso `Pendencias`)
- Test: `backend/src/ficha/ficha.service.spec.ts` (unit) + `backend/test/ficha.e2e-spec.ts`

**Interfaces:**
- Consumes: Task 1; `TenantPrismaService.runComoUsuario`; `AuditoriaService`; `relogio`; `exigirPaciente` (mesmo corpo 404 de pacientes).
- Produz (Task 3 consome):
  - `FichaService.criar(user, pacienteId, dto): Promise<{ id, tipo, estado: 'ABERTO' }>` — exige paciente, valida `texto` 3–1000 pós-trim, `dataAlvo` data pura na janela ±2 anos por dia (UTC meia-noite no INSERT), cifra com AAD próprio, INSERT `id=randomUUID()`, audit na tx.
  - `FichaService.concluir(user, pacienteId, id): Promise<{ id, estado: 'CONCLUIDO', concluidoEm }>` — UPDATE condicional `WHERE ... estado='ABERTO'`; 0 linhas → 404 `Pendencia nao encontrada`; audit.
  - `FichaService.listar(user, pacienteId, filtro)` — abertas primeiro (dataAlvo asc NULLS LAST, criadoEm asc), concluídas por `concluidoEm` desc; teto 100; decifra com AAD da linha.
  - Rotas: `POST /pacientes/:pacienteId/pendencias` (201), `POST .../pendencias/:id/concluir` (200), `GET .../pendencias?estado=` (200).

- [ ] **Step 1:** unit specs (fail) — payloads exatos (INSERT com `textoCifrado` cifrado, texto cru NUNCA no payload; UPDATE condicional), validações (2/3/1000/1001 chars, trim vazio, dataAlvo inválida/futura+2anos/datacomhora), AAD-swap com `CriptografiaService` real (troca de id lança), audits `recursoId`-only.
- [ ] **Step 2:** `npm test -- ficha` → FAIL.
- [ ] **Step 3:** implementar service/dto/controller/module + app.module + auditoria.
- [ ] **Step 4:** e2e (fail→pass): criar→201 e lista mostra; concluir→200 e `?estado=CONCLUIDAS` mostra; concluir de novo → 404 IGUAL (corpo) ao inexistente e ao de colega; criar no paciente de B → 404 único; 400 sem eco do texto; senha provisória → 403; auditoria sem texto; log varrido (molde passaporte) sem o texto.
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(ficha): criacao e conclusao de combinados e pendencias`.

## Task 3: Panorama — `GET /pacientes/:pacienteId/panorama`

**Files:**
- Modify: `backend/src/ficha/ficha.service.ts`, `ficha.controller.ts`
- Test: unit + e2e nos mesmos arquivos da Task 2

**Interfaces:**
- Produz: `FichaService.panorama(user, pacienteId): Promise<{ ultimaEvolucao: { id, dataSessao, trecho, atualizadoEm } | null, pendenciasAbertas: [{ id, tipo, texto, dataAlvo, criadoEm }] }>` — uma query para o Documento candidato (`tipo='EVOLUCAO'`, `status='APROVADO'`, ordem `dataSessao` desc NULLS LAST, `atualizadoEm` desc, take 1), decifra, corta 600 no último limite de palavra; abertas = mesmo `listar` com filtro e teto 50.
- Helper puro exportado `cortarPorPalavra(texto: string, limite = 600): string` (sem reticências, sem cortar palavra; texto ≤600 → intacto).

- [ ] **Step 1:** unit + e2e (fail): `ultimaEvolucao` é a APROVADA mais recente por dataSessao (RASCUNHO/ANAMNESE ignorados; sem evolução → null); corte 599/600/601 e palavra cruzando o limite; panorama mostra abertas na ordem certa e NUNCA as concluídas; AAD ok (round-trip real); 404 paciente alheio/idêntico; sem auditoria na leitura.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar → PASS.
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(ficha): panorama da ficha com resumo da ultima evolucao`.

## Task 4: LGPD, docs e fechamento (mutantes e merge ficam com o coordenador)

**Files:**
- Modify: `backend/src/pacientes/pacientes.service.ts` (exportação: `pendencias` decifradas, mesmo regime fail-closed e teto do passaporte), `backend/prisma/migrations/20261230120000_ficha_lgpd/migration.sql` (função irmã `anonimizar_pendencia` no padrão `anonimizar_passaporte` + wiring na tx de `excluir` via service — conferir onde `anonimizar_passaporte` é chamada e fazer igual), `docs/PROMPT-TELAS.md` (bloco 82), `docs/FEATURES.md` (item 82 `[x]` só com tudo verde), `docs/HANDOFF.md` (Branch de trabalho, Estado, Onde parou, riscar 82)
- Modify: `docs/SEGURANCA-AFIRMACOES.md` + `frontend/src/app/seguranca/seguranca.conteudo.ts` (afirmação nova: pendências/combinados cifrados, exportados decifrados, zerados na exclusão — paridade verde)
- Test: estender e2es existentes de exportar/excluir

- [ ] **Step 1:** estender e2e de exportação (fail): JSON tem `pendencias` decifradas com tipo/data; exclusão: texto vira tombstone (padrão passaporte), estado/datas preservados, POST novo 404.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar export + função irmã + wiring; rodar → PASS.
- [ ] **Step 4:** docs: bloco 82 com contrato VERIFICADO (rotas/corpos/erros/tetos/corte 600), FEATURES `[x]`, HANDOFF (branch, Estado, Onde parou), paridade `/seguranca`.
- [ ] **Step 5:** gates completos (unit + `npm run test:e2e` paralelo E serial + scan + paridade front com `CHROME_BIN` do cache) e `graphify update .`; commits `feat(ficha): exportacao e anonimizacao de pendencias na LGPD` e `docs(ficha): contrato no PROMPT-TELAS e estado no HANDOFF`.

## Tarefas finais do coordenador (não são de subagente dev)

Revisão da branch inteira com os mutantes do spec §6 (remover FORCE RLS; trocar coluna do AAD no trecho; grant UPDATE em `textoCifrado`; transição `CONCLUIDO→ABERTO` liberada; corte por byte sem limite de palavra; concluir sem `estado='ABERTO'` no WHERE), drift de migrations, depois merge `--no-ff` na `develop`, testes lá, push, apagar a branch.
