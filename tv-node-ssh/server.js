'use strict';

var crypto = require('crypto');
var fs = require('fs');
var net = require('net');
var path = require('path');
var ssh2 = require('ssh2');
var isPrivateLanAddress =
  require('./ip-policy').isPrivateLanAddress;

var baseDir = __dirname;
var listenHost = process.env.SSH_LISTEN_HOST || '0.0.0.0';
var listenPort = parseInt(process.env.SSH_LISTEN_PORT || '2222', 10);
var username = process.env.SSH_USERNAME || 'root';
var hostKeyPath = path.join(baseDir, 'keys', 'host_key');
var userKeyPath = path.join(baseDir, 'keys', 'authorized_key.pub');
var controlTokenPath = path.join(baseDir, 'keys', 'control.token');
var controlSocketPath = path.join(baseDir, 'control.sock');
var sessionSequence = 0;
var hostKey;
var userKey;
var controlToken;
var sshServer = null;

function fail(message) {
  process.stderr.write('tv-node-ssh: ' + message + '\n');
  process.exit(1);
}

if (!isFinite(listenPort) || listenPort < 1 || listenPort > 65535) {
  fail('invalid SSH_LISTEN_PORT: ' + listenPort);
}

/**
 * Key material is deliberately lazy-loaded. The raw TCP gate checks the peer's
 * source address first; public connections are destroyed without reading host,
 * user, or command-broker keys and without entering the SSH protocol.
 */
function ensureSecurityMaterial() {
  if (sshServer) {
    return;
  }
  try {
    hostKey = fs.readFileSync(hostKeyPath);
    userKey = ssh2.utils.genPublicKey(
      ssh2.utils.parseKey(fs.readFileSync(userKeyPath))
    );
    controlToken =
      fs.readFileSync(controlTokenPath, 'utf8').replace(/\s+$/, '');
  } catch (error) {
    fail('cannot load key material: ' + error.message);
  }

  sshServer = new ssh2.Server({hostKeys: [hostKey]}, handleConnection);
  sshServer.on('error', function(serverError) {
    fail('server error: ' + serverError.message);
  });
}
function buffersEqual(left, right) {
  var difference = left.length ^ right.length;
  var i;
  var length = Math.max(left.length, right.length);

  for (i = 0; i < length; i += 1) {
    difference |= (left[i] || 0) ^ (right[i] || 0);
  }
  return difference === 0;
}

function fileExists(filePath) {
  try {
    fs.statSync(filePath);
    return true;
  } catch (error) {
    return false;
  }
}

function authenticate(context) {
  if (context.method !== 'publickey' ||
      context.username !== username ||
      context.key.algo !== userKey.fulltype ||
      !buffersEqual(context.key.data, userKey.public)) {
    context.reject();
    return;
  }

  if (!context.signature) {
    context.accept();
    return;
  }

  try {
    var verifier = crypto.createVerify(context.sigAlgo);
    verifier.update(context.blob);
    if (verifier.verify(userKey.publicOrig, context.signature)) {
      context.accept();
    } else {
      context.reject();
    }
  } catch (error) {
    context.reject();
  }
}

function attachControlProcess(channel, command, interactive, terminal) {
  // The broker carries command I/O over a local Unix socket; its token never
  // crosses the network-facing SSH connection.
  var control = net.connect(controlSocketPath);
  var response = new Buffer(0);
  var exitCode = 1;
  var exited = false;
  var connected = false;
  var inputEnded = false;
  var pendingInput = [];
  var finished = false;
  var inputLockPath = path.join(
    baseDir, 'input-lock-' + process.pid + '-' + (++sessionSequence)
  );

  function writeInputFrame(data) {
    var payload = Buffer.isBuffer(data) ? data : new Buffer(data);
    var header = new Buffer(5);
    header.writeUInt8(1, 0);
    header.writeUInt32BE(payload.length, 1);
    control.write(Buffer.concat([header, payload]));
  }

  function writeResizeFrame() {
    if (!connected || !terminal) {
      return;
    }
    var payload = new Buffer(JSON.stringify({
      rows: terminal.rows,
      cols: terminal.cols
    }));
    var header = new Buffer(5);
    header.writeUInt8(2, 0);
    header.writeUInt32BE(payload.length, 1);
    control.write(Buffer.concat([header, payload]));
  }

  function finishChannel() {
    if (finished) {
      return;
    }
    finished = true;
    if (!exited) {
      exitCode = 1;
    }
    channel.exit(exitCode);
    channel.end();
  }

  channel.on('data', function(data) {
    if (connected) {
      if (!fileExists(inputLockPath)) {
        writeInputFrame(data);
      }
    } else {
      pendingInput.push(data);
    }
  });
  function endInput() {
    inputEnded = true;
    if (connected) {
      control.end();
    }
  }
  channel.on('end', function() {
    if (!interactive) {
      endInput();
    }
  });
  channel.on('close', function() {
    if (interactive) {
      endInput();
    }
  });
  control.on('connect', function() {
    connected = true;
    control.write(JSON.stringify({
      token: controlToken,
      command: command,
      interactive: interactive,
      rows: terminal ? terminal.rows : 24,
      cols: terminal ? terminal.cols : 80,
      term: terminal ? terminal.term : 'xterm',
      inputLockPath: inputLockPath
    }) + '\n');
    while (pendingInput.length) {
      var pending = pendingInput.shift();
      if (!fileExists(inputLockPath)) {
        writeInputFrame(pending);
      }
    }
    if (inputEnded) {
      control.end();
    }
  });
  control.on('data', function(data) {
    response = Buffer.concat([response, data]);
    while (response.length >= 5) {
      var type = response.readUInt8(0);
      var length = response.readUInt32BE(1);
      if (response.length < length + 5) {
        return;
      }
      var payload = response.slice(5, length + 5);
      response = response.slice(length + 5);
      if (type === 1) {
        channel.write(payload);
      } else if (type === 2) {
        channel.stderr.write(payload);
      } else if (type === 3 && length >= 4) {
        exitCode = payload.readUInt32BE(0);
        exited = true;
        finishChannel();
      }
    }
  });
  control.on('error', function(error) {
    channel.stderr.write('Command broker error: ' + error.message + '\n');
    exitCode = 127;
    exited = true;
    finishChannel();
  });
  control.on('end', finishChannel);
  control.on('close', finishChannel);
  if (terminal) {
    terminal.resize = writeResizeFrame;
  }
}

function handleConnection(client) {
  // Only public-key authentication is advertised by this application.
  client.on('authentication', authenticate);
  client.on('ready', function() {
    client.on('session', function(accept, reject) {
      var session = accept();
      var terminal = null;

      session.on('pty', function(acceptPty, rejectPty, info) {
        terminal = info;
        if (typeof acceptPty === 'function') {
          acceptPty();
        }
      });
      session.on('window-change', function(acceptWindow, rejectWindow, info) {
        if (info && terminal) {
          terminal.cols = info.cols;
          terminal.rows = info.rows;
          if (typeof terminal.resize === 'function') {
            terminal.resize();
          }
        }
        if (typeof acceptWindow === 'function') {
          acceptWindow();
        }
      });
      session.on('exec', function(acceptExec, rejectExec, info) {
        var channel = acceptExec();
        attachControlProcess(channel, info.command, false);
      });
      session.on('shell', function(acceptShell) {
        var channel = acceptShell();
        attachControlProcess(channel, '', true, terminal);
      });
      session.on('sftp', function(acceptSftp, rejectSftp) {
        rejectSftp();
      });
      session.on('subsystem', function(acceptSubsystem, rejectSubsystem) {
        rejectSubsystem();
      });
    });
  });
  client.on('error', function(error) {
    process.stderr.write('tv-node-ssh: client error: ' + error.message + '\n');
  });
}

/**
 * Network admission gate. The TCP socket is accepted only long enough to read
 * remoteAddress; rejected peers receive no SSH banner and trigger no key load.
 * For approved LAN peers, the existing ssh2 server's internal net.Server
 * connection handler is invoked with the already-connected socket.
 */
var server = net.createServer(function(socket) {
  var remoteAddress = socket.remoteAddress;
  if (!isPrivateLanAddress(remoteAddress)) {
    process.stderr.write(
      'tv-node-ssh: rejected non-private peer ' +
      (remoteAddress || 'unknown') + '\n'
    );
    socket.destroy();
    return;
  }

  try {
    ensureSecurityMaterial();
    // ssh2 0.5.5 stores its internal raw net.Server here. Injecting the
    // already-approved socket reuses the mature SSH implementation without
    // opening a second TCP listener.
    sshServer._srv.emit('connection', socket);
  } catch (error) {
    process.stderr.write(
      'tv-node-ssh: could not start approved connection: ' +
      error.message + '\n'
    );
    socket.destroy();
  }
});

server.on('error', function(error) {
  fail('listener error: ' + error.message);
});
server.listen(listenPort, listenHost, function() {
  var address = server.address();
  process.stdout.write('tv-node-ssh: listening on ' + address.address + ':' +
    address.port + '\n');
});
