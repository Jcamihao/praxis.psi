# praxis.psi — Escalas Clínicas (item 83)

**Data:** 2026-12-30
**Status:** aprovado pelo dono em 2026-12-30 ("aprovado", após revisar as faixas da §5)
**Branch de trabalho:** `feat/escalas-clinicas` (de `develop`)

## 1. Contexto e objetivo

O psicólogo aplica escalas de rastreio (depressão, ansiedade) e quer ver a **evolução** — não uma foto. O item 83 dá o cadastro das aplicações (respostas cifradas) e a série por instrumento para o gráfico da ficha: `GET /pacientes/:id/escalas` devolve as aplicações ordenadas no tempo com total e faixa de severidade calculados. Terceiro item da Fase 9 com front no Claude Design.

## 2. Licença (lição de casa exigida pelo FEATURES — verificada em 2026-12-30)

- **PHQ-9 e GAD-7 são de uso livre, sem permissão, sem custo**, inclusive em prontuário eletrônico: os termos oficiais do steward (Pfizer, phqscreeners.com/terms) dizem que os screeners PHQ/GAD-7 "não exigem permissão para reproduzir, traduzir, exibir ou distribuir" e que o conteúdo do site é **expressamente exemptionado das restrições gerais de copyright da Pfizer**. O manual de instruções oficial (phqscreeners.com, 2010) declara as medidas da Tabela 1 em domínio público. Confirmações independentes: Apple Health (usa PHQ-9/GAD-7 citando domínio público) e NY State Medicaid (integração em EHR "sem permissão, sem custo").
- **Fica registrado**: O copyright © Pfizer permanece; o que é livre é o USO por concessão — não é licença CC. Para o Praxis isto basta.
- **Fora do v1 por licença**: WHO-DAS 2.0 (exige permissão da OMS), IDC-PSQD e escalas com editor proprietário. Entram no backlog se um dia doer.
- **v1 = PHQ-9 + GAD-7** (os dois mais usados em consultório, ambos livres). A arquitetura aceita instrumento novo por CHECK + constante no código.

## 3. Decisões do dono (2026-12-30, registradas)

1. **Psicólogo registra** a aplicação na ficha (papel/tablet na sessão). Link para o paciente responder em casa fica para item futuro (molde do passaporte pronto para ser reaproveitado).
2. **Erro de digitação se corrige INVALIDANDO** a aplicação: `VIGENTE → INVALIDADA`, só um sentido, igual ao concluir da pendência. Sem UPDATE de conteúdo, sem DELETE pelo app.
3. **O back sinaliza risco de autolesão**: aplicação PHQ-9 com item 9 > 0 devolve `alertaAutolesao: true` (booleano calculado, nada novo armazenado).

## 4. Modelo de dados — tabela única `EscalaAplicacao`

| Coluna | Nota |
|---|---|
| `id` (uuid, app) | |
| `clinicaId`, `psicologoId`, `pacienteId` | FK composta ao `Paciente` com dono, `onDelete Restrict`, padrão `docs/ACESSO.md` |
| `instrumento` | CHECK `IN ('PHQ9','GAD7')` — escala nova = ampliar CHECK + constante |
| `aplicadaEm` | `TIMESTAMP(3)`, data pura gravada em meia-noite UTC (régua dia-UTC dos Retornos/Ficha); válida `≤ hoje` e `≥ hoje − 2 anos` (por dia, com o `relogio`) |
| `conteudoCifrado` | **única coluna de conteúdo**: JSON `{"respostas":[0..3,...]}` cifrado por clínica, AAD `EscalaAplicacao \| conteudoCifrado \| linha.id \| linha.psicologoId` (molde `PassaporteResposta`/`Pendencia`). **Total NÃO é armazenado** — é recalculado das respostas na leitura: fonte de verdade são as respostas, nenhum número clínico cru no banco |
| `estado` | `VIGENTE` (default) \| `INVALIDADA` |
| `invalidadoEm` | NULL enquanto vigente |
| `criadoEm` | default now |

- Grants `praxis_app`: SELECT, INSERT, **UPDATE só (`estado`,`invalidadoEm`)** — conteúdo imutável para sempre; **sem DELETE** (limpeza só dono + `app.limpeza_de_teste='1'`, como nos irmãos).
- RLS ENABLE+FORCE; policies `escala_aplicacao_select/insert_proprio` + `_update_estado_proprio` (USING `estado='VIGENTE'`) + dono `select/update` gated flag `'1'` — todas com a dupla `NULLIF(current_setting(...))`.
- **INSERT só aceita `VIGENTE`** (`AND "estado"='VIGENTE' AND "invalidadoEm" IS NULL` na WITH CHECK — lição da Task 1 do item 82, nasce inválida é porta de forja).
- Trigger de transição: só `VIGENTE → INVALIDADA` com `invalidadoEm` preenchido; `INVALIDADA→qualquer` RAISE; `invalidadoEm` intocável fora da transição.
- Trigger compartilhada `paciente_excluido_barreira_insert`.
- CHECK coerência `estado='INVALIDADA' <=> invalidadoEm IS NOT NULL`.
- Índice `(clinicaId, psicologoId, pacienteId, instrumento, aplicadaEm)`.

## 5. Escalas, pontuação e faixas (texto fixo no código — **dono revisa e aprova aqui**)

- **PHQ-9**: 9 respostas inteiras `0–3`; total `0–27`. Faixas (padrão do manual oficial): `0–4` → `MINIMO`, `5–9` → `LEVE`, `10–14` → `MODERADO`, `15–19` → `MODERADAMENTE_GRAVE`, `20–27` → `GRAVE`.
- **GAD-7**: 7 respostas inteiras `0–3`; total `0–21`. Faixas (manual oficial): `0–4` → `LEVE`, `5–9` → `MODERADO`, `10–14` → `MODERADAMENTE_GRAVE`, `15–21` → `GRAVE`.
- **`alertaAutolesao`**: `instrumento='PHQ9' E respostas[8] (nono item) > 0`. Presente em toda leitura da aplicação (lista e criação). Não é armazenado nem auditado.
- A 10ª pergunta do PHQ-9 ("quão difícil…") **não entra no v1** — não pontua; campo futuro na tela se um dia for útil.
- As perguntas/textos das escalas **não vivem no banco** — o front renderiza do bloco do PROMPT-TELAS (conteúdo livre por licença, seção 2); o back só recebe o array de respostas.

## 6. Rotas (módulo novo `escalas/`)

Autenticadas, `runComoUsuario`, 404 idêntico `Paciente nao encontrado` para inexistente/alheio/anonimizado, sem `@PermiteSenhaProvisoria`, sem rota pública.

- `POST /pacientes/:pacienteId/escalas` corpo `{ instrumento, aplicadaEm: 'AAAA-MM-DD', respostas: number[] }` → `201 { id, instrumento, aplicadaEm, total, severidade, alertaAutolesao, estado: 'VIGENTE' }`
  - validação estrita: comprimento 9/7 conforme instrumento, cada item inteiro `0–3`, `aplicadaEm` data pura na janela; 400 com mensagem fixa **sem ecoar respostas**. Cifragem no app; auditoria `REGISTROU_ESCALA` na MESMA transação (recursoId only).
- `GET /pacientes/:pacienteId/escalas?instrumento=PHQ9|GAD7|TODOS` (default `TODOS`) → `200 [{ id, instrumento, aplicadaEm, total, severidade, alertaAutolesao, estado, invalidadoEm, criadoEm }]` — **ordem `aplicadaEm` asc** (série pronta para gráfico; empate `criadoEm` asc), inválidas INCLUÍDAS com `estado` (a tela decide mostrar/cinza), **teto 100** mais recentes (devolvidos em asc). Decifragem por linha com AAD da própria linha, **fail-closed** (linha corrompida = erro, nunca série parcial).
- `POST /pacientes/:pacienteId/escalas/:id/invalidar` → `200 { id, estado: 'INVALIDADA', invalidadoEm }`; UPDATE condicional `WHERE ... estado='VIGENTE'`; 0 linhas → 404 `Aplicacao de escala nao encontrada` **idêntico** para inexistente / de colega / já invalidada (sem oráculo, 3-way). Auditoria `INVALIDOU_ESCALA`.
- Leituras sem auditoria. Tetos globais do app; sem throttler próprio.

## 7. Segurança e testes

Revisor forte obrigatório com mutantes (tabela clínica cifrada + escrita nova):

- **Unit:** comprimento/valores por instrumento (8/9/10 respostas; valor 4 e −1; não-inteiro); janela de `aplicadaEm` em datas puras com relógio congelado fora de ano bissesto (bordos hoje ok, amanhã 400, −2anos ok, −1d além 400); faixas de severidade em TODOS os pontos de virada (4/5, 9/10, 14/15, 19/20 PHQ; 4/5, 9/10, 14/15 GAD); `alertaAutolesao` (item 9 = 0 → false, = 1 → true; GAD-7 nunca true); payload exato de INSERT (conteúdo cru nunca no payload; JSON cifrado com AAD certo); UPDATE condicional do invalidar; AAD-swap com criptografia real → lança.
- **E2E:** registrar PHQ-9 e GAD-7 → série asc com totais/faixas certos; invalidar → some do destaque mas continua na lista com estado; invalidar de novo/de colega/inexistente → MESMO 404 (JSON.stringify); paciente de colega → 404 único; 400 sem eco das respostas; senha provisória → 403; 404 sem oráculo p/ anonimizado + POST barrado (trigger compartilhado); `INSERT` nascendo `INVALIDADA` → RLS; UPDATE em `conteudoCifrado` → permission denied (grant); transição `INVALIDADA→VIGENTE` → trigger; log/auditoria sem respostas (varrer stdout, molde passaporte); série com 101 aplicações → 100 mais recentes; decifragem de linha adulterada → 500, nunca série parcial.
- **Mutantes mínimos:** remover FORCE RLS; trocar coluna/entrada do AAD na leitura do total; grant UPDATE ampliado a `conteudoCifrado`; transição invertida (`INVALIDADA→VIGENTE` liberada); INSERT sem cláusula de estado; `alertaAutolesao` sempre false; teto 100 removido; validação de `0–3` removida. Cada um derruba um teste.
- Deriva de migrations (`migrate diff --from-empty`) no fechamento.

## 8. LGPD, retenção e limpeza

- `EscalaAplicacao` é **dado clínico cifrado**: exportação JSON do paciente ganha `escalas` DECIFRADAS `[{instrumento, aplicadaEm, respostas, total, severidade, alertaAutolesao, estado, invalidadoEm}]` (mesmo regime fail-closed/teto do passaporte; faz parte do direito de cópia — o titular tem direito às respostas, não só ao total).
- **Anonimização**: migração NOVA com função irmã `anonimizar_escala` no padrão `anonimizar_pendencia`/`anonimizar_passaporte` (SECURITY DEFINER, flag `app.anonimizando`, dono escreve o tombstone sob policy própria, `FOR UPDATE`): `conteudoCifrado` vira tombstone cifrado; `instrumento`/`aplicadaEm`/`estado`/datas preservados (metadado sem conteúdo não identifica). Chamada na MESMA transação do `excluir`, ao lado das irmãs.
- `apagarClinicas`: deletar `EscalaAplicacao` antes de `Paciente`.
- `/seguranca` + `SEGURANCA-AFIRMACOES.md`: afirmação verdadeira (escalas cifradas por clínica, exportadas decifradas, conteúdo zerado na exclusão; faixas e datas sobrevivem) — paridade verde.

## 9. Front (via PROMPT-TELAS, bloco 83)

Cartão "Escalas clínicas" na ficha: gráfico de linha por instrumento (PHQ-9 e GAD-7 em escalas separadas no mesmo cartão), pontos invalidados em cinza/fora da linha, `alertaAutolesao` com destaque explícito no ponto e num aviso discreto ("valor de risco no item sobre autolesão — revisar com o paciente"), formulário de nova aplicação com as perguntas literalmente do PDF oficial (conteúdo livre, seção 2) em radios 0–3, botão invalidar com confirmação, estados carregando/vazio ("nenhuma aplicação ainda — aplique a primeira para ver a evolução")/erro. Nada disso é feito pelo agente de código.

## 10. Critério de pronto

- Gates verdes: back `build`, `lint`, `format:check`, unit, e2e paralelo + serial, `scan:segredos`; paridade front `/seguranca` verde (front não é tocado além dos textos de paridade).
- Fluxo manual com backend real (`curl`: registrar PHQ com item 9 > 0 → 201 com alerta → série → invalidar → exportar com `escalas` → excluir e conferir tombstone).
- Bloco 83 do `PROMPT-TELAS` com contrato real + as perguntas das duas escalas; `docs/FEATURES.md` item 83 `[x]`; `docs/HANDOFF.md` atualizado.
- `graphify update .` antes dos commits.
