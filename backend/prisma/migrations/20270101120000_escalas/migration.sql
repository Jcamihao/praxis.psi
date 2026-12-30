-- Escalas Clinicas (item 83): aplicacoes de PHQ-9 e GAD-7 registradas pelo psicologo na sessao,
-- uma linha por aplicacao. As respostas sao dado clinico CIFRADO por clinica (AAD
-- EscalaAplicacao|conteudoCifrado|id|psicologoId, mesmo caminho do PassaporteResposta e da
-- Pendencia); o id nasce no app porque entra no AAD. O total NAO e armazenado: recalculado das
-- respostas na leitura (fonte de verdade sao as respostas, nenhum numero clinico cru no banco).
-- 1) Conteudo IMUTAVEL: os grants do praxis_app param em UPDATE (estado, invalidadoEm) -- as
--    respostas nao tem como mudar por caminho nenhum do app; erro de digitacao se resolve
--    INVALIDANDO a aplicacao (decisao 2 do spec).
-- 2) Transicao so num sentido: a trigger barra tudo que nao seja VIGENTE -> INVALIDADA com
--    invalidadoEm preenchido, e qualquer mexida em invalidadoEm fora da transicao.
-- 3) Sem DELETE para o app (aplicacao invalidada e historico clinico). Limpeza das suites: SO o
--    dono da tabela com a flag app.limpeza_de_teste = '1'.
-- 4) O gateio de estado no INSERT ja nasce AQUI, integrado: licao da revisao da Task 1 do item 82
--    (20261230120000) -- a trigger e de UPDATE e nao cobre INSERT, e o CHECK bicondicional deixa
--    INVALIDADA+data passar; sem a clausula, a politica permitiria criar aplicacao ja invalidada
--    (porta de forja). Nao havera segunda migration de policy.

-- CreateTable
CREATE TABLE "EscalaAplicacao" (
    "id" TEXT NOT NULL,
    "clinicaId" TEXT NOT NULL,
    "psicologoId" TEXT NOT NULL,
    "pacienteId" TEXT NOT NULL,
    "instrumento" TEXT NOT NULL,
    "aplicadaEm" TIMESTAMP(3) NOT NULL,
    "conteudoCifrado" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'VIGENTE',
    "invalidadoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EscalaAplicacao_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EscalaAplicacao_instrumento_check" CHECK ("instrumento" IN ('PHQ9', 'GAD7')),
    CONSTRAINT "EscalaAplicacao_estado_check" CHECK ("estado" IN ('VIGENTE', 'INVALIDADA')),
    -- So INVALIDADA tem data de invalidacao (e vice-versa): estado incongruente nao passa.
    CONSTRAINT "EscalaAplicacao_invalidadoEm_check" CHECK (("estado" = 'INVALIDADA') = ("invalidadoEm" IS NOT NULL))
);

-- CreateIndex (alvo de FK futura; inclui o dono, mesmo padrao dos irmaos)
CREATE UNIQUE INDEX "EscalaAplicacao_id_psicologoId_clinicaId_key" ON "EscalaAplicacao"("id", "psicologoId", "clinicaId");

-- CreateIndex (a serie do grafico da ficha: aplicadaEm asc por instrumento; inclui o dono)
CREATE INDEX "EscalaAplicacao_clinicaId_psicologoId_pacienteId_instrumento_aplicadaEm_idx" ON "EscalaAplicacao"("clinicaId", "psicologoId", "pacienteId", "instrumento", "aplicadaEm");

-- AddForeignKey (inclui o dono: paciente alheio e inexistente dao o MESMO erro)
ALTER TABLE "EscalaAplicacao" ADD CONSTRAINT "EscalaAplicacao_pacienteId_psicologoId_clinicaId_fkey" FOREIGN KEY ("pacienteId", "psicologoId", "clinicaId") REFERENCES "Paciente"("id", "psicologoId", "clinicaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Privilegios: le e cria; UPDATE SO de estado e invalidadoEm (respostas imutaveis, grants de
-- coluna no molde de Pendencia). SEM DELETE e sem TRUNCATE: o app nao apaga nada.
REVOKE ALL ON "EscalaAplicacao" FROM praxis_app;
GRANT SELECT, INSERT ON "EscalaAplicacao" TO praxis_app;
GRANT UPDATE ("estado", "invalidadoEm") ON "EscalaAplicacao" TO praxis_app;

ALTER TABLE "EscalaAplicacao" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EscalaAplicacao" FORCE ROW LEVEL SECURITY;

-- Psicologo (usuario logado): ve e cria so as proprias aplicacoes. O INSERT so nasce VIGENTE sem
-- data de invalidacao (a licao do item 82, direto na primeira policy). O UPDATE exige linha
-- VIGENTE no USING (invalidar de novo, ou mexer no que ja era INVALIDADA, afeta 0 linhas -- sem
-- oraculo de "ja estava invalidada") e nao deixa trocar o dono no WITH CHECK. Quem aperta a
-- maquina de estados e a trigger abaixo: ela vale para TODOS os papeis, o dono inclusive. Sem os
-- dois NULLIF no contexto (clinica E psicologo), nada casa: ZERO linhas.
CREATE POLICY escala_aplicacao_select_proprio ON "EscalaAplicacao" FOR SELECT
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));
CREATE POLICY escala_aplicacao_insert_proprio ON "EscalaAplicacao" FOR INSERT
  WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '') AND "estado" = 'VIGENTE' AND "invalidadoEm" IS NULL);
CREATE POLICY escala_aplicacao_update_estado_proprio ON "EscalaAplicacao" FOR UPDATE
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '') AND "estado" = 'VIGENTE')
  WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));

-- Policies so do praxis_owner (limpeza das suites, test/acesso-owner.ts), gated pela flag
-- unificada app.limpeza_de_teste = '1' (nunca 'on'): sem a flag o dono nao ve, nao mexe nem
-- apaga nada. Nao ha dono_insert: o app e quem cria. A flag nao compra a trigger -- ela pega
-- o dono tambem.
CREATE POLICY escala_aplicacao_dono_select ON "EscalaAplicacao" FOR SELECT TO praxis_owner
  USING (current_setting('app.limpeza_de_teste', true) = '1' AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY escala_aplicacao_dono_update ON "EscalaAplicacao" FOR UPDATE TO praxis_owner
  USING (current_setting('app.limpeza_de_teste', true) = '1' AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY escala_aplicacao_dono_delete ON "EscalaAplicacao" FOR DELETE TO praxis_owner
  USING (current_setting('app.limpeza_de_teste', true) = '1' AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));

-- Trigger BEFORE UPDATE, vale para TODOS os papeis (o dono da tabela inclusive): so
-- VIGENTE -> INVALIDADA, com invalidadoEm preenchido na transicao (a BEFORE trigger pega antes
-- do CHECK e da a mensagem propria); fora da transicao, invalidadoEm nao muda. O ERRCODE e
-- check_violacao igual ao da barreira compartilhada de paciente.
CREATE FUNCTION escala_aplicacao_transicao() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."estado" IS DISTINCT FROM OLD."estado" THEN
    IF OLD."estado" <> 'VIGENTE' OR NEW."estado" <> 'INVALIDADA' THEN
      RAISE EXCEPTION 'EscalaAplicacao: so vale a transicao VIGENTE -> INVALIDADA (UPDATE barrado)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."invalidadoEm" IS NULL THEN
      RAISE EXCEPTION 'EscalaAplicacao: invalidadoEm e obrigatorio ao invalidar (UPDATE barrado)' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."invalidadoEm" IS DISTINCT FROM OLD."invalidadoEm" THEN
    RAISE EXCEPTION 'EscalaAplicacao: invalidadoEm so muda na transicao VIGENTE -> INVALIDADA (UPDATE barrado)' USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER escala_aplicacao_transicao BEFORE UPDATE ON "EscalaAplicacao"
  FOR EACH ROW EXECUTE FUNCTION escala_aplicacao_transicao();

-- Barreira compartilhada (migration 20261110120000): paciente anonimizado nao ganha linha nova.
CREATE TRIGGER escala_aplicacao_paciente_excluido BEFORE INSERT ON "EscalaAplicacao"
  FOR EACH ROW EXECUTE FUNCTION paciente_excluido_barreira_insert();
