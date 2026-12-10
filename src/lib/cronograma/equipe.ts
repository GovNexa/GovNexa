import type { BancoD1 } from '../repositorio/d1.ts';
import { usuarioPode } from '../usuarios/index.ts';
import type { Perfil, Usuario } from '../usuarios/tipos.ts';
import type { Cronograma, EtapaCronograma } from './tipos.ts';

export interface PessoaEquipe { id: string; nome: string; perfil: Perfil }
export interface AreaEquipe { id: string; nome: string; ativa: number }
export interface VinculoArea { id: string; usuario_id: string; area_id: string }
export interface Equipe {
  db: BancoD1;
  central: BancoD1;
  prefeitura: number;
  ator: PessoaEquipe;
  areas: AreaEquipe[];
  membros: VinculoArea[];
  chefias: VinculoArea[];
  pessoas: Map<string, PessoaEquipe>;
}

export const ordemNome = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' });
export const idEquipe = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= 64 && id.trim() === id && !/[\x00-\x1f\x7f]/.test(id);

export async function pessoaAtiva(db: BancoD1, prefeitura: number, id: string) {
  return db.prepare('SELECT id, nome, perfil, email FROM usuario WHERE prefeitura_id = ? AND id = ? AND ativo = 1')
    .bind(prefeitura, id).first<PessoaEquipe & { email: string }>();
}

export async function lerEquipe(env: unknown, usuario: Usuario | null | undefined): Promise<Equipe | null> {
  if (!usuario?.ativo || !Number.isSafeInteger(usuario.prefeitura_id)) return null;
  const e = env as Record<string, BancoD1 | undefined>;
  const prefeitura = usuario.prefeitura_id;
  const central = e.DB_CENTRAL;
  const db = e[`DB_PREFEITURA_${prefeitura}`];
  if (!central || !db) return null;
  const ator = await pessoaAtiva(central, prefeitura, usuario.id);
  if (!ator) return null;
  const [pessoas, areas, membros, chefias] = await Promise.all([
    central.prepare('SELECT id, nome, perfil FROM usuario WHERE prefeitura_id = ? AND ativo = 1').bind(prefeitura).all(),
    db.prepare('SELECT id, nome, ativa FROM area_equipe WHERE prefeitura_id = ?').bind(prefeitura).all(),
    db.prepare('SELECT id, usuario_id, area_id FROM membro_area WHERE prefeitura_id = ? AND ate IS NULL').bind(prefeitura).all(),
    db.prepare('SELECT id, usuario_id, area_id FROM chefia_area WHERE prefeitura_id = ? AND ate IS NULL').bind(prefeitura).all(),
  ]);
  return {
    db, central, prefeitura, ator, areas: areas.results.sort((a, b) => ordemNome(a.nome, b.nome)),
    membros: membros.results, chefias: chefias.results,
    pessoas: new Map(pessoas.results.sort((a, b) => ordemNome(a.nome, b.nome)).map((u) => [u.id, u])),
  };
}

export function areasChefiadas(e: Equipe) {
  return new Set(e.chefias.filter((c) => e.ator.perfil === 'gestor' && c.usuario_id === e.ator.id &&
    e.areas.some((a) => a.id === c.area_id && a.ativa === 1)).map((c) => c.area_id));
}

export function areaAtual(e: Equipe, usuario: string) {
  const area = e.membros.find((m) => m.usuario_id === usuario)?.area_id;
  return e.areas.find((a) => a.id === area && a.ativa === 1) ?? null;
}

export function escopoPessoas(usuario: Usuario | null | undefined, equipe: Equipe | null, exemplo: boolean) {
  const admin = usuarioPode(usuario, 'ver_painel_pessoas') &&
    (equipe ? equipe.ator.perfil === 'admin' : exemplo && usuario?.perfil === 'admin');
  const chefias = equipe && usuarioPode(usuario, 'ver_painel_pessoas') ? areasChefiadas(equipe) : new Set<string>();
  const permite = (t: Pick<EtapaCronograma, 'fim_real' | 'responsavel_usuario_id' | 'area_id'>) => {
    if (admin) return true;
    if (!equipe || !usuarioPode(usuario, 'ver_painel_pessoas')) return false;
    const id = t.responsavel_usuario_id;
    if (id && !equipe.pessoas.has(id)) return false;
    if (id === equipe.ator.id && equipe.ator.perfil === 'gestor') return true;
    const area = !t.fim_real && id ? areaAtual(equipe, id)?.id : t.area_id;
    return !!area && chefias.has(area);
  };
  return { admin, chefias, permite, porPessoa: admin || !!equipe && equipe.ator.perfil === 'gestor' && usuarioPode(usuario, 'ver_painel_pessoas') };
}

export function cronogramasNoEscopo(cs: Cronograma[], permite: (t: EtapaCronograma) => boolean, equipe: Equipe | null) {
  return cs.map((c) => ({ ...c, fases: c.fases.map((f) => ({
    ...f, etapas: f.etapas.filter(permite).map((t) => ({
      ...t,
      responsavel: t.responsavel_usuario_id && equipe
        ? equipe.pessoas.get(t.responsavel_usuario_id)?.nome ?? 'Responsável inativo'
        : t.responsavel,
      unidade: (t.fim_real || !t.responsavel_usuario_id
        ? equipe?.areas.find((a) => a.id === t.area_id)
        : equipe && areaAtual(equipe, t.responsavel_usuario_id))?.nome ?? t.unidade,
    })),
  })) }));
}
