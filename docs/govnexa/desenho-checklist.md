# Desenho: checklist de conformidade (GovNexa)

Estado: **desenho e ordem de serviço** (🟣 Opus, 10/12/2026, corrigido após a revisão independente do mesmo dia), sobre a `main` 23b6f8b. Faixa **C** (migração nova). Sem código de aplicação aqui; o SQL da seção 3 é literal e foi validado em SQLite (Node `node:sqlite`) sobre as migrações 0001–0013. O executor cumpre e pergunta se algo for ambíguo.

## 1. Regras
1. Checklist = lista de itens de conferência de **uma peça** (DFD, ETP, TR, mapa de riscos, orçamento de referência; gestor e admin criam outras) aplicada a **um projeto**. Começa pela fase preparatória; não se liga a macroetapa nesta entrega.
2. O sistema **não redige** nada. Cada item recebe: situação (`pendente`, `atende`, `nao_atende`, `nao_se_aplica`), referência opcional e observação.
3. **Referência** = documento ativo do mesmo projeto (tabela `documento`, já no R2) e/ou processo SEI com volume (opcional) e página. `atende` exige referência válida: documento **ou** (processo SEI **e** página). `nao_se_aplica` exige observação não vazia. Em `pendente` e `nao_atende` a referência é permitida e gravada. Voltar a `pendente` é permitido.
4. Resposta nunca é alterada nem apagada: cada mudança é uma linha nova com `seq` = anterior + 1 do mesmo item. A situação atual do item é a de maior `seq`; as anteriores aparecem em "Ver alterações".
5. **Conformidade declarada** = itens cuja situação atual é `atende` com referência válida ÷ (itens − itens `nao_se_aplica`), arredondado **para baixo** (`Math.floor`). Sem item aplicável: "—". Referência válida na leitura = documento ainda ativo do projeto **ou** (`sei_processo` e `sei_pagina`). Um `atende` cujo único apoio é documento removido depois conta como pendente e mostra "Documento removido: indique outra referência."
6. Modelo (peça + itens) nunca é apagado nem editado. "Salvar alterações" grava **versão nova** (`versao` = maior da mesma `chave_nome` + 1, `anterior_id` = versão de baixo) num lote único, nesta ordem: (a) `INSERT` da nova com `ativo = 0`; (b) `INSERT ... SELECT` dos itens a partir de `json_each(?)`; (c) `UPDATE checklist_modelo SET ativo = 0 WHERE prefeitura_id = ? AND id = ? AND ativo = 1` (anterior); (d) `UPDATE checklist_modelo SET ativo = 1 WHERE prefeitura_id = ? AND id = ?` (nova). Modelo novo: (a), (b) e (d) com `versao = 1`, `anterior_id = NULL`. Qualquer erro do lote (corrida no único, gatilho de versão) → 409 com o texto de `src/lib/cronograma/modelos.ts:12` ("Os modelos foram alterados por outra pessoa. Recarregue a página e tente de novo.").
7. A versão nova **mantém a `chave_nome`**: o nome só pode mudar se `chaveNome(novo) === chave_nome` (só maiúsculas e espaços); o gatilho confere contra a anterior. Peça com outro nome = modelo novo. Só a versão mais recente de uma chave pode ser reativada; senão 409 "Há uma versão mais nova deste modelo. Reative a mais recente."
8. `tipo_codigo` (opcional) do modelo: o app só aceita tipo **existente e ativo** da prefeitura; a versão nova pode manter o tipo da anterior mesmo que ele tenha sido desativado. `mapa_riscos` e `orcamento_referencia` nascem **desativados** em `tipo_documento` (0003); os modelos sugeridos dessas peças funcionam assim mesmo (o tipo só ordena a lista de documentos).
9. O checklist já iniciado fica na versão em que nasceu. Para usar a nova: arquivar (motivo obrigatório) e iniciar outro; as respostas não migram. Um checklist **ativo** por projeto e `chave_nome`. Arquivado é só leitura.
10. Prefeitura sempre da sessão. Leitura (GET): `usuarioPode(usuario, 'ver')`; com banco (`Astro.locals.repositorio?.podeGravar`), exige também `lerEquipe(env, usuario)` não nula, senão 403. Gravação (POST): `lerFormularioEquipe` com `autorizar` que chama `lerEquipe` e decide por `pode(equipe.ator.perfil, acao)` (perfil lido no central, não o da sessão). Sem banco (modo exemplo): "O checklist está disponível quando o banco da prefeitura está conectado." e nada é gravado.
11. Ids: modelo validado por `idEquipe` (`src/lib/cronograma/equipe.ts:21`); checklist, resposta e documento por `ID_DOCUMENTO` (UUID, `src/lib/documentos/regras.ts:56`); projeto por `ID_PROJETO`. Ids novos: `crypto.randomUUID()`. Checklist, item ou documento de outra prefeitura ou de outro projeto, ou id inválido: sempre **404 "Checklist não encontrado."** (não revela existência).
12. Histórico do projeto: no mesmo lote do início e do arquivamento, `INSERT INTO evento_projeto (id, prefeitura_id, projeto_id, tipo, origem, autor, em, motivo, descricao) SELECT ?, ?, ?, 'checklist_iniciado'|'checklist_arquivado', 'cadastro', ?, ?, ?, ? WHERE changes() = 1`, com `autor` = `usuario.email` (igual a `localizacao_alterada`, `src/lib/repositorio/d1.ts:331` e `src/lib/mapa/servico.ts:70`), `descricao` = "Checklist <nome> v<versao>", `motivo` = motivo do arquivamento (NULL no início). Respostas não vão ao Histórico (a própria tabela é o histórico).
13. Datas com `dataHoraBr`/`dataBr` (`src/lib/datas.ts`). Links com `comVolta(href, aquiDe(Astro.url))`; telas com `Voltar.astro`.

## 2. Permissões (nova ação `gerir_checklists` em `src/lib/usuarios/tipos.ts` e `index.ts`: admin e gestor)
| Ação | admin | gestor | editor | leitura |
|---|---|---|---|---|
| Ver checklists, alterações e impressão (`ver`) | sim | sim | sim | sim |
| Iniciar checklist e responder item (`editar_projeto`) | sim | sim | sim | não |
| Arquivar checklist (`aprovar_etapa`) | sim | sim | não | não |
| Criar, versionar, desativar e reativar modelos (`gerir_checklists`) | sim | sim | não | não |

## 3. Migração `db/d1/prefeitura/0014_checklist_conformidade.sql` (copiar literalmente; só acrescenta)
Sementes: uma só cópia do texto em `checklist_semente_modelo`/`checklist_semente_item` (fixas por gatilho), usada para as prefeituras existentes e, por gatilho, para as novas. Os nomes/`chave_nome`/`tipo_codigo` são literais: DFD/dfd/dfd; ETP/etp/etp; TR/tr/tr; Mapa de riscos/mapa de riscos/mapa_riscos; Orçamento de referência/orçamento de referência (NFC)/orcamento_referencia. `descricao` e `orientacao` NULL; `criado_em` por `strftime`. Base legal só onde há certeza: art. 12, VII (DFD, item 7); art. 18, §1º (ETP); art. 6º, XXIII (TR); art. 23 (orçamento, item 1).

```sql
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
```

## 4. Arquivos (nada fora desta lista)
- **Migração**: `db/d1/prefeitura/0014_checklist_conformidade.sql` (seção 3).
- **Permissão**: `src/lib/usuarios/tipos.ts` e `index.ts` (`gerir_checklists`); `tests/usuarios/permissoes.test.ts`.
- **Histórico**: `src/lib/log/tipos.ts`: tipos `checklist_iniciado` e `checklist_arquivado` no `TipoAcaoLog`, rótulos "Checklist de conformidade iniciado" e "Checklist de conformidade arquivado".
- `src/lib/checklist/regras.ts` (puro): constantes dos limites; `validarResposta(campos)` (situação, referência pela regra 3, tamanhos por `Array.from(x).length`, sem caracteres de controle; SEI só `[0-9./-]`, volume e página `[0-9A-Za-z ,.-]`); `situacaoAtual(respostas)`; `conformidade(itens, atuais, documentosAtivos)` → `{ atende, aplicaveis, pct: number | null, docRemovido: number[] }`; `lerItensTexto(texto)`: um item por linha, divide **só nos dois primeiros `;`** (Texto; Base legal; o resto inteiro vai para Orientação), apara espaços, campo vazio = NULL, 1 a 100 itens, tamanhos por `Array.from(...).length` (300/120/500); `itensEmTexto` (inverso).
- `src/lib/checklist/textos.ts`: os textos da seção 5 (constantes únicas para todas as telas) e `mensagemDoBanco(erro)` que traduz a mensagem do gatilho na tabela da seção 5.
- `src/lib/checklist/repositorio.ts`: recebe `Equipe` (de `lerEquipe`); só `prepare().bind()`; todo `WHERE` com `prefeitura_id = equipe.prefeitura`. Funções: `lerModelos`, `gravarModelo` (`acao` = `salvar` | `desativar` | `ativar`, regra 6–8), `checklistsDoProjeto(projeto)`, `lerChecklist(id)` (itens, respostas, documentos ativos do projeto), `iniciar(projeto, modeloId)`, `arquivar(id, motivo)`, `responder(id, item, seqBase, campos)` (grava `seq = seqBase + 1`). Corpo máximo 65 536 bytes (modelos 131 072).
- `src/pages/plataforma/checklist/projeto/[id].astro`: checklists do projeto (peça, versão, %, quem iniciou e quando, arquivados em `<details>`); "Iniciar checklist" (select de modelos ativos sem checklist ativo no projeto); "Arquivar" com motivo (só `aprovar_etapa`); link **"Modelos de checklist"** para `/plataforma/modelos-checklist/` (só quem tem `gerir_checklists`; é o único ponto de entrada dessa tela). POST `acao=iniciar|arquivar` → 303 para a própria tela.
- `src/pages/plataforma/checklist/[id].astro`: aviso fixo no topo; resumo (%); um formulário por item (situação em rádio, select dos documentos ativos do projeto, primeiro os do `tipo_codigo` do modelo, campos SEI, observação, `seq_base` oculto); "Ver alterações" em `<details>`; link "Enviar documento" para a tela de documentos existente com volta. Arquivado: só leitura. POST `acao=responder` → 303 com `#item-N`.
- `src/pages/plataforma/checklist/impressao/[id].astro`: página de impressão (serve para "Salvar como PDF"): projeto, peça e versão, emitido em `dataHoraBr`, %, tabela (item, base legal, situação, referência, observação, quem e quando; quem = nome do central, "usuário removido" se não houver), aviso no topo **e** no rodapé. Botão "Imprimir" por `<script>` do Astro (sem script inline).
- `src/pages/plataforma/modelos-checklist/index.astro`: no padrão de `modelos-cronograma/index.astro` (nome, peça opcional, descrição, itens em texto; ativos e desativados; reativar; só `gerir_checklists`).
- `src/pages/plataforma/projeto/[id].astro`: no painel Documentos, linha "Checklists de conformidade: DFD 66% · ETP —" e link "Abrir os checklists" (`comVolta`). Só leitura.
- `src/styles/checklist.css` (com `@media print`).
- **Fluxo**: `src/lib/govnexa/fluxo.ts` (linha nova no `valida` da etapa `preparatorio`: "Checklist de conformidade por peça (DFD, ETP, TR, mapa de riscos, orçamento): conferência com referência ao documento ou ao SEI; não é parecer jurídico"); `src/lib/govnexa/impacto.ts`: acrescentar `src/lib/checklist/**`, `src/pages/plataforma/checklist/**`, `src/pages/plataforma/modelos-checklist/**`, `src/styles/checklist.css` e `db/d1/prefeitura/0014_*` em `preparatorio` (e `cadastro` já cobre `db/d1/**`); `subfluxos.ts` só se `npm run impacto` apontar.
- **Testes**: `tests/checklist/regras.test.ts`, `tests/checklist/repositorio.test.ts`, `tests/checklist/migracao-0014.test.ts` (padrão `tests/cronograma/migracao-0013.test.ts` e `tests/helpers/d1.ts`), os três acrescentados à lista do script `test:dados` do `package.json` (única mudança nesse arquivo); `tests/checklist.spec.ts` (Playwright).
- **Docs**: `docs/CHANGELOG.md` e uma linha do README.
- Todas as respostas: `Cache-Control: private, no-store`.

## 5. Textos (exatos)
- Aviso: "Este checklist é uma conferência interna. Ele **não é parecer jurídico** e não substitui a análise da assessoria jurídica nem do controle interno. Ter 100% dos itens marcados **não comprova** que a contratação está de acordo com a Lei nº 14.133/2021."
- Sob o aviso: "O GovNexa não escreve documentos: ele registra a conferência e onde está a prova (documento anexado ou processo SEI, volume e página)."
- Resumo: "Conformidade declarada: 8 de 12 itens aplicáveis (66%)". Base legal: "Referência indicativa; confira o texto vigente da lei."
- Validação (400): "Para marcar \"Atende\", indique um documento ou o processo SEI com a página." · "Explique por que o item não se aplica." · "Informe o motivo do arquivamento." · "Escolha a peça do checklist."
- Mensagens do banco → tela (`mensagemDoBanco`):

| Mensagem do banco (contém) | Status | Texto na tela |
|---|---|---|
| `Outra pessoa alterou este item` ou `UNIQUE` em `checklist_resposta` | 409 | "Outra pessoa alterou este item. Recarregue a página e confira." |
| `Já existe um checklist ativo desta peça neste projeto.` | 409 | "Já existe um checklist ativo desta peça neste projeto." |
| `Modelo de checklist inativo` | 409 | "Os modelos foram alterados por outra pessoa. Recarregue a página e tente de novo." |
| `Conflito de versão do modelo de checklist` ou `UNIQUE` em `checklist_modelo` | 409 | "Os modelos foram alterados por outra pessoa. Recarregue a página e tente de novo." |
| `Há uma versão mais nova deste modelo. Reative a mais recente.` | 409 | o mesmo texto |
| `Este checklist está arquivado.` | 409 | "Este checklist está arquivado." |
| `Documento removido ou de outro projeto` | 409 | "O documento escolhido foi removido ou não é deste projeto. Escolha outro." |
| `Limite de 50 alterações do item` | 409 | "Este item chegou ao limite de 50 alterações." |
| `Limite de 3000 alterações do checklist` | 409 | "Este checklist chegou ao limite de 3000 alterações. Arquive e inicie outro." |
| `Limite de 50 checklists no projeto` | 409 | "Este projeto chegou ao limite de 50 checklists." |
| `Limite de 2000 modelos de checklist` | 409 | "A prefeitura chegou ao limite de 2000 versões de modelos de checklist." |
| `Item não pertence ao checklist` | 404 | "Checklist não encontrado." |
| qualquer outra | 500 | "Não foi possível gravar. Tente de novo." (sem detalhe técnico na tela) |

## 6. Modelo de ameaças (9 vetores)
1. **XSS**: texto de modelo, observação, nomes e SEI só por expressão do Astro; proibido `set:html`; teste com `<script>` e `"><img onerror>` na observação e no item.
2. **Rotas expostas**: tudo sob `/plataforma/` (Access + middleware); todo POST passa por `lerFormularioEquipe` (mesma origem e perfil do central antes de ler o corpo); leitura recebe 403.
3. **Chaves**: nenhuma nova; nada em `wrangler.jsonc`.
4. **Banco aberto / isolamento**: prefeitura só da sessão em todo `WHERE`; FKs compostas e o gatilho `checklist_resposta_documento` barram documento de outro projeto, de outra prefeitura ou removido; regra 11 (404 único).
5. **SQL injection**: só `prepare().bind()`; listas por `json_each(?)`.
6. **Tentativas de login**: não muda (Access).
7. **Prompt injection**: sem IA; nenhum texto vai a modelo de linguagem.
8. **Slopsquatting**: nenhum pacote novo.
9. **Rate limiting**: 30 gravações/min por pessoa (existente) + tetos no banco (100 itens, 50 respostas/item, 3000/checklist, 50 checklists/projeto, 2000 modelos).
- **Risco aceito (achado 23 da revisão independente de 10/12/2026)**: aceito pelo coordenador nesta entrega, sem correção; reavaliar na próxima revisão do módulo.

## 7. Casos de teste
- **Regras** (`regras.test.ts`): % com e sem `nao_se_aplica`; 8/12 → 66; zero aplicáveis → null; documento removido vira pendente; `atende` com SEI sem página recusado; referência em `pendente`/`nao_atende` aceita; `lerItensTexto` (vazio, 101 itens, 301 letras contadas por `Array.from`, emoji, `a;b;c;d` → orientação "c;d").
- **Migração** (`migracao-0014.test.ts`): 5 modelos e 42 itens em cada prefeitura existente e em prefeitura nova; `chave_nome` das sementes = `chaveNome(nome)`; cada gatilho e CHECK da seção 3 recusando e aceitando (o roteiro validado: duplicidade ativa, REPLACE nas 4 tabelas, chave errada, `nao_se_aplica` com observação nula e em branco, `atende` sem referência, volume sem processo, `seq` repetido e pulado, item inexistente, documento de outro projeto/prefeitura/removido, item novo em modelo usado, arquivar sem motivo/motivo em branco/mudando projeto/duas vezes, resposta em arquivado, versão pulada/sem anterior/chave diferente/repetida, ativar a nova antes de desativar a anterior, reativar versão antiga, UPDATE/DELETE proibidos, ordem 101, `item_ordem`/`seq` 1.5); nova versão não muda checklist já iniciado.
- **Repositório e permissão** (`repositorio.test.ts`): dois `responder` com o mesmo `seq_base` → um ok e um 409; lote de versão e corrida → 409 com o texto da seção 5; leitura POST → 403; editor responde mas não arquiva nem grava modelo; gestor grava modelo; perfil rebaixado no central vale na hora; outra origem → 403; conteúdo errado → 415; corpo grande → 413; 31ª gravação → 429; checklist/documento de outra prefeitura ou de outro projeto → 404 "Checklist não encontrado."; evento no Histórico com autor e descrição corretos.
- **Tela** (`tests/checklist.spec.ts`, Playwright): iniciar ETP, marcar item com documento e outro com SEI, ver %; impressão contém o aviso duas vezes; volta preserva a origem; sem rolagem horizontal em 1280 e 390; temas claro e escuro legíveis.

## 8. Não fazer
Portão que bloqueia etapa; parecer automático; IA; e-mail; gerar ou editar documento; enviar arquivo pela tela do checklist (usa a tela de documentos existente); criar tipo de documento novo; CSV/Word; mexer em login, `wrangler.jsonc`, `_headers`, `middleware.ts`; reconstruir tabela existente; alterar o SQL da seção 3 sem perguntar; dados reais em sementes ou testes.

## 9. Perguntas do dono (padrão adotado para não bloquear)
1. O **editor** pode marcar itens? Padrão: sim; arquivar fica com gestor e admin.
2. "Atende" exige sempre referência? Padrão: sim (documento ou SEI com página).
3. Exportação: basta a página para imprimir/salvar em PDF? Padrão: sim; Word e planilha ficam para depois.
4. Os itens sugeridos podem entrar como estão, ou a assessoria jurídica revisa antes? Padrão: entram como "sugeridos", editáveis por gestor e admin (por versão nova).

## Adendo da revisão (obrigatório; completa a regra 6)

Só quando há versão anterior (salvar versão de um modelo):
- (a) `INSERT INTO checklist_modelo (...) SELECT ?, ?, ... WHERE EXISTS (SELECT 1 FROM checklist_modelo WHERE prefeitura_id = ? AND id = ? AND ativo = 1)`, com o id da anterior;
- (b), (c) e (d) acrescentam `AND EXISTS (SELECT 1 FROM checklist_modelo WHERE prefeitura_id = ? AND id = ?)`, com o id da nova; no (b), que é `INSERT ... SELECT`, entra como `WHERE EXISTS (...)`;
- se `meta.changes` do (a) for 0, devolver 409 com o texto de `modelos.ts:12`.

Modelo novo não muda. Caso de teste do repositório: salvar versão de modelo desativado por outra pessoa devolve 409 e nada fica ativo.

Esclarecimento (regra 6 x seção 5): no lote de salvamento, primeiro traduza o erro pela tabela da seção 5 (mensagens específicas, inclusive o limite de 2000 versões). Só os erros de concorrência (violação de único, versão ou modelo anterior mudado) usam o texto de `modelos.ts:12`. A mesma precedência vale para os outros lotes. Erro não previsto não vira 409: segue o tratamento de erro padrão das rotas.
