import test from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES } from '../config/features';
import {
  FOOTER_SETTINGS_ITEM,
  getVisibleNavItems,
  resolveModuleNavigation,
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
