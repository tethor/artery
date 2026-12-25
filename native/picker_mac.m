// Native folder picker for Artery (macOS): NSOpenPanel in directory-only mode.
// Returns UTF-8 byte length written to `out` (> 0), 0 when the user cancels, -1 on error.
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#import <Cocoa/Cocoa.h>

int32_t blood_artery_pick_folder(const uint8_t* title, size_t title_len, uint8_t* out, size_t out_cap) {
    if (!out || out_cap == 0) return -1;
    @autoreleasepool {
        NSOpenPanel* panel = [NSOpenPanel openPanel];
        panel.canChooseFiles = NO;
        panel.canChooseDirectories = YES;
        panel.allowsMultipleSelection = NO;
        panel.canCreateDirectories = YES;
        panel.prompt = @"Choose";
        if (title && title_len > 0) {
            NSString* t = [[NSString alloc] initWithBytes:title length:title_len encoding:NSUTF8StringEncoding];
            if (t) panel.message = t;
        }
        if ([panel runModal] != NSModalResponseOK) return 0;
        NSURL* url = panel.URL;
        if (!url || !url.path) return -1;
        const char* p = url.path.UTF8String;
        if (!p) return -1;
        size_t n = strlen(p);
        if (n == 0 || n > out_cap) return -1;
        memcpy(out, p, n);
        return (int32_t)n;
    }
}
