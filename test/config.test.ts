import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/index.ts';

const MONGODB_URI = 'mongodb://127.0.0.1:27017/test';

describe('loadConfig', () => {
  it('fills in defaults', () => {
    assert.deepEqual(loadConfig({ MONGODB_URI }), {
      MONGODB_URI,
      HOST: '127.0.0.1',
      PORT: 3000,
      LOG_LEVEL: 'info',
      LOG_PRETTY: false,
    });
  });

  it('converts numbers and booleans, and treats empty values as not set', () => {
    const config = loadConfig({ MONGODB_URI, PORT: '8080', LOG_PRETTY: 'true', HOST: '' });
    assert.equal(config.PORT, 8080);
    assert.equal(config.LOG_PRETTY, true);
    assert.equal(config.HOST, '127.0.0.1');
  });

  it('requires a database URL', () => {
    assert.throws(() => loadConfig({}), /MONGODB_URI is required/);
  });

  it('names every bad setting without printing its value', () => {
    assert.throws(
      () =>
        loadConfig({
          MONGODB_URI: 'postgres://user:secret@host/db',
          PORT: 'abc',
          LOG_LEVEL: 'loud',
        }),
      {
        message:
          'Invalid configuration: MONGODB_URI is not valid, PORT is not valid, LOG_LEVEL is not valid.',
      },
    );
  });
});
