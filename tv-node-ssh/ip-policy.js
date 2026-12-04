'use strict';

/**
 * Parse an IPv4 address without accepting shorthand, octal, signs, or trailing
 * data. Returning null makes the caller reject malformed and IPv6 input.
 */
function parseIpv4(address) {
  if (typeof address !== 'string') {
    return null;
  }

  // SSH servers may report an IPv4 peer in IPv4-mapped IPv6 notation.
  var normalized = address.replace(/^::ffff:/i, '');
  var parts = normalized.split('.');
  if (parts.length !== 4) {
    return null;
  }

  var octets = [];
  var i;
  for (i = 0; i < parts.length; i += 1) {
    if (!/^(0|[1-9]\d{0,2})$/.test(parts[i])) {
      return null;
    }
    var octet = parseInt(parts[i], 10);
    if (octet > 255 || String(octet) !== parts[i]) {
      return null;
    }
    octets.push(octet);
  }
  return octets;
}

/**
 * RFC 1918 private IPv4 ranges:
 *   - 10.0.0.0/8
 *   - 172.16.0.0/12
 *   - 192.168.0.0/16
 *
 * Loopback is allowed for local diagnostics. Everything else is rejected by
 * policy, including link-local, carrier-grade NAT, multicast, and public IPs.
 */
function isPrivateLanAddress(address) {
  var octets = parseIpv4(address);
  if (!octets) {
    return false;
  }

  if (octets[0] === 127) {
    return true;
  }
  if (octets[0] === 10) {
    return true;
  }
  if (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) {
    return true;
  }
  if (octets[0] === 192 && octets[1] === 168) {
    return true;
  }
  return false;
}

exports.parseIpv4 = parseIpv4;
exports.isPrivateLanAddress = isPrivateLanAddress;
