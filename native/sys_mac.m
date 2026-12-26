// Native desktop integration for Artery (macOS): NSWorkspace file/URL opening,
// NSPasteboard clipboard, best-effort shutdown via osascript. Protocol registration
// needs an app bundle and is intentionally unsupported here (returns 0).
#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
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
