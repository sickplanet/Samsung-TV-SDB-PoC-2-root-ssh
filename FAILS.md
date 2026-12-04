# Known failures and limitations

This is the engineering record behind the working installer. It is not a claim
that every Samsung Tizen TV is vulnerable or compatible.

## Confirmed hard boundary: UEP

Obtaining `uid=0` did not permit arbitrary native ELF execution.

The target rejected:

- a statically linked ARMv7 Dropbear 2026.94 build;
- `dropbearkey`;
- a byte-identical copy of the vendor Node binary from `/opt`;
- a byte-identical copy of the vendor Node binary from `/tmp`.

The failures returned `Operation not permitted` / status 126. Neither:

- executable Unix permissions,
- `chsmack -a`,
- `chsmack -e sdbd`,
- writable `tmpfs`,
- nor suspending `MrsAgent`

made the files executable. The Smart Security UI still displayed a malicious
process warning. The kernel exposed `/sys/module/uep` and `/sys/module/sfd`,
while the available source indicated signed-file verification behavior.

**Conclusion:** root is not the same permission as executing a new ELF. This
project avoids disabling UEP and uses already-trusted vendor interpreters.

## Native SSH limitations

No supported working OpenSSH/Dropbear server was found. Do not assume installing
or copying an SSH ELF is enough. The present service is JavaScript running
through trusted Node binaries:

- SSH2 server: Wasp Node `0.10.33`.
- command broker: vendor Node `0.6.14`.
- PTY shim: Python 2.7 series.

This makes the service dependent on those exact firmware files.

## Old Node/OpenSSL compatibility

The server currently requires client compatibility options:

```text
KexAlgorithms=+diffie-hellman-group14-sha1
HostkeyAlgorithms=+ssh-rsa
PubkeyAcceptedAlgorithms=+ssh-rsa
```

Consequences:

- do not expose it publicly;
- use a dedicated, long RSA key;
- protect the private key as a root credential;
- modern SSH stacks may remove compatibility flags in a future release;
- EC private host keys were rejected by this Node/OpenSSL build.

## Terminal limitations

The TV does not provide modern PTY utilities or a normal Linux shell
environment. The custom PTY layer therefore supplies:

- terminal rows/columns;
- echo/canonical/CRLF modes;
- live resize;
- prompt ordering;
- a per-session input gate for delayed command/process output;
- cleanup for temporary resize and lock metadata.

The shell is intentionally started with a tiny rc file instead of user startup
files to reduce old-TV overhead.

## Persistence and startup

The service starts through the existing vendor path:

```text
/usr/lib/systemd/system/AT-HUB.service
  -> /opt/etc/parseinfo.sh
  -> /opt/ssh-node/supervisor.sh
```

Limitations:

- editing vendor startup files is a persistent modification;
- the original `parseinfo.sh` is backed up before the installer edits it;
- systemd 43 and Samsung's modified tooling report or reject some modern
  `systemctl` options (`Bad message` was observed);
- firmware updates may replace or invalidate this setup;
- a failed firmware/storage recovery can remove `/opt`.

## Platform and model uncertainty

- The exact retail model was not derived from the project family alone.
- `T-HKMDEUC` identifies a software/project family, not every printed TV label.
- SDB reports `platform_version=2.3.0`, while live `/etc/os-release` reports
  Tizen `2.2.0`.
- The original SamyGO report covered 1550, 1570, and community 1580 builds,
  including different regions/models, but untested models remain unknown.

Do not infer vulnerability from Tizen version or screen size alone.

## Network and DNS

- The service intentionally accepts IPv4 RFC 1918 and loopback only.
- IPv6 is rejected by policy and the default listener binds IPv4.
- Public/CGNAT/link-local addresses are rejected.
- TV DNS resolution was unreliable in the investigation.
- The SSH service does not require the TV to reach the Internet after install.

## Storage and cleanup findings

- `/` was read-only VDFS and effectively full.
- `/opt` was a writable VDFS partition with enough space for the service.
- `/tmp`, `/run`, and `/dev/shm` were not durable.
- Stale `resize-*` files were discovered after abrupt disconnects; broker
  startup and socket/child cleanup now remove them.
- A new install is staged as `/opt/ssh-node.new`, then swapped in with a
  previous-tree rollback.

## Security scope

This project does not:

- bypass SDB pairing/authorization;
- enable Developer Mode automatically;
- weaken UEP, SMACK, SFD, MRS, or Smart Security;
- provide password SSH login;
- provide SFTP or port forwarding;
- disable vendor services or perform debloating;
- guarantee safe behavior after a firmware update.

## Practical debloating warning

Do not begin by deleting or disabling packages such as MRS, SDB, network,
input, display, CI+, DRM, or update services. Root access plus old firmware is
an unsafe environment for trial-and-error. First capture process, socket,
service, and boot baselines; then change one service at a time with a tested
rollback plan.

## Reporting failures

When filing an issue, provide only authorized, sanitized details:

- TV model;
- project family;
- numeric firmware;
- SDB `platform_version`, `sdbd_version`, and `get-state`;
- kernel/architecture;
- installer version;
- exact error plus the final proof marker;
- whether SSH verification or reboot persistence failed.

Remove serial numbers, UUIDs, hostnames, public IPs, private keys, tokens, and
full packet captures before sharing logs.

