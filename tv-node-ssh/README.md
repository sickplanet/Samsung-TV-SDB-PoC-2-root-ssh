# TV-side payload

This directory is staged as `/opt/ssh-node` by the host installer. Do not run
it directly on the development computer.

## Security architecture

- `server.js` implements key-only SSH2 and the RFC 1918 TCP admission gate.
- `ip-policy.js` strictly parses and checks the peer IPv4 source.
- `helper.js` executes authenticated commands through a trusted vendor Node.
- `pty-shell.py` creates and manages the kernel PTY.
- `bashrc` supplies a lightweight colored prompt.
- `start.sh` launches the SSH listener and command broker.
- `supervisor.sh` repairs stopped child processes.
- `install-startup.sh` makes startup integration idempotent.
- `node_modules/` contains the pinned legacy JavaScript dependencies.

The installer generates these files at deployment time:

```text
config.env
keys/host_key
keys/host_key.pub
keys/authorized_key.pub
keys/control.token
```

Those generated files are deliberately absent from Git. Never commit a private
key or token from `/opt/ssh-node/keys`.

## Native runtimes

The payload depends on these vendor files on the TV:

- `/usr/apps/org.tizen.wasp/bin/node`
- `/usr/bin/node`
- `/usr/bin/python2.7`
- `/bin/bash`

It intentionally does not install a new native SSH ELF; Samsung UEP blocks such
files from writable partitions on the tested devices.

## Tests

```bash
/usr/apps/org.tizen.wasp/bin/node tests/ip-policy.test.js
```

The test covers RFC 1918 boundaries, public/link-local/CGNAT rejection,
malformed text, and IPv4-mapped addresses.

