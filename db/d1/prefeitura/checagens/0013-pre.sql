-- Checagem SÓ DE LEITURA da migração 0013. Execute em uma cópia local antes de aplicar.
-- Compare as contagens com as da mesma cópia após aplicar. Tarefas sem obra seguem apenas com os campos de texto.
SELECT prefeitura_id, 'etapa_cronograma' AS tabela, count(*) AS total FROM etapa_cronograma GROUP BY prefeitura_id
UNION ALL SELECT prefeitura_id, 'troca_responsavel', count(*) FROM troca_responsavel GROUP BY prefeitura_id
UNION ALL SELECT prefeitura_id, 'tarefa_envolvido', count(*) FROM tarefa_envolvido GROUP BY prefeitura_id
UNION ALL SELECT prefeitura_id, 'tarefa_recurso', count(*) FROM tarefa_recurso GROUP BY prefeitura_id
ORDER BY 1, 2;

SELECT t.prefeitura_id, t.cronograma_id, t.id AS tarefa_id, 'sem obra' AS situacao
FROM etapa_cronograma t
LEFT JOIN cronograma c ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
WHERE c.projeto_id IS NULL
ORDER BY 1, 2, 3;

SELECT p.id AS prefeitura_id, count(c.id) AS total
FROM prefeitura p
LEFT JOIN cronograma c
  ON c.prefeitura_id = p.id AND c.projeto_id IS NOT NULL AND c.editado_na_tela = 0
GROUP BY p.id
ORDER BY p.id;
