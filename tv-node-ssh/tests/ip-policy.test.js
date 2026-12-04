'use strict';

var policy = require('../ip-policy');

var cases = {
  '10.0.0.1': true,
  '10.255.255.254': true,
  '172.15.255.255': false,
  '172.16.0.1': true,
  '172.31.255.254': true,
  '172.32.0.1': false,
  '192.168.0.1': true,
  '192.169.0.1': false,
  '127.0.0.1': true,
  '8.8.8.8': false,
  '100.64.0.1': false,
  '169.254.1.1': false,
  '::ffff:192.168.1.2': true,
  '::ffff:8.8.8.8': false,
  '::FFFF:192.168.1.2': true,
  '010.0.0.1': false,
  '10.0.0.1\n': false,
  '1.2.3.04': false
};

Object.keys(cases).forEach(function(address) {
  var actual = policy.isPrivateLanAddress(address);
  if (actual !== cases[address]) {
    throw new Error(
      'IP policy mismatch for ' + address +
      ': expected ' + cases[address] + ', got ' + actual
    );
  }
});

process.stdout.write('IP_POLICY_TEST_OK\n');
