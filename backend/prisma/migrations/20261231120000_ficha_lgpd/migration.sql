-- Ficha de Evolucao entra na anonimizacao (item 82, LGPD). A exclusao do paciente ganha a terceira
-- irma de `anonimizar_paciente` (20261110120000) e `anonimizar_passaporte` (20261227120000),
-- chamada na MESMA transacao logo depois dela: troca `textoCifrado` de cada Pendencia por
-- tombstone calculado no app (mesmo criterio do Documento e do passaporte; a funcao NUNCA ve
-- chave nem texto claro). `estado`, `concluidoEm`, `dataAlvo` e `criadoEm` ficam INTACTOS:
-- estado e datas sao metadado do registro (igual o aprovado que segue aprovado), o conteudo e
-- que morre. Nada e editado em migration aplicada.
--
-- Como a barreira de UPDATE deixa passar (o mecanismo real, verificado nos e2es):
-- 1) A TRIGGER de transicao (20261229120000) so olha estado/concluidoEm — um UPDATE que nao
--    mexe nelas passa para QUALQUER papel; ela nao precisa de excecao nova (e nao ganha).
-- 2) O GRANT de colunas mantem o praxis_app fora de textoCifrado para sempre: quem escreve e a
--    funcao SECURITY DEFINER rodando como praxis_owner (dono da tabela, privilegios implicitos
--    de todas as colunas) — igual ao passaporte, que precisou de excecao no barreira porque la
--    o barreira barra TODO UPDATE; aqui o UPDATE de textoCifrado e o unico caminho que a
--    transicao ja nao barrava, e fecha por fora do app pelo grant de colunas.
-- 3) RLS FORCE vale ate para o dono dentro da funcao: por isso a policy nova do dono, ligada
--    pela MESMA flag app.anonimizando da funcao irma (molde exato de documento_anonimizar_update
--    em 20261110120000). A flag so vale dentro da funcao (set_config local, desligada no fim).

-- 1) Policy do dono para a anonimizacao: ve/atualiza as linhas da clinica E do psicologo do
--    contexto quando (e somente quando) a flag da funcao esta ligada. Sem a flag, o dono segue
--    sem ver nem mexer em nada (as policies de limpeza das suites nao mudam).
CREATE POLICY pendencia_anonimizar_update ON "Pendencia" FOR UPDATE TO praxis_owner
  USING (current_setting('app.anonimizando', true) = '1'
         AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '')
         AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''))
  WITH CHECK (current_setting('app.anonimizando', true) = '1'
         AND "clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '')
         AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));

-- 2) A funcao irma. SECURITY DEFINER (roda como praxis_owner, dono das tabelas, sob RLS FORCE)
--    com search_path fixo; praxis_app so tem EXECUTE nela. p_pendencias: {id: cifra} de TODA
--    pendencia do paciente (abertas E concluidas — as duas viram tombstone). Id faltando = erro
--    (nada muda). So roda sobre paciente ja anonimizado na MESMA transacao (`excluidoEm`
--    preenchido por anonimizar_paciente sem COMMIT no meio): paciente vivo ou contexto errado
--    sai com o MESMO no_data_found do inexistente.
CREATE FUNCTION anonimizar_pendencia(p_paciente text, p_pendencias jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_clinica text := NULLIF(current_setting('app.current_clinica_id', true), '');
  v_psicologo text := NULLIF(current_setting('app.current_psicologo_id', true), '');
  v_pend record;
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

  FOR v_pend IN
    SELECT "id" FROM "Pendencia"
    WHERE "pacienteId" = p_paciente AND "clinicaId" = v_clinica AND "psicologoId" = v_psicologo
    FOR UPDATE
  LOOP
    -- String (igual p_documentos do anonimizar_paciente): {id: cifra}. Nulo/ausente = o MESMO
    -- 22023 da corrida do passaporte (nunca escreve NULL em coluna cifrada).
    v_cifra := p_pendencias ->> v_pend."id";
    IF v_cifra IS NULL THEN
      RAISE EXCEPTION 'Tombstone de pendencia ausente' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    UPDATE "Pendencia" SET "textoCifrado" = v_cifra
      WHERE "id" = v_pend."id";
  END LOOP;

  PERFORM set_config('app.anonimizando', '', true);
END;
$$;

COMMENT ON FUNCTION anonimizar_pendencia(text, jsonb) IS
  'Ficha de Evolucao na anonimizacao (LGPD, item 82): tombstone no texto de cada pendencia, estado e datas preservados. Chamar na mesma transacao de anonimizar_paciente.';

REVOKE ALL ON FUNCTION anonimizar_pendencia(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anonimizar_pendencia(text, jsonb) TO praxis_app;
