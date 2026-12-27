-- Retornos a Vencer (item 81): sessoes que o psicologo registra a mao e o prazo de retorno
-- configuravel por psicologo.
-- 1) SessaoManual: dado ADMINISTRATIVO (so datas), NAO prontuario e NAO append-only -- o proprio
--    psicologo apaga a linha e refaz (data digitada errada), por isso os grants param em
--    SELECT/INSERT/DELETE (sem UPDATE) e nao ha trigger de imutabilidade; a trilha de quem
--    registrou/excluiu fica na Auditoria. Sem criptografia: datas em claro, igual a
--    Compromisso.inicio (a identidade do paciente segue protegida pelo RLS e pela anonimizacao).
-- 2) Psicologo.retornoDias: 30 dias por padrao, CHECK 7-365; a politica da propria linha
--    (psicologo_update_proprio) ja alcanca a coluna nova -- so falta o GRANT de coluna.

-- CreateTable
CREATE TABLE "SessaoManual" (
    "id" TEXT NOT NULL,
    "clinicaId" TEXT NOT NULL,
    "psicologoId" TEXT NOT NULL,
    "pacienteId" TEXT NOT NULL,
    "realizadaEm" TIMESTAMP(3) NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessaoManual_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (a lista de retornos ordena por sessao mais recente; inclui o dono)
CREATE INDEX "SessaoManual_clinicaId_psicologoId_pacienteId_realizadaEm_idx" ON "SessaoManual"("clinicaId", "psicologoId", "pacienteId", "realizadaEm" DESC);

-- AddForeignKey (inclui o dono: paciente alheio e inexistente dao o MESMO erro)
ALTER TABLE "SessaoManual" ADD CONSTRAINT "SessaoManual_pacienteId_psicologoId_clinicaId_fkey" FOREIGN KEY ("pacienteId", "psicologoId", "clinicaId") REFERENCES "Paciente"("id", "psicologoId", "clinicaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Privilegios: le, cria e APAGA (registro nao se edita, refaz). Sem UPDATE e sem TRUNCATE.
REVOKE ALL ON "SessaoManual" FROM praxis_app;
GRANT SELECT, INSERT, DELETE ON "SessaoManual" TO praxis_app;

ALTER TABLE "SessaoManual" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SessaoManual" FORCE ROW LEVEL SECURITY;

-- Psicologo (usuario logado): ve, registra e apaga so as proprias sessoes. Sem os dois
-- NULLIF no contexto (clinica E psicologo), nada casa: ZERO linhas.
CREATE POLICY sessao_manual_select_proprio ON "SessaoManual" FOR SELECT
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));
CREATE POLICY sessao_manual_insert_proprio ON "SessaoManual" FOR INSERT
  WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));
CREATE POLICY sessao_manual_delete_proprio ON "SessaoManual" FOR DELETE
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));

-- Policies so do praxis_owner (limpeza das suites, test/acesso-owner.ts), gated pela flag
-- unificada app.limpeza_de_teste = '1' (nunca 'on'): sem a flag o dono nao ve nem apaga nada.
-- Nao ha dono_insert nem dono_update: o app cria a linha e UPDATE nao existe nesta tabela.
CREATE POLICY sessao_manual_dono_select ON "SessaoManual" FOR SELECT TO praxis_owner
  USING (current_setting('app.limpeza_de_teste', true) = '1' AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY sessao_manual_dono_delete ON "SessaoManual" FOR DELETE TO praxis_owner
  USING (current_setting('app.limpeza_de_teste', true) = '1' AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));

-- Barreira compartilhada (migration 20261110120000): paciente anonimizado nao ganha linha nova.
CREATE TRIGGER sessao_manual_paciente_excluido BEFORE INSERT ON "SessaoManual"
  FOR EACH ROW EXECUTE FUNCTION paciente_excluido_barreira_insert();

-- Prazo de retorno por psicologo (30 dias por padrao). O CHECK nao e expressavel no schema
-- Prisma: vive so aqui. A grant e so da coluna nova -- nenhuma outra permissao muda.
ALTER TABLE "Psicologo" ADD COLUMN "retornoDias" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "Psicologo" ADD CONSTRAINT "Psicologo_retornoDias_check" CHECK ("retornoDias" BETWEEN 7 AND 365);
GRANT UPDATE ("retornoDias") ON "Psicologo" TO praxis_app;
