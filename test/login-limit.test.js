'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLoginLimiter, LIMITS } = require('../src/login-limit');

test('bloquea tras varios errores y se libera a los 15 minutos', () => {
  let time = 0;
  const limiter = createLoginLimiter(() => time);
  for (let i = 0; i < LIMITS.pair; i++) { assert.equal(limiter.wait('a@b', '1'), 0); limiter.fail('A@b ', '1'); }
  assert.equal(limiter.wait('a@b', '1'), 15);
  assert.equal(limiter.wait('otro@b', '1'), 0);
  time = 15 * 60 * 1000;
  assert.equal(limiter.wait('a@b', '1'), 0);
});

test('cambiar de conexión no evita el límite por cuenta y entrar bien limpia los errores', () => {
  const limiter = createLoginLimiter(() => 0);
  for (let i = 0; i < LIMITS.email; i++) limiter.fail('a@b', `ip${i}`);
  assert.ok(limiter.wait('a@b', 'nueva') > 0);
  for (let i = 0; i < LIMITS.pair - 1; i++) limiter.fail('c@d', '9');
  limiter.success('c@d', '9'); limiter.fail('c@d', '9');
  assert.equal(limiter.wait('c@d', '9'), 0);
});
