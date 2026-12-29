-- Ficha de Evolucao (item 82): combinados com o paciente e pendencias do psicologo, numa tabela
-- so com `tipo` (COMBINADO | PENDENCIA). O texto e dado clinico CIFRADO por clinica (AAD
-- Pendencia|textoCifrado|id|psicologoId, mesmo caminho do PassaporteResposta); o id nasce no app
-- porque entra no AAD.
-- 1) Texto IMUTAVEL: os grants do praxis_app param em UPDATE (estado, concluidoEm) -- o texto nao
--    tem como mudar por caminho nenhum do app; erro de digitacao se resolve criando outro item.
-- 2) Transicao so num sentido: a trigger barra tudo que nao seja ABERTO -> CONCLUIDO com
--    concluidoEm preenchido, e qualquer mexida em concluidoEm fora da transicao (reabrir e
--    decisao futura explicita, nao um flag).
-- 3) Sem DELETE para o app (nada se apaga; item concluido e historico clinico). Limpeza das
--    suites: SO o dono da tabela com a flag app.limpeza_de_teste = '1'.

-- CreateTable
CREATE TABLE "Pendencia" (
    "id" TEXT NOT NULL,
    "clinicaId" TEXT NOT NULL,
    "psicologoId" TEXT NOT NULL,
    "pacienteId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "textoCifrado" TEXT NOT NULL,
    "dataAlvo" TIMESTAMP(3),
    "estado" TEXT NOT NULL DEFAULT 'ABERTO',
    "concluidoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Pendencia_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Pendencia_tipo_check" CHECK ("tipo" IN ('COMBINADO', 'PENDENCIA')),
    CONSTRAINT "Pendencia_estado_check" CHECK ("estado" IN ('ABERTO', 'CONCLUIDO')),
    -- So CONCLUIDO tem data de conclusao (e vice-versa): estado incongruente nao passa.
    CONSTRAINT "Pendencia_concluidoEm_check" CHECK (("estado" = 'CONCLUIDO') = ("concluidoEm" IS NOT NULL))
);

-- CreateIndex (alvo de FK futura; inclui o dono, mesmo padrao dos irmaos)
CREATE UNIQUE INDEX "Pendencia_id_psicologoId_clinicaId_key" ON "Pendencia"("id", "psicologoId", "clinicaId");

-- CreateIndex (a lista da ficha do paciente; inclui o dono)
CREATE INDEX "Pendencia_clinicaId_psicologoId_pacienteId_estado_criadoEm_idx" ON "Pendencia"("clinicaId", "psicologoId", "pacienteId", "estado", "criadoEm");

-- AddForeignKey (inclui o dono: paciente alheio e inexistente dao o MESMO erro)
ALTER TABLE "Pendencia" ADD CONSTRAINT "Pendencia_pacienteId_psicologoId_clinicaId_fkey" FOREIGN KEY ("pacienteId", "psicologoId", "clinicaId") REFERENCES "Paciente"("id", "psicologoId", "clinicaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Privilegios: le e cria; UPDATE SO de estado e concluidoEm (texto imutavel, grants de coluna no
-- molde de PassaporteConvite). SEM DELETE e sem TRUNCATE: o app nao apaga nada.
REVOKE ALL ON "Pendencia" FROM praxis_app;
GRANT SELECT, INSERT ON "Pendencia" TO praxis_app;
GRANT UPDATE ("estado", "concluidoEm") ON "Pendencia" TO praxis_app;

ALTER TABLE "Pendencia" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Pendencia" FORCE ROW LEVEL SECURITY;

-- Psicologo (usuario logado): ve e cria so os proprios itens. O UPDATE exige linha ABERTO no
-- USING (concluir de novo, ou mexer no que ja era CONCLUIDO, afeta 0 linhas -- sem oraculo de
-- "ja estava concluida") e nao deixa trocar o dono no WITH CHECK. Quem aperta a maquina de
-- estados e a trigger abaixo: ela vale para TODOS os papeis, o dono inclusive. Sem os dois
-- NULLIF no contexto (clinica E psicologo), nada casa: ZERO linhas.
CREATE POLICY pendencia_select_proprio ON "Pendencia" FOR SELECT
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));
CREATE POLICY pendencia_insert_proprio ON "Pendencia" FOR INSERT
  WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));
CREATE POLICY pendencia_update_estado_proprio ON "Pendencia" FOR UPDATE
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '') AND "estado" = 'ABERTO')
  WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));

-- Policies so do praxis_owner (limpeza das suites, test/acesso-owner.ts), gated pela flag
-- unificada app.limpeza_de_teste = '1' (nunca 'on'): sem a flag o dono nao ve, nao mexe nem
-- apaga nada. Nao ha dono_insert: o app e quem cria. A flag nao compra a trigger -- ela pega
-- o dono tambem.
CREATE POLICY pendencia_dono_select ON "Pendencia" FOR SELECT TO praxis_owner
  USING (current_setting('app.limpeza_de_teste', true) = '1' AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY pendencia_dono_update ON "Pendencia" FOR UPDATE TO praxis_owner
  USING (current_setting('app.limpeza_de_teste', true) = '1' AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY pendencia_dono_delete ON "Pendencia" FOR DELETE TO praxis_owner
  USING (current_setting('app.limpeza_de_teste', true) = '1' AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));

-- Trigger BEFORE UPDATE, vale para TODOS os papeis (o dono da tabela inclusive): so
-- ABERTO -> CONCLUIDO, com concluidoEm preenchido na transicao (a BEFORE trigger pega antes
-- do CHECK e da a mensagem propria); fora da transicao, concluidoEm nao muda. O ERRCODE e
-- check_violacao igual ao da barreira compartilhada de paciente.
CREATE FUNCTION pendencia_estado_transicao() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."estado" IS DISTINCT FROM OLD."estado" THEN
    IF OLD."estado" <> 'ABERTO' OR NEW."estado" <> 'CONCLUIDO' THEN
      RAISE EXCEPTION 'Pendencia: so vale a transicao ABERTO -> CONCLUIDO (UPDATE barrado)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."concluidoEm" IS NULL THEN
      RAISE EXCEPTION 'Pendencia: concluidoEm e obrigatorio ao concluir (UPDATE barrado)' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."concluidoEm" IS DISTINCT FROM OLD."concluidoEm" THEN
    RAISE EXCEPTION 'Pendencia: concluidoEm so muda na transicao ABERTO -> CONCLUIDO (UPDATE barrado)' USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER pendencia_estado_transicao BEFORE UPDATE ON "Pendencia"
  FOR EACH ROW EXECUTE FUNCTION pendencia_estado_transicao();

-- Barreira compartilhada (migration 20261110120000): paciente anonimizado nao ganha linha nova.
CREATE TRIGGER pendencia_paciente_excluido BEFORE INSERT ON "Pendencia"
  FOR EACH ROW EXECUTE FUNCTION paciente_excluido_barreira_insert();
