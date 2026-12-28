import fcntl
import os
import sys

def write_status(path, text):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.write(fd, text.encode())
    finally:
        os.close(fd)

def main():
    if len(sys.argv) != 4:
        return 3
    path, role, status = sys.argv[1], sys.argv[2], sys.argv[3]
    try:
        fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o600)
    except OSError:
        return 3
    unlocked = False
    try:
        header = os.read(fd, 16)
        if header == b'':
            os.write(fd, b'SRIILOCK1\n')
        elif not (header.startswith(b'SRIILOCK1') or header.startswith(b'SQLite format 3')):
            write_status(status, 'unreadable\n')
            return 3
        ranges = {
            'operate': (0,),
            'restore': (0, 1),
            'backup': (1,),
            'admin': (1,),
        }.get(role)
        if ranges is None:
            return 3
        try:
            for start in ranges:
                fcntl.lockf(fd, fcntl.LOCK_EX | fcntl.LOCK_NB, 1, start, os.SEEK_SET)
        except OSError:
            write_status(status, 'busy\n')
            return 2
        write_status(status, 'held\n')
        stdin = sys.stdin.fileno()
        flags = fcntl.fcntl(stdin, fcntl.F_GETFL)
        fcntl.fcntl(stdin, fcntl.F_SETFL, flags & ~os.O_NONBLOCK)
        while True:
            try:
                chunk = os.read(stdin, 64)
            except InterruptedError:
                continue
            except BlockingIOError:
                continue
            if not chunk:
                break
        unlocked = True
        return 0
    finally:
        os.close(fd)
        if unlocked:
            write_status(status, 'released\n')

if __name__ == '__main__':
    sys.exit(main())
