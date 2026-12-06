import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInput, hostname, isWebURL } from '../src/lib/url.js';
import { parseWorkspace, emptyWorkspace, readWorkspace, saveWorkspace } from '../src/lib/storage.js';

test('website addresses are normalized without losing their path', () => {
  assert.equal(normalizeInput(' example.com/a?q=1 '), 'https://example.com/a?q=1');
  assert.equal(normalizeInput('http://example.com'), 'http://example.com/');
  assert.equal(normalizeInput('//example.com'), 'https://example.com/');
  assert.equal(normalizeInput('example.com:8080/a'), 'https://example.com:8080/a');
  assert.equal(hostname('https://www.example.com/a'), 'example.com');
});

test('search queries are encoded with the selected engine', () => {
  assert.equal(normalizeInput('hello & world'), 'https://duckduckgo.com/?q=hello%20%26%20world');
  assert.equal(normalizeInput('hello world', 'google'), 'https://www.google.com/search?q=hello%20world');
  assert.equal(normalizeInput('hello', 'unknown'), 'https://duckduckgo.com/?q=hello');
});

test('dangerous schemes, credentials, malformed and empty input are rejected', () => {
  for (const input of ['', 'javascript:alert(1)', 'data:text/html,test', 'file:///tmp/test', 'ftp://example.com', 'https://user:password@example.com', 'https://', 'x'.repeat(5000)]) {
    assert.throws(() => normalizeInput(input));
  }
  assert.equal(isWebURL('javascript:alert(1)'), false);
});

test('corrupt or unsafe stored data falls back safely', () => {
  assert.deepEqual(parseWorkspace('broken'), emptyWorkspace());
  const data = parseWorkspace(JSON.stringify({ bookmarks: [{ title: 'Bad', url: 'javascript:alert(1)' }, { title: 'Good', url: 'https://example.com', color: 'unknown' }], history: [{ title: 'Bad', url: 'file:///tmp/a', timestamp: 1 }], searchEngine: 'bad' }));
  assert.equal(data.bookmarks.length, 1);
  assert.equal(data.bookmarks[0].color, 'lilac');
  assert.equal(data.history.length, 0);
  assert.equal(data.searchEngine, 'duckduckgo');
});

test('storage-denied browsers do not crash', () => {
  const denied = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.deepEqual(readWorkspace(denied), emptyWorkspace());
  assert.equal(saveWorkspace(denied, emptyWorkspace()), false);
});

test('duplicate saved URLs are removed before keyed lists render', () => {
  const bookmark = { title: 'Example', url: 'https://example.com/' };
  const visit = { ...bookmark, timestamp: 1 };
  const data = parseWorkspace(JSON.stringify({ bookmarks: [bookmark, bookmark], history: [visit, visit], searchEngine: 'duckduckgo' }));
  assert.equal(data.bookmarks.length, 1);
  assert.equal(data.history.length, 1);
  assert.deepEqual(readWorkspace(undefined), emptyWorkspace());
});
