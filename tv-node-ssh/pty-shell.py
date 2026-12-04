#!/usr/bin/python2.7

import errno
import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios
import time

PROMPT_MARKER = "\033]133;A\007"
EXTERNAL_PROMPT_MARKER = "\033]133;B\007"

def bounded_dimension(value, default, maximum):
    try:
        result = int(value)
    except (TypeError, ValueError):
        return default
    return result if 1 <= result <= maximum else default


rows = bounded_dimension(sys.argv[1] if len(sys.argv) > 1 else None, 24, 500)
cols = bounded_dimension(sys.argv[2] if len(sys.argv) > 2 else None, 80, 1000)
resize_path = sys.argv[3] if len(sys.argv) > 3 else None
input_lock_path = sys.argv[4] if len(sys.argv) > 4 else None

master, slave = pty.openpty()
attributes = termios.tcgetattr(slave)
attributes[0] |= termios.ICRNL
attributes[1] |= termios.OPOST | termios.ONLCR
attributes[3] |= termios.ECHO | termios.ICANON | termios.ISIG | termios.IEXTEN
attributes[6][termios.VMIN] = 1
attributes[6][termios.VTIME] = 0
termios.tcsetattr(slave, termios.TCSANOW, attributes)
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def apply_resize(signum, frame):
    if not resize_path:
        return
    try:
        with open(resize_path) as resize_file:
            values = resize_file.read().strip().split()
        new_rows = bounded_dimension(values[0], rows, 500)
        new_cols = bounded_dimension(values[1], cols, 1000)
        fcntl.ioctl(
            master, termios.TIOCSWINSZ,
            struct.pack("HHHH", new_rows, new_cols, 0, 0)
        )
    except (IOError, OSError, IndexError):
        pass


signal.signal(signal.SIGUSR1, apply_resize)

pid = os.fork()
if pid == 0:
    os.setsid()
    fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
    os.dup2(slave, 0)
    os.dup2(slave, 1)
    os.dup2(slave, 2)
    os.close(master)
    if slave > 2:
        os.close(slave)
    environment = os.environ.copy()
    environment["HOME"] = "/root"
    environment["TERM"] = "xterm"
    environment["PATH"] = (
        "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
    )
    os.execve(
        "/bin/bash",
        ["/bin/bash", "--noprofile", "--rcfile",
         os.path.join(os.path.dirname(__file__), "bashrc"), "-i"],
        environment
    )

os.close(slave)
stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
stdin_open = True
command_active = False
baseline_processes = set()
pending_prompt = None
pending_started = 0.0
pending_processes = set()
pending_output_seen = False
pending_pre_output = False
pending_had_processes = False
last_pending_output = 0.0
command_output_seen = False
unlock_at = 0.0
pending_input_buffer = []
IMPATIENT_RELEASE_DELAY = 0.1
GATE_HARD_CAP = 30.0
GATE_OUTPUT_QUIET = 3.0
GATE_OUTPUT_GRACE = 1.0
pending_real_output_at = 0.0
GATE_NO_ACTIVITY_CAP = 2.0
LATE_OUTPUT_QUIET = 0.4
late_output_at = 0.0
typed_since_prompt = False


def write_terminal(data):
    offset = 0
    while offset < len(data):
        offset += os.write(stdout_fd, data[offset:])


def set_input_lock(locked):
    if not input_lock_path:
        return
    if locked:
        with open(input_lock_path, "w") as lock_file:
            lock_file.write("locked\n")
    else:
        try:
            os.unlink(input_lock_path)
        except OSError as error:
            if error.errno != errno.ENOENT:
                raise


def process_stat(pid):
    try:
        with open("/proc/%d/stat" % pid) as stat_file:
            fields = stat_file.read().rsplit(") ", 1)[1].split()
        return fields[0], int(fields[4])
    except (IOError, IndexError, ValueError):
        return None


def terminal_processes():
    shell_stat = process_stat(pid)
    if not shell_stat:
        return set()
    shell_tty = shell_stat[1]
    if shell_tty == 0:
        return set([pid])

    found = set()
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        process_id = int(entry)
        child_stat = process_stat(process_id)
        if child_stat and child_stat[0] != "Z" and child_stat[1] == shell_tty:
            found.add(process_id)
    return found

while True:
    shell_state = process_stat(pid)
    if not shell_state or shell_state[0] == "Z":
        break

    if unlock_at and time.time() >= unlock_at:
        write_terminal(pending_prompt)
        pending_prompt = None
        set_input_lock(False)
        baseline_processes = terminal_processes()
        pending_processes = set()
        pending_pre_output = False
        pending_had_processes = False
        command_active = False
        unlock_at = 0.0
        typed_since_prompt = False
        late_output_at = 0.0
        if pending_input_buffer:
            for buffered_chunk in pending_input_buffer:
                os.write(master, buffered_chunk)
            pending_input_buffer = []

    if pending_prompt is not None and not unlock_at:
        current_processes = terminal_processes()
        pending_processes |= current_processes - baseline_processes
        if pending_processes:
            pending_had_processes = True
        active_pending = pending_processes & current_processes
        now = time.time()
        external_pending = pending_prompt.startswith(EXTERNAL_PROMPT_MARKER)
        # A still-running process keeps the prompt held (silent startup phases
        # must not look like completion), until output has been seen and then
        # goes quiet for GATE_OUTPUT_QUIET, the hard cap, a keystroke or Ctrl-C.
        if external_pending:
            release_pending = (
                (not active_pending and
                 (pending_pre_output or pending_had_processes) and
                 now - pending_started >= 0.5 and
                 now - last_pending_output >= 0.3) or
                (not pending_had_processes and pending_output_seen and
                 now - last_pending_output >= 0.5) or
                (pending_real_output_at and
                 now - pending_real_output_at >= GATE_OUTPUT_QUIET) or
                (not pending_had_processes and
                 not pending_pre_output and
                 now - pending_started >= GATE_NO_ACTIVITY_CAP) or
                now - pending_started >= GATE_HARD_CAP
            )
        else:
            release_pending = (
                (not active_pending and now - pending_started >= 0.1) or
                (pending_real_output_at and
                 now - pending_real_output_at >= GATE_OUTPUT_QUIET) or
                now - pending_started >= GATE_HARD_CAP
            )
        if release_pending:
            unlock_at = time.time() + 0.5

    # Output from background jobs can land after the prompt was drawn. Once it
    # goes quiet, redraw the prompt (an empty Enter) unless the user is typing.
    if (late_output_at and time.time() - late_output_at >= LATE_OUTPUT_QUIET):
        late_output_at = 0.0
        if (not command_active and pending_prompt is None and
                not typed_since_prompt):
            os.write(master, "\r")

    read_fds = [master]
    if stdin_open:
        read_fds.append(stdin_fd)
    # Never block indefinitely: leftover children can keep the PTY open after
    # the shell exits, so the loop must poll for the shell's exit itself.
    select_timeout = 0.25 if pending_prompt is not None else (
        0.1 if unlock_at or late_output_at else 0.2
    )
    try:
        readable, _, _ = select.select(read_fds, [], [], select_timeout)
    except select.error as error:
        if error.args[0] == errno.EINTR:
            continue
        raise

    if stdin_fd in readable:
        data = os.read(stdin_fd, 4096)
        if data:
            if pending_prompt is not None:
                if data == "\003":
                    pending_prompt = None
                    pending_processes = set()
                    pending_input_buffer = []
                    set_input_lock(False)
                    unlock_at = 0.0
                    os.write(master, data)
                else:
                    pending_input_buffer.append(data)
                    impatient_at = time.time() + IMPATIENT_RELEASE_DELAY
                    if not unlock_at or impatient_at < unlock_at:
                        unlock_at = impatient_at
                continue
            os.write(master, data)
            typed_since_prompt = True
            late_output_at = 0.0
            if "\r" in data or "\n" in data:
                command_active = True
                command_output_seen = False
        else:
            stdin_open = False
            try:
                os.write(master, "\x04")
            except OSError:
                pass

    if master in readable:
        try:
            data = os.read(master, 4096)
        except OSError as error:
            if error.args[0] == errno.EIO:
                break
            raise
        if data:
            marker_offset = data.find(PROMPT_MARKER)
            external_marker_offset = data.find(EXTERNAL_PROMPT_MARKER)
            if external_marker_offset != -1 and (
                    marker_offset == -1 or
                    external_marker_offset < marker_offset):
                marker_offset = external_marker_offset
            if marker_offset == -1:
                write_terminal(data)
                if command_active:
                    command_output_seen = True
                elif pending_prompt is None and not typed_since_prompt:
                    late_output_at = time.time()
                if pending_prompt is not None:
                    pending_output_seen = True
                    last_pending_output = time.time()
                    if last_pending_output - pending_started >= GATE_OUTPUT_GRACE:
                        pending_real_output_at = last_pending_output
            else:
                write_terminal(data[:marker_offset])
                prompt_data = data[marker_offset:]
                current_processes = terminal_processes()
                new_processes = current_processes - baseline_processes
                if command_active and (
                        new_processes or
                        prompt_data.startswith(EXTERNAL_PROMPT_MARKER)):
                    pending_prompt = prompt_data
                    pending_started = time.time()
                    pending_processes = new_processes
                    pending_output_seen = False
                    pending_pre_output = command_output_seen
                    pending_had_processes = bool(new_processes)
                    last_pending_output = pending_started
                    pending_real_output_at = 0.0
                    set_input_lock(True)
                else:
                    write_terminal(prompt_data)
                    typed_since_prompt = False
                    late_output_at = 0.0
                    baseline_processes = current_processes
                    command_active = False
                    command_output_seen = False
        else:
            break

try:
    _, status = os.waitpid(pid, 0)
except OSError:
    status = 0
os.close(master)
if os.WIFEXITED(status):
    sys.exit(os.WEXITSTATUS(status))
sys.exit(128)

