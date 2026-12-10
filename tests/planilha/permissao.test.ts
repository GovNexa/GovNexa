import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
// As rotas importam 'cloudflare:workers', que o Node não conhece: o caso roda em processo filho com o stub do módulo.
test('Excel segue a permissão do CSV em Responsáveis e em Envolvidos e recursos (processo filho)', () => {
  const r = spawnSync(process.execPath, ['--import', './tests/login/registrar-stub.mjs', '--test', 'tests/planilha/permissao.inner.ts'], { encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
