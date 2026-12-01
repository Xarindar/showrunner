import assert from 'node:assert/strict';
import test from 'node:test';
import { localBookingTestEnabled } from '../lib/bookings/local-test-mode';

const local = { NODE_ENV: 'development', LOCAL_BOOKING_TEST_MODE: 'true', DATABASE_URL: 'postgresql://local@127.0.0.1:5432/jazz_showrunner_local', NEXT_PUBLIC_APP_URL: 'http://localhost:3100' } as NodeJS.ProcessEnv;
test('local booking checkout needs development, explicit opt-in, the isolated database and local app', () => {
  assert.equal(localBookingTestEnabled('site', local), true);
  for (const override of [
    { NODE_ENV: 'production' }, { NODE_ENV: 'test' }, { LOCAL_BOOKING_TEST_MODE: '' },
    { DATABASE_URL: 'postgresql://local@remote.example/jazz_showrunner_local' },
    { DATABASE_URL: 'postgresql://local@localhost/production' },
    { NEXT_PUBLIC_APP_URL: 'https://admin.jazzrphotography.com' }, { DATABASE_URL: 'invalid' }
  ]) assert.equal(localBookingTestEnabled('site', { ...local, ...override } as NodeJS.ProcessEnv), false);
  assert.equal(localBookingTestEnabled('other-site', local), false);
});
