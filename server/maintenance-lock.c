#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

static void blocking(int fd) {
  int flags = fcntl(fd, F_GETFL, 0);
  if (flags >= 0) fcntl(fd, F_SETFL, flags & ~O_NONBLOCK);
}

static int write_all(int fd, const char *text) {
  size_t length = strlen(text);
  size_t sent = 0;
  while (sent < length) {
    ssize_t n = write(fd, text + sent, length - sent);
    if (n < 0 && (errno == EINTR || errno == EAGAIN)) continue;
    if (n <= 0) return -1;
    sent += (size_t)n;
  }
  return 0;
}

static int lock_byte(int fd, off_t start) {
  struct flock lock;
  memset(&lock, 0, sizeof lock);
  lock.l_type = F_WRLCK;
  lock.l_whence = SEEK_SET;
  lock.l_start = start;
  lock.l_len = 1;
  while (fcntl(fd, F_SETLK, &lock) != 0) {
    if (errno == EINTR) continue;
    return -1;
  }
  return 0;
}

static int write_status(const char *path, const char *text) {
  int out = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0600);
  if (out < 0) return -1;
  int ok = write_all(out, text);
  close(out);
  return ok;
}

static int header_ok(int fd) {
  char buf[16];
  ssize_t n = read(fd, buf, sizeof buf);
  if (n < 0) return 0;
  if (n == 0) {
    return write(fd, "SRIILOCK1\n", 10) == 10;
  }
  if (n >= 9 && memcmp(buf, "SRIILOCK1", 9) == 0) return 1;
  if (n >= 15 && memcmp(buf, "SQLite format 3", 15) == 0) return 1;
  return 0;
}

int main(int argc, char **argv) {
  blocking(STDOUT_FILENO);
  blocking(STDIN_FILENO);
  if (argc != 4) return 3;
  int fd = open(argv[1], O_RDWR | O_CREAT, 0600);
  if (fd < 0) return 3;
  if (!header_ok(fd)) {
    write_status(argv[3], "unreadable\n");
    return 3;
  }

  int starts[2];
  int count = 0;
  if (strcmp(argv[2], "operate") == 0) {
    starts[count++] = 0;
  } else if (strcmp(argv[2], "restore") == 0) {
    starts[count++] = 0;
    starts[count++] = 1;
  } else if (strcmp(argv[2], "backup") == 0 || strcmp(argv[2], "admin") == 0) {
    starts[count++] = 1;
  } else {
    return 3;
  }

  for (int i = 0; i < count; i++) {
    if (lock_byte(fd, starts[i]) != 0) {
      write_status(argv[3], "busy\n");
      return 2;
    }
  }

  if (write_status(argv[3], "held\n") != 0) return 3;
  char sink[64];
  for (;;) {
    ssize_t n = read(STDIN_FILENO, sink, sizeof sink);
    if (n > 0) continue;
    if (n < 0 && (errno == EINTR || errno == EAGAIN)) {
      blocking(STDIN_FILENO);
      continue;
    }
    break;
  }
  close(fd);
  write_status(argv[3], "released\n");
  return 0;
}
