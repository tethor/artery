// Portable streaming file hashing for Artery: SHA-256, SHA-512, SHA-1 and MD5.
// Clean-room implementation written for this project from the public FIPS 180-4 / RFC 1321
// specifications and released under the MIT + No Capture License (MITNC-1.1), the same terms
// as the rest of Artery. No third-party code is embedded.
//
// ABI:
//   int32_t blood_artery_hash_file(int32_t algo, const uint8_t* path, size_t path_len,
//                                  uint8_t* out, size_t out_cap);
// algo: 0 = SHA-256, 1 = SHA-512, 2 = SHA-1, 3 = MD5. Writes lowercase hex + NUL into `out`
// (out_cap must be >= 129) and returns the hex byte length (64/128/40/32), or < 0 on error.
// The file is streamed in 64 KiB chunks; no whole-file buffer is allocated.
#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#endif

#define HASH_CHUNK 65536u

static uint32_t rotl32(uint32_t x, unsigned n) { return (x << n) | (x >> (32u - n)); }
static uint32_t rotr32(uint32_t x, unsigned n) { return (x >> n) | (x << (32u - n)); }
static uint64_t rotr64(uint64_t x, unsigned n) { return (x >> n) | (x << (64u - n)); }

static uint32_t load_be32(const uint8_t* p) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}
static void store_be32(uint8_t* p, uint32_t v) {
    p[0] = (uint8_t)(v >> 24);
    p[1] = (uint8_t)(v >> 16);
    p[2] = (uint8_t)(v >> 8);
    p[3] = (uint8_t)v;
}
static uint64_t load_be64(const uint8_t* p) {
    return ((uint64_t)p[0] << 56) | ((uint64_t)p[1] << 48) | ((uint64_t)p[2] << 40) | ((uint64_t)p[3] << 32) |
           ((uint64_t)p[4] << 24) | ((uint64_t)p[5] << 16) | ((uint64_t)p[6] << 8) | (uint64_t)p[7];
}
static void store_be64(uint8_t* p, uint64_t v) {
    for (int i = 0; i < 8; i++) p[i] = (uint8_t)(v >> (56 - 8 * i));
}
static uint32_t load_le32(const uint8_t* p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}
static void store_le32(uint8_t* p, uint32_t v) {
    p[0] = (uint8_t)v;
    p[1] = (uint8_t)(v >> 8);
    p[2] = (uint8_t)(v >> 16);
    p[3] = (uint8_t)(v >> 24);
}
static void store_le64(uint8_t* p, uint64_t v) {
    for (int i = 0; i < 8; i++) p[i] = (uint8_t)(v >> (8 * i));
}

/* ------------------------------------------------------------------------- */
/* SHA-256 (FIPS 180-4)                                                      */
/* ------------------------------------------------------------------------- */

typedef struct {
    uint32_t h[8];
    uint64_t len;
    uint8_t buf[64];
    size_t buflen;
} sha256_ctx;

static const uint32_t SHA256_K[64] = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
};

static void sha256_block(sha256_ctx* c, const uint8_t* p) {
    uint32_t w[64];
    for (int i = 0; i < 16; i++) w[i] = load_be32(p + 4 * i);
    for (int i = 16; i < 64; i++) {
        uint32_t s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >> 3);
        uint32_t s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = c->h[0], b = c->h[1], cc = c->h[2], d = c->h[3];
    uint32_t e = c->h[4], f = c->h[5], g = c->h[6], h = c->h[7];
    for (int i = 0; i < 64; i++) {
        uint32_t S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
        uint32_t ch = (e & f) ^ (~e & g);
        uint32_t t1 = h + S1 + ch + SHA256_K[i] + w[i];
        uint32_t S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
        uint32_t maj = (a & b) ^ (a & cc) ^ (b & cc);
        uint32_t t2 = S0 + maj;
        h = g;
        g = f;
        f = e;
        e = d + t1;
        d = cc;
        cc = b;
        b = a;
        a = t1 + t2;
    }
    c->h[0] += a;
    c->h[1] += b;
    c->h[2] += cc;
    c->h[3] += d;
    c->h[4] += e;
    c->h[5] += f;
    c->h[6] += g;
    c->h[7] += h;
}

static void sha256_init(sha256_ctx* c) {
    c->h[0] = 0x6a09e667u;
    c->h[1] = 0xbb67ae85u;
    c->h[2] = 0x3c6ef372u;
    c->h[3] = 0xa54ff53au;
    c->h[4] = 0x510e527fu;
    c->h[5] = 0x9b05688cu;
    c->h[6] = 0x1f83d9abu;
    c->h[7] = 0x5be0cd19u;
    c->len = 0;
    c->buflen = 0;
}

static void sha256_update(sha256_ctx* c, const uint8_t* data, size_t len) {
    c->len += (uint64_t)len;
    while (len > 0) {
        size_t room = 64 - c->buflen;
        size_t take = len < room ? len : room;
        memcpy(c->buf + c->buflen, data, take);
        c->buflen += take;
        data += take;
        len -= take;
        if (c->buflen == 64) {
            sha256_block(c, c->buf);
            c->buflen = 0;
        }
    }
}

static void sha256_final(sha256_ctx* c, uint8_t out[32]) {
    uint64_t bits = c->len * 8u;
    uint8_t pad = 0x80;
    sha256_update(c, &pad, 1);
    uint8_t zero = 0;
    while (c->buflen != 56) sha256_update(c, &zero, 1);
    uint8_t lenbe[8];
    store_be64(lenbe, bits);
    sha256_update(c, lenbe, 8);
    for (int i = 0; i < 8; i++) store_be32(out + 4 * i, c->h[i]);
}

/* ------------------------------------------------------------------------- */
/* SHA-512 (FIPS 180-4)                                                      */
/* ------------------------------------------------------------------------- */

typedef struct {
    uint64_t h[8];
    uint64_t len_lo;
    uint64_t len_hi;
    uint8_t buf[128];
    size_t buflen;
} sha512_ctx;

static const uint64_t SHA512_K[80] = {
    0x428a2f98d728ae22ULL, 0x7137449123ef65cdULL, 0xb5c0fbcfec4d3b2fULL, 0xe9b5dba58189dbbcULL,
    0x3956c25bf348b538ULL, 0x59f111f1b605d019ULL, 0x923f82a4af194f9bULL, 0xab1c5ed5da6d8118ULL,
    0xd807aa98a3030242ULL, 0x12835b0145706fbeULL, 0x243185be4ee4b28cULL, 0x550c7dc3d5ffb4e2ULL,
    0x72be5d74f27b896fULL, 0x80deb1fe3b1696b1ULL, 0x9bdc06a725c71235ULL, 0xc19bf174cf692694ULL,
    0xe49b69c19ef14ad2ULL, 0xefbe4786384f25e3ULL, 0x0fc19dc68b8cd5b5ULL, 0x240ca1cc77ac9c65ULL,
    0x2de92c6f592b0275ULL, 0x4a7484aa6ea6e483ULL, 0x5cb0a9dcbd41fbd4ULL, 0x76f988da831153b5ULL,
    0x983e5152ee66dfabULL, 0xa831c66d2db43210ULL, 0xb00327c898fb213fULL, 0xbf597fc7beef0ee4ULL,
    0xc6e00bf33da88fc2ULL, 0xd5a79147930aa725ULL, 0x06ca6351e003826fULL, 0x142929670a0e6e70ULL,
    0x27b70a8546d22ffcULL, 0x2e1b21385c26c926ULL, 0x4d2c6dfc5ac42aedULL, 0x53380d139d95b3dfULL,
    0x650a73548baf63deULL, 0x766a0abb3c77b2a8ULL, 0x81c2c92e47edaee6ULL, 0x92722c851482353bULL,
    0xa2bfe8a14cf10364ULL, 0xa81a664bbc423001ULL, 0xc24b8b70d0f89791ULL, 0xc76c51a30654be30ULL,
    0xd192e819d6ef5218ULL, 0xd69906245565a910ULL, 0xf40e35855771202aULL, 0x106aa07032bbd1b8ULL,
    0x19a4c116b8d2d0c8ULL, 0x1e376c085141ab53ULL, 0x2748774cdf8eeb99ULL, 0x34b0bcb5e19b48a8ULL,
    0x391c0cb3c5c95a63ULL, 0x4ed8aa4ae3418acbULL, 0x5b9cca4f7763e373ULL, 0x682e6ff3d6b2b8a3ULL,
    0x748f82ee5defb2fcULL, 0x78a5636f43172f60ULL, 0x84c87814a1f0ab72ULL, 0x8cc702081a6439ecULL,
    0x90befffa23631e28ULL, 0xa4506cebde82bde9ULL, 0xbef9a3f7b2c67915ULL, 0xc67178f2e372532bULL,
    0xca273eceea26619cULL, 0xd186b8c721c0c207ULL, 0xeada7dd6cde0eb1eULL, 0xf57d4f7fee6ed178ULL,
    0x06f067aa72176fbaULL, 0x0a637dc5a2c898a6ULL, 0x113f9804bef90daeULL, 0x1b710b35131c471bULL,
    0x28db77f523047d84ULL, 0x32caab7b40c72493ULL, 0x3c9ebe0a15c9bebcULL, 0x431d67c49c100d4cULL,
    0x4cc5d4becb3e42b6ULL, 0x597f299cfc657e2aULL, 0x5fcb6fab3ad6faecULL, 0x6c44198c4a475817ULL
};

static void sha512_block(sha512_ctx* c, const uint8_t* p) {
    uint64_t w[80];
    for (int i = 0; i < 16; i++) w[i] = load_be64(p + 8 * i);
    for (int i = 16; i < 80; i++) {
        uint64_t s0 = rotr64(w[i - 15], 1) ^ rotr64(w[i - 15], 8) ^ (w[i - 15] >> 7);
        uint64_t s1 = rotr64(w[i - 2], 19) ^ rotr64(w[i - 2], 61) ^ (w[i - 2] >> 6);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint64_t a = c->h[0], b = c->h[1], cc = c->h[2], d = c->h[3];
    uint64_t e = c->h[4], f = c->h[5], g = c->h[6], h = c->h[7];
    for (int i = 0; i < 80; i++) {
        uint64_t S1 = rotr64(e, 14) ^ rotr64(e, 18) ^ rotr64(e, 41);
        uint64_t ch = (e & f) ^ (~e & g);
        uint64_t t1 = h + S1 + ch + SHA512_K[i] + w[i];
        uint64_t S0 = rotr64(a, 28) ^ rotr64(a, 34) ^ rotr64(a, 39);
        uint64_t maj = (a & b) ^ (a & cc) ^ (b & cc);
        uint64_t t2 = S0 + maj;
        h = g;
        g = f;
        f = e;
        e = d + t1;
        d = cc;
        cc = b;
        b = a;
        a = t1 + t2;
    }
    c->h[0] += a;
    c->h[1] += b;
    c->h[2] += cc;
    c->h[3] += d;
    c->h[4] += e;
    c->h[5] += f;
    c->h[6] += g;
    c->h[7] += h;
}

static void sha512_init(sha512_ctx* c) {
    c->h[0] = 0x6a09e667f3bcc908ULL;
    c->h[1] = 0xbb67ae8584caa73bULL;
    c->h[2] = 0x3c6ef372fe94f82bULL;
    c->h[3] = 0xa54ff53a5f1d36f1ULL;
    c->h[4] = 0x510e527fade682d1ULL;
    c->h[5] = 0x9b05688c2b3e6c1fULL;
    c->h[6] = 0x1f83d9abfb41bd6bULL;
    c->h[7] = 0x5be0cd19137e2179ULL;
    c->len_lo = 0;
    c->len_hi = 0;
    c->buflen = 0;
}

static void sha512_update(sha512_ctx* c, const uint8_t* data, size_t len) {
    uint64_t n = (uint64_t)len;
    uint64_t add = n << 3;
    c->len_lo += add;
    if (c->len_lo < add) c->len_hi++;
    c->len_hi += n >> 61;
    while (len > 0) {
        size_t room = 128 - c->buflen;
        size_t take = len < room ? len : room;
        memcpy(c->buf + c->buflen, data, take);
        c->buflen += take;
        data += take;
        len -= take;
        if (c->buflen == 128) {
            sha512_block(c, c->buf);
            c->buflen = 0;
        }
    }
}

static void sha512_final(sha512_ctx* c, uint8_t out[64]) {
    uint64_t hi = c->len_hi, lo = c->len_lo;
    uint8_t pad = 0x80;
    sha512_update(c, &pad, 1);
    uint8_t zero = 0;
    while (c->buflen != 112) sha512_update(c, &zero, 1);
    uint8_t lenbe[16];
    store_be64(lenbe, hi);
    store_be64(lenbe + 8, lo);
    sha512_update(c, lenbe, 16);
    for (int i = 0; i < 8; i++) store_be64(out + 8 * i, c->h[i]);
}

/* ------------------------------------------------------------------------- */
/* SHA-1 (FIPS 180-4)                                                        */
/* ------------------------------------------------------------------------- */

typedef struct {
    uint32_t h[5];
    uint64_t len;
    uint8_t buf[64];
    size_t buflen;
} sha1_ctx;

static void sha1_block(sha1_ctx* c, const uint8_t* p) {
    uint32_t w[80];
    for (int i = 0; i < 16; i++) w[i] = load_be32(p + 4 * i);
    for (int i = 16; i < 80; i++) w[i] = rotl32(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    uint32_t a = c->h[0], b = c->h[1], cc = c->h[2], d = c->h[3], e = c->h[4];
    for (int i = 0; i < 80; i++) {
        uint32_t f, k;
        if (i < 20) {
            f = (b & cc) | (~b & d);
            k = 0x5a827999u;
        } else if (i < 40) {
            f = b ^ cc ^ d;
            k = 0x6ed9eba1u;
        } else if (i < 60) {
            f = (b & cc) | (b & d) | (cc & d);
            k = 0x8f1bbcdcu;
        } else {
            f = b ^ cc ^ d;
            k = 0xca62c1d6u;
        }
        uint32_t t = rotl32(a, 5) + f + e + k + w[i];
        e = d;
        d = cc;
        cc = rotl32(b, 30);
        b = a;
        a = t;
    }
    c->h[0] += a;
    c->h[1] += b;
    c->h[2] += cc;
    c->h[3] += d;
    c->h[4] += e;
}

static void sha1_init(sha1_ctx* c) {
    c->h[0] = 0x67452301u;
    c->h[1] = 0xefcdab89u;
    c->h[2] = 0x98badcfeu;
    c->h[3] = 0x10325476u;
    c->h[4] = 0xc3d2e1f0u;
    c->len = 0;
    c->buflen = 0;
}

static void sha1_update(sha1_ctx* c, const uint8_t* data, size_t len) {
    c->len += (uint64_t)len;
    while (len > 0) {
        size_t room = 64 - c->buflen;
        size_t take = len < room ? len : room;
        memcpy(c->buf + c->buflen, data, take);
        c->buflen += take;
        data += take;
        len -= take;
        if (c->buflen == 64) {
            sha1_block(c, c->buf);
            c->buflen = 0;
        }
    }
}

static void sha1_final(sha1_ctx* c, uint8_t out[20]) {
    uint64_t bits = c->len * 8u;
    uint8_t pad = 0x80;
    sha1_update(c, &pad, 1);
    uint8_t zero = 0;
    while (c->buflen != 56) sha1_update(c, &zero, 1);
    uint8_t lenbe[8];
    store_be64(lenbe, bits);
    sha1_update(c, lenbe, 8);
    for (int i = 0; i < 5; i++) store_be32(out + 4 * i, c->h[i]);
}

/* ------------------------------------------------------------------------- */
/* MD5 (RFC 1321)                                                            */
/* ------------------------------------------------------------------------- */

typedef struct {
    uint32_t h[4];
    uint64_t len;
    uint8_t buf[64];
    size_t buflen;
} md5_ctx;

static const uint32_t MD5_K[64] = {
    0xd76aa478u, 0xe8c7b756u, 0x242070dbu, 0xc1bdceeeu, 0xf57c0fafu, 0x4787c62au, 0xa8304613u, 0xfd469501u,
    0x698098d8u, 0x8b44f7afu, 0xffff5bb1u, 0x895cd7beu, 0x6b901122u, 0xfd987193u, 0xa679438eu, 0x49b40821u,
    0xf61e2562u, 0xc040b340u, 0x265e5a51u, 0xe9b6c7aau, 0xd62f105du, 0x02441453u, 0xd8a1e681u, 0xe7d3fbc8u,
    0x21e1cde6u, 0xc33707d6u, 0xf4d50d87u, 0x455a14edu, 0xa9e3e905u, 0xfcefa3f8u, 0x676f02d9u, 0x8d2a4c8au,
    0xfffa3942u, 0x8771f681u, 0x6d9d6122u, 0xfde5380cu, 0xa4beea44u, 0x4bdecfa9u, 0xf6bb4b60u, 0xbebfbc70u,
    0x289b7ec6u, 0xeaa127fau, 0xd4ef3085u, 0x04881d05u, 0xd9d4d039u, 0xe6db99e5u, 0x1fa27cf8u, 0xc4ac5665u,
    0xf4292244u, 0x432aff97u, 0xab9423a7u, 0xfc93a039u, 0x655b59c3u, 0x8f0ccc92u, 0xffeff47du, 0x85845dd1u,
    0x6fa87e4fu, 0xfe2ce6e0u, 0xa3014314u, 0x4e0811a1u, 0xf7537e82u, 0xbd3af235u, 0x2ad7d2bbu, 0xeb86d391u
};

static const unsigned MD5_S[64] = {
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
};

static void md5_block(md5_ctx* c, const uint8_t* p) {
    uint32_t m[16];
    for (int i = 0; i < 16; i++) m[i] = load_le32(p + 4 * i);
    uint32_t a = c->h[0], b = c->h[1], cc = c->h[2], d = c->h[3];
    for (int i = 0; i < 64; i++) {
        uint32_t f, g;
        if (i < 16) {
            f = (b & cc) | (~b & d);
            g = (uint32_t)i;
        } else if (i < 32) {
            f = (d & b) | (~d & cc);
            g = (uint32_t)((5 * i + 1) & 15);
        } else if (i < 48) {
            f = b ^ cc ^ d;
            g = (uint32_t)((3 * i + 5) & 15);
        } else {
            f = cc ^ (b | ~d);
            g = (uint32_t)((7 * i) & 15);
        }
        uint32_t t = d;
        d = cc;
        cc = b;
        b = b + rotl32(a + f + MD5_K[i] + m[g], MD5_S[i]);
        a = t;
    }
    c->h[0] += a;
    c->h[1] += b;
    c->h[2] += cc;
    c->h[3] += d;
}

static void md5_init(md5_ctx* c) {
    c->h[0] = 0x67452301u;
    c->h[1] = 0xefcdab89u;
    c->h[2] = 0x98badcfeu;
    c->h[3] = 0x10325476u;
    c->len = 0;
    c->buflen = 0;
}

static void md5_update(md5_ctx* c, const uint8_t* data, size_t len) {
    c->len += (uint64_t)len;
    while (len > 0) {
        size_t room = 64 - c->buflen;
        size_t take = len < room ? len : room;
        memcpy(c->buf + c->buflen, data, take);
        c->buflen += take;
        data += take;
        len -= take;
        if (c->buflen == 64) {
            md5_block(c, c->buf);
            c->buflen = 0;
        }
    }
}

static void md5_final(md5_ctx* c, uint8_t out[16]) {
    uint64_t bits = c->len * 8u;
    uint8_t pad = 0x80;
    md5_update(c, &pad, 1);
    uint8_t zero = 0;
    while (c->buflen != 56) md5_update(c, &zero, 1);
    uint8_t lenle[8];
    store_le64(lenle, bits);
    md5_update(c, lenle, 8);
    for (int i = 0; i < 4; i++) store_le32(out + 4 * i, c->h[i]);
}

/* ------------------------------------------------------------------------- */
/* Dispatch + file streaming                                                 */
/* ------------------------------------------------------------------------- */

typedef struct {
    int32_t algo;
    union {
        sha256_ctx s256;
        sha512_ctx s512;
        sha1_ctx s1;
        md5_ctx m5;
    } u;
} hash_ctx;

static void hash_init(hash_ctx* c, int32_t algo) {
    c->algo = algo;
    switch (algo) {
        case 0: sha256_init(&c->u.s256); break;
        case 1: sha512_init(&c->u.s512); break;
        case 2: sha1_init(&c->u.s1); break;
        case 3: md5_init(&c->u.m5); break;
        default: break;
    }
}

static void hash_update(hash_ctx* c, const uint8_t* data, size_t len) {
    switch (c->algo) {
        case 0: sha256_update(&c->u.s256, data, len); break;
        case 1: sha512_update(&c->u.s512, data, len); break;
        case 2: sha1_update(&c->u.s1, data, len); break;
        case 3: md5_update(&c->u.m5, data, len); break;
        default: break;
    }
}

static size_t hash_final(hash_ctx* c, uint8_t* out) {
    switch (c->algo) {
        case 0: sha256_final(&c->u.s256, out); return 32;
        case 1: sha512_final(&c->u.s512, out); return 64;
        case 2: sha1_final(&c->u.s1, out); return 20;
        case 3: md5_final(&c->u.m5, out); return 16;
        default: return 0;
    }
}

static FILE* open_binary_read(const uint8_t* path, size_t path_len) {
    if (!path || path_len == 0) return NULL;
#ifdef _WIN32
    if (path_len > (size_t)INT32_MAX) return NULL;
    int n = MultiByteToWideChar(CP_UTF8, 0, (const char*)path, (int)path_len, NULL, 0);
    if (n <= 0) return NULL;
    wchar_t* w = (wchar_t*)malloc(((size_t)n + 1) * sizeof(wchar_t));
    if (!w) return NULL;
    if (MultiByteToWideChar(CP_UTF8, 0, (const char*)path, (int)path_len, w, n) <= 0) {
        free(w);
        return NULL;
    }
    w[n] = L'\0';
    FILE* f = NULL;
    if (_wfopen_s(&f, w, L"rb") != 0) f = NULL;
    free(w);
    return f;
#else
    char* p = (char*)malloc(path_len + 1);
    if (!p) return NULL;
    memcpy(p, path, path_len);
    p[path_len] = '\0';
    FILE* f = fopen(p, "rb");
    free(p);
    return f;
#endif
}

int32_t blood_artery_hash_file(int32_t algo, const uint8_t* path, size_t path_len, uint8_t* out, size_t out_cap) {
    if (algo < 0 || algo > 3) return -1;
    if (!out || out_cap < 129u) return -2;
    if (!path || path_len == 0) return -1;
    FILE* f = open_binary_read(path, path_len);
    if (!f) return -1;
    uint8_t* buf = (uint8_t*)malloc(HASH_CHUNK);
    if (!buf) {
        fclose(f);
        return -3;
    }
    hash_ctx ctx;
    hash_init(&ctx, algo);
    for (;;) {
        size_t n = fread(buf, 1, HASH_CHUNK, f);
        if (n > 0) hash_update(&ctx, buf, n);
        if (n < HASH_CHUNK) {
            if (ferror(f)) {
                free(buf);
                fclose(f);
                return -3;
            }
            break;
        }
    }
    free(buf);
    fclose(f);
    uint8_t digest[64];
    size_t dlen = hash_final(&ctx, digest);
    static const char HEX[] = "0123456789abcdef";
    for (size_t i = 0; i < dlen; i++) {
        out[2 * i] = (uint8_t)HEX[digest[i] >> 4];
        out[2 * i + 1] = (uint8_t)HEX[digest[i] & 15u];
    }
    out[2 * dlen] = '\0';
    return (int32_t)(2 * dlen);
}
