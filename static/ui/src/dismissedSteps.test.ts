import { describe, expect, test } from 'vitest';
import { loadDismissed, saveDismissed, type StepStore } from './dismissedSteps';

class MemoryStorage implements StepStore {
  readonly items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

const DRAIN = 'c0123456789ab';
const COMMENT = 'cba9876543210';
const STEPS = [DRAIN, 'c111111111111', COMMENT];

describe('dismissed steps', () => {
  test('a step marked Not this step stays hidden when the panel opens again', () => {
    const store = new MemoryStorage();
    saveDismissed(store, '10021', new Set([COMMENT]), STEPS);
    expect([...loadDismissed(store, '10021', STEPS)]).toEqual([COMMENT]);
    // Other incidents are not affected.
    expect(loadDismissed(store, '10022', STEPS).size).toBe(0);
  });

  test('showing the hidden steps again removes the entry', () => {
    const store = new MemoryStorage();
    saveDismissed(store, '10021', new Set([COMMENT]), STEPS);
    saveDismissed(store, '10021', new Set(), STEPS);
    expect(store.items.size).toBe(0);
    expect(loadDismissed(store, '10021', STEPS).size).toBe(0);
  });

  test('keeps only step IDs the incident still has, and no incident text', () => {
    const store = new MemoryStorage();
    saveDismissed(store, '10021', new Set([DRAIN, 'cfffffffffff0', 'Drain the payment queue']), STEPS);
    expect([...store.items.values()]).toEqual([JSON.stringify([DRAIN])]);
    // After the incident is edited and the step is gone, it is no longer hidden or kept.
    expect(loadDismissed(store, '10021', ['c111111111111']).size).toBe(0);
  });

  test('works without storage and ignores a damaged entry', () => {
    expect(loadDismissed(undefined, '10021', STEPS).size).toBe(0);
    expect(() => {
      saveDismissed(undefined, '10021', new Set([DRAIN]), STEPS);
    }).not.toThrow();
    const store = new MemoryStorage();
    store.setItem('blackout:dismissed-steps:10021', '{not json');
    expect(loadDismissed(store, '10021', STEPS).size).toBe(0);
    store.setItem('blackout:dismissed-steps:10021', '{"a":1}');
    expect(loadDismissed(store, '10021', STEPS).size).toBe(0);
  });
});
