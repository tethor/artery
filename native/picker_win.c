// Native folder picker for Artery (Windows): SHBrowseForFolderW wrapper.
// Returns UTF-8 byte length written to `out` (> 0), 0 when the user cancels, -1 on error.
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <windows.h>
#include <shlobj.h>

int32_t blood_artery_pick_folder(const uint8_t* title, size_t title_len, uint8_t* out, size_t out_cap) {
    if (!out || out_cap == 0) return -1;
    int32_t result = -1;
    HRESULT hr = CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    int did_init = SUCCEEDED(hr);
    wchar_t wtitle[512];
    wtitle[0] = L'\0';
    if (title && title_len > 0) {
        int n = MultiByteToWideChar(CP_UTF8, 0, (const char*)title, (int)title_len, wtitle, 511);
        if (n > 0) wtitle[n] = L'\0';
    }
    BROWSEINFOW bi;
    memset(&bi, 0, sizeof(bi));
    bi.hwndOwner = GetActiveWindow();
    bi.lpszTitle = wtitle[0] ? wtitle : L"Select folder";
    bi.ulFlags = BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE | BIF_EDITBOX;
    PIDLIST_ABSOLUTE pidl = SHBrowseForFolderW(&bi);
    if (pidl) {
        wchar_t wpath[MAX_PATH];
        if (SHGetPathFromIDListW(pidl, wpath)) {
            int n = WideCharToMultiByte(CP_UTF8, 0, wpath, -1, (char*)out, (int)out_cap, NULL, NULL);
            if (n > 1) result = (int32_t)(n - 1);
        }
        CoTaskMemFree(pidl);
    } else {
        result = 0;
    }
    if (did_init) CoUninitialize();
    return result;
}
