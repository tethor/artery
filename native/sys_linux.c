// Native desktop integration for Artery (Linux): xdg-open based file/URL opening,
// best-effort clipboard via xclip/xsel/wl-paste, systemctl/shutdown poweroff and
// .desktop registration for the artery:// protocol.
#define _POSIX_C_SOURCE 200809L
#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <errno.h>
#include <unistd.h>
#include <fcntl.h>
#include <sys/types.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/wait.h>

static char* dup_utf8(const uint8_t* s, size_t len) {
    char* p = (char*)malloc(len + 1);
    if (!p) return NULL;
    if (len > 0 && s) memcpy(p, s, len);
    p[len] = '\0';
    return p;
}

static int spawn_xdg_open(const char* arg) {
    pid_t pid = fork();
    if (pid < 0) return 0;
    if (pid == 0) {
        execlp("xdg-open", "xdg-open", arg, (char*)NULL);
        _exit(127);
    }
    int status = 0;
    while (waitpid(pid, &status, 0) < 0) {
        if (errno != EINTR) return 0;
    }
    return (WIFEXITED(status) && WEXITSTATUS(status) == 0) ? 1 : 0;
}

int32_t blood_artery_open_file(const uint8_t* path, size_t path_len) {
    char* p = dup_utf8(path, path_len);
    if (!p || !p[0]) {
        free(p);
        return 0;
    }
    int ok = spawn_xdg_open(p);
    free(p);
    return ok;
}

static char* dirname_of(const char* path) {
    size_t n = strlen(path);
    while (n > 1 && path[n - 1] == '/') n--;
    size_t slash = 0;
    int found = 0;
    for (size_t i = n; i > 0; i--) {
        if (path[i - 1] == '/') {
            slash = i - 1;
            found = 1;
            break;
        }
    }
    if (!found) return strdup(".");
    if (slash == 0) return strdup("/");
    char* d = (char*)malloc(slash + 1);
    if (!d) return NULL;
    memcpy(d, path, slash);
    d[slash] = '\0';
    return d;
}

int32_t blood_artery_reveal_file(const uint8_t* path, size_t path_len) {
    char* p = dup_utf8(path, path_len);
    if (!p || !p[0]) {
        free(p);
        return 0;
    }
    char* dir = dirname_of(p);
    free(p);
    if (!dir) return 0;
    int ok = spawn_xdg_open(dir);
    free(dir);
    return ok;
}

int32_t blood_artery_open_url(const uint8_t* url, size_t url_len) {
    char* u = dup_utf8(url, url_len);
    if (!u || !u[0]) {
        free(u);
        return 0;
    }
    int ok = spawn_xdg_open(u);
    free(u);
    return ok;
}

static int32_t capture(char* const argv[], uint8_t* out, size_t out_cap) {
    int fds[2];
    if (pipe(fds) != 0) return -1;
    pid_t pid = fork();
    if (pid < 0) {
        close(fds[0]);
        close(fds[1]);
        return -1;
    }
    if (pid == 0) {
        close(fds[0]);
        dup2(fds[1], STDOUT_FILENO);
        int devnull = open("/dev/null", O_WRONLY);
        if (devnull >= 0) {
            dup2(devnull, STDERR_FILENO);
            close(devnull);
        }
        close(fds[1]);
        execvp(argv[0], argv);
        _exit(127);
    }
    close(fds[1]);
    size_t total = 0;
    for (;;) {
        uint8_t tmp[4096];
        ssize_t r = read(fds[0], tmp, sizeof(tmp));
        if (r < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (r == 0) break;
        size_t take = (size_t)r;
        if (total < out_cap) {
            size_t room = out_cap - total;
            if (take > room) take = room;
            memcpy(out + total, tmp, take);
            total += take;
        }
    }
    close(fds[0]);
    int status = 0;
    while (waitpid(pid, &status, 0) < 0) {
        if (errno != EINTR) break;
    }
    if (!(WIFEXITED(status) && WEXITSTATUS(status) == 0)) return -1;
    return total > (size_t)INT32_MAX ? INT32_MAX : (int32_t)total;
}

int32_t blood_artery_clipboard_text(uint8_t* out, size_t out_cap) {
    if (!out || out_cap == 0) return -1;
    char* xclip_argv[] = { (char*)"xclip", (char*)"-selection", (char*)"clipboard", (char*)"-o", NULL };
    char* xsel_argv[] = { (char*)"xsel", (char*)"--clipboard", (char*)"--output", NULL };
    char* wl_argv[] = { (char*)"wl-paste", (char*)"--no-newline", NULL };
    const char* wayland = getenv("WAYLAND_DISPLAY");
    int on_wayland = wayland && wayland[0];
    int32_t r;
    if (on_wayland) {
        r = capture(wl_argv, out, out_cap);
        if (r >= 0) return r;
    }
    r = capture(xclip_argv, out, out_cap);
    if (r >= 0) return r;
    r = capture(xsel_argv, out, out_cap);
    if (r >= 0) return r;
    if (!on_wayland) {
        r = capture(wl_argv, out, out_cap);
        if (r >= 0) return r;
    }
    return 0;
}

int32_t blood_artery_shutdown_pc(void) {
    if (system("systemctl poweroff") == 0) return 1;
    if (system("shutdown -h now") == 0) return 1;
    return 0;
}

static int mkdir_p(const char* path) {
    char* tmp = strdup(path);
    if (!tmp) return 0;
    size_t len = strlen(tmp);
    if (len == 0) {
        free(tmp);
        return 0;
    }
    if (tmp[len - 1] == '/') tmp[len - 1] = '\0';
    for (char* p = tmp + 1; *p; p++) {
        if (*p == '/') {
            *p = '\0';
            if (mkdir(tmp, 0755) != 0 && errno != EEXIST) {
                free(tmp);
                return 0;
            }
            *p = '/';
        }
    }
    int ok = (mkdir(tmp, 0755) == 0 || errno == EEXIST);
    free(tmp);
    return ok;
}

int32_t blood_artery_register_protocol(const uint8_t* exe_path, size_t exe_len) {
    char* exe = dup_utf8(exe_path, exe_len);
    if (!exe || !exe[0]) {
        free(exe);
        return 0;
    }
    const char* home = getenv("HOME");
    if (!home || !home[0]) {
        free(exe);
        return 0;
    }
    char dir[4096];
    int n = snprintf(dir, sizeof(dir), "%s/.local/share/applications", home);
    if (n <= 0 || (size_t)n >= sizeof(dir)) {
        free(exe);
        return 0;
    }
    if (!mkdir_p(dir)) {
        free(exe);
        return 0;
    }
    char file[4096];
    n = snprintf(file, sizeof(file), "%s/artery.desktop", dir);
    if (n <= 0 || (size_t)n >= sizeof(file)) {
        free(exe);
        return 0;
    }
    FILE* f = fopen(file, "wb");
    if (!f) {
        free(exe);
        return 0;
    }
    int needs_quote = strchr(exe, ' ') || strchr(exe, '"') || strchr(exe, '\t');
    fprintf(f, "[Desktop Entry]\nName=Artery\n");
    if (needs_quote) {
        fprintf(f, "Exec=\"%s\" %%u\n", exe);
    } else {
        fprintf(f, "Exec=%s %%u\n", exe);
    }
    fprintf(f, "MimeType=x-scheme-handler/artery;\nTerminal=false\nType=Application\n");
    int ok = (fclose(f) == 0);
    free(exe);
    if (!ok) return 0;
    (void)system("xdg-mime default artery.desktop x-scheme-handler/artery >/dev/null 2>&1");
    return 1;
}

// Returns free bytes available to the current user on the volume containing `path`.
// Walks up to the nearest existing ancestor; returns 0 when nothing resolves.
uint64_t blood_artery_free_space(const uint8_t* path, size_t path_len) {
    char* p = dup_utf8(path, path_len);
    if (!p || !p[0]) {
        free(p);
        return 0;
    }
    size_t n = strlen(p);
    while (n > 1 && p[n - 1] == '/') p[--n] = '\0';
    uint64_t result = 0;
    for (;;) {
        struct statvfs st;
        if (statvfs(p, &st) == 0) {
            result = (uint64_t)st.f_bavail * (uint64_t)st.f_frsize;
            break;
        }
        if (strcmp(p, "/") == 0) break;
        char* slash = strrchr(p, '/');
        if (!slash) break;
        if (slash == p) {
            p[1] = '\0';
        } else {
            *slash = '\0';
        }
    }
    free(p);
    return result;
}

// Registry helpers are Windows-only; the Linux native host installs manifest files instead.
int32_t blood_artery_set_registry_string(const uint8_t* key_path, size_t key_len, const uint8_t* value_name, size_t name_len, const uint8_t* data, size_t data_len) {
    (void)key_path; (void)key_len; (void)value_name; (void)name_len; (void)data; (void)data_len;
    return 0;
}

int32_t blood_artery_delete_registry_key(const uint8_t* key_path, size_t key_len) {
    (void)key_path; (void)key_len;
    return 0;
}

// Launches `exe_path` in a new session with stdio redirected to /dev/null. `args` is an optional
// space-separated argument string (may be empty). Returns 1 on success.
int32_t blood_artery_spawn_detached(const uint8_t* exe_path, size_t exe_len, const uint8_t* args, size_t args_len) {
    char* exe = dup_utf8(exe_path, exe_len);
    char* a = dup_utf8(args, args_len);
    if (!exe || !exe[0]) {
        free(exe);
        free(a);
        return 0;
    }
    pid_t pid = fork();
    if (pid < 0) {
        free(exe);
        free(a);
        return 0;
    }
    if (pid == 0) {
        setsid();
        char* argv[12];
        int n = 0;
        argv[n++] = exe;
        if (a && a[0]) {
            char* tok = strtok(a, " ");
            while (tok && n < 10) {
                argv[n++] = tok;
                tok = strtok(NULL, " ");
            }
        }
        argv[n] = NULL;
        int devnull = open("/dev/null", O_RDWR);
        if (devnull >= 0) {
            dup2(devnull, 0);
            dup2(devnull, 1);
            dup2(devnull, 2);
            if (devnull > 2) close(devnull);
        }
        execv(exe, argv);
        _exit(127);
    }
    free(exe);
    free(a);
    return 1;
}
