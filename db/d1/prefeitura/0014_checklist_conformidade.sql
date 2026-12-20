-- Checklist de conformidade (desenho docs/govnexa/desenho-checklist.md). Só acrescenta tabelas.
-- Usuários são conferidos no banco central pelo código; aqui só tamanho e texto não vazio.
CREATE TABLE checklist_modelo (
  prefeitura_id INTEGER NOT NULL REFERENCES prefeitura(id),
  id TEXT NOT NULL CHECK(length(trim(id)) > 0 AND length(id) <= 64),
  nome TEXT NOT NULL CHECK(length(trim(nome)) > 0 AND length(nome) <= 80),
  chave_nome TEXT NOT NULL CHECK(length(trim(chave_nome)) > 0 AND length(chave_nome) <= 80),
  versao INTEGER NOT NULL CHECK(typeof(versao) = 'integer' AND versao >= 1),
  anterior_id TEXT CHECK(anterior_id IS NULL OR (length(trim(anterior_id)) > 0 AND length(anterior_id) <= 64)),
  tipo_codigo TEXT,
  descricao TEXT CHECK(descricao IS NULL OR length(descricao) <= 300),
  ativo INTEGER NOT NULL DEFAULT 0 CHECK(ativo IN (0,1)),
  criado_por_usuario_id TEXT NOT NULL CHECK(length(trim(criado_por_usuario_id)) > 0 AND length(criado_por_usuario_id) <= 64),
  criado_em TEXT NOT NULL CHECK(substr(criado_em,-1)='Z' AND substr(criado_em,11,1)='T' AND length(criado_em) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', criado_em) IS substr(criado_em,1,19)),
  CHECK((versao = 1) = (anterior_id IS NULL)),
  PRIMARY KEY (prefeitura_id, id),
  UNIQUE (prefeitura_id, chave_nome, versao),
  FOREIGN KEY (prefeitura_id, tipo_codigo) REFERENCES tipo_documento(prefeitura_id, codigo),
  FOREIGN KEY (prefeitura_id, anterior_id) REFERENCES checklist_modelo(prefeitura_id, id)
);
CREATE UNIQUE INDEX checklist_modelo_ativo_uq ON checklist_modelo(prefeitura_id, chave_nome) WHERE ativo = 1;
CREATE TRIGGER checklist_modelo_sem_substituicao BEFORE INSERT ON checklist_modelo
 WHEN EXISTS (SELECT 1 FROM checklist_modelo WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.id)
 BEGIN SELECT RAISE(ABORT, 'Modelo de checklist já existe'); END;
CREATE TRIGGER checklist_modelo_teto BEFORE INSERT ON checklist_modelo
 WHEN (SELECT count(*) FROM checklist_modelo WHERE prefeitura_id = NEW.prefeitura_id) >= 2000
 BEGIN SELECT RAISE(ABORT, 'Limite de 2000 modelos de checklist'); END;
-- Versão = maior da mesma chave + 1; a anterior é exatamente a versão de baixo, com a mesma chave.
CREATE TRIGGER checklist_modelo_versao BEFORE INSERT ON checklist_modelo
 WHEN NEW.versao IS NOT (SELECT coalesce(max(versao), 0) + 1 FROM checklist_modelo WHERE prefeitura_id = NEW.prefeitura_id AND chave_nome = NEW.chave_nome)
   OR (NEW.anterior_id IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM checklist_modelo a WHERE a.prefeitura_id = NEW.prefeitura_id AND a.id = NEW.anterior_id
       AND a.chave_nome = NEW.chave_nome AND a.versao = NEW.versao - 1))
 BEGIN SELECT RAISE(ABORT, 'Conflito de versão do modelo de checklist'); END;
CREATE TRIGGER checklist_modelo_imutavel BEFORE UPDATE ON checklist_modelo
 WHEN NEW.prefeitura_id IS NOT OLD.prefeitura_id OR NEW.id IS NOT OLD.id OR NEW.nome IS NOT OLD.nome
   OR NEW.chave_nome IS NOT OLD.chave_nome OR NEW.versao IS NOT OLD.versao OR NEW.anterior_id IS NOT OLD.anterior_id
   OR NEW.tipo_codigo IS NOT OLD.tipo_codigo OR NEW.descricao IS NOT OLD.descricao
   OR NEW.criado_por_usuario_id IS NOT OLD.criado_por_usuario_id OR NEW.criado_em IS NOT OLD.criado_em
 BEGIN SELECT RAISE(ABORT, 'Modelo de checklist não muda; grave uma versão nova'); END;
CREATE TRIGGER checklist_modelo_reativar BEFORE UPDATE OF ativo ON checklist_modelo
 WHEN NEW.ativo = 1 AND OLD.ativo = 0 AND EXISTS (
   SELECT 1 FROM checklist_modelo WHERE prefeitura_id = NEW.prefeitura_id AND chave_nome = NEW.chave_nome AND versao > NEW.versao)
 BEGIN SELECT RAISE(ABORT, 'Há uma versão mais nova deste modelo. Reative a mais recente.'); END;
CREATE TRIGGER checklist_modelo_sem_delete BEFORE DELETE ON checklist_modelo
 BEGIN SELECT RAISE(ABORT, 'Modelo de checklist não se apaga; desative'); END;

CREATE TABLE checklist_item_modelo (
  prefeitura_id INTEGER NOT NULL,
  modelo_id TEXT NOT NULL CHECK(length(modelo_id) <= 64),
  ordem INTEGER NOT NULL CHECK(typeof(ordem) = 'integer' AND ordem BETWEEN 1 AND 100),
  texto TEXT NOT NULL CHECK(length(trim(texto)) > 0 AND length(texto) <= 300),
  base_legal TEXT CHECK(base_legal IS NULL OR (length(trim(base_legal)) > 0 AND length(base_legal) <= 120)),
  orientacao TEXT CHECK(orientacao IS NULL OR (length(trim(orientacao)) > 0 AND length(orientacao) <= 500)),
  PRIMARY KEY (prefeitura_id, modelo_id, ordem),
  FOREIGN KEY (prefeitura_id, modelo_id) REFERENCES checklist_modelo(prefeitura_id, id)
);
CREATE TRIGGER checklist_item_modelo_sem_substituicao BEFORE INSERT ON checklist_item_modelo
 WHEN EXISTS (SELECT 1 FROM checklist_item_modelo WHERE prefeitura_id = NEW.prefeitura_id AND modelo_id = NEW.modelo_id AND ordem = NEW.ordem)
 BEGIN SELECT RAISE(ABORT, 'Item do modelo já existe'); END;
CREATE TRIGGER checklist_item_modelo_em_uso BEFORE INSERT ON checklist_item_modelo
 WHEN EXISTS (SELECT 1 FROM checklist WHERE prefeitura_id = NEW.prefeitura_id AND modelo_id = NEW.modelo_id)
 BEGIN SELECT RAISE(ABORT, 'Modelo já usado em checklist; grave uma versão nova'); END;
CREATE TRIGGER checklist_item_modelo_sem_update BEFORE UPDATE ON checklist_item_modelo
 BEGIN SELECT RAISE(ABORT, 'Item do modelo não muda; grave uma versão nova'); END;
CREATE TRIGGER checklist_item_modelo_sem_delete BEFORE DELETE ON checklist_item_modelo
 BEGIN SELECT RAISE(ABORT, 'Item do modelo não se apaga'); END;

CREATE TABLE checklist (
  prefeitura_id INTEGER NOT NULL,
  id TEXT NOT NULL CHECK(length(trim(id)) > 0 AND length(id) <= 64),
  projeto_id TEXT NOT NULL CHECK(length(projeto_id) <= 100),
  modelo_id TEXT NOT NULL CHECK(length(modelo_id) <= 64),
  chave_nome TEXT NOT NULL CHECK(length(trim(chave_nome)) > 0 AND length(chave_nome) <= 80),
  criado_por_usuario_id TEXT NOT NULL CHECK(length(trim(criado_por_usuario_id)) > 0 AND length(criado_por_usuario_id) <= 64),
  criado_em TEXT NOT NULL CHECK(substr(criado_em,-1)='Z' AND substr(criado_em,11,1)='T' AND length(criado_em) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', criado_em) IS substr(criado_em,1,19)),
  arquivado_em TEXT CHECK(arquivado_em IS NULL OR (substr(arquivado_em,-1)='Z' AND substr(arquivado_em,11,1)='T' AND length(arquivado_em) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', arquivado_em) IS substr(arquivado_em,1,19))),
  arquivado_por_usuario_id TEXT CHECK(arquivado_por_usuario_id IS NULL OR (length(trim(arquivado_por_usuario_id)) > 0 AND length(arquivado_por_usuario_id) <= 64)),
  motivo_arquivo TEXT CHECK(motivo_arquivo IS NULL OR (length(trim(motivo_arquivo)) > 0 AND length(motivo_arquivo) <= 300)),
  CHECK((arquivado_em IS NULL) = (arquivado_por_usuario_id IS NULL) AND (arquivado_em IS NULL) = (motivo_arquivo IS NULL)),
  PRIMARY KEY (prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, projeto_id) REFERENCES projeto(prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, modelo_id) REFERENCES checklist_modelo(prefeitura_id, id)
);
CREATE UNIQUE INDEX checklist_ativo_uq ON checklist(prefeitura_id, projeto_id, chave_nome) WHERE arquivado_em IS NULL;
CREATE INDEX checklist_projeto_idx ON checklist(prefeitura_id, projeto_id);
CREATE TRIGGER checklist_sem_substituicao BEFORE INSERT ON checklist
 WHEN EXISTS (SELECT 1 FROM checklist WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.id)
 BEGIN SELECT RAISE(ABORT, 'Checklist já existe'); END;
CREATE TRIGGER checklist_ativo_unico BEFORE INSERT ON checklist
 WHEN EXISTS (SELECT 1 FROM checklist WHERE prefeitura_id = NEW.prefeitura_id AND projeto_id = NEW.projeto_id
   AND chave_nome = NEW.chave_nome AND arquivado_em IS NULL)
 BEGIN SELECT RAISE(ABORT, 'Já existe um checklist ativo desta peça neste projeto.'); END;
CREATE TRIGGER checklist_modelo_ativo BEFORE INSERT ON checklist
 WHEN NEW.arquivado_em IS NOT NULL OR NOT EXISTS (
   SELECT 1 FROM checklist_modelo m WHERE m.prefeitura_id = NEW.prefeitura_id AND m.id = NEW.modelo_id
     AND m.ativo = 1 AND m.chave_nome = NEW.chave_nome)
 BEGIN SELECT RAISE(ABORT, 'Modelo de checklist inativo'); END;
CREATE TRIGGER checklist_teto BEFORE INSERT ON checklist
 WHEN (SELECT count(*) FROM checklist WHERE prefeitura_id = NEW.prefeitura_id AND projeto_id = NEW.projeto_id) >= 50
 BEGIN SELECT RAISE(ABORT, 'Limite de 50 checklists no projeto'); END;
CREATE TRIGGER checklist_arquivar BEFORE UPDATE ON checklist
 WHEN OLD.arquivado_em IS NOT NULL OR NEW.arquivado_em IS NULL
   OR NEW.prefeitura_id IS NOT OLD.prefeitura_id OR NEW.id IS NOT OLD.id OR NEW.projeto_id IS NOT OLD.projeto_id
   OR NEW.modelo_id IS NOT OLD.modelo_id OR NEW.chave_nome IS NOT OLD.chave_nome
   OR NEW.criado_por_usuario_id IS NOT OLD.criado_por_usuario_id OR NEW.criado_em IS NOT OLD.criado_em
 BEGIN SELECT RAISE(ABORT, 'Checklist só pode ser arquivado uma vez'); END;
CREATE TRIGGER checklist_sem_delete BEFORE DELETE ON checklist
 BEGIN SELECT RAISE(ABORT, 'Checklist não se apaga; arquive'); END;

CREATE TABLE checklist_resposta (
  prefeitura_id INTEGER NOT NULL,
  id TEXT NOT NULL CHECK(length(trim(id)) > 0 AND length(id) <= 64),
  checklist_id TEXT NOT NULL CHECK(length(checklist_id) <= 64),
  item_ordem INTEGER NOT NULL CHECK(typeof(item_ordem) = 'integer' AND item_ordem BETWEEN 1 AND 100),
  seq INTEGER NOT NULL CHECK(typeof(seq) = 'integer' AND seq > 0),
  situacao TEXT NOT NULL CHECK(situacao IN ('pendente','atende','nao_atende','nao_se_aplica')),
  documento_id TEXT CHECK(documento_id IS NULL OR length(documento_id) <= 64),
  sei_processo TEXT CHECK(sei_processo IS NULL OR (length(trim(sei_processo)) > 0 AND length(sei_processo) <= 40)),
  sei_volume TEXT CHECK(sei_volume IS NULL OR (length(trim(sei_volume)) > 0 AND length(sei_volume) <= 20)),
  sei_pagina TEXT CHECK(sei_pagina IS NULL OR (length(trim(sei_pagina)) > 0 AND length(sei_pagina) <= 20)),
  observacao TEXT CHECK(observacao IS NULL OR (length(trim(observacao)) > 0 AND length(observacao) <= 1000)),
  respondido_por_usuario_id TEXT NOT NULL CHECK(length(trim(respondido_por_usuario_id)) > 0 AND length(respondido_por_usuario_id) <= 64),
  em TEXT NOT NULL CHECK(substr(em,-1)='Z' AND substr(em,11,1)='T' AND length(em) BETWEEN 20 AND 30 AND strftime('%Y-%m-%dT%H:%M:%S', em) IS substr(em,1,19)),
  CHECK(situacao <> 'atende' OR documento_id IS NOT NULL OR (sei_processo IS NOT NULL AND sei_pagina IS NOT NULL)),
  CHECK(situacao <> 'nao_se_aplica' OR (observacao IS NOT NULL AND length(trim(observacao)) > 0)),
  CHECK(sei_processo IS NOT NULL OR (sei_volume IS NULL AND sei_pagina IS NULL)),
  PRIMARY KEY (prefeitura_id, id),
  UNIQUE (prefeitura_id, checklist_id, item_ordem, seq),
  FOREIGN KEY (prefeitura_id, checklist_id) REFERENCES checklist(prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, documento_id) REFERENCES documento(prefeitura_id, id)
);
CREATE TRIGGER checklist_resposta_sem_substituicao BEFORE INSERT ON checklist_resposta
 WHEN EXISTS (SELECT 1 FROM checklist_resposta WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.id)
 BEGIN SELECT RAISE(ABORT, 'Resposta já existe'); END;
CREATE TRIGGER checklist_resposta_ativo BEFORE INSERT ON checklist_resposta
 WHEN NOT EXISTS (SELECT 1 FROM checklist WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.checklist_id AND arquivado_em IS NULL)
 BEGIN SELECT RAISE(ABORT, 'Este checklist está arquivado.'); END;
CREATE TRIGGER checklist_resposta_item BEFORE INSERT ON checklist_resposta
 WHEN NOT EXISTS (
   SELECT 1 FROM checklist c JOIN checklist_item_modelo i ON i.prefeitura_id = c.prefeitura_id AND i.modelo_id = c.modelo_id
   WHERE c.prefeitura_id = NEW.prefeitura_id AND c.id = NEW.checklist_id AND i.ordem = NEW.item_ordem)
 BEGIN SELECT RAISE(ABORT, 'Item não pertence ao checklist'); END;
CREATE TRIGGER checklist_resposta_seq BEFORE INSERT ON checklist_resposta
 WHEN NEW.seq IS NOT (SELECT coalesce(max(seq), 0) + 1 FROM checklist_resposta
   WHERE prefeitura_id = NEW.prefeitura_id AND checklist_id = NEW.checklist_id AND item_ordem = NEW.item_ordem)
 BEGIN SELECT RAISE(ABORT, 'Outra pessoa alterou este item'); END;
CREATE TRIGGER checklist_resposta_documento BEFORE INSERT ON checklist_resposta
 WHEN NEW.documento_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM documento d JOIN checklist c ON c.prefeitura_id = d.prefeitura_id AND c.projeto_id = d.projeto_id
   WHERE d.prefeitura_id = NEW.prefeitura_id AND d.id = NEW.documento_id AND d.removido_em IS NULL AND c.id = NEW.checklist_id)
 BEGIN SELECT RAISE(ABORT, 'Documento removido ou de outro projeto'); END;
CREATE TRIGGER checklist_resposta_teto_item BEFORE INSERT ON checklist_resposta
 WHEN (SELECT count(*) FROM checklist_resposta WHERE prefeitura_id = NEW.prefeitura_id AND checklist_id = NEW.checklist_id AND item_ordem = NEW.item_ordem) >= 50
 BEGIN SELECT RAISE(ABORT, 'Limite de 50 alterações do item'); END;
CREATE TRIGGER checklist_resposta_teto BEFORE INSERT ON checklist_resposta
 WHEN (SELECT count(*) FROM checklist_resposta WHERE prefeitura_id = NEW.prefeitura_id AND checklist_id = NEW.checklist_id) >= 3000
 BEGIN SELECT RAISE(ABORT, 'Limite de 3000 alterações do checklist'); END;
CREATE TRIGGER checklist_resposta_sem_update BEFORE UPDATE ON checklist_resposta
 BEGIN SELECT RAISE(ABORT, 'Resposta do checklist é imutável'); END;
CREATE TRIGGER checklist_resposta_sem_delete BEFORE DELETE ON checklist_resposta
 BEGIN SELECT RAISE(ABORT, 'Resposta do checklist é imutável'); END;

-- Sementes: uma só cópia do texto, usada agora (prefeituras existentes) e pelo gatilho (prefeituras novas).
CREATE TABLE checklist_semente_modelo (
  id TEXT PRIMARY KEY, nome TEXT NOT NULL, chave_nome TEXT NOT NULL, tipo_codigo TEXT NOT NULL, ordem INTEGER NOT NULL
);
CREATE TABLE checklist_semente_item (
  modelo_id TEXT NOT NULL REFERENCES checklist_semente_modelo(id), ordem INTEGER NOT NULL, texto TEXT NOT NULL, base_legal TEXT,
  PRIMARY KEY (modelo_id, ordem)
);
INSERT INTO checklist_semente_modelo (id, nome, chave_nome, tipo_codigo, ordem) VALUES
 ('sug-dfd-v1', 'DFD', 'dfd', 'dfd', 10),
 ('sug-etp-v1', 'ETP', 'etp', 'etp', 20),
 ('sug-tr-v1', 'TR', 'tr', 'tr', 30),
 ('sug-mapa-riscos-v1', 'Mapa de riscos', 'mapa de riscos', 'mapa_riscos', 40),
 ('sug-orcamento-v1', 'Orçamento de referência', 'orçamento de referência', 'orcamento_referencia', 50);
INSERT INTO checklist_semente_item (modelo_id, ordem, texto, base_legal) VALUES
 ('sug-dfd-v1', 1, 'Justificativa da necessidade da contratação', NULL),
 ('sug-dfd-v1', 2, 'Descrição sucinta do objeto', NULL),
 ('sug-dfd-v1', 3, 'Quantidade estimada', NULL),
 ('sug-dfd-v1', 4, 'Data pretendida para a conclusão', NULL),
 ('sug-dfd-v1', 5, 'Setor requisitante e responsável identificados', NULL),
 ('sug-dfd-v1', 6, 'Grau de prioridade', NULL),
 ('sug-dfd-v1', 7, 'Vinculação ao plano de contratações anual, quando houver', 'Lei 14.133/2021, art. 12, VII'),
 ('sug-etp-v1', 1, 'Descrição da necessidade', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 2, 'Previsão no plano de contratações anual', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 3, 'Requisitos da contratação', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 4, 'Estimativa das quantidades com memória de cálculo', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 5, 'Levantamento de mercado e justificativa da solução escolhida', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 6, 'Estimativa do valor', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 7, 'Descrição da solução como um todo', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 8, 'Justificativa para o parcelamento ou não', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 9, 'Resultados pretendidos', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 10, 'Providências prévias ao contrato', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 11, 'Contratações correlatas ou interdependentes', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 12, 'Impactos ambientais e medidas mitigadoras', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-etp-v1', 13, 'Posicionamento conclusivo sobre a adequação da contratação', 'Lei 14.133/2021, art. 18, §1º'),
 ('sug-tr-v1', 1, 'Objeto, quantitativos, prazo e possibilidade de prorrogação', 'Lei 14.133/2021, art. 6º, XXIII'),
 ('sug-tr-v1', 2, 'Fundamentação da contratação', 'Lei 14.133/2021, art. 6º, XXIII'),
 ('sug-tr-v1', 3, 'Descrição da solução como um todo', 'Lei 14.133/2021, art. 6º, XXIII'),
 ('sug-tr-v1', 4, 'Requisitos da contratação', 'Lei 14.133/2021, art. 6º, XXIII'),
 ('sug-tr-v1', 5, 'Modelo de execução do objeto', 'Lei 14.133/2021, art. 6º, XXIII'),
 ('sug-tr-v1', 6, 'Modelo de gestão do contrato', 'Lei 14.133/2021, art. 6º, XXIII'),
 ('sug-tr-v1', 7, 'Critérios de medição e de pagamento', 'Lei 14.133/2021, art. 6º, XXIII'),
 ('sug-tr-v1', 8, 'Forma e critérios de seleção do fornecedor', 'Lei 14.133/2021, art. 6º, XXIII'),
 ('sug-tr-v1', 9, 'Estimativa do valor com memória de cálculo', 'Lei 14.133/2021, art. 6º, XXIII'),
 ('sug-tr-v1', 10, 'Adequação orçamentária', 'Lei 14.133/2021, art. 6º, XXIII'),
 ('sug-mapa-riscos-v1', 1, 'Riscos identificados por fase', NULL),
 ('sug-mapa-riscos-v1', 2, 'Probabilidade e impacto de cada risco', NULL),
 ('sug-mapa-riscos-v1', 3, 'Ações preventivas', NULL),
 ('sug-mapa-riscos-v1', 4, 'Ações de contingência', NULL),
 ('sug-mapa-riscos-v1', 5, 'Responsável por cada ação', NULL),
 ('sug-mapa-riscos-v1', 6, 'Data da última atualização', NULL),
 ('sug-orcamento-v1', 1, 'Fontes de preço identificadas e com data', 'Lei 14.133/2021, art. 23'),
 ('sug-orcamento-v1', 2, 'Data-base do orçamento', NULL),
 ('sug-orcamento-v1', 3, 'Quantitativos compatíveis com o projeto ou o TR', NULL),
 ('sug-orcamento-v1', 4, 'Composições de custo unitário', NULL),
 ('sug-orcamento-v1', 5, 'BDI e encargos sociais explicitados', NULL),
 ('sug-orcamento-v1', 6, 'Responsável técnico identificado', NULL);
CREATE TRIGGER checklist_semente_modelo_fixa BEFORE INSERT ON checklist_semente_modelo BEGIN SELECT RAISE(ABORT, 'Semente fixa'); END;
CREATE TRIGGER checklist_semente_modelo_sem_update BEFORE UPDATE ON checklist_semente_modelo BEGIN SELECT RAISE(ABORT, 'Semente fixa'); END;
CREATE TRIGGER checklist_semente_modelo_sem_delete BEFORE DELETE ON checklist_semente_modelo BEGIN SELECT RAISE(ABORT, 'Semente fixa'); END;
CREATE TRIGGER checklist_semente_item_fixa BEFORE INSERT ON checklist_semente_item BEGIN SELECT RAISE(ABORT, 'Semente fixa'); END;
CREATE TRIGGER checklist_semente_item_sem_update BEFORE UPDATE ON checklist_semente_item BEGIN SELECT RAISE(ABORT, 'Semente fixa'); END;
CREATE TRIGGER checklist_semente_item_sem_delete BEFORE DELETE ON checklist_semente_item BEGIN SELECT RAISE(ABORT, 'Semente fixa'); END;

INSERT INTO checklist_modelo (prefeitura_id, id, nome, chave_nome, versao, anterior_id, tipo_codigo, descricao, ativo, criado_por_usuario_id, criado_em)
 SELECT p.id, s.id, s.nome, s.chave_nome, 1, NULL, s.tipo_codigo, NULL, 1, 'sistema', strftime('%Y-%m-%dT%H:%M:%fZ','now')
 FROM prefeitura p CROSS JOIN checklist_semente_modelo s
 WHERE EXISTS (SELECT 1 FROM tipo_documento t WHERE t.prefeitura_id = p.id AND t.codigo = s.tipo_codigo)
 ORDER BY p.id, s.ordem;
INSERT INTO checklist_item_modelo (prefeitura_id, modelo_id, ordem, texto, base_legal, orientacao)
 SELECT m.prefeitura_id, i.modelo_id, i.ordem, i.texto, i.base_legal, NULL
 FROM checklist_modelo m JOIN checklist_semente_item i ON i.modelo_id = m.id
 ORDER BY m.prefeitura_id, i.modelo_id, i.ordem;
-- Prefeitura nova: o gatilho garante os tipos antes de usá-los (INSERT OR IGNORE, mesmos valores da 0003),
-- sem depender da ordem em que o SQLite dispara os gatilhos AFTER INSERT.
CREATE TRIGGER zz_prefeitura_checklists AFTER INSERT ON prefeitura BEGIN
 INSERT OR IGNORE INTO tipo_documento (prefeitura_id, codigo, nome, descricao, sistema, ativo, ordem) VALUES
  (NEW.id, 'dfd', 'DFD', 'Documento de Formalização da Demanda', 1, 1, 10),
  (NEW.id, 'etp', 'ETP', 'Estudo Técnico Preliminar', 1, 1, 20),
  (NEW.id, 'tr', 'TR', 'Termo de Referência', 1, 1, 30),
  (NEW.id, 'mapa_riscos', 'Mapa de riscos', NULL, 0, 0, 40),
  (NEW.id, 'orcamento_referencia', 'Orçamento de referência', NULL, 0, 0, 60);
 INSERT INTO checklist_modelo (prefeitura_id, id, nome, chave_nome, versao, anterior_id, tipo_codigo, descricao, ativo, criado_por_usuario_id, criado_em)
  SELECT NEW.id, s.id, s.nome, s.chave_nome, 1, NULL, s.tipo_codigo, NULL, 1, 'sistema', strftime('%Y-%m-%dT%H:%M:%fZ','now')
  FROM checklist_semente_modelo s ORDER BY s.ordem;
 INSERT INTO checklist_item_modelo (prefeitura_id, modelo_id, ordem, texto, base_legal, orientacao)
  SELECT NEW.id, i.modelo_id, i.ordem, i.texto, i.base_legal, NULL FROM checklist_semente_item i ORDER BY i.modelo_id, i.ordem;
END;
