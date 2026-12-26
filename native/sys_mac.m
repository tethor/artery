// Native desktop integration for Artery (macOS): NSWorkspace file/URL opening,
// NSPasteboard clipboard, best-effort shutdown via osascript. Protocol registration
// needs an app bundle and is intentionally unsupported here (returns 0).
#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include <sys/param.h>
#include <sys/mount.h>
#include <unistd.h>
#import <Cocoa/Cocoa.h>

static NSString* ns_from_utf8(const uint8_t* s, size_t len) {
    if (!s || len == 0) return @"";
    NSString* r = [[NSString alloc] initWithBytes:s length:len encoding:NSUTF8StringEncoding];
    return r ? r : @"";
}

int32_t blood_artery_open_file(const uint8_t* path, size_t path_len) {
    @autoreleasepool {
        NSString* p = ns_from_utf8(path, path_len);
        if (p.length == 0) return 0;
        NSURL* url = [NSURL fileURLWithPath:p];
        if (!url) return 0;
        return [[NSWorkspace sharedWorkspace] openURL:url] ? 1 : 0;
    }
}

int32_t blood_artery_reveal_file(const uint8_t* path, size_t path_len) {
    @autoreleasepool {
        NSString* p = ns_from_utf8(path, path_len);
        if (p.length == 0) return 0;
        NSURL* url = [NSURL fileURLWithPath:p];
        if (!url) return 0;
        if (![[NSFileManager defaultManager] fileExistsAtPath:p]) return 0;
        [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[url]];
        return 1;
    }
}

int32_t blood_artery_open_url(const uint8_t* url_bytes, size_t url_len) {
    @autoreleasepool {
        NSString* s = ns_from_utf8(url_bytes, url_len);
        if (s.length == 0) return 0;
        NSURL* url = [NSURL URLWithString:s];
        if (!url) return 0;
        return [[NSWorkspace sharedWorkspace] openURL:url] ? 1 : 0;
    }
}

int32_t blood_artery_clipboard_text(uint8_t* out, size_t out_cap) {
    if (!out || out_cap == 0) return -1;
    @autoreleasepool {
        NSPasteboard* pb = [NSPasteboard generalPasteboard];
        if (!pb) return 0;
        NSString* s = [pb stringForType:NSPasteboardTypeString];
        if (!s || s.length == 0) return 0;
        const char* u = s.UTF8String;
        if (!u) return 0;
        size_t n = strlen(u);
        if (n == 0) return 0;
        if (n > out_cap || n > (size_t)INT32_MAX) return -1;
        memcpy(out, u, n);
        return (int32_t)n;
    }
}

int32_t blood_artery_shutdown_pc(void) {
    int r = system("osascript -e 'tell application \"System Events\" to shut down' >/dev/null 2>&1");
    return r == 0 ? 1 : 0;
}

int32_t blood_artery_register_protocol(const uint8_t* exe_path, size_t exe_len) {
    (void)exe_path;
    (void)exe_len;
    return 0;
}

// Returns free bytes available to the current user on the volume containing `path`.
// Walks up to the nearest existing ancestor; returns 0 when nothing resolves.
uint64_t blood_artery_free_space(const uint8_t* path, size_t path_len) {
    @autoreleasepool {
        NSString* s = ns_from_utf8(path, path_len);
        if (s.length == 0) return 0;
        const char* rep = s.fileSystemRepresentation;
        if (!rep) return 0;
        size_t n = strlen(rep);
        char* p = (char*)malloc(n + 1);
        if (!p) return 0;
        memcpy(p, rep, n + 1);
        while (n > 1 && p[n - 1] == '/') p[--n] = '\0';
        uint64_t result = 0;
        for (;;) {
            struct statfs st;
            if (statfs(p, &st) == 0) {
                result = (uint64_t)st.f_bavail * (uint64_t)st.f_bsize;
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
}


// Registry helpers are Windows-only; the macOS native host installs manifest files instead.
int32_t blood_artery_set_registry_string(const uint8_t* key_path, size_t key_len, const uint8_t* value_name, size_t name_len, const uint8_t* data, size_t data_len) {
    (void)key_path; (void)key_len; (void)value_name; (void)name_len; (void)data; (void)data_len;
    return 0;
}

int32_t blood_artery_delete_registry_key(const uint8_t* key_path, size_t key_len) {
    (void)key_path; (void)key_len;
    return 0;
}

// Launches `exe_path` in a new session (best-effort). `args` is an optional space-separated
// argument string (may be empty). Returns 1 on success.
int32_t blood_artery_spawn_detached(const uint8_t* exe_path, size_t exe_len, const uint8_t* args, size_t args_len) {
    char* exe = (char*)malloc(exe_len + 1);
    if (!exe) return 0;
    memcpy(exe, exe_path, exe_len);
    exe[exe_len] = '\0';
    if (!exe[0]) {
        free(exe);
        return 0;
    }
    char* a = (char*)malloc(args_len + 1);
    if (!a) {
        free(exe);
        return 0;
    }
    if (args_len > 0) memcpy(a, args, args_len);
    a[args_len] = '\0';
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
        if (a[0]) {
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
