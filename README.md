![Samsung TV SDB PoC root SSH](repo_logo.jpeg)

# Samsung TV SDB PoC 2 — Persistent Root SSH

One authorized installer for old Samsung Tizen televisions:

1. verifies the official Samsung SDB setup,
2. performs the non-persistent UID 0 proof,
3. asks before making any persistent change, and
4. deploys a key-only SSH service that survives a TV reboot.

> **Authorized use only.** This repository contains a privilege-escalation
> proof and a persistent root administration service. Use it only on a device
> you own or are explicitly authorized to test and administer. Root mistakes can
> brick the TV, erase user data, weaken DRM/security controls, expose services,
> violate local law, or void a warranty.

## Project status

The persistent service is implemented in JavaScript because Samsung's UEP
blocks newly copied ELF executables on the tested writable filesystems. The
service therefore uses two already-trusted firmware runtimes:

- `/usr/apps/org.tizen.wasp/bin/node` v0.10.33 for the SSH2 protocol.
- `/usr/bin/node` v0.6.14 for the authenticated command broker.
- `/usr/bin/python2.7` for the kernel PTY shim.

The installer is intended primarily for the Samsung J/Hawk-M Tizen generation
documented below. Compatibility is never inferred from appearance or year
alone; the UID 0 proof must succeed on the target before deployment.

## Tested TV environment

The current working installation was recorded on:

| Component | Observed value |
|---|---|
| Project/model family | `T-HKMDEUC` / Hawk-M UHD UE40JU7000 / 1580 |
| SoC | Samsung SDP1406, ARMv7l |
| Kernel | Linux `3.10.30` |
| OS | Tizen, live `/etc/os-release` reports `2.2.0` |
| SDB platform version | `2.3.0` |
| SDB daemon | `2.2.17` |
| SDB host tool | `4.2.36` |
| Root context | `uid=0(root) gid=0(root) context="sdbd"` |
| Bash | approximately Bash `3.2` |
| Node runtimes | `0.6.14` and `0.10.33` |
| Python | `2.7` series |
| CPU/RAM observation | four ARM Cortex-A12-class cores, about 1.58 GiB RAM |
| Boot | systemd 43 |

The original SamyGO post reports firmware `T-HKMFDEUC 1570.0` and later
community confirmation on `1580.0`. This repository was validated on the
Hawk-M/`T-HKMDEUC` environment above. Your exact retail model and numeric
firmware must be checked on the TV; do not assume every J-series build is the
same.

## Original research and attribution

This project builds on the SDB root technique and original
`Samsung-SDB-PoC.sh` published by **FcoMGX** on SamyGO:

- [SamyGO forum post — [ROOT][PoC] Introducing SDB Root for Samsung Smart TV J Series](https://forum.samygo.tv/viewtopic.php?t=14664&sid=bebd33876d1ad4796a023a366e85cabe)
- Author/profile: [FcoMGX](https://forum.samygo.tv/memberlist.php?mode=viewprofile&u=72581)

The forum post credits FcoMGX's research involving `un_zip`,
`vd_appinstall`, a crafted symlink ZIP, and an already-authorized SDB
connection. The installer in this repository is a clean, independently
structured implementation of that documented PoC flow and additionally deploys
the persistent SSH service.

The underlying SDB command-injection vulnerability class (Tizen OS through
9.0, tracked as SVE-2025-50109) was independently identified and formally
disclosed by Bishop Fox:

- [Bishop Fox advisory — Samsung Tizen OS | Version Through 9.0](https://bishopfox.com/blog/samsung-tizen-os-version-through-9-0)
- Credited researchers: Thomas Wilson, Senior Consultant, Bishop Fox, and Ben
  Lincoln, Principal Consultant, Bishop Fox.

This project is not affiliated with Samsung, Tizen, SamyGO, FcoMGX, or Bishop
Fox. Samsung, SamyGO, Tizen, and related names remain trademarks of their
respective owners.

## Prerequisites

### TV-side prerequisites

The PoC cannot enable Developer Mode or authorize the PC:

1. Connect the TV and computer to the same local network.
2. Open **Smart Hub > Apps**.
3. Enter `12345` on the remote.
4. Enable **Developer Mode**.
5. Enter the computer's **private LAN IP address**, not the TV's IP.
6. Confirm and restart the TV. A cold boot is recommended:
   - power off;
   - unplug for at least one minute;
   - reconnect and start.
7. Confirm **Developer Mode** appears in red in Apps.
8. Confirm the TV is reachable on SDB port `26101`.

These steps are based on the original forum instructions. Menu names can vary
by region/firmware.

### Host prerequisites

- Linux x86_64 or an already-installed compatible `sdb`.
- Bash, Python 3.6+, `tar`, OpenSSH `ssh`/`ssh-keygen`.
- Network access to the TV and, if SDB is absent, the official Tizen download.
- Permission to administer the device.

The automatic SDB bootstrap uses:

```text
https://download.tizen.org/sdk/Installer/tizen-sdk_10.0/web-cli_Tizen_SDK_10.0_ubuntu-64.bin
```

The installer asks before downloading and before accepting the Tizen installer
license. Expected installed path:

```text
~/tizen-studio/tools/sdb
```

## Install

```bash
git clone git@github.com:sickplanet/Samsung-TV-SDB-PoC-2-root-ssh.git
cd Samsung-TV-SDB-PoC-2-root-ssh
chmod +x install_samsungtv_tizen_ssh_server.sh
./install_samsungtv_tizen_ssh_server.sh
```

You may provide the TV address directly:

```bash
./install_samsungtv_tizen_ssh_server.sh \
  --target 192.168.1.50
```

The installer:

1. installs or locates the official SDB tool;
2. connects and verifies `get-state=device`;
3. runs a temporary non-persistent UID 0 proof;
4. stops if `uid=0(root)` is not observed;
5. asks before deploying persistent files;
6. creates or reuses a client key, host key, and broker token;
7. stages a complete new `/opt/ssh-node.new` tree;
8. atomically swaps it into `/opt/ssh-node`;
9. starts the service and installs the idempotent startup hook;
10. verifies real SSH command execution.

Add `--reboot-test` to reboot and verify SSH persistence. Use `--proof-only` to
leave the TV unmodified apart from temporary exploit files. `--yes` is available
for controlled automation but does not make unauthorized use acceptable.

## Persistent keys and updates

Generated state is intentionally **not committed** to the repository:

```text
~/.config/samsung-tv-sdb-root-ssh/<TV-IP>/
├── client_key
├── client_key.pub
├── known_hosts
└── keys/
    ├── host_key
    ├── host_key.pub
    └── control.token
```

Keep `client_key`, `host_key`, and `control.token` private. Subsequent installer
runs update `server.js`, `helper.js`, the PTY shim, dependencies, and startup
code while reusing the keys. Use `--force-keys` only when rotating identities.

Changing `tv-node-ssh/` and rerunning the installer deploys the new version.
Do not copy generated keys into the Git repository.

## Connect

```bash
ssh -tt -p 2222 \
  -i "$HOME/.config/samsung-tv-sdb-root-ssh/192.168.1.50/client_key" \
  -o IdentitiesOnly=yes \
  -o UserKnownHostsFile="$HOME/.config/samsung-tv-sdb-root-ssh/192.168.1.50/known_hosts" \
  -o ServerAliveInterval=15 \
  -o ServerAliveCountMax=3 \
  -o KexAlgorithms=+diffie-hellman-group14-sha1 \
  -o HostkeyAlgorithms=+ssh-rsa \
  -o PubkeyAcceptedAlgorithms=+ssh-rsa \
  root@192.168.1.50
```

The legacy options are required because the installed Node/OpenSSL generation
cannot advertise modern RSA/SHA-2 signatures or newer key exchange algorithms.
The installer prints the exact command for your state directory.

### Prompt behavior after commands that leave processes running

Some commands return immediately but leave processes running on the terminal
and print later. `startx` is an example: it runs `xinit … &` and exits, then the
X/ISM/panel output arrives about 15 seconds later. A normal shell would draw the
prompt first and let the late output land over it.

To avoid this, the PTY shim holds the next prompt while such a process is still
running on the terminal and releases it shortly after the process exits and its
output stops. While held, you see an empty line with a blinking cursor. A silent
startup phase (like the 15 seconds above) does not release the prompt early.

- **Output quiet release:** once the process has printed something during the
  hold, the prompt returns after 3 s without further output, even if the
  process is still running. Each new output line restarts the 3 s timer.
- **Keypress release:** press any key and the prompt returns within about
  0.1 s. The text you typed is kept and runs once the prompt appears.
- **Ctrl-C:** cancels the hold.
- **30 s limit:** the hold ends after 30 s even if the process is still
  running and silent. Commands that leave a long-lived silent process behind
  (for example `scim -d`, `sleep 100 &`, or a successfully started X server)
  therefore hold the prompt for up to 30 s unless you press a key.
- **Late output at an idle prompt:** if background output arrives after the
  prompt is shown, the prompt is redrawn once the output has been quiet for
  0.4 s, unless you have started typing.
- **`exit` closes the session immediately:** leftover child processes can keep
  the terminal open after the shell has exited. The PTY shim polls for the
  shell's exit, so a single `exit` ends the session within about a second.

Redirect output (`startx >/tmp/x.log 2>&1`) to avoid late output entirely.

## Network security

The server drops a TCP peer before SSH parsing unless its IPv4 source is:

- `10.0.0.0/8`
- `172.16.0.0/12`
- `192.168.0.0/16`
- `127.0.0.0/8`

This blocks public, link-local, CGNAT, multicast, malformed, and IPv6 sources
from the SSH service. Host/user/broker keys are lazily loaded only after this
source check. This is defense in depth—not permission to expose the port:

- never port-forward port 2222;
- keep the TV behind a trusted router/firewall;
- protect the client private key;
- rotate with `--force-keys` if it is exposed;
- monitor `~/.config/samsung-tv-sdb-root-ssh/` and `/opt/ssh-node/*.log`.

## Repository layout

```text
.
├── FAILS.md
├── LICENSE
├── NOTICE
├── README.md
├── install_samsungtv_tizen_ssh_server.sh
├── repo_logo.jpeg
└── tv-node-ssh/
    ├── bashrc
    ├── config.env
    ├── helper.js
    ├── install-startup.sh
    ├── ip-policy.js
    ├── node_modules/
    ├── pty-shell.py
    ├── server.js
    ├── start.sh
    ├── supervisor.sh
    └── tests/
```

## Security and responsible disclosure

- Work only on owned/authorized hardware.
- Disable network exposure immediately if the key is lost.
- Do not use this project to bypass DRM, subscriptions, access controls, or
  restrictions on systems you do not own.
- Preserve the original `/opt/etc/parseinfo.sh`; the installer creates
  `/opt/etc/parseinfo.sh.pre-tv-node-ssh`.
- Back up settings and retain a recovery/official-firmware path.
- Debloating is intentionally outside this installer. Disabling vendors'
  services can break power management, HDMI, input, CI+, DRM, TV Plus,
  networking, updates, or recovery.
- See [FAILS.md](FAILS.md) before changing firmware behavior.

## License

New installer and persistent SSH implementation files are licensed under the
MIT License in [LICENSE](LICENSE). Vendored JavaScript dependencies retain
their own licenses in `tv-node-ssh/node_modules/*/LICENSE`. The original SamyGO
PoC attribution and research credit are recorded in [NOTICE](NOTICE).

