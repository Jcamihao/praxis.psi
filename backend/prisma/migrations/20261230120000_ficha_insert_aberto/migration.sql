-- Ficha de Evolucao (item 82, revisao da Task 1): o INSERT do praxis_app agora SO nasce ABERTO,
-- sem data de conclusao. A trigger pendencia_estado_transicao e de UPDATE e nao cobre INSERT, e
-- o CHECK bicondicional deixa CONCLUIDO+concluidoEm passar: sem esta clausula, a politica
-- permitia criar item ja concluido. Gateio de estado no INSERT no molde de
-- compromisso_insert_proprio (migration 20261112120000).
-- A migration 20261229120000 ja foi aplicada e nao pode ser editada (checksum do Prisma, molde
-- 20261226120000_passaporte_flag_unifica): a policy e recriada aqui com o texto original
-- byte-identico nos demais termos (dupla NULLIF de clinica e psicologo) e a clausula nova no
-- fim do WITH CHECK. Nao existe policy de INSERT do dono (o app e quem cria): nada a espelhar.

DROP POLICY "pendencia_insert_proprio" ON "Pendencia";
CREATE POLICY pendencia_insert_proprio ON "Pendencia" FOR INSERT
  WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '') AND "estado" = 'ABERTO' AND "concluidoEm" IS NULL);
