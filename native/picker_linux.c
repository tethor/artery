// Linux folder picking lives in Blood (artery/picker.blood) via zenity/kdialog; this stub keeps
// the shared FFI symbol available on Linux builds.
#include <stdint.h>
#include <stddef.h>

int32_t blood_artery_pick_folder(const uint8_t* title, size_t title_len, uint8_t* out, size_t out_cap) {
    (void)title;
    (void)title_len;
    (void)out;
    (void)out_cap;
    return -1;
}
