'use strict';

var cp = require('child_process');
var fs = require('fs');
var net = require('net');
var path = require('path');

var token = fs.readFileSync(
  path.join(__dirname, 'keys', 'control.token'),
  'utf8'
).replace(/\s+$/, '');
var socketPath = path.join(__dirname, 'control.sock');
var connectionId = 0;

fs.readdirSync(__dirname).forEach(function(name) {
  if (/^(?:resize|input-lock)-\d+-\d+$/.test(name)) {
    try {
      fs.unlinkSync(path.join(__dirname, name));
    } catch (ignore) {}
  }
});

function writeFrame(socket, type, data) {
  if (!socket.writable) {
    return false;
  }
  var payload = Buffer.isBuffer(data) ? data : new Buffer(data);
  var header = new Buffer(5);
  header.writeUInt8(type, 0);
  header.writeUInt32BE(payload.length, 1);
  socket.write(header);
  socket.write(payload);
  return true;
}

function endProcess(socket, code) {
  var payload = new Buffer(4);
  payload.writeUInt32BE((code || 0) >>> 0, 0);
  writeFrame(socket, 3, payload);
  socket.end();
}

function appendBuffer(left, right) {
  var result = new Buffer(left.length + right.length);
  left.copy(result, 0);
  right.copy(result, left.length);
  return result;
}

function fileExists(filePath) {
  try {
    fs.statSync(filePath);
    return true;
  } catch (error) {
    return false;
  }
}

var server = net.createServer({allowHalfOpen: true}, function(socket) {
  var header = '';
  var child = null;
  var ended = false;
  var resizePath = null;
  var inputLockPath = null;
  var filesCleaned = false;

  function cleanupFiles() {
    if (filesCleaned) {
      return;
    }
    filesCleaned = true;
    if (resizePath) {
      try {
        fs.unlinkSync(resizePath);
      } catch (ignore) {}
    }
    if (inputLockPath) {
      try {
        fs.unlinkSync(inputLockPath);
      } catch (ignore) {}
    }
  }

  socket.on('error', function(error) {
    cleanupFiles();
    ended = true;
    if (child && child.stdin && child.stdin.writable) {
      child.stdin.end();
    }
  });

  function reject(message) {
    if (ended) {
      return;
    }
    ended = true;
    writeFrame(socket, 2, message + '\n');
    endProcess(socket, 126);
  }

  function start(payload, remainder) {
    var request;
    try {
      request = JSON.parse(payload);
    } catch (error) {
      reject('Invalid command request');
      return;
    }

    if (!request || request.token !== token) {
      reject('Command request rejected');
      return;
    }

    var rows = parseInt(request.rows, 10);
    var cols = parseInt(request.cols, 10);
    rows = rows > 0 && rows <= 500 ? rows : 24;
    cols = cols > 0 && cols <= 1000 ? cols : 80;
    resizePath = path.join(
      __dirname, 'resize-' + process.pid + '-' + (++connectionId)
    );
    inputLockPath = request.inputLockPath;
    if (typeof inputLockPath !== 'string' ||
        path.dirname(inputLockPath) !== __dirname ||
        !/^input-lock-\d+-\d+$/.test(path.basename(inputLockPath))) {
      reject('Invalid command lock path');
      return;
    }
    var executable = request.interactive ? '/usr/bin/python2.7' : '/bin/sh';
    var args = request.interactive
      ? [path.join(__dirname, 'pty-shell.py'), String(rows), String(cols),
         resizePath, inputLockPath]
      : ['-c', request.command];
    if (request.interactive) {
      fs.writeFileSync(resizePath, rows + ' ' + cols);
    }
    child = cp.spawn(executable, args, {
      cwd: '/opt/ssh-node',
      env: {
        HOME: '/root',
        PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        TERM: /^[A-Za-z0-9_.-]+$/.test(request.term || '')
          ? request.term
          : 'xterm',
        USER: 'root'
      }
    });
    child.stdin.on('error', function() {
      // The interactive client may disconnect while the child is still active.
    });
    child.stdout.on('data', function(data) {
      writeFrame(socket, 1, data);
    });
    child.stderr.on('data', function(data) {
      writeFrame(socket, 2, data);
    });
    child.on('error', function(error) {
      reject('Could not execute shell: ' + error.message);
    });
    function finishChild(code, signal) {
      if (ended) {
        return;
      }
      ended = true;
      cleanupFiles();
      setTimeout(function() {
        endProcess(socket, signal ? 128 : (code || 0));
      }, 50);
    }
    child.on('exit', finishChild);
    child.on('close', finishChild);
    if (remainder.length) {
      handleInput(new Buffer(remainder));
    }
  }

  var inputBuffer = new Buffer(0);
  function handleInput(data) {
    inputBuffer = appendBuffer(inputBuffer, data);
    while (inputBuffer.length >= 5) {
      var type = inputBuffer.readUInt8(0);
      var length = inputBuffer.readUInt32BE(1);
      if (inputBuffer.length < length + 5) {
        return;
      }
      var value = inputBuffer.slice(5, length + 5);
      inputBuffer = inputBuffer.slice(length + 5);
      if (type === 1 && child && child.stdin.writable) {
        if (!inputLockPath || !fileExists(inputLockPath)) {
          child.stdin.write(value);
        }
      } else if (type === 2 && child && child.pid) {
        try {
          var dimensions = JSON.parse(value.toString('utf8'));
          var resizeRows = parseInt(dimensions.rows, 10);
          var resizeCols = parseInt(dimensions.cols, 10);
          if (resizeRows > 0 && resizeRows <= 500 &&
              resizeCols > 0 && resizeCols <= 1000) {
            fs.writeFileSync(resizePath, resizeRows + ' ' + resizeCols);
            process.kill(child.pid, 'SIGUSR1');
          }
        } catch (ignore) {}
      }
    }
  }

  socket.on('data', function(data) {
    if (child) {
      handleInput(data);
      return;
    }

    header += data.toString('utf8');
    var newline = header.indexOf('\n');
    if (newline === -1) {
      if (header.length > 8192) {
        reject('Command request is too large');
      }
      return;
    }

    var payload = header.slice(0, newline);
    var remainder = header.slice(newline + 1);
    header = '';
    start(payload, remainder);
  });
  socket.on('end', function() {
    if (child && child.stdin.writable) {
      child.stdin.end();
    }
  });
  socket.on('close', function() {
    cleanupFiles();
    // The client half-closes after sending an exec request. The child's
    // stdin is closed above and lets the command finish normally.
  });
});

server.on('error', function(error) {
  process.stderr.write('tv-node-command-broker: ' + error.message + '\n');
  process.exit(1);
});
try {
  fs.unlinkSync(socketPath);
} catch (error) {
  if (error.code !== 'ENOENT') {
    throw error;
  }
}

process.umask(127);
server.listen(socketPath, function() {
  fs.chmodSync(socketPath, 384);
  process.stdout.write('tv-node-command-broker: listening on ' + socketPath + '\n');
});
