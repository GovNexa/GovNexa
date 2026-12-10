import type { RepositorioProjetos } from '../repositorio/tipos.ts';
import type { Usuario } from '../usuarios/tipos.ts';
import { carregarCarteira } from '../carteira/carga.ts';
import { carregarCronogramas } from './carga.ts';
import { dentroDoLimite, type Limitador } from '../seguranca/limite.ts';
import { cronogramasNoEscopo, escopoPessoas, lerEquipe, type Equipe } from './equipe.ts';
import { montarPainel, type FiltrosResponsaveis } from './painel-responsaveis.ts';

export async function painelDoPedido(env: unknown, usuario: Usuario, repo: RepositorioProjetos, hoje: string, busca: URLSearchParams) {
  const equipe = await lerEquipe(env, usuario);
  const escopo = escopoPessoas(usuario, equipe, !repo.podeGravar);
  busca = new URLSearchParams(busca);
  if (!escopo.porPessoa) busca.delete('pessoa');
  const nomes = new Map(carregarCarteira().projetos.map((p) => [p.id, p.nome]));
  const cs = repo.podeGravar && escopo.porPessoa ? await repo.listarCronogramas() : carregarCronogramas().cronogramas;
  const dados = escopo.porPessoa ? cronogramasNoEscopo(cs, escopo.permite, equipe) : cs;
  const painel = montarPainel(dados, hoje, nomes, busca);
  if (escopo.porPessoa && painel.pessoaInvalida) {
    painel.lista = [];
    painel.pessoas = [];
    painel.areas = [];
  }
  return { painel, escopo, equipe };
}

/** Registra a geração do CSV, respeitando o limite por pessoa. false = limite estourado (a rota responde 429 e não grava). */
export async function registrarCsv(
  equipe: Equipe | null, filtros: Partial<FiltrosResponsaveis> & { cronograma?: string }, limitador: Limitador, email: string,
): Promise<boolean> {
  if (!equipe) return true;
  if (!(await dentroDoLimite(limitador, equipe.prefeitura, email))) return false;
  const { db, prefeitura, ator } = equipe;
  const descricao = `CSV por pessoa gerado por ${ator.id}. Filtros ${JSON.stringify(filtros)}`;
  await db.batch([db.prepare(`INSERT INTO evento_sistema (prefeitura_id, id, tipo, origem, autor, em, descricao)
    VALUES (?, ?, 'csv_pessoas_gerado', 'cronograma', ?, ?, ?)`)
    .bind(prefeitura, crypto.randomUUID(), ator.id, new Date().toISOString(), descricao)]);
  return true;
}
