import test from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES } from '../config/features';
import {
  FOOTER_SETTINGS_ITEM,
  buildActionIntent,
  buildGoalIntent,
  buildObjectiveIntent,
  getCanonicalPath,
  getSequentialCascadeItems,
  getVisibleNavItems,
  resolveModuleNavigation,
  resolveNavigationIntent,
  resolveObjectivesModule,
  resolveParentItemNavigationTarget,
  resolveRoutePath,
} from './navigation';

test('Phase 1 feature flags keep gamification, comercial, and custom builder disabled', () => {
  assert.equal(FEATURES.gamificacao, false);
  assert.equal(FEATURES.comercial, false);
  assert.equal(FEATURES.dashboardCustomBuilder, false);
});

test('getVisibleNavItems(false) exposes exact 6 areas, includes Mapa mental under RAIO-X, and hides Mapa BSC, Gamification, and Comercial', () => {
  const items = getVisibleNavItems(false);
  const sections = Array.from(new Set(items.map((item) => item.section)));
  assert.deepEqual(sections, [
    'CARTEIRA',
    'RAIO-X',
    'NÚMEROS',
    'ESTRATÉGIA',
    'EXECUÇÃO',
    'REUNIÕES',
  ]);

  const keys = items.map((item) => item.key);
  assert.equal(keys.includes('bsc'), false);
  assert.equal(keys.includes('gamification'), false);
  assert.equal(keys.includes('operations'), false);
  assert.equal(keys.includes('mindmap'), true);
  assert.equal(keys.includes('settings'), false);

  const mindmapItem = items.find((item) => item.key === 'mindmap');
  assert.ok(mindmapItem);
  assert.equal(mindmapItem.label, 'Mapa mental');
  assert.equal(mindmapItem.section, 'RAIO-X');
  assert.equal(mindmapItem.path, '/mapa-mental');

  assert.equal(FOOTER_SETTINGS_ITEM.key, 'settings');
  assert.equal(FOOTER_SETTINGS_ITEM.path, '/configuracoes');
});

test('getVisibleNavItems(true) exposes Mapa BSC under ESTRATÉGIA', () => {
  const items = getVisibleNavItems(true);
  const bsc = items.find((item) => item.key === 'bsc');
  assert.ok(bsc);
  assert.equal(bsc.label, 'Mapa BSC');
  assert.equal(bsc.section, 'ESTRATÉGIA');
  assert.equal(bsc.path, '/bsc');
});

test('Legacy routes redirect cleanly to canonical destinations', () => {
  const gamification = resolveRoutePath('/gamification', false);
  assert.equal(gamification.module, 'portfolio');
  assert.equal(gamification.canonicalPath, '/');
  assert.ok(gamification.redirectedFrom);

  const operations = resolveRoutePath('/comercial', false);
  assert.equal(operations.module, 'portfolio');
  assert.equal(operations.canonicalPath, '/');
  assert.ok(operations.redirectedFrom);

  const mindmapLegacyEn = resolveRoutePath('/mindmap', false);
  assert.equal(mindmapLegacyEn.module, 'mindmap');
  assert.equal(mindmapLegacyEn.canonicalPath, '/mapa-mental');
  assert.ok(mindmapLegacyEn.redirectedFrom);

  const mindmapLegacyDiag = resolveRoutePath('/diagnostico/mapa', false);
  assert.equal(mindmapLegacyDiag.module, 'mindmap');
  assert.equal(mindmapLegacyDiag.canonicalPath, '/mapa-mental');
  assert.ok(mindmapLegacyDiag.redirectedFrom);

  const mindmapPt = resolveRoutePath('/mapa-mental/', false);
  assert.equal(mindmapPt.module, 'mindmap');
  assert.equal(mindmapPt.canonicalPath, '/mapa-mental');
  assert.equal(mindmapPt.redirectedFrom, undefined);

  const bscOff = resolveRoutePath('/bsc', false);
  assert.equal(bscOff.module, 'strategy');
  assert.equal(bscOff.canonicalPath, '/estrategia');
  assert.equal(bscOff.redirectedFrom, 'bsc');

  const bscOn = resolveRoutePath('/bsc', true);
  assert.equal(bscOn.module, 'bsc');
  assert.equal(bscOn.canonicalPath, '/bsc');
  assert.equal(bscOn.redirectedFrom, undefined);
});

test('resolveModuleNavigation handles programmatic targets consistently', () => {
  const fromMindmap = resolveModuleNavigation('mindmap', false);
  assert.equal(fromMindmap.module, 'mindmap');
  assert.equal(fromMindmap.canonicalPath, '/mapa-mental');

  const fromGamification = resolveModuleNavigation('gamification', true);
  assert.equal(fromGamification.module, 'portfolio');
  assert.equal(fromGamification.canonicalPath, '/');

  const fromDiagnosticsDefault = resolveModuleNavigation('diagnostics', false);
  assert.equal(fromDiagnosticsDefault.module, 'diagnostics');
  assert.equal(fromDiagnosticsDefault.diagnosticsView, 'gut');
  assert.equal(fromDiagnosticsDefault.canonicalPath, '/diagnostico');
});

test('resolveObjectivesModule maps usarBsc true/false to bsc/strategy', () => {
  assert.equal(resolveObjectivesModule(true), 'bsc');
  assert.equal(resolveObjectivesModule(false), 'strategy');
});

test('getSequentialCascadeItems returns ordered 4-step cascade without duplicate Identidade & Objetivos for both usarBsc modes', () => {
  const withoutBsc = getSequentialCascadeItems(false);
  assert.deepEqual(
    withoutBsc.map((s) => s.id),
    ['okr-objectives', 'metas-kr', 'planos-5w2h', 'okr-cascade-map']
  );
  assert.equal(
    withoutBsc.filter((s) => s.label === 'Identidade & Objetivos').length,
    1
  );
  assert.equal(withoutBsc[0].targetModule, 'strategy');
  assert.equal(withoutBsc[0].subTab, 'planning');
  assert.equal(withoutBsc[1].targetModule, 'goals');
  assert.equal(withoutBsc[2].targetModule, 'actions');
  assert.equal(withoutBsc[3].targetModule, 'strategy');
  assert.equal(withoutBsc[3].subTab, 'cascade');

  const withBsc = getSequentialCascadeItems(true);
  assert.deepEqual(
    withBsc.map((s) => s.id),
    ['okr-objectives', 'metas-kr', 'planos-5w2h', 'okr-cascade-map']
  );
  assert.equal(
    withBsc.filter((s) => s.label === 'Identidade & Objetivos').length,
    1
  );
  assert.equal(withBsc[0].targetModule, 'bsc');
  assert.equal(withBsc[0].subTab, 'map');
  assert.equal(withBsc[1].targetModule, 'goals');
  assert.equal(withBsc[2].targetModule, 'actions');
  assert.equal(withBsc[3].targetModule, 'bsc');
  assert.equal(withBsc[3].subTab, 'cascade');
});

test('resolveNavigationIntent normalizes bsc -> strategy and map -> planning when usarBsc is false while preserving cascade and focus IDs', () => {
  const mapWhenBscOff = resolveNavigationIntent(
    { targetModule: 'bsc', focusObjectiveId: 12, subTab: 'map' },
    false
  );
  assert.equal(mapWhenBscOff.navigation.module, 'strategy');
  assert.equal(mapWhenBscOff.navigation.canonicalPath, '/estrategia');
  assert.equal(mapWhenBscOff.intent.targetModule, 'strategy');
  assert.equal(mapWhenBscOff.intent.focusObjectiveId, 12);
  assert.equal(mapWhenBscOff.intent.subTab, 'planning');

  const cascadeWhenBscOff = resolveNavigationIntent(
    { targetModule: 'bsc', subTab: 'cascade' },
    false
  );
  assert.equal(cascadeWhenBscOff.intent.targetModule, 'strategy');
  assert.equal(cascadeWhenBscOff.intent.subTab, 'cascade');

  const goalsWithCreate = resolveNavigationIntent(
    { targetModule: 'goals', createForObjectiveId: 9, focusGoalId: 33 },
    true
  );
  assert.equal(goalsWithCreate.intent.targetModule, 'goals');
  assert.equal(goalsWithCreate.intent.createForObjectiveId, 9);
  assert.equal(goalsWithCreate.intent.focusGoalId, 33);
});

test('intent builders and resolveParentItemNavigationTarget produce expected NavigationIntent payloads', () => {
  assert.deepEqual(buildObjectiveIntent(42, true), {
    targetModule: 'bsc',
    focusObjectiveId: 42,
  });
  assert.deepEqual(buildObjectiveIntent(42, false, 'cascade'), {
    targetModule: 'strategy',
    focusObjectiveId: 42,
    subTab: 'cascade',
  });
  assert.deepEqual(buildGoalIntent({ focusGoalId: 77, createForObjectiveId: 42 }), {
    targetModule: 'goals',
    focusGoalId: 77,
    createForObjectiveId: 42,
  });
  assert.deepEqual(
    buildActionIntent({ focusActionId: 10, createForGoalId: 77, createForObjectiveId: 42 }),
    {
      targetModule: 'actions',
      focusActionId: 10,
      createForGoalId: 77,
      createForObjectiveId: 42,
    }
  );
  assert.deepEqual(resolveParentItemNavigationTarget('objective', 42, true), {
    targetModule: 'bsc',
    focusObjectiveId: 42,
  });
  assert.deepEqual(resolveParentItemNavigationTarget('objective', 42, false), {
    targetModule: 'strategy',
    focusObjectiveId: 42,
  });
  assert.deepEqual(resolveParentItemNavigationTarget('goal', 77, true), {
    targetModule: 'goals',
    focusGoalId: 77,
  });
  assert.deepEqual(resolveParentItemNavigationTarget('goal', 77, false), {
    targetModule: 'goals',
    focusGoalId: 77,
  });
});

test('resolveRoutePath handles /estrategia, /metas, /planos-de-acao, aliases, and unknown routes for both usarBsc modes', () => {
  for (const usarBsc of [false, true]) {
    const estrategia = resolveRoutePath('/estrategia', usarBsc);
    assert.equal(estrategia.module, 'strategy');
    assert.equal(estrategia.canonicalPath, '/estrategia');
    assert.equal(estrategia.redirectedFrom, undefined);

    const metas = resolveRoutePath('/metas', usarBsc);
    assert.equal(metas.module, 'goals');
    assert.equal(metas.canonicalPath, '/metas');
    assert.equal(metas.redirectedFrom, undefined);

    const acoes = resolveRoutePath('/planos-de-acao', usarBsc);
    assert.equal(acoes.module, 'actions');
    assert.equal(acoes.canonicalPath, '/planos-de-acao');
    assert.equal(acoes.redirectedFrom, undefined);
  }

  const aliasStrategy = resolveRoutePath('/strategy', true);
  assert.equal(aliasStrategy.module, 'strategy');
  assert.equal(aliasStrategy.canonicalPath, '/estrategia');
  assert.equal(aliasStrategy.redirectedFrom, '/strategy');

  const aliasPlanejamento = resolveRoutePath('/planejamento-estrategico', false);
  assert.equal(aliasPlanejamento.module, 'strategy');
  assert.equal(aliasPlanejamento.canonicalPath, '/estrategia');
  assert.equal(aliasPlanejamento.redirectedFrom, '/planejamento-estrategico');

  const aliasMapaBscOn = resolveRoutePath('/mapa-bsc', true);
  assert.equal(aliasMapaBscOn.module, 'bsc');
  assert.equal(aliasMapaBscOn.canonicalPath, '/bsc');
  assert.equal(aliasMapaBscOn.redirectedFrom, '/mapa-bsc');

  const aliasBalancedOff = resolveRoutePath('/balanced-scorecard', false);
  assert.equal(aliasBalancedOff.module, 'strategy');
  assert.equal(aliasBalancedOff.canonicalPath, '/estrategia');
  assert.equal(aliasBalancedOff.redirectedFrom, 'bsc');

  const aliasGoals = resolveRoutePath('/goals', true);
  assert.equal(aliasGoals.module, 'goals');
  assert.equal(aliasGoals.canonicalPath, '/metas');
  assert.equal(aliasGoals.redirectedFrom, '/goals');

  const aliasActions = resolveRoutePath('/actions', false);
  assert.equal(aliasActions.module, 'actions');
  assert.equal(aliasActions.canonicalPath, '/planos-de-acao');
  assert.equal(aliasActions.redirectedFrom, '/actions');

  const unknown = resolveRoutePath('/desconhecida', true);
  assert.equal(unknown.module, 'portfolio');
  assert.equal(unknown.canonicalPath, '/');
  assert.equal(unknown.redirectedFrom, '/desconhecida');
});

test('getCanonicalPath maps modules and diagnostics mindmap view to canonical paths', () => {
  assert.equal(getCanonicalPath('diagnostics', 'mindmap'), '/mapa-mental');
  assert.equal(getCanonicalPath('diagnostics', 'gut'), '/diagnostico');
  assert.equal(getCanonicalPath('strategy'), '/estrategia');
  assert.equal(getCanonicalPath('bsc'), '/bsc');
  assert.equal(getCanonicalPath('goals'), '/metas');
  assert.equal(getCanonicalPath('actions'), '/planos-de-acao');
});

test('getSequentialCascadeItems exposes expected labels/badges and getVisibleNavItems(true) avoids duplicate Identidade & Objetivos', () => {
  const withoutBsc = getSequentialCascadeItems(false);
  assert.deepEqual(
    withoutBsc.map((s) => ({ label: s.label, badge: s.badge })),
    [
      { label: 'Identidade & Objetivos', badge: '1 · Obj' },
      { label: 'Metas (KRs)', badge: '2 · KR' },
      { label: 'Planos de Ação (5W2H)', badge: '3 · 5W2H' },
      { label: 'Mapa de Cascata OKR', badge: 'Mapa' },
    ]
  );

  const withBsc = getSequentialCascadeItems(true);
  assert.deepEqual(
    withBsc.map((s) => ({ label: s.label, badge: s.badge })),
    [
      { label: 'Identidade & Objetivos', badge: '1 · BSC' },
      { label: 'Metas (KRs)', badge: '2 · KR' },
      { label: 'Planos de Ação (5W2H)', badge: '3 · 5W2H' },
      { label: 'Mapa de Cascata OKR', badge: 'Mapa' },
    ]
  );

  const visibleWithBsc = getVisibleNavItems(true);
  assert.equal(
    visibleWithBsc.filter((item) => item.label === 'Identidade & Objetivos').length,
    1
  );
});

test('resolveNavigationIntent preserves bsc/map when usarBsc=true, action IDs, and disabled flag fallback', () => {
  const bscMapOn = resolveNavigationIntent(
    { targetModule: 'bsc', focusObjectiveId: 12, subTab: 'map' },
    true
  );
  assert.equal(bscMapOn.navigation.module, 'bsc');
  assert.equal(bscMapOn.navigation.canonicalPath, '/bsc');
  assert.equal(bscMapOn.intent.targetModule, 'bsc');
  assert.equal(bscMapOn.intent.focusObjectiveId, 12);
  assert.equal(bscMapOn.intent.subTab, 'map');

  const actionsIntent = resolveNavigationIntent(
    {
      targetModule: 'actions',
      focusActionId: 5,
      createForGoalId: 7,
      createForObjectiveId: 3,
    },
    true
  );
  assert.equal(actionsIntent.navigation.module, 'actions');
  assert.equal(actionsIntent.navigation.canonicalPath, '/planos-de-acao');
  assert.equal(actionsIntent.intent.targetModule, 'actions');
  assert.equal(actionsIntent.intent.focusActionId, 5);
  assert.equal(actionsIntent.intent.createForGoalId, 7);
  assert.equal(actionsIntent.intent.createForObjectiveId, 3);

  const disabledGamification = resolveNavigationIntent({ targetModule: 'gamification' }, true);
  assert.equal(disabledGamification.navigation.module, 'portfolio');
  assert.equal(disabledGamification.navigation.redirectedFrom, 'gamification');
  assert.equal(disabledGamification.navigation.canonicalPath, '/');
  assert.equal(disabledGamification.intent.targetModule, 'portfolio');
});
