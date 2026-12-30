-- Ligação de uma contratação com VÁRIOS projetos (ex.: um pregão que atende muitas unidades). Só acrescenta uma tabela.
-- contratacao.projeto_id continua sendo o projeto principal; a leitura une os dois. Remoção só lógica; religar = limpar a remoção.
CREATE TABLE contratacao_projeto (
  prefeitura_id INTEGER NOT NULL,
  contratacao_id TEXT NOT NULL,
  projeto_id TEXT NOT NULL,
  criado_por TEXT NOT NULL CHECK (length(criado_por) BETWEEN 1 AND 254),
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  removido_em TEXT,
  removido_por TEXT CHECK (removido_por IS NULL OR length(removido_por) BETWEEN 1 AND 254),
  CHECK ((removido_em IS NULL) = (removido_por IS NULL)),
  PRIMARY KEY (prefeitura_id, contratacao_id, projeto_id),
  FOREIGN KEY (prefeitura_id, contratacao_id) REFERENCES contratacao (prefeitura_id, id),
  FOREIGN KEY (prefeitura_id, projeto_id) REFERENCES projeto (prefeitura_id, id)
);
CREATE INDEX contratacao_projeto_por_projeto_idx ON contratacao_projeto (prefeitura_id, projeto_id) WHERE removido_em IS NULL;
CREATE TRIGGER contratacao_projeto_ativa BEFORE INSERT ON contratacao_projeto
WHEN NOT EXISTS (SELECT 1 FROM contratacao WHERE prefeitura_id = NEW.prefeitura_id AND id = NEW.contratacao_id AND removida_em IS NULL)
BEGIN SELECT RAISE(ABORT, 'Contratação inexistente ou removida'); END;
CREATE TRIGGER contratacao_projeto_sem_substituicao BEFORE INSERT ON contratacao_projeto
WHEN EXISTS (SELECT 1 FROM contratacao_projeto WHERE prefeitura_id = NEW.prefeitura_id AND contratacao_id = NEW.contratacao_id AND projeto_id = NEW.projeto_id)
BEGIN SELECT RAISE(ABORT, 'Ligação já existe'); END;
CREATE TRIGGER contratacao_projeto_teto BEFORE INSERT ON contratacao_projeto
WHEN (SELECT count(*) FROM contratacao_projeto WHERE prefeitura_id = NEW.prefeitura_id AND contratacao_id = NEW.contratacao_id) >= 100
BEGIN SELECT RAISE(ABORT, 'Limite de projetos por contratação'); END;
CREATE TRIGGER contratacao_projeto_chave_imutavel BEFORE UPDATE OF prefeitura_id, contratacao_id, projeto_id, criado_por, criado_em ON contratacao_projeto
BEGIN SELECT RAISE(ABORT, 'Chave da ligação não muda'); END;
CREATE TRIGGER contratacao_projeto_sem_delete BEFORE DELETE ON contratacao_projeto BEGIN SELECT RAISE(ABORT, 'Remoção só lógica'); END;
