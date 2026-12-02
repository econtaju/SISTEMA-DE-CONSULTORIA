import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addPinAnnotation,
  addStrokeAnnotation,
  addTextAnnotation,
  buildImageCssFilter,
  buildImageCssTransform,
  buildImageReferenceCardDraft,
  createDefaultImageData,
  nextImageRefCode,
  normalizeCropRect,
  removeAnnotation,
  resetImageAdjustments,
  resolveNodeImageReferences,
  rotateImageData,
  simplifyStrokePoints,
  undoLastAnnotation,
  updateAnnotation,
} from './imageAnnotationEngine';

describe('imageAnnotationEngine', () => {
  it('assigns sequential IMG-N reference codes skipping existing codes', () => {
    const nodes = [
      { elementKind: 'image' as const, imageData: createDefaultImageData('IMG-1') },
      { elementKind: 'image' as const, imageData: createDefaultImageData('IMG-3') },
      { elementKind: 'card' as const },
    ];
    assert.equal(nextImageRefCode(nodes), 'IMG-2');
    assert.equal(nextImageRefCode([]), 'IMG-1');
  });

  it('rotates, flips, builds CSS filter/transform, and resets adjustments cleanly', () => {
    let data = createDefaultImageData('IMG-1');
    assert.equal(buildImageCssTransform(data), 'none');
    assert.equal(buildImageCssFilter(data), 'none');

    data = rotateImageData(data, 90);
    assert.equal(data.rotation, 90);
    data = { ...data, flipX: true, brightness: 115, contrast: 120, opacity: 0.6 };
    assert.equal(buildImageCssTransform(data), 'rotate(90deg) scale(-1, 1)');
    assert.equal(buildImageCssFilter(data), 'brightness(115%) contrast(120%)');

    const reset = resetImageAdjustments(data);
    assert.equal(reset.rotation, 0);
    assert.equal(reset.flipX, false);
    assert.equal(reset.opacity, 1);
    assert.equal(reset.brightness, 100);
    assert.equal(reset.contrast, 100);
  });

  it('adds, updates, undoes, and removes text, pin, and stroke annotations', () => {
    let data = createDefaultImageData('IMG-1');

    const t1 = addTextAnnotation(data, { xPct: 0.4, yPct: 0.25, text: 'Margem alvo 42%' });
    data = t1.nextData;
    assert.equal(data.annotations.length, 1);
    assert.equal(t1.created.kind, 'text');
    assert.equal(t1.created.text, 'Margem alvo 42%');

    const p1 = addPinAnnotation(data, { xPct: 0.6, yPct: 0.5, label: 'Gargalo comercial' });
    data = p1.nextData;
    assert.equal(p1.created.number, 1);

    const p2 = addPinAnnotation(data, { xPct: 0.7, yPct: 0.8, label: 'Custo fixo alto' });
    data = p2.nextData;
    assert.equal(p2.created.number, 2);

    const s1 = addStrokeAnnotation(data, {
      points: [
        { xPct: 0.1, yPct: 0.1 },
        { xPct: 0.101, yPct: 0.101 },
        { xPct: 0.3, yPct: 0.3 },
        { xPct: 0.5, yPct: 0.2 },
      ],
      color: '#EF4444',
      highlighter: true,
    });
    assert.ok(s1.created);
    data = s1.nextData;
    assert.equal(data.annotations.length, 4);
    assert.equal(s1.created.points.length, 3); // intermediate near-duplicate filtered

    // Update text annotation
    data = updateAnnotation(data, t1.created.id, { text: 'Margem revisada 45%', xPct: 0.55 });
    const updatedText = data.annotations.find((a) => a.id === t1.created.id);
    assert.equal(updatedText?.kind, 'text');
    if (updatedText?.kind === 'text') {
      assert.equal(updatedText.text, 'Margem revisada 45%');
      assert.equal(updatedText.xPct, 0.55);
    }

    // Undo removes last stroke
    data = undoLastAnnotation(data);
    assert.equal(data.annotations.length, 3);

    // Remove specific pin
    data = removeAnnotation(data, p1.created.id);
    assert.equal(data.annotations.length, 2);
  });

  it('normalizes crop rectangles regardless of drag direction and clamps bounds', () => {
    const rect = normalizeCropRect({ xPct: 0.8, yPct: 0.7 }, { xPct: 0.2, yPct: 0.1 });
    assert.equal(rect.xPct, 0.2);
    assert.equal(rect.yPct, 0.1);
    assert.equal(rect.wPct, 0.6);
    assert.equal(rect.hPct, 0.6);

    const tiny = normalizeCropRect({ xPct: 0.99, yPct: 0.99 }, { xPct: 1.2, yPct: 1.2 });
    assert.ok(tiny.wPct >= 0.08);
    assert.ok(tiny.xPct + tiny.wPct <= 1);
  });

  it('resolves image references across nodes and builds reference card drafts', () => {
    const imgNode = {
      id: 'img-1',
      elementKind: 'image' as const,
      label: 'DRE Outubro',
      imageData: createDefaultImageData('IMG-1'),
    };
    const cardNode = {
      id: 'card-1',
      referencedImageIds: ['img-1', 'missing-id'],
    };

    const resolved = resolveNodeImageReferences(cardNode, [imgNode]);
    assert.deepEqual(resolved, [{ id: 'img-1', refCode: 'IMG-1', label: 'DRE Outubro' }]);

    const draft = buildImageReferenceCardDraft(imgNode);
    assert.equal(draft.label, 'Análise · IMG-1');
    assert.deepEqual(draft.referencedImageIds, ['img-1']);
    assert.equal(draft.edgeLabel, 'Ref IMG-1');

    const pinDraft = buildImageReferenceCardDraft(imgNode, { number: 2, label: 'Despesa logística' });
    assert.equal(pinDraft.label, 'IMG-1 · Ponto #2');
    assert.equal(pinDraft.description, 'Despesa logística');
    assert.equal(pinDraft.edgeLabel, 'Ref #2');
  });

  it('simplifies dense strokes while keeping start and end points', () => {
    const pts = simplifyStrokePoints([
      { xPct: 0.1, yPct: 0.1 },
      { xPct: 0.1005, yPct: 0.1005 },
      { xPct: 0.2, yPct: 0.2 },
    ]);
    assert.equal(pts.length, 2);
    assert.deepEqual(pts[0], { xPct: 0.1, yPct: 0.1 });
    assert.deepEqual(pts[1], { xPct: 0.2, yPct: 0.2 });
  });
});
