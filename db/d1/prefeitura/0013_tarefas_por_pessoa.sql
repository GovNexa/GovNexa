-- L0: usuários são conferidos no banco central pelo código. Os campos antigos de texto
-- permanecem; as novas referências nas tabelas existentes são verificadas por gatilhos.
ALTER TABLE etapa_cronograma ADD COLUMN responsavel_usuario_id TEXT
  CHECK(responsavel_usuario_id IS NULL OR (length(trim(responsavel_usuario_id)) > 0 AND length(responsavel_usuario_id) <= 64));
ALTER TABLE etapa_cronograma ADD COLUMN area_id TEXT CHECK(length(area_id) <= 64);
ALTER TABLE etapa_cronograma ADD COLUMN ligacao_id TEXT CHECK(length(ligacao_id) <= 64);
ALTER TABLE troca_responsavel ADD COLUMN de_usuario_id TEXT
  CHECK(de_usuario_id IS NULL OR (length(trim(de_usuario_id)) > 0 AND length(de_usuario_id) <= 64));
ALTER TABLE troca_responsavel ADD COLUMN para_usuario_id TEXT
  CHECK(para_usuario_id IS NULL OR (length(trim(para_usuario_id)) > 0 AND length(para_usuario_id) <= 64));

CREATE INDEX etapa_cronograma_responsavel_aberta_idx
  ON etapa_cronograma (prefeitura_id, responsavel_usuario_id) WHERE removida_em IS NULL AND fim_real IS NULL;

CREATE INDEX etapa_cronograma_area_ativa_idx
  ON etapa_cronograma(prefeitura_id, area_id) WHERE removida_em IS NULL;

CREATE TABLE area_equipe (
  prefeitura_id INTEGER NOT NULL REFERENCES prefeitura(id),
  id TEXT NOT NULL CHECK(length(id) <= 64),
  nome TEXT NOT NULL CHECK(length(trim(nome)) > 0 AND length(nome) <= 120),
  ativa INTEGER NOT NULL DEFAULT 1 CHECK(ativa IN (0,1)),
  PRIMARY KEY (prefeitura_id, id)
);
CREATE TRIGGER area_equipe_chave_fixa BEFORE UPDATE OF prefeitura_id, id ON area_equipe
 WHEN NEW.prefeitura_id IS NOT OLD.prefeitura_id OR NEW.id IS NOT OLD.id
 BEGIN SELECT RAISE(ABORT, 'Prefeitura e código da área não mudam'); END;
CREATE TRIGGER area_equipe_sem_delete BEFORE DELETE ON area_equipe
 BEGIN SELECT RAISE(ABORT, 'Área não se apaga; desative'); END;

CREATE TABLE membro_area (
  prefeitura_id INTEGER NOT NULL,
  id TEXT NOT NULL CHECK(length(id) <= 64),
  usuario_id TEXT NOT NULL CHECK(length(trim(usuario_id)) > 0 AND length(usuario_id) <= 64),
  area_id TEXT NOT NULL CHECK(length(area_id) <= 64),
  desde TEXT NOT NULL CHECK(substr(desde,-1)='Z' AND substr(desde,11,1)='T' AND length(desde) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', desde) IS substr(desde,1,19)),
  definido_por TEXT NOT NULL CHECK(length(trim(definido_por)) > 0 AND length(definido_por) <= 64),
  ate TEXT CHECK(ate IS NULL OR (substr(ate,-1)='Z' AND substr(ate,11,1)='T' AND length(ate) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', ate) IS substr(ate,1,19))),
  encerrado_por TEXT CHECK(encerrado_por IS NULL OR (length(trim(encerrado_por)) > 0 AND length(encerrado_por) <= 64)),
  CHECK((ate IS NULL) = (encerrado_por IS NULL)),
  CHECK(ate IS NULL OR julianday(ate) >= julianday(desde)),
  PRIMARY KEY (prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, area_id) REFERENCES area_equipe(prefeitura_id, id)
);
CREATE UNIQUE INDEX membro_area_vigente_uq ON membro_area(prefeitura_id, usuario_id) WHERE ate IS NULL;

CREATE TABLE chefia_area (
  prefeitura_id INTEGER NOT NULL,
  id TEXT NOT NULL CHECK(length(id) <= 64),
  area_id TEXT NOT NULL CHECK(length(area_id) <= 64),
  usuario_id TEXT NOT NULL CHECK(length(trim(usuario_id)) > 0 AND length(usuario_id) <= 64),
  desde TEXT NOT NULL CHECK(substr(desde,-1)='Z' AND substr(desde,11,1)='T' AND length(desde) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', desde) IS substr(desde,1,19)),
  definido_por TEXT NOT NULL CHECK(length(trim(definido_por)) > 0 AND length(definido_por) <= 64),
  ate TEXT CHECK(ate IS NULL OR (substr(ate,-1)='Z' AND substr(ate,11,1)='T' AND length(ate) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', ate) IS substr(ate,1,19))),
  encerrado_por TEXT CHECK(encerrado_por IS NULL OR (length(trim(encerrado_por)) > 0 AND length(encerrado_por) <= 64)),
  CHECK((ate IS NULL) = (encerrado_por IS NULL)),
  CHECK(ate IS NULL OR julianday(ate) >= julianday(desde)),
  PRIMARY KEY (prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, area_id) REFERENCES area_equipe(prefeitura_id, id)
);
CREATE UNIQUE INDEX chefia_area_vigente_uq ON chefia_area(prefeitura_id, area_id, usuario_id) WHERE ate IS NULL;

CREATE INDEX chefia_area_usuario_vigente_idx ON chefia_area(prefeitura_id, usuario_id) WHERE ate IS NULL;

CREATE TABLE ligacao_nome (
  prefeitura_id INTEGER NOT NULL REFERENCES prefeitura(id),
  id TEXT NOT NULL CHECK(length(id) <= 64),
  chave_nome TEXT NOT NULL CHECK(length(trim(chave_nome)) > 0 AND length(chave_nome) <= 120),
  tipo TEXT NOT NULL CHECK(tipo IN ('pessoa','area')),
  alvo_id TEXT NOT NULL CHECK(length(trim(alvo_id)) > 0 AND length(alvo_id) <= 64),
  ligado_por TEXT NOT NULL CHECK(length(trim(ligado_por)) > 0 AND length(ligado_por) <= 64),
  ligado_em TEXT NOT NULL CHECK(substr(ligado_em,-1)='Z' AND substr(ligado_em,11,1)='T' AND length(ligado_em) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', ligado_em) IS substr(ligado_em,1,19)),
  desfeito_em TEXT CHECK(desfeito_em IS NULL OR (substr(desfeito_em,-1)='Z' AND substr(desfeito_em,11,1)='T' AND length(desfeito_em) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', desfeito_em) IS substr(desfeito_em,1,19))),
  desfeito_por TEXT CHECK(desfeito_por IS NULL OR (length(trim(desfeito_por)) > 0 AND length(desfeito_por) <= 64)),
  CHECK((desfeito_em IS NULL) = (desfeito_por IS NULL)),
  PRIMARY KEY (prefeitura_id, id)
);
-- A aplicação calcula chave_nome com chaveNome, inclusive a normalização Unicode.
CREATE UNIQUE INDEX ligacao_nome_vigente_uq ON ligacao_nome(prefeitura_id, tipo, chave_nome) WHERE desfeito_em IS NULL;

CREATE TRIGGER membro_area_ins BEFORE INSERT ON membro_area
 WHEN NEW.ate IS NOT NULL OR NOT EXISTS (
   SELECT 1 FROM area_equipe WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.area_id AND ativa = 1
 )
 BEGIN SELECT RAISE(ABORT, 'Vínculo novo exige área ativa da prefeitura'); END;
CREATE TRIGGER chefia_area_ins BEFORE INSERT ON chefia_area
 WHEN NEW.ate IS NOT NULL OR NOT EXISTS (
   SELECT 1 FROM area_equipe WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.area_id AND ativa = 1
 )
 BEGIN SELECT RAISE(ABORT, 'Chefia nova exige área ativa da prefeitura'); END;
CREATE TRIGGER ligacao_nome_ins BEFORE INSERT ON ligacao_nome
 WHEN NEW.desfeito_em IS NOT NULL OR (NEW.tipo = 'area' AND NOT EXISTS (
   SELECT 1 FROM area_equipe WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.alvo_id AND ativa = 1
 ))
 BEGIN SELECT RAISE(ABORT, 'Ligação nova deve estar vigente e apontar para área ativa da prefeitura quando for de área'); END;

CREATE TRIGGER membro_area_encerrar BEFORE UPDATE ON membro_area
 WHEN OLD.ate IS NOT NULL OR NEW.ate IS NULL OR NEW.encerrado_por IS NULL
   OR NEW.prefeitura_id IS NOT OLD.prefeitura_id OR NEW.id IS NOT OLD.id
   OR NEW.usuario_id IS NOT OLD.usuario_id OR NEW.area_id IS NOT OLD.area_id
   OR NEW.desde IS NOT OLD.desde OR NEW.definido_por IS NOT OLD.definido_por
 BEGIN SELECT RAISE(ABORT, 'Vínculo de área só pode ser encerrado uma vez'); END;
CREATE TRIGGER chefia_area_encerrar BEFORE UPDATE ON chefia_area
 WHEN OLD.ate IS NOT NULL OR NEW.ate IS NULL OR NEW.encerrado_por IS NULL
   OR NEW.prefeitura_id IS NOT OLD.prefeitura_id OR NEW.id IS NOT OLD.id
   OR NEW.usuario_id IS NOT OLD.usuario_id OR NEW.area_id IS NOT OLD.area_id
   OR NEW.desde IS NOT OLD.desde OR NEW.definido_por IS NOT OLD.definido_por
 BEGIN SELECT RAISE(ABORT, 'Chefia só pode ser encerrada uma vez'); END;
CREATE TRIGGER ligacao_nome_desfazer BEFORE UPDATE ON ligacao_nome
 WHEN OLD.desfeito_em IS NOT NULL OR NEW.desfeito_em IS NULL OR NEW.desfeito_por IS NULL
   OR NEW.prefeitura_id IS NOT OLD.prefeitura_id OR NEW.id IS NOT OLD.id
   OR NEW.chave_nome IS NOT OLD.chave_nome OR NEW.tipo IS NOT OLD.tipo OR NEW.alvo_id IS NOT OLD.alvo_id
   OR NEW.ligado_por IS NOT OLD.ligado_por OR NEW.ligado_em IS NOT OLD.ligado_em
 BEGIN SELECT RAISE(ABORT, 'Ligação só pode ser desfeita uma vez'); END;

CREATE TRIGGER membro_area_sem_delete BEFORE DELETE ON membro_area
 BEGIN SELECT RAISE(ABORT, 'Vínculo de área não se apaga'); END;
CREATE TRIGGER chefia_area_sem_delete BEFORE DELETE ON chefia_area
 BEGIN SELECT RAISE(ABORT, 'Chefia não se apaga'); END;
CREATE TRIGGER ligacao_nome_sem_delete BEFORE DELETE ON ligacao_nome
 BEGIN SELECT RAISE(ABORT, 'Ligação não se apaga'); END;

CREATE TRIGGER etapa_cronograma_area_ins BEFORE INSERT ON etapa_cronograma
 WHEN NEW.area_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM area_equipe WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.area_id AND ativa = 1
 )
 BEGIN SELECT RAISE(ABORT, 'Área inválida para a tarefa'); END;
CREATE TRIGGER etapa_cronograma_area_upd BEFORE UPDATE OF area_id ON etapa_cronograma
 WHEN NEW.area_id IS NOT OLD.area_id AND NEW.area_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM area_equipe WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.area_id AND ativa = 1
 )
 BEGIN SELECT RAISE(ABORT, 'Área inválida para a tarefa'); END;
CREATE TRIGGER etapa_cronograma_ligacao_ins BEFORE INSERT ON etapa_cronograma
 WHEN NEW.ligacao_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM ligacao_nome WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.ligacao_id AND desfeito_em IS NULL
 )
 BEGIN SELECT RAISE(ABORT, 'Ligação inválida para a tarefa'); END;
CREATE TRIGGER etapa_cronograma_ligacao_upd BEFORE UPDATE OF ligacao_id ON etapa_cronograma
 WHEN NEW.ligacao_id IS NOT OLD.ligacao_id AND NEW.ligacao_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM ligacao_nome WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.ligacao_id AND desfeito_em IS NULL
 )
 BEGIN SELECT RAISE(ABORT, 'Ligação inválida para a tarefa'); END;

CREATE TRIGGER etapa_cronograma_atribuicao_ins BEFORE INSERT ON etapa_cronograma
 WHEN (NEW.responsavel_usuario_id IS NOT NULL OR NEW.area_id IS NOT NULL OR NEW.ligacao_id IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM cronograma WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.cronograma_id AND projeto_id IS NOT NULL AND editado_na_tela = 1)
 BEGIN SELECT RAISE(ABORT, 'Atribuição exige cronograma com obra e editado na tela'); END;
CREATE TRIGGER etapa_cronograma_atribuicao_upd BEFORE UPDATE OF responsavel_usuario_id, area_id, ligacao_id ON etapa_cronograma
 WHEN ((NEW.responsavel_usuario_id IS NOT NULL AND NEW.responsavel_usuario_id IS NOT OLD.responsavel_usuario_id)
    OR (NEW.area_id IS NOT NULL AND NEW.area_id IS NOT OLD.area_id)
    OR (NEW.ligacao_id IS NOT NULL AND NEW.ligacao_id IS NOT OLD.ligacao_id))
   AND NOT EXISTS (SELECT 1 FROM cronograma WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.cronograma_id AND projeto_id IS NOT NULL AND editado_na_tela = 1)
 BEGIN SELECT RAISE(ABORT, 'Atribuição exige cronograma com obra e editado na tela'); END;
CREATE TRIGGER troca_responsavel_usuarios_ins BEFORE INSERT ON troca_responsavel
 WHEN (NEW.de_usuario_id IS NOT NULL OR NEW.para_usuario_id IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM cronograma WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.cronograma_id AND projeto_id IS NOT NULL AND editado_na_tela = 1)
 BEGIN SELECT RAISE(ABORT, 'Troca por usuário exige cronograma com obra e editado na tela'); END;

CREATE TABLE tarefa_evento (
  prefeitura_id INTEGER NOT NULL,
  id TEXT NOT NULL CHECK(length(id) <= 64),
  cronograma_id TEXT NOT NULL CHECK(length(cronograma_id) <= 100),
  tarefa_id TEXT NOT NULL CHECK(length(tarefa_id) <= 100),
  tipo TEXT NOT NULL CHECK(tipo IN ('iniciada','concluida','reaberta','comentario','ligada','desligada')),
  texto TEXT CHECK(texto IS NULL OR length(texto) <= 2000),
  fim_previsto_no_momento TEXT CHECK(fim_previsto_no_momento IS NULL OR date(fim_previsto_no_momento) IS fim_previsto_no_momento),
  autor_usuario_id TEXT NOT NULL CHECK(length(trim(autor_usuario_id)) > 0 AND length(autor_usuario_id) <= 64),
  em TEXT NOT NULL CHECK(substr(em,-1)='Z' AND substr(em,11,1)='T' AND length(em) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', em) IS substr(em,1,19)),
  PRIMARY KEY (prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, cronograma_id) REFERENCES cronograma(prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, tarefa_id) REFERENCES etapa_cronograma(prefeitura_id, id)
);
CREATE INDEX tarefa_evento_tarefa_idx ON tarefa_evento(prefeitura_id, tarefa_id, tipo);
CREATE TRIGGER tarefa_evento_da_tarefa BEFORE INSERT ON tarefa_evento
 WHEN NOT EXISTS (
   SELECT 1 FROM etapa_cronograma t JOIN cronograma c
     ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
   WHERE t.prefeitura_id = NEW.prefeitura_id AND t.id = NEW.tarefa_id
     AND t.cronograma_id = NEW.cronograma_id AND t.removida_em IS NULL AND c.editado_na_tela = 1 AND c.projeto_id IS NOT NULL
 )
 BEGIN SELECT RAISE(ABORT, 'Evento exige tarefa ativa do cronograma com obra'); END;
CREATE TRIGGER tarefa_evento_limite BEFORE INSERT ON tarefa_evento
 WHEN (SELECT count(*) FROM tarefa_evento WHERE prefeitura_id = NEW.prefeitura_id AND tarefa_id = NEW.tarefa_id) >= 500
 BEGIN SELECT RAISE(ABORT, 'Limite de eventos da tarefa'); END;
CREATE TRIGGER tarefa_evento_limite_comentarios BEFORE INSERT ON tarefa_evento
 WHEN NEW.tipo = 'comentario' AND (
   SELECT count(*) FROM tarefa_evento WHERE prefeitura_id = NEW.prefeitura_id AND tarefa_id = NEW.tarefa_id AND tipo = 'comentario'
 ) >= 200
 BEGIN SELECT RAISE(ABORT, 'Limite de comentários da tarefa'); END;
CREATE TRIGGER tarefa_evento_sem_update BEFORE UPDATE ON tarefa_evento
 BEGIN SELECT RAISE(ABORT, 'Evento da tarefa é imutável'); END;
CREATE TRIGGER tarefa_evento_sem_delete BEFORE DELETE ON tarefa_evento
 BEGIN SELECT RAISE(ABORT, 'Evento da tarefa é imutável'); END;

CREATE TABLE tarefa_anexo (
  prefeitura_id INTEGER NOT NULL,
  id TEXT NOT NULL CHECK(length(trim(id)) > 0 AND length(id) <= 64 AND instr(id, '/') = 0),
  projeto_id TEXT NOT NULL CHECK(length(projeto_id) <= 100),
  cronograma_id TEXT NOT NULL CHECK(length(cronograma_id) <= 100),
  tarefa_id TEXT NOT NULL CHECK(length(tarefa_id) <= 100),
  nome_original TEXT NOT NULL CHECK(length(nome_original) <= 255),
  chave_r2 TEXT NOT NULL CHECK(chave_r2 = 'tarefas-anexo/' || prefeitura_id || '/' || id),
  tipo_mime TEXT NOT NULL CHECK(length(trim(tipo_mime)) > 0 AND length(tipo_mime) <= 100),
  tamanho_bytes INTEGER NOT NULL CHECK(typeof(tamanho_bytes) = 'integer' AND tamanho_bytes BETWEEN 1 AND 26214400),
  sha256 TEXT NOT NULL CHECK(length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  enviado_por_usuario_id TEXT NOT NULL CHECK(length(trim(enviado_por_usuario_id)) > 0 AND length(enviado_por_usuario_id) <= 64),
  enviado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  removido_em TEXT,
  removido_por_usuario_id TEXT CHECK(removido_por_usuario_id IS NULL OR (length(trim(removido_por_usuario_id)) > 0 AND length(removido_por_usuario_id) <= 64)),
  tipo_codigo TEXT,
  CHECK((removido_em IS NULL) = (removido_por_usuario_id IS NULL)),
  PRIMARY KEY (prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, projeto_id) REFERENCES projeto(prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, cronograma_id) REFERENCES cronograma(prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, tarefa_id) REFERENCES etapa_cronograma(prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, tipo_codigo) REFERENCES tipo_documento(prefeitura_id, codigo)
);
CREATE UNIQUE INDEX tarefa_anexo_ativo_sha_uq ON tarefa_anexo(prefeitura_id, tarefa_id, sha256) WHERE removido_em IS NULL;
CREATE TRIGGER tarefa_anexo_da_tarefa BEFORE INSERT ON tarefa_anexo
 WHEN NOT EXISTS (
   SELECT 1 FROM etapa_cronograma t JOIN cronograma c
     ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
   WHERE t.prefeitura_id = NEW.prefeitura_id AND t.id = NEW.tarefa_id
     AND t.cronograma_id = NEW.cronograma_id AND t.removida_em IS NULL AND c.editado_na_tela = 1 AND c.projeto_id = NEW.projeto_id
 )
 BEGIN SELECT RAISE(ABORT, 'Anexo exige tarefa ativa do cronograma e da obra informada'); END;
CREATE TRIGGER tarefa_anexo_tipo_ins BEFORE INSERT ON tarefa_anexo
 WHEN NEW.tipo_codigo IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM tipo_documento WHERE prefeitura_id = NEW.prefeitura_id AND codigo = NEW.tipo_codigo AND ativo = 1
 )
 BEGIN SELECT RAISE(ABORT, 'Tipo de documento inválido para o anexo'); END;
CREATE TRIGGER tarefa_anexo_limite BEFORE INSERT ON tarefa_anexo
 WHEN NEW.removido_em IS NOT NULL OR (
   SELECT count(*) FROM tarefa_anexo WHERE prefeitura_id = NEW.prefeitura_id AND tarefa_id = NEW.tarefa_id AND removido_em IS NULL
 ) >= 30
 BEGIN SELECT RAISE(ABORT, 'Inclusão exige anexo ativo e respeita o limite de anexos da tarefa'); END;
CREATE TRIGGER tarefa_anexo_limite_total BEFORE INSERT ON tarefa_anexo
 WHEN (SELECT count(*) FROM tarefa_anexo WHERE prefeitura_id = NEW.prefeitura_id AND tarefa_id = NEW.tarefa_id) >= 300
 BEGIN SELECT RAISE(ABORT, 'Limite total de anexos da tarefa'); END;
CREATE TRIGGER tarefa_anexo_remover BEFORE UPDATE ON tarefa_anexo
 WHEN OLD.removido_em IS NOT NULL OR NEW.removido_em IS NULL OR NEW.removido_por_usuario_id IS NULL
   OR NEW.prefeitura_id IS NOT OLD.prefeitura_id OR NEW.id IS NOT OLD.id OR NEW.projeto_id IS NOT OLD.projeto_id
   OR NEW.cronograma_id IS NOT OLD.cronograma_id OR NEW.tarefa_id IS NOT OLD.tarefa_id
   OR NEW.nome_original IS NOT OLD.nome_original OR NEW.chave_r2 IS NOT OLD.chave_r2 OR NEW.tipo_mime IS NOT OLD.tipo_mime
   OR NEW.tamanho_bytes IS NOT OLD.tamanho_bytes OR NEW.sha256 IS NOT OLD.sha256 OR NEW.tipo_codigo IS NOT OLD.tipo_codigo
   OR NEW.enviado_por_usuario_id IS NOT OLD.enviado_por_usuario_id OR NEW.enviado_em IS NOT OLD.enviado_em
 BEGIN SELECT RAISE(ABORT, 'Anexo só pode ser removido uma vez'); END;
CREATE TRIGGER tarefa_anexo_sem_delete BEFORE DELETE ON tarefa_anexo
 BEGIN SELECT RAISE(ABORT, 'Anexo não se apaga; use remoção lógica'); END;

CREATE TABLE modelo_cronograma (
  prefeitura_id INTEGER NOT NULL REFERENCES prefeitura(id),
  id TEXT NOT NULL CHECK(length(id) <= 64),
  tipo_obra TEXT NOT NULL CHECK(length(trim(tipo_obra)) > 0 AND length(tipo_obra) <= 120),
  nome TEXT NOT NULL CHECK(length(trim(nome)) > 0 AND length(nome) <= 120),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK(ativo IN (0,1)),
  PRIMARY KEY (prefeitura_id, id)
);
CREATE TABLE modelo_tarefa (
  prefeitura_id INTEGER NOT NULL,
  modelo_id TEXT NOT NULL CHECK(length(modelo_id) <= 64),
  ordem INTEGER NOT NULL CHECK(typeof(ordem) = 'integer' AND ordem > 0),
  fase TEXT CHECK(length(fase) <= 120),
  nome TEXT NOT NULL CHECK(length(trim(nome)) > 0 AND length(nome) <= 120),
  duracao_prevista INTEGER CHECK(duracao_prevista IS NULL OR (typeof(duracao_prevista) = 'integer' AND duracao_prevista >= 0)),
  area_id TEXT CHECK(length(area_id) <= 64),
  macroetapa TEXT CHECK(macroetapa IN ('00','01','02','03','04','05','06')),
  PRIMARY KEY (prefeitura_id, modelo_id, ordem),
  FOREIGN KEY (prefeitura_id, modelo_id) REFERENCES modelo_cronograma(prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, area_id) REFERENCES area_equipe(prefeitura_id, id)
);
CREATE TRIGGER modelo_cronograma_sem_delete BEFORE DELETE ON modelo_cronograma
 BEGIN SELECT RAISE(ABORT, 'Modelo de cronograma não se apaga; desative'); END;
CREATE TRIGGER modelo_tarefa_sem_delete BEFORE DELETE ON modelo_tarefa
 BEGIN SELECT RAISE(ABORT, 'Tarefa do modelo não se apaga; desative o modelo'); END;

CREATE TABLE aviso_email (
  prefeitura_id INTEGER NOT NULL REFERENCES prefeitura(id),
  id TEXT NOT NULL CHECK(length(id) <= 64),
  usuario_id TEXT NOT NULL CHECK(length(trim(usuario_id)) > 0 AND length(usuario_id) <= 64),
  tipo TEXT NOT NULL CHECK(tipo IN ('nova','prazo','atrasada','macroetapa','resumo')),
  tarefa_id TEXT CHECK(length(tarefa_id) <= 100),
  projeto_id TEXT CHECK(length(projeto_id) <= 100),
  chave_unica TEXT NOT NULL CHECK(length(trim(chave_unica)) > 0),
  estado TEXT NOT NULL DEFAULT 'pendente' CHECK(estado IN ('pendente','simulado','enviado','falhou','descartado')),
  tentativas INTEGER NOT NULL DEFAULT 0 CHECK(typeof(tentativas) = 'integer' AND tentativas >= 0),
  criado_em TEXT NOT NULL CHECK(substr(criado_em,-1)='Z' AND substr(criado_em,11,1)='T' AND length(criado_em) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', criado_em) IS substr(criado_em,1,19)),
  processado_em TEXT CHECK(processado_em IS NULL OR (
    substr(processado_em,-1)='Z' AND substr(processado_em,11,1)='T' AND length(processado_em) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', processado_em) IS substr(processado_em,1,19)
    AND julianday(processado_em) >= julianday(criado_em)
  )),
  CHECK((estado = 'pendente') = (processado_em IS NULL)),
  CHECK(tipo = 'resumo' OR (tipo = 'macroetapa' AND projeto_id IS NOT NULL)
    OR (tipo IN ('nova','prazo','atrasada') AND tarefa_id IS NOT NULL)),
  PRIMARY KEY (prefeitura_id, id),
  UNIQUE (prefeitura_id, chave_unica),
  FOREIGN KEY (prefeitura_id, tarefa_id) REFERENCES etapa_cronograma(prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, projeto_id) REFERENCES projeto(prefeitura_id, id)
);
CREATE INDEX aviso_email_criado_idx ON aviso_email(prefeitura_id, criado_em);
CREATE INDEX aviso_email_pendente_idx ON aviso_email(prefeitura_id, estado) WHERE estado = 'pendente';
CREATE TRIGGER aviso_email_da_tarefa BEFORE INSERT ON aviso_email
 WHEN NEW.tarefa_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM aviso_email WHERE prefeitura_id = NEW.prefeitura_id AND (id = NEW.id OR chave_unica = NEW.chave_unica)
 ) AND NOT EXISTS (
   SELECT 1 FROM etapa_cronograma t JOIN cronograma c
     ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
   WHERE t.prefeitura_id = NEW.prefeitura_id AND t.id = NEW.tarefa_id AND t.removida_em IS NULL
     AND c.editado_na_tela = 1 AND c.projeto_id IS NOT NULL AND (NEW.projeto_id IS NULL OR c.projeto_id = NEW.projeto_id)
 )
 BEGIN SELECT RAISE(ABORT, 'Aviso exige tarefa ativa da obra'); END;
CREATE TRIGGER aviso_email_chave_fixa BEFORE UPDATE ON aviso_email
 WHEN NEW.prefeitura_id IS NOT OLD.prefeitura_id OR NEW.id IS NOT OLD.id OR NEW.usuario_id IS NOT OLD.usuario_id
   OR NEW.tipo IS NOT OLD.tipo OR NEW.tarefa_id IS NOT OLD.tarefa_id OR NEW.projeto_id IS NOT OLD.projeto_id
   OR NEW.chave_unica IS NOT OLD.chave_unica OR NEW.criado_em IS NOT OLD.criado_em
 BEGIN SELECT RAISE(ABORT, 'Identidade, alvo e criação do aviso não mudam'); END;
CREATE TRIGGER aviso_email_estado_final BEFORE UPDATE OF estado ON aviso_email
 WHEN OLD.estado IN ('enviado','descartado') AND NEW.estado IS NOT OLD.estado
 BEGIN SELECT RAISE(ABORT, 'Estado final do aviso não muda'); END;
CREATE TRIGGER aviso_email_retencao BEFORE DELETE ON aviso_email
 WHEN julianday(OLD.criado_em) >= julianday('now', '-90 days')
 BEGIN SELECT RAISE(ABORT, 'Aviso só pode ser apagado depois de 90 dias'); END;

-- REPLACE pode apagar a linha em conflito sem executar gatilhos de DELETE.
-- Recuse a colisão antes que o histórico ou os registros com remoção lógica sejam substituídos.
CREATE TRIGGER etapa_cronograma_sem_substituicao BEFORE INSERT ON etapa_cronograma
 WHEN EXISTS (
   SELECT 1 FROM etapa_cronograma t JOIN cronograma c
     ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
   WHERE t.prefeitura_id = NEW.prefeitura_id AND t.id = NEW.id
     AND (c.editado_na_tela = 1 OR t.removida_em IS NOT NULL OR t.responsavel_usuario_id IS NOT NULL)
 )
 BEGIN SELECT RAISE(ABORT, 'Tarefa protegida já existe'); END;
CREATE TRIGGER area_equipe_sem_substituicao BEFORE INSERT ON area_equipe
 WHEN EXISTS (
   SELECT 1 FROM area_equipe WHERE prefeitura_id = NEW.prefeitura_id AND (id = NEW.id)
 )
 BEGIN SELECT RAISE(ABORT, 'Área já existe'); END;
CREATE TRIGGER membro_area_sem_substituicao BEFORE INSERT ON membro_area
 WHEN EXISTS (
   SELECT 1 FROM membro_area WHERE prefeitura_id = NEW.prefeitura_id AND (id = NEW.id OR (ate IS NULL AND usuario_id = NEW.usuario_id))
 )
 BEGIN SELECT RAISE(ABORT, 'Vínculo de área já existe'); END;
CREATE TRIGGER chefia_area_sem_substituicao BEFORE INSERT ON chefia_area
 WHEN EXISTS (
   SELECT 1 FROM chefia_area WHERE prefeitura_id = NEW.prefeitura_id AND (id = NEW.id OR (ate IS NULL AND area_id = NEW.area_id AND usuario_id = NEW.usuario_id))
 )
 BEGIN SELECT RAISE(ABORT, 'Chefia já existe'); END;
CREATE TRIGGER ligacao_nome_sem_substituicao BEFORE INSERT ON ligacao_nome
 WHEN EXISTS (
   SELECT 1 FROM ligacao_nome WHERE prefeitura_id = NEW.prefeitura_id AND (id = NEW.id OR (desfeito_em IS NULL AND tipo = NEW.tipo AND chave_nome = NEW.chave_nome))
 )
 BEGIN SELECT RAISE(ABORT, 'Ligação já existe'); END;
CREATE TRIGGER tarefa_evento_sem_substituicao BEFORE INSERT ON tarefa_evento
 WHEN EXISTS (
   SELECT 1 FROM tarefa_evento WHERE prefeitura_id = NEW.prefeitura_id AND (id = NEW.id)
 )
 BEGIN SELECT RAISE(ABORT, 'Evento já existe'); END;
CREATE TRIGGER tarefa_anexo_sem_substituicao BEFORE INSERT ON tarefa_anexo
 WHEN EXISTS (
   SELECT 1 FROM tarefa_anexo WHERE prefeitura_id = NEW.prefeitura_id AND (id = NEW.id OR (removido_em IS NULL AND tarefa_id = NEW.tarefa_id AND sha256 = NEW.sha256))
 )
 BEGIN SELECT RAISE(ABORT, 'Anexo já existe'); END;
CREATE TRIGGER modelo_cronograma_sem_substituicao BEFORE INSERT ON modelo_cronograma
 WHEN EXISTS (
   SELECT 1 FROM modelo_cronograma WHERE prefeitura_id = NEW.prefeitura_id AND (id = NEW.id)
 )
 BEGIN SELECT RAISE(ABORT, 'Modelo de cronograma já existe'); END;
CREATE TRIGGER modelo_tarefa_sem_substituicao BEFORE INSERT ON modelo_tarefa
 WHEN EXISTS (
   SELECT 1 FROM modelo_tarefa WHERE prefeitura_id = NEW.prefeitura_id AND (modelo_id = NEW.modelo_id AND ordem = NEW.ordem)
 )
 BEGIN SELECT RAISE(ABORT, 'Tarefa do modelo já existe'); END;
CREATE TRIGGER aviso_email_sem_substituicao BEFORE INSERT ON aviso_email
 WHEN EXISTS (
   SELECT 1 FROM aviso_email WHERE prefeitura_id = NEW.prefeitura_id AND (id = NEW.id OR chave_unica = NEW.chave_unica)
 )
 BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER modelo_cronograma_chave_fixa BEFORE UPDATE OF prefeitura_id, id ON modelo_cronograma
 WHEN NEW.prefeitura_id IS NOT OLD.prefeitura_id OR NEW.id IS NOT OLD.id
 BEGIN SELECT RAISE(ABORT, 'Prefeitura e código do modelo não mudam'); END;
CREATE TRIGGER modelo_tarefa_chave_fixa BEFORE UPDATE OF prefeitura_id, modelo_id, ordem ON modelo_tarefa
 WHEN NEW.prefeitura_id IS NOT OLD.prefeitura_id OR NEW.modelo_id IS NOT OLD.modelo_id OR NEW.ordem IS NOT OLD.ordem
 BEGIN SELECT RAISE(ABORT, 'Prefeitura, modelo e ordem da tarefa do modelo não mudam'); END;
