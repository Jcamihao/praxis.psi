-- Escalas Clinicas entram na anonimizacao (item 83, LGPD). A exclusao do paciente ganha a quarta
-- irma de `anonimizar_paciente` (20261110120000), `anonimizar_passaporte` (20261227120000) e
-- `anonimizar_pendencia` (20261231120000), chamada na MESMA transacao logo depois dela: troca
-- `conteudoCifrado` de cada EscalaAplicacao por tombstone calculado no app (mesmo criterio do
-- Documento, do passaporte e da ficha; a funcao NUNCA ve chave nem texto claro). `instrumento`,
-- `aplicadaEm`, `estado`, `invalidadoEm` e `criadoEm` ficam INTACTOS: sao metadado do registro
-- (data da aplicacao e prova de agenda, estado e data de invalidacao sao a maquina de estados),
-- o conteudo e que morre. Nada e editado em migration aplicada.
--
-- Como a barreira de UPDATE deixa passar (o mecanismo real da irma, verificado nos e2es de 82):
-- 1) A TRIGGER de transicao (20270101120000) so olha estado/invalidadoEm — um UPDATE que nao
--    mexe nelas passa para QUALQUER papel; ela nao precisa de excecao nova (e nao ganha).
-- 2) O GRANT de colunas mantem o praxis_app fora de conteudoCifrado para sempre: quem escreve e a
--    funcao SECURITY DEFINER rodando como praxis_owner (dono da tabela, privilegios implicitos
--    de todas as colunas) — o grant UPDATE(estado, invalidadoEm) do app nao muda aqui.
-- 3) RLS FORCE vale ate para o dono dentro da funcao: por isso a policy nova do dono, ligada
--    pela MESMA flag app.anonimizando da funcao irma (molde exato de pendencia_anonimizar_update
--    em 20261231120000). A flag so vale dentro da funcao (set_config local, desligada no fim).
--    Ela TO praxis_owner com USING sem o gate estado = 'VIGENTE' da policy do app: sem isso o
--    FOR UPDATE do cursor filtraria as linhas ja INVALIDADA (a anonimizacao tem que pegar
--    VIGENTE e INVALIDADA).

-- 1) Policy do dono para a anonimizacao: ve/atualiza as linhas da clinica E do psicologo do
--    contexto quando (e somente quando) a flag da funcao esta ligada. Sem a flag, o dono segue
--    sem ver nem mexer em nada (as policies de limpeza das suites nao mudam).
CREATE POLICY escala_aplicacao_anonimizar_update ON "EscalaAplicacao" FOR UPDATE TO praxis_owner
  USING (current_setting('app.anonimizando', true) = '1'
         AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '')
         AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''))
  WITH CHECK (current_setting('app.anonimizando', true) = '1'
         AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '')
         AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));

-- 2) A funcao irma. SECURITY DEFINER (roda como praxis_owner, dono das tabelas, sob RLS FORCE)
--    com search_path fixo; praxis_app so tem EXECUTE nela. p_escalas: {id: cifra} de TODA
--    aplicacao do paciente (VIGENTE e INVALIDADA — as duas viram tombstone). Id faltando = erro
--    (nada muda). So roda sobre paciente ja anonimizado na MESMA transacao (`excluidoEm`
--    preenchido por anonimizar_paciente sem COMMIT no meio): paciente vivo ou contexto errado
--    sai com o MESMO no_data_found do inexistente.
CREATE FUNCTION anonimizar_escala(p_paciente text, p_escalas jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_clinica text := NULLIF(current_setting('app.current_clinica_id', true), '');
  v_psicologo text := NULLIF(current_setting('app.current_psicologo_id', true), '');
  v_escala record;
  v_cifra text;
BEGIN
  IF v_clinica IS NULL OR v_psicologo IS NULL OR p_paciente IS NULL THEN
    RAISE EXCEPTION 'Paciente nao encontrado' USING ERRCODE = 'no_data_found';
  END IF;

  PERFORM 1 FROM "Paciente"
    WHERE "id" = p_paciente AND "clinicaId" = v_clinica AND "psicologoId" = v_psicologo
      AND "excluidoEm" IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Paciente nao encontrado' USING ERRCODE = 'no_data_found';
  END IF;

  -- Liga a flag so por dentro da funcao; desliga no fim (a transacao do app segue sem ela).
  PERFORM set_config('app.anonimizando', '1', true);

  FOR v_escala IN
    SELECT "id" FROM "EscalaAplicacao"
    WHERE "pacienteId" = p_paciente AND "clinicaId" = v_clinica AND "psicologoId" = v_psicologo
    FOR UPDATE
  LOOP
    -- String (igual p_pendencias da irma): {id: cifra}. Nulo/ausente = o MESMO 22023 da
    -- corrida do passaporte (nunca escreve NULL em coluna cifrada).
    v_cifra := p_escalas ->> v_escala."id";
    IF v_cifra IS NULL THEN
      RAISE EXCEPTION 'Tombstone de escala ausente' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    UPDATE "EscalaAplicacao" SET "conteudoCifrado" = v_cifra
      WHERE "id" = v_escala."id";
  END LOOP;

  PERFORM set_config('app.anonimizando', '', true);
END;
$$;

COMMENT ON FUNCTION anonimizar_escala(text, jsonb) IS
  'Escalas Clinicas na anonimizacao (LGPD, item 83): tombstone no conteudo de cada aplicacao, instrumento, aplicadaEm, estado e invalidadoEm preservados. Chamar na mesma transacao de anonimizar_paciente.';

REVOKE ALL ON FUNCTION anonimizar_escala(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anonimizar_escala(text, jsonb) TO praxis_app;
