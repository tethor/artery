// Native desktop integration for Artery (Windows): open/reveal files, URLs, clipboard,
// protocol registration and shutdown. All strings cross the ABI as UTF-8 (ptr + len);
// clipboard_text writes UTF-8 into the caller's buffer and returns its byte length.
#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include <windows.h>
#include <shellapi.h>

#ifndef SHTDN_REASON_MAJOR_APPLICATION
#define SHTDN_REASON_MAJOR_APPLICATION 0x00040000
#endif

static wchar_t* utf8_to_wide(const uint8_t* s, size_t len) {
    if (!s || len == 0) {
        wchar_t* empty = (wchar_t*)malloc(sizeof(wchar_t));
        if (empty) empty[0] = L'\0';
        return empty;
    }
    if (len > (size_t)INT32_MAX) return NULL;
    int n = MultiByteToWideChar(CP_UTF8, 0, (const char*)s, (int)len, NULL, 0);
    if (n <= 0) return NULL;
    wchar_t* w = (wchar_t*)malloc(((size_t)n + 1) * sizeof(wchar_t));
    if (!w) return NULL;
    if (MultiByteToWideChar(CP_UTF8, 0, (const char*)s, (int)len, w, n) <= 0) {
        free(w);
        return NULL;
    }
    w[n] = L'\0';
    return w;
}

static int shell_open_wide(const wchar_t* verb, const wchar_t* target, const wchar_t* args) {
    HINSTANCE r = ShellExecuteW(NULL, verb, target, args, NULL, SW_SHOWNORMAL);
    return ((INT_PTR)r > 32) ? 1 : 0;
}

int32_t blood_artery_open_file(const uint8_t* path, size_t path_len) {
    wchar_t* w = utf8_to_wide(path, path_len);
    if (!w || !w[0]) {
        free(w);
        return 0;
    }
    int ok = shell_open_wide(L"open", w, NULL);
    free(w);
    return ok;
}

int32_t blood_artery_reveal_file(const uint8_t* path, size_t path_len) {
    wchar_t* w = utf8_to_wide(path, path_len);
    if (!w || !w[0]) {
        free(w);
        return 0;
    }
    size_t wl = wcslen(w);
    wchar_t* args = (wchar_t*)malloc((wl + 16) * sizeof(wchar_t));
    if (!args) {
        free(w);
        return 0;
    }
    size_t p = 0;
    const wchar_t* prefix = L"/select,\"";
    for (size_t i = 0; prefix[i]; i++) args[p++] = prefix[i];
    for (size_t i = 0; i < wl; i++) args[p++] = w[i];
    args[p++] = L'"';
    args[p] = L'\0';
    int ok = shell_open_wide(L"open", L"explorer.exe", args);
    free(args);
    free(w);
    return ok;
}

int32_t blood_artery_open_url(const uint8_t* url, size_t url_len) {
    wchar_t* w = utf8_to_wide(url, url_len);
    if (!w || !w[0]) {
        free(w);
        return 0;
    }
    int ok = shell_open_wide(L"open", w, NULL);
    free(w);
    return ok;
}

int32_t blood_artery_clipboard_text(uint8_t* out, size_t out_cap) {
    if (!out || out_cap == 0) return -1;
    int opened = 0;
    for (int i = 0; i < 10; i++) {
        if (OpenClipboard(NULL)) {
            opened = 1;
            break;
        }
        Sleep(10);
    }
    if (!opened) return -1;
    int32_t result = 0;
    HANDLE h = GetClipboardData(CF_UNICODETEXT);
    if (h) {
        const wchar_t* w = (const wchar_t*)GlobalLock(h);
        if (w) {
            if (w[0] != L'\0') {
                int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, NULL, 0, NULL, NULL);
                if (n > 1) {
                    size_t need = (size_t)(n - 1);
                    if (need <= out_cap && out_cap <= (size_t)INT32_MAX) {
                        int wrote = WideCharToMultiByte(CP_UTF8, 0, w, -1, (char*)out, (int)out_cap, NULL, NULL);
                        if (wrote > 1) result = (int32_t)(wrote - 1);
                    } else {
                        result = -1;
                    }
                }
            }
            GlobalUnlock(h);
        }
    }
    CloseClipboard();
    return result;
}

int32_t blood_artery_shutdown_pc(void) {
    HANDLE token = NULL;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &token)) return 0;
    int ok = 0;
    TOKEN_PRIVILEGES tp;
    memset(&tp, 0, sizeof(tp));
    tp.PrivilegeCount = 1;
    if (LookupPrivilegeValueW(NULL, SE_SHUTDOWN_NAME, &tp.Privileges[0].Luid)) {
        tp.Privileges[0].Attributes = SE_PRIVILEGE_ENABLED;
        if (AdjustTokenPrivileges(token, FALSE, &tp, sizeof(tp), NULL, NULL) &&
            GetLastError() == ERROR_SUCCESS) {
            ok = ExitWindowsEx(EWX_POWEROFF | EWX_FORCEIFHUNG, SHTDN_REASON_MAJOR_APPLICATION) ? 1 : 0;
        }
    }
    CloseHandle(token);
    return ok;
}

static int set_reg_sz(HKEY key, const wchar_t* name, const wchar_t* value) {
    DWORD bytes = (DWORD)((wcslen(value) + 1) * sizeof(wchar_t));
    return RegSetValueExW(key, name, 0, REG_SZ, (const BYTE*)value, bytes) == ERROR_SUCCESS;
}

int32_t blood_artery_register_protocol(const uint8_t* exe_path, size_t exe_len) {
    wchar_t* w = utf8_to_wide(exe_path, exe_len);
    if (!w || !w[0]) {
        free(w);
        return 0;
    }
    HKEY key = NULL;
    if (RegCreateKeyExW(HKEY_CURRENT_USER, L"Software\\Classes\\artery", 0, NULL, 0, KEY_WRITE, NULL, &key, NULL) != ERROR_SUCCESS) {
        free(w);
        return 0;
    }
    int ok = set_reg_sz(key, NULL, L"");
    if (ok) ok = set_reg_sz(key, L"URL Protocol", L"");
    RegCloseKey(key);
    HKEY cmdkey = NULL;
    if (ok && RegCreateKeyExW(HKEY_CURRENT_USER, L"Software\\Classes\\artery\\shell\\open\\command", 0, NULL, 0, KEY_WRITE, NULL, &cmdkey, NULL) == ERROR_SUCCESS) {
        size_t wl = wcslen(w);
        wchar_t* cmd = (wchar_t*)malloc((wl + 16) * sizeof(wchar_t));
        if (cmd) {
            size_t p = 0;
            cmd[p++] = L'"';
            for (size_t i = 0; i < wl; i++) cmd[p++] = w[i];
            cmd[p++] = L'"';
            cmd[p++] = L' ';
            cmd[p++] = L'"';
            cmd[p++] = L'%';
            cmd[p++] = L'1';
            cmd[p++] = L'"';
            cmd[p] = L'\0';
            ok = set_reg_sz(cmdkey, NULL, cmd);
            free(cmd);
        } else {
            ok = 0;
        }
        RegCloseKey(cmdkey);
    } else {
        ok = 0;
    }
    free(w);
    return ok ? 1 : 0;
}

// Returns free bytes available to the current user on the volume containing `path`.
// Walks up to the nearest existing ancestor; returns 0 when nothing resolves.
uint64_t blood_artery_free_space(const uint8_t* path, size_t path_len) {
    wchar_t* w = utf8_to_wide(path, path_len);
    if (!w || !w[0]) {
        free(w);
        return 0;
    }
    uint64_t result = 0;
    for (;;) {
        ULARGE_INTEGER avail;
        avail.QuadPart = 0;
        if (GetDiskFreeSpaceExW(w, &avail, NULL, NULL)) {
            result = (uint64_t)avail.QuadPart;
            break;
        }
        size_t n = wcslen(w);
        if (n == 2 && w[1] == L':') {
            wchar_t root[4] = { w[0], L':', L'\\', L'\0' };
            if (GetDiskFreeSpaceExW(root, &avail, NULL, NULL)) result = (uint64_t)avail.QuadPart;
            break;
        }
        while (n > 1 && (w[n - 1] == L'\\' || w[n - 1] == L'/')) n--;
        size_t i = n;
        while (i > 0 && w[i - 1] != L'\\' && w[i - 1] != L'/') i--;
        if (i == 0) break;
        if (i == 1) {
            w[1] = L'\0';
            if (GetDiskFreeSpaceExW(w, &avail, NULL, NULL)) result = (uint64_t)avail.QuadPart;
            break;
        }
        if (i == 3 && w[1] == L':') {
            w[2] = L'\\';
            w[3] = L'\0';
            if (GetDiskFreeSpaceExW(w, &avail, NULL, NULL)) result = (uint64_t)avail.QuadPart;
            break;
        }
        w[i - 1] = L'\0';
    }
    free(w);
    return result;
}

// Sets a REG_SZ value under HKCU\`key_path` (value_name empty = the key's default value).
// Returns 1 on success.
int32_t blood_artery_set_registry_string(const uint8_t* key_path, size_t key_len, const uint8_t* value_name, size_t name_len, const uint8_t* data, size_t data_len) {
    wchar_t* k = utf8_to_wide(key_path, key_len);
    wchar_t* n = utf8_to_wide(value_name, name_len);
    wchar_t* d = utf8_to_wide(data, data_len);
    if (!k || !k[0] || !d) {
        free(k);
        free(n);
        free(d);
        return 0;
    }
    HKEY key = NULL;
    int ok = 0;
    if (RegCreateKeyExW(HKEY_CURRENT_USER, k, 0, NULL, 0, KEY_WRITE, NULL, &key, NULL) == ERROR_SUCCESS) {
        ok = set_reg_sz(key, (n && n[0]) ? n : NULL, d) ? 1 : 0;
        RegCloseKey(key);
    }
    free(k);
    free(n);
    free(d);
    return ok;
}

// Deletes `key_path` under HKCU. Returns 1 when the key was deleted or did not exist.
int32_t blood_artery_delete_registry_key(const uint8_t* key_path, size_t key_len) {
    wchar_t* k = utf8_to_wide(key_path, key_len);
    if (!k || !k[0]) {
        free(k);
        return 0;
    }
    LONG r = RegDeleteKeyW(HKEY_CURRENT_USER, k);
    int ok = (r == ERROR_SUCCESS || r == ERROR_FILE_NOT_FOUND) ? 1 : 0;
    free(k);
    return ok;
}

// Launches `exe_path` detached from this process (no inherited console). `args` is an optional
// command-line string (UTF-8, may be empty). Returns 1 on success.
int32_t blood_artery_spawn_detached(const uint8_t* exe_path, size_t exe_len, const uint8_t* args, size_t args_len) {
    wchar_t* exe = utf8_to_wide(exe_path, exe_len);
    wchar_t* a = utf8_to_wide(args, args_len);
    if (!exe || !exe[0]) {
        free(exe);
        free(a);
        return 0;
    }
    size_t el = wcslen(exe);
    size_t al = (a && a[0]) ? wcslen(a) : 0;
    wchar_t* cmd = (wchar_t*)malloc((el + al + 8) * sizeof(wchar_t));
    if (!cmd) {
        free(exe);
        free(a);
        return 0;
    }
    size_t p = 0;
    cmd[p++] = L'"';
    for (size_t i = 0; i < el; i++) cmd[p++] = exe[i];
    cmd[p++] = L'"';
    if (al > 0) {
        cmd[p++] = L' ';
        for (size_t i = 0; i < al; i++) cmd[p++] = a[i];
    }
    cmd[p] = L'\0';
    STARTUPINFOW si;
    PROCESS_INFORMATION pi;
    memset(&si, 0, sizeof(si));
    memset(&pi, 0, sizeof(pi));
    si.cb = sizeof(si);
    int ok = CreateProcessW(exe, cmd, NULL, NULL, FALSE, CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS, NULL, NULL, &si, &pi) ? 1 : 0;
    if (ok) {
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    }
    free(cmd);
    free(exe);
    free(a);
    return ok;
}
