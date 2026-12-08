import test from 'node:test';
import assert from 'node:assert/strict';
import { claimStorageFor, releaseStorage, storageOwner } from './account-storage.ts';

class FakeStorage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  key(index: number) { return [...this.data.keys()][index] ?? null; }
  getItem(key: string) { return this.data.has(key) ? this.data.get(key)! : null; }
  setItem(key: string, value: string) { this.data.set(key, value); }
  removeItem(key: string) { this.data.delete(key); }
  clear() { this.data.clear(); }
  keys() { return [...this.data.keys()]; }
}

const install = () => {
  const store = new FakeStorage();
  (globalThis as { localStorage?: unknown }).localStorage = store;
  return store;
};

test('a second person on the same browser starts from an empty workspace', () => {
  const store = install();
  store.setItem('leanzr_flowlab_active_project', '{"id":"p1"}');
  store.setItem('leanzr_study_st1', '{"line":"A"}');
  store.setItem('unrelated_preference', 'keep me');

  assert.equal(claimStorageFor('usr_a'), 'cleared');
  assert.deepEqual(store.keys().sort(), ['leanzr_session_owner', 'unrelated_preference']);
  assert.equal(store.getItem('leanzr_session_owner'), 'usr_a');

  store.setItem('leanzr_flowlab_active_project', '{"id":"p2"}');
  assert.equal(claimStorageFor('usr_a'), 'kept');
  assert.equal(store.getItem('leanzr_flowlab_active_project'), '{"id":"p2"}');

  assert.equal(claimStorageFor('usr_b'), 'cleared');
  assert.equal(store.getItem('leanzr_flowlab_active_project'), null);
  assert.equal(store.getItem('unrelated_preference'), 'keep me');
});

test('signing out leaves no workspace behind', async () => {
  const store = install();
  claimStorageFor('usr_a');
  store.setItem('leanzr_flowlab_active_project', '{"id":"p1"}');
  store.setItem('leanzr_flowlab_saved_projects', '[]');
  await releaseStorage();
  assert.equal(store.getItem('leanzr_flowlab_active_project'), null);
  assert.equal(store.getItem('leanzr_flowlab_saved_projects'), null);
  assert.equal(storageOwner(), null);
});
